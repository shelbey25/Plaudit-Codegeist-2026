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
  const team = new Team(clock, operations.peopleAvailable, start, end, calendar);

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

  function startCase(index: number): void {
    const route = stream(run.seed, replication, index, STREAM.route);
    const duration = stream(run.seed, replication, index, STREAM.duration);
    const tech = stream(run.seed, replication, index, STREAM.technology);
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
        record.resolvedAt = clock.now;
        if (route() >= state.exitChance) return;
        const stay = sample(state.quantiles, duration);
        clock.after(stay, () => {
          record.resolvedAt = null;
          if (clock.now >= start) reopens += 1;
          leave(s);
        });
        return;
      }
      if (state.exitChance === 0) return;

      const observedTime = sample(state.quantiles, duration);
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

      const next = () => (resolveNow ? visit(model.doneState!) : leave(s));
      clock.after(techSeconds + waiting, () => team.work(humanSeconds, () => newSteps(s, 0, next)));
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
        }
        clock.after(wait, () => team.work(work, () => newSteps(s, j + 1, then)));
        return;
      }
      then();
    };

    const leave = (s: number): void => {
      const next = pick(model.states[s]!.next, route());
      if (next !== null) visit(next);
    };

    const first = pick(model.entry.map((e) => ({ to: e.state, p: e.p })), route());
    if (first !== null) visit(first);
  }

  clock.run();
  team.finish();

  for (const record of cases) {
    if (record.resolvedAt !== null && record.resolvedAt >= start && record.resolvedAt <= end) resolvedInPeriod += 1;
    if (record.arrival < start) continue;
    if (record.resolvedAt !== null) resolution.push((record.resolvedAt - record.arrival) / 3600);
    const due = record.arrival + operations.resolutionTargetHours * 3600;
    if (due <= end) {
      targetDue += 1;
      if (record.resolvedAt !== null && record.resolvedAt <= due) targetMet += 1;
    }
  }
  resolution.sort((a, b) => a - b);
  const measured = end - start;
  return {
    meanResolutionHours: resolution.length > 0 ? resolution.reduce((sum, h) => sum + h, 0) / resolution.length : Number.NaN,
    medianResolutionHours: percentile(resolution, 0.5),
    p90ResolutionHours: percentile(resolution, 0.9),
    completedPerDay: resolvedInPeriod / run.days,
    backlogAtEnd: cases.filter((c) => c.arrival <= end && c.resolvedAt === null).length,
    averageQueue: team.queueSeconds / measured,
    // Share of the time people were scheduled to work. Work started before the end of a shift is finished.
    humanUtilization: team.busySeconds / Math.max(calendar.openSeconds(start, end) * operations.peopleAvailable, 1),
    humanHours: team.busySeconds / 3600,
    targetCompliance: targetDue > 0 ? targetMet / targetDue : null,
    reworkRate: resolvedInPeriod > 0 ? reopens / resolvedInPeriod : 0,
    escalationRate: techCases > 0 ? escalations / techCases : null,
    techCases,
    resolvedInPeriod,
    sideEffectHours: sideSeconds.map((seconds) => seconds / 3600),
    sideEffectCases: sideCases,
  };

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

/** Future events in time order. Ties keep scheduling order, so runs are repeatable. */
class Clock {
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
 * People shared by all cases. First come, first served. Work starts only
 * during working hours; work already started is finished.
 */
class Team {
  busySeconds = 0;
  queueSeconds = 0;
  private busy = 0;
  private waiting: { seconds: number; done: () => void }[] = [];
  private last = 0;
  private wakeAt = Number.POSITIVE_INFINITY;

  constructor(
    private readonly clock: Clock,
    private readonly size: number,
    private readonly start: number,
    private readonly end: number,
    private readonly calendar: Calendar,
  ) {}

  work(seconds: number, done: () => void): void {
    if (seconds <= 0) {
      done();
      return;
    }
    this.account();
    if (this.busy < this.size && this.calendar.isOpen(this.clock.now)) this.begin(seconds, done);
    else {
      this.waiting.push({ seconds, done });
      this.wake();
    }
  }

  private begin(seconds: number, done: () => void): void {
    this.busy += 1;
    this.clock.after(seconds, () => {
      this.account();
      this.busy -= 1;
      this.startWaiting();
      done();
    });
  }

  private startWaiting(): void {
    if (!this.calendar.isOpen(this.clock.now)) {
      this.wake();
      return;
    }
    while (this.busy < this.size && this.waiting.length > 0) {
      const next = this.waiting.shift()!;
      this.begin(next.seconds, next.done);
    }
  }

  /** Makes sure waiting work is picked up when the next shift starts. */
  private wake(): void {
    if (this.waiting.length === 0) return;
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
    this.busySeconds += overlap * this.busy;
    this.queueSeconds += overlap * this.waiting.length;
    this.last = now;
  }

  finish(): void {
    this.clock.now = this.end;
    this.account();
  }
}
