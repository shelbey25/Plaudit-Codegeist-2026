import type { SideEffect, SimulationConfig } from '../../shared/schemas/simulation';
import type { WorkflowModel } from './model';
import { fromQuantiles, poisson, stream, STREAM, type Rng } from './random';
import { calendarFor, type Calendar } from './schedule';

/**
 * Discrete-event simulation of one replication.
 *
 * Each visit to a status has two parts: hands-on human work, done by a shared
 * team of limited size (so queues form), and the rest of the observed time,
 * modelled as waiting that needs nobody. With enough people the simulated
 * time per visit reproduces the observed distribution.
 */
export type Scenario = 'baseline' | 'technology';

export interface ReplicationMetrics {
  /** Hours from creation to final resolution, for cases created and resolved in the measured period. */
  meanResolutionHours: number;
  medianResolutionHours: number;
  p90ResolutionHours: number;
  completedPerDay: number;
  backlogAtEnd: number;
  averageQueue: number;
  humanUtilization: number;
  humanHours: number;
  /** Null when no case reached its target time inside the period. */
  targetCompliance: number | null;
  reworkRate: number;
  /** Null when the technology handled nothing. */
  escalationRate: number | null;
  techCases: number;
  resolvedInPeriod: number;
  /** Hands-on hours each new time cost added in the measured period, in config order. Zero for the baseline and for training. */
  sideEffectHours: number[];
  /** Cases that took each new step in the measured period. */
  sideEffectCases: number[];
  /** Per status, in model order: hours of visits begun in the measured period, cut at its end. */
  stateHours: number[];
  /** Per status: visits begun in the measured period. */
  stateVisits: number[];
  /** Per status: hands-on hours scheduled in the measured period, with new steps under the status they follow. */
  stateHandsOnHours: number[];
  /** Per team group (roles in order, or one shared team): hours people were busy in the measured period. */
  groupBusyHours: number[];
  /** Per team group: hours its people were scheduled to be available in the measured period. */
  groupOpenHours: number[];
  /** Mean hours to resolve cases created in the period that waited on another case. NaN when none resolved. */
  blockedResolutionHours: number;
  blockedCases: number;
  /** Mean hours to resolve cases created in the period that waited on their child cases. NaN when none resolved. */
  parentResolutionHours: number;
  parentCases: number;
  /** Hours cases spent ready to close but waiting for other work, in the measured period. */
  heldHours: number;
}

/** People who can do some statuses. A shared team is one group that can do all of them. */
export interface TeamGroup {
  size: number;
  /** By status index in the model. */
  canDo: boolean[];
}

/**
 * One shared team, or the roles found in history when they are switched on.
 * A status nobody staffed can be done by anyone, so no work is stranded.
 */
export function teamPlan(model: WorkflowModel, operations: SimulationConfig['operations']): TeamGroup[] {
  const roles = model.dependencies?.people.roles ?? [];
  const everyone = model.states.map(() => true);
  if (!operations.roles?.enabled || roles.length === 0) return [{ size: operations.peopleAvailable, canDo: everyone }];
  const groups = roles.map((role) => ({ size: operations.roles!.people[role.id] ?? 0, canDo: model.states.map((s) => role.stateIds.includes(s.id)) }));
  if (groups.every((g) => g.size === 0)) return [{ size: operations.peopleAvailable, canDo: everyone }];
  model.states.forEach((_, i) => {
    if (!groups.some((g) => g.size > 0 && g.canDo[i])) for (const g of groups) g.canDo[i] = true;
  });
  return groups;
}

/** Extra share of hands-on time at a moment: full before the first measured day, then falling evenly to what lasts. */
export function slowdownAt(effect: Extract<SideEffect, { kind: 'slower_work' }>, now: number, start: number): number {
  if (effect.learningDays <= 0) return effect.lastingShare;
  if (now < start) return effect.extraShare;
  const progress = Math.min(1, (now - start) / (effect.learningDays * DAY));
  return effect.extraShare + (effect.lastingShare - effect.extraShare) * progress;
}

export const WARMUP_DAYS = 14;
export const DAY = 86_400;
/** A case that has not reached a done status by now counts as unresolved, whatever its route. */
const MAX_VISITS = 200;

/** Optional observer, for tests that check which cases the technology handled. */
export type DecisionObserver = (decision: { caseIndex: number; handled: boolean; succeeded: boolean }) => void;

export function simulateReplication(
  model: WorkflowModel,
  config: SimulationConfig,
  scenario: Scenario,
  replication: number,
  observe?: DecisionObserver,
): ReplicationMetrics {
  const { operations, technology, run } = config;
  const start = WARMUP_DAYS * DAY;
  const end = (WARMUP_DAYS + run.days) * DAY;
  const target = model.states.findIndex((s) => s.id === technology.targetStateId);
  const work = model.states.map((s) => (operations.workMinutes[s.id] ?? 0) * 60);
  const useTechnology = scenario === 'technology' && target !== -1;

  // New time costs exist only with the technology.
  const effects = useTechnology ? (technology.sideEffects ?? []) : [];
  const slower = effects.flatMap((effect, i) => (effect.kind === 'slower_work' ? [{ effect, i }] : []));
  const steps = effects.flatMap((effect, i) => (effect.kind === 'new_step' ? [{ effect, i }] : []));
  const sideSeconds = (technology.sideEffects ?? []).map(() => 0);
  const sideCases = (technology.sideEffects ?? []).map(() => 0);
  const measuring = () => clock.now >= start && clock.now <= end;

  const clock = new Clock(end);
  const calendar = calendarFor(operations.schedule);
  const groups = teamPlan(model, operations);
  const team = new Team(clock, groups, start, end, calendar);
  const stateSeconds = model.states.map(() => 0);
  const stateVisits = model.states.map(() => 0);
  const stateHandsOn = model.states.map(() => 0);
  const openVisits = new Map<number, { s: number; at: number }>();
  let visitIds = 0;
  let heldSeconds = 0;
  const measuredOverlap = (from: number, to: number) => Math.max(0, Math.min(to, end) - Math.max(from, start));

  let reopens = 0;
  let techCases = 0;
  let escalations = 0;
  let resolvedInPeriod = 0;
  const resolution: number[] = [];
  let targetMet = 0;
  let targetDue = 0;
  const cases: { arrival: number; resolvedAt: number | null }[] = [];

  const arrivals = stream(run.seed, replication, -1, STREAM.arrivals);
  const totalDays = WARMUP_DAYS + run.days;
  for (let day = 0; day < totalDays; day += 1) {
    const mean = model.arrivalsPerDay * (1 + operations.workloadChange) * (model.weekdayWeights[day % 7] ?? 1);
    const count = poisson(arrivals, mean);
    const times = Array.from({ length: count }, () => (day + arrivals()) * DAY).sort((a, b) => a - b);
    for (const time of times) {
      const index = cases.length;
      cases.push({ arrival: time, resolvedAt: null });
      clock.at(time, () => startCase(index));
    }
  }

  // Which cases wait on which before they can close. Drawn once from arrivals alone, so both scenarios share them.
  const waitsFor: number[][] = cases.map(() => []);
  const waiters: (() => void)[][] = cases.map(() => []);
  const blockedCase = cases.map(() => false);
  const parentCase = cases.map(() => false);
  const dependencies = model.dependencies;
  const holds = operations.dependencies;
  if (dependencies && holds && (holds.blocked || holds.children)) {
    const relate = stream(run.seed, replication, -1, STREAM.dependency);
    /** The latest earlier case that arrived at least lag seconds before case i. */
    const earlier = (i: number, lag: number): number => {
      const latest = cases[i]!.arrival - lag;
      let low = 0;
      let high = i - 1;
      let found = -1;
      while (low <= high) {
        const mid = (low + high) >> 1;
        if (cases[mid]!.arrival <= latest) {
          found = mid;
          low = mid + 1;
        } else high = mid - 1;
      }
      return found;
    };
    /** Whether a waits, directly or through others, on b. An edge that would close a loop is never added. */
    const reaches = (a: number, b: number): boolean => {
      const stack = [a];
      const seen = new Set<number>();
      while (stack.length > 0) {
        const x = stack.pop()!;
        if (x === b) return true;
        if (seen.has(x)) continue;
        seen.add(x);
        stack.push(...waitsFor[x]!);
      }
      return false;
    };
    // Parents are as common as in history, and their parts join an existing parent, so parts per parent match too.
    const childShare = dependencies.children.share;
    const parentShare = dependencies.children.cases > 0 ? (childShare * dependencies.children.others) / dependencies.children.cases : 0;
    const parents: number[] = [];
    /** The latest parent that arrived at least lag seconds before case i. */
    const parentBefore = (i: number, lag: number): number => {
      const latest = cases[i]!.arrival - lag;
      let low = 0;
      let high = parents.length - 1;
      let found = -1;
      while (low <= high) {
        const mid = (low + high) >> 1;
        if (cases[parents[mid]!]!.arrival <= latest) {
          found = parents[mid]!;
          low = mid + 1;
        } else high = mid - 1;
      }
      return found;
    };
    for (let i = 0; i < cases.length; i += 1) {
      // Always draw five, so the draws stay aligned whichever relations are switched on.
      const [a, b, c, d, e] = [relate(), relate(), relate(), relate(), relate()];
      if (holds.blocked && dependencies.blocked.lagHours && a < dependencies.blocked.share) {
        const j = earlier(i, fromQuantiles(dependencies.blocked.lagHours, b) * 3600);
        // Nothing waits on case i yet, so this cannot close a loop; checked anyway in case that changes.
        if (j >= 0 && !reaches(j, i)) {
          waitsFor[i]!.push(j);
          blockedCase[i] = true;
        }
      }
      if (holds.children && dependencies.children.lagHours && c < childShare) {
        const j = parentBefore(i, fromQuantiles(dependencies.children.lagHours, d) * 3600);
        if (j >= 0 && !reaches(i, j)) {
          waitsFor[j]!.push(i);
          parentCase[j] = true;
        }
      } else if (holds.children && e < parentShare) parents.push(i);
    }
  }

  function startCase(index: number): void {
    const route = stream(run.seed, replication, index, STREAM.route);
    const duration = stream(run.seed, replication, index, STREAM.duration);
    const tech = stream(run.seed, replication, index, STREAM.technology);
    // The kind of work, from the observed mix, on its own stream so every other draw stays aligned.
    const kind = pickKind(stream(run.seed, replication, index, STREAM.kind)());
    // Its own stream, so adding a new time cost leaves every other draw unchanged.
    const side = stream(run.seed, replication, index, STREAM.sideEffect);
    const record = cases[index]!;
    let visits = 0;
    let handledByTech = false;
    let failedByTech = false;

    const visit = (s: number): void => {
      visits += 1;
      if (visits > MAX_VISITS) return;
      const state = model.states[s]!;
      if (state.category === 'done') {
        close(s);
        return;
      }
      if (state.exitChance === 0) return;
      const visitId = (visitIds += 1);
      if (measuring()) {
        stateVisits[s]! += 1;
        openVisits.set(visitId, { s, at: clock.now });
      }

      const observedTime = sample(kind?.quantiles[s] ?? state.quantiles, duration);
      let techSeconds = 0;
      let humanSeconds = work[s]!;
      let waiting = Math.max(0, observedTime - work[s]!);
      let resolveNow = false;

      if (useTechnology && s === target) {
        // Always draw all three, so these streams stay aligned whatever happens.
        const handled = tech() < technology.adoptionRate;
        const succeeded = tech() < technology.successRate;
        const reviewed = tech() < technology.reviewRate;
        observe?.({ caseIndex: index, handled, succeeded });
        if (handled) {
          handledByTech = true;
          if (!succeeded) failedByTech = true;
          if (clock.now >= start) techCases += 1;
          techSeconds = technology.techMinutes * 60;
          const review = reviewed ? technology.reviewMinutes * 60 : 0;
          if (succeeded) {
            waiting *= 1 - technology.waitingReduction;
            if (technology.mode === 'automate') humanSeconds = review;
            if (technology.mode === 'assist') humanSeconds = work[s]! * (1 - technology.humanTimeSaved) + review;
            if (technology.mode === 'auto_resolve' && model.doneState !== null) {
              humanSeconds = review;
              waiting = 0;
              resolveNow = true;
            }
          } else {
            if (clock.now >= start) escalations += 1;
            humanSeconds = work[s]! + technology.recoveryMinutes * 60;
          }
        }
      }

      // Slower work applies to all hands-on time here, whoever or whatever handled the case.
      const base = humanSeconds;
      for (const { effect, i } of slower) {
        if (effect.stateId !== null && effect.stateId !== state.id) continue;
        const extra = base * slowdownAt(effect, clock.now, start);
        humanSeconds += extra;
        if (measuring()) sideSeconds[i]! += extra;
      }

      if (measuring()) stateHandsOn[s]! += humanSeconds;
      const next = () => {
        const open = openVisits.get(visitId);
        if (open) {
          stateSeconds[open.s]! += clock.now - open.at;
          openVisits.delete(visitId);
        }
        if (resolveNow) visit(model.doneState!);
        else leave(s);
      };
      clock.after(techSeconds + waiting, () => team.work(humanSeconds, () => newSteps(s, 0, next), s));
    };

    /** Closes the case once nothing it waits on is still open, then lets anything waiting on it go. */
    const close = (s: number): void => {
      const pending = waitsFor[index]!.find((j) => cases[j]!.resolvedAt === null);
      if (pending !== undefined) {
        const from = clock.now;
        waiters[pending]!.push(() => {
          heldSeconds += measuredOverlap(from, clock.now);
          close(s);
        });
        return;
      }
      const state = model.states[s]!;
      record.resolvedAt = clock.now;
      const released = waiters[index]!;
      waiters[index] = [];
      for (const go of released) go();
      if (route() >= state.exitChance) return;
      const stay = sample(state.quantiles, duration);
      clock.after(stay, () => {
        record.resolvedAt = null;
        if (clock.now >= start) reopens += 1;
        leave(s);
      });
    };

    /** New steps that follow this activity, in order, before the case moves on. */
    const newSteps = (s: number, from: number, then: () => void): void => {
      for (let j = from; j < steps.length; j += 1) {
        const { effect, i } = steps[j]!;
        if (effect.afterStateId !== model.states[s]!.id) continue;
        // Always draw both, so later draws stay aligned whichever cases take the step.
        const u = side();
        const w = side();
        const applies = effect.appliesTo === 'all' || (effect.appliesTo === 'handled' && handledByTech) || (effect.appliesTo === 'failed' && failedByTech);
        if (!applies || u >= effect.chance) continue;
        const wait = effect.waitHours > 0 ? -Math.log(1 - w) * effect.waitHours * 3600 : 0;
        const work = effect.workMinutes * 60;
        if (measuring()) {
          sideCases[i]! += 1;
          sideSeconds[i]! += work;
          stateHandsOn[s]! += work;
        }
        clock.after(wait, () => team.work(work, () => newSteps(s, j + 1, then), s));
        return;
      }
      then();
    };

    const leave = (s: number): void => {
      const next = pick(kind?.next[s] ?? model.states[s]!.next, route());
      if (next !== null) visit(next);
    };

    const first = pick((kind?.entry ?? model.entry).map((e) => ({ to: e.state, p: e.p })), route());
    if (first !== null) visit(first);
  }

  clock.run();
  team.finish();
  for (const open of openVisits.values()) stateSeconds[open.s]! += end - open.at;

  const blockedResolution: number[] = [];
  const parentResolution: number[] = [];
  let blockedCases = 0;
  let parentCases = 0;
  for (const [i, record] of cases.entries()) {
    if (record.resolvedAt !== null && record.resolvedAt >= start && record.resolvedAt <= end) resolvedInPeriod += 1;
    if (record.arrival < start) continue;
    if (blockedCase[i]) blockedCases += 1;
    if (parentCase[i]) parentCases += 1;
    if (record.resolvedAt !== null) {
      const hours = (record.resolvedAt - record.arrival) / 3600;
      if (blockedCase[i]) blockedResolution.push(hours);
      if (parentCase[i]) parentResolution.push(hours);
    }
    if (record.resolvedAt !== null) resolution.push((record.resolvedAt - record.arrival) / 3600);
    const due = record.arrival + operations.resolutionTargetHours * 3600;
    if (due <= end) {
      targetDue += 1;
      if (record.resolvedAt !== null && record.resolvedAt <= due) targetMet += 1;
    }
  }
  resolution.sort((a, b) => a - b);
  const measured = end - start;
  const mean = (list: number[]) => (list.length > 0 ? list.reduce((sum, h) => sum + h, 0) / list.length : Number.NaN);
  const openSeconds = calendar.openSeconds(start, end);
  const totalPeople = groups.reduce((sum, g) => sum + g.size, 0);
  return {
    meanResolutionHours: resolution.length > 0 ? resolution.reduce((sum, h) => sum + h, 0) / resolution.length : Number.NaN,
    medianResolutionHours: percentile(resolution, 0.5),
    p90ResolutionHours: percentile(resolution, 0.9),
    completedPerDay: resolvedInPeriod / run.days,
    backlogAtEnd: cases.filter((c) => c.arrival <= end && c.resolvedAt === null).length,
    averageQueue: team.queueSeconds / measured,
    // Share of the time people were scheduled to work. Work started before the end of a shift is finished.
    humanUtilization: team.busySeconds / Math.max(openSeconds * totalPeople, 1),
    humanHours: team.busySeconds / 3600,
    targetCompliance: targetDue > 0 ? targetMet / targetDue : null,
    reworkRate: resolvedInPeriod > 0 ? reopens / resolvedInPeriod : 0,
    escalationRate: techCases > 0 ? escalations / techCases : null,
    techCases,
    resolvedInPeriod,
    sideEffectHours: sideSeconds.map((seconds) => seconds / 3600),
    sideEffectCases: sideCases,
    stateHours: stateSeconds.map((seconds) => seconds / 3600),
    stateVisits,
    stateHandsOnHours: stateHandsOn.map((seconds) => seconds / 3600),
    groupBusyHours: team.groupBusy.map((seconds) => seconds / 3600),
    groupOpenHours: groups.map((g) => (openSeconds * g.size) / 3600),
    blockedResolutionHours: mean(blockedResolution),
    blockedCases,
    parentResolutionHours: mean(parentResolution),
    parentCases,
    heldHours: heldSeconds / 3600,
  };

  /** A kind of work by its share of arrivals, or none: the pooled model covers the rest. */
  function pickKind(u: number) {
    let cumulative = 0;
    for (const k of model.kinds ?? []) {
      cumulative += k.share;
      if (u < cumulative) return k;
    }
    return null;
  }

  function sample(points: number[] | null, rng: Rng): number {
    const source = points ?? model.fallbackQuantiles;
    const u = rng();
    return source ? fromQuantiles(source, u) : 0;
  }
}

function pick(options: readonly { to: number; p: number }[], u: number): number | null {
  let cumulative = 0;
  for (const option of options) {
    cumulative += option.p;
    if (u < cumulative) return option.to;
  }
  return options.length > 0 ? options[options.length - 1]!.to : null;
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return Number.NaN;
  const rank = (sorted.length - 1) * p;
  const low = Math.floor(rank);
  return sorted[low]! + (sorted[Math.min(low + 1, sorted.length - 1)]! - sorted[low]!) * (rank - low);
}

/** Future events in time order. Ties keep scheduling order, so runs are repeatable. Exported for tests. */
export class Clock {
  now = 0;
  private heap: { time: number; order: number; run: () => void }[] = [];
  private order = 0;
  constructor(private readonly end: number) {}

  at(time: number, run: () => void): void {
    if (time > this.end) return;
    const item = { time, order: (this.order += 1), run };
    const heap = this.heap;
    heap.push(item);
    for (let i = heap.length - 1; i > 0; ) {
      const parent = (i - 1) >> 1;
      if (before(heap[parent]!, item)) break;
      heap[i] = heap[parent]!;
      heap[parent] = item;
      i = parent;
    }
  }

  after(delay: number, run: () => void): void {
    this.at(this.now + Math.max(0, delay), run);
  }

  run(): void {
    const heap = this.heap;
    while (heap.length > 0) {
      const top = heap[0]!;
      const last = heap.pop()!;
      if (heap.length > 0) {
        heap[0] = last;
        for (let i = 0; ; ) {
          const l = 2 * i + 1;
          const r = l + 1;
          let smallest = i;
          if (l < heap.length && before(heap[l]!, heap[smallest]!)) smallest = l;
          if (r < heap.length && before(heap[r]!, heap[smallest]!)) smallest = r;
          if (smallest === i) break;
          [heap[i], heap[smallest]] = [heap[smallest]!, heap[i]!];
          i = smallest;
        }
      }
      this.now = top.time;
      top.run();
    }
  }
}

const before = (a: { time: number; order: number }, b: { time: number; order: number }) => a.time < b.time || (a.time === b.time && a.order < b.order);

/**
 * People in groups, each able to do some statuses. First come, first served:
 * waiting work goes to the first free person able to do it, specialists before
 * people who do several roles. Work starts only during working hours; work
 * already started is finished. Exported for tests.
 */
export class Team {
  busySeconds = 0;
  queueSeconds = 0;
  readonly groupBusy: number[];
  private readonly busy: number[];
  /** Groups to try, those doing the fewest statuses first. */
  private readonly order: number[];
  /** Waiting work by status, oldest first. A head index avoids shifting arrays. */
  private readonly queues: { items: { seconds: number; done: () => void; seq: number }[]; head: number }[];
  private waitingCount = 0;
  private seq = 0;
  private last = 0;
  private wakeAt = Number.POSITIVE_INFINITY;

  constructor(
    private readonly clock: Clock,
    private readonly groups: readonly TeamGroup[],
    private readonly start: number,
    private readonly end: number,
    private readonly calendar: Calendar,
  ) {
    this.groupBusy = groups.map(() => 0);
    this.busy = groups.map(() => 0);
    const breadth = (g: TeamGroup) => g.canDo.filter(Boolean).length;
    this.order = groups.map((_, i) => i).sort((a, b) => breadth(groups[a]!) - breadth(groups[b]!) || a - b);
    this.queues = (groups[0]?.canDo ?? []).map(() => ({ items: [], head: 0 }));
  }

  work(seconds: number, done: () => void, state: number): void {
    if (seconds <= 0) {
      done();
      return;
    }
    this.account();
    const group = this.calendar.isOpen(this.clock.now) ? this.freeFor(state) : -1;
    if (group >= 0) this.begin(group, seconds, done);
    else {
      this.queues[state]!.items.push({ seconds, done, seq: (this.seq += 1) });
      this.waitingCount += 1;
      this.wake();
    }
  }

  private freeFor(state: number): number {
    for (const g of this.order) if (this.busy[g]! < this.groups[g]!.size && this.groups[g]!.canDo[state]) return g;
    return -1;
  }

  private begin(group: number, seconds: number, done: () => void): void {
    this.busy[group]! += 1;
    this.clock.after(seconds, () => {
      this.account();
      this.busy[group]! -= 1;
      this.startWaiting();
      done();
    });
  }

  /** Starts the oldest waiting work that someone free can do, until nobody free can do any. */
  private startWaiting(): void {
    if (!this.calendar.isOpen(this.clock.now)) {
      this.wake();
      return;
    }
    while (this.waitingCount > 0) {
      let best = -1;
      let bestGroup = -1;
      let bestSeq = Number.POSITIVE_INFINITY;
      this.queues.forEach((q, state) => {
        const item = q.items[q.head];
        if (!item || item.seq >= bestSeq) return;
        const group = this.freeFor(state);
        if (group < 0) return;
        best = state;
        bestGroup = group;
        bestSeq = item.seq;
      });
      if (best < 0) return;
      const q = this.queues[best]!;
      const item = q.items[q.head]!;
      q.head += 1;
      if (q.head > 1024 && q.head * 2 > q.items.length) {
        q.items = q.items.slice(q.head);
        q.head = 0;
      }
      this.waitingCount -= 1;
      this.begin(bestGroup, item.seconds, item.done);
    }
  }

  /** Makes sure waiting work is picked up when the next shift starts. */
  private wake(): void {
    if (this.waitingCount === 0) return;
    const at = this.calendar.nextOpen(this.clock.now);
    if (!Number.isFinite(at) || at >= this.wakeAt) return;
    this.wakeAt = at;
    this.clock.at(at, () => {
      this.wakeAt = Number.POSITIVE_INFINITY;
      this.account();
      this.startWaiting();
    });
  }

  /** Adds busy and queue time inside the measured period since the last change. */
  private account(): void {
    const now = this.clock.now;
    const overlap = Math.max(0, Math.min(now, this.end) - Math.max(this.last, this.start));
    this.busy.forEach((n, g) => {
      this.groupBusy[g]! += overlap * n;
      this.busySeconds += overlap * n;
    });
    this.queueSeconds += overlap * this.waitingCount;
    this.last = now;
  }

  finish(): void {
    this.clock.now = this.end;
    this.account();
  }
}
