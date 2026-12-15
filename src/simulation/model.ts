import { SIMULATION_MODEL_VERSION, type ValueSource } from '../../shared/schemas/simulation';
import type { StateCategory } from '../../shared/schemas/workflow';
import { visitAt } from '../services/activity';
import { buildDependencyStats, type DependencyStats } from '../services/dependencies';
import { completionTime } from '../services/caseTimeline';
import type { ImportJob } from '../services/importJob';
import type { ObservedCase } from '../services/observations';
import { quantile } from '../services/statistics';

/**
 * A replayable description of how work flowed, built only from observed
 * history. The simulation engine reads this and nothing from Jira.
 */
export interface ModelState {
  id: string;
  name: string;
  category: StateCategory;
  /** Time spent per visit, as 101 quantiles in seconds. Null when too few visits were measured. */
  quantiles: number[] | null;
  samples: number;
  /** Visits begun per day in the period. */
  visitsPerDay: number;
  /** Chance a visit ends at all. Below 1 for done statuses (reopening) and for statuses nobody left. */
  exitChance: number;
  next: { to: number; p: number }[];
}

/**
 * How one kind of work moves, where enough of it was seen. A quick booking and
 * a slow onboarding visit the same statuses but stay very differently, so
 * pooling them would mix their times.
 */
export interface WorkKind {
  name: string;
  /** Share of arrivals. Kinds not kept follow the pooled model. */
  share: number;
  entry: { state: number; p: number }[];
  /** By state index: time per visit as quantiles in seconds, or null to use the state's own. */
  quantiles: (number[] | null)[];
  /** By state index: where visits go next, or null to use the state's own. */
  next: ({ to: number; p: number }[] | null)[];
}

export interface WorkflowModel {
  version: 1 | typeof SIMULATION_MODEL_VERSION;
  projectId: string;
  importJobId: string;
  window: { from: string; to: string };
  states: ModelState[];
  entry: { state: number; p: number }[];
  arrivalsPerDay: number;
  /** Monday first. Average 1. */
  weekdayWeights: number[];
  /** Pooled time-per-visit quantiles, used for statuses with too few measurements. */
  fallbackQuantiles: number[] | null;
  /** Where an auto-resolved case goes: the most common done status. */
  doneState: number | null;
  observed: { medianCycleSeconds: number | null; completionsPerDay: number; arrivalsPerDay: number; humanActors: number };
  defaults: {
    peopleAvailable: number;
    workMinutes: Record<string, number>;
    workSource: ValueSource;
    /** Per status, when some statuses are measured from logged work and others are not. Absent in older models. */
    workSourceByState?: Record<string, ValueSource>;
  };
  /** Hands-on minutes a day the observed workload needs, at the default minutes per visit. */
  workMinutesPerDay: number;
  /** For testing on a period the model never saw. Absent in models built before it existed. */
  holdout?: import('./holdout').HoldoutData | null;
  holdoutUnavailable?: string | null;
  /** Counts behind the model, to explain when it cannot be simulated. Absent in older models. */
  evidence?: { statusChanges: number; casesCreated: number; unreliableVisits?: number };
  /** Built from sample history Plaudit generated. Absent for Jira history. */
  sample?: boolean;
  /** Blocked work, parent items, and roles, as history shows. Absent in older models. */
  dependencies?: DependencyStats;
  /** The common kinds of work, each with its own times and routes. Absent in older models and where work is all alike. */
  kinds?: WorkKind[];
  warnings: string[];
}

export const MIN_SAMPLES = 5;
/** A kind of work gets its own behaviour with at least this many arrivals, up to MAX_KINDS kinds. */
export const MIN_KIND_CASES = 30;
const MAX_KINDS = 8;
/** Visits or exits of one kind in one status needed before its own figures replace the pooled ones. */
const MIN_KIND_SAMPLES = 10;
const KIND_POINTS = 21;
const QUANTILE_POINTS = 101;
const DAY_MS = 86_400_000;

/** Hands-on minutes per visit when nothing was measured. Shown as assumptions. */
export const ASSUMED_WORK_MINUTES: Record<StateCategory, number> = { todo: 5, in_progress: 20, done: 0, unknown: 10 };
/** Share of a day each active person is assumed to spend on this work: 6 of 24 hours, 5 of 7 days. */
export const ASSUMED_AVAILABILITY = (6 / 24) * (5 / 7);
/** The team that handled the observed work cannot have been busier than this. Heuristic. */
export const MAX_CALIBRATION_UTILIZATION = 0.85;
/** Recorded effort counts as measured when at least this share of completed cases has it. */
const MEASURED_EFFORT_SHARE = 0.3;
/** Visits by cases that log work, needed before a status's logged minutes are used. */
export const MIN_LOGGED_VISITS = 10;

export function buildModel(observed: readonly ObservedCase[], job: ImportJob): WorkflowModel {
  const from = Date.parse(job.window.from);
  const to = Date.parse(job.window.to);
  const inWindow = (at: number) => at >= from && at <= to;
  const days = Math.max((to - from) / DAY_MS, 1);
  const warnings: string[] = [];

  const index = new Map<string, number>();
  const states: (ModelState & { durations: number[]; exits: number; entries: number; counts: Map<number, number> })[] = [];
  const stateIndex = (ref: { id: string; name: string; category: StateCategory }) => {
    let i = index.get(ref.id);
    if (i === undefined) {
      i = states.length;
      index.set(ref.id, i);
      states.push({ id: ref.id, name: ref.name, category: ref.category, quantiles: null, samples: 0, visitsPerDay: 0, exitChance: 0, next: [], durations: [], exits: 0, entries: 0, counts: new Map() });
    }
    return i;
  };

  const entryCounts = new Map<number, number>();
  const weekdayCounts = [0, 0, 0, 0, 0, 0, 0];
  const humans = new Set<string>();
  const cycle: number[] = [];
  let arrivals = 0;
  let completions = 0;
  let effortCases = 0;
  let effortSeconds = 0;
  let effortVisits = 0;
  let completedCases = 0;
  // Logged work per status, from cases created in the window that log any work.
  const logged = new Map<number, { seconds: number; visits: number }>();
  let cohort = 0;
  let unreliableVisits = 0;
  const byKind = new Map<string, { arrivals: number; entry: Map<number, number>; durations: Map<number, number[]>; counts: Map<number, Map<number, number>> }>();
  const kindOf = (name: string) => {
    let k = byKind.get(name);
    if (!k) byKind.set(name, (k = { arrivals: 0, entry: new Map(), durations: new Map(), counts: new Map() }));
    return k;
  };
  let loggingCases = 0;

  for (const { bundle, timeline } of observed) {
    const work = bundle.case.work ?? [];
    const kind = bundle.case.caseType?.name ? kindOf(bundle.case.caseType.name) : null;
    if (inWindow(timeline.createdAt)) {
      cohort += 1;
      if (work.length > 0) {
        loggingCases += 1;
        const entry = (i: number) => {
          let found = logged.get(i);
          if (!found) logged.set(i, (found = { seconds: 0, visits: 0 }));
          return found;
        };
        for (const visit of timeline.visits) entry(stateIndex(visit.state)).visits += 1;
        for (const item of work) {
          const visit = visitAt(timeline.visits, Date.parse(item.at));
          if (visit && inWindow(Date.parse(item.at))) entry(stateIndex(visit.state)).seconds += item.seconds;
        }
      }
    }
    if (inWindow(timeline.createdAt)) {
      arrivals += 1;
      weekdayCounts[(new Date(timeline.createdAt).getUTCDay() + 6) % 7]! += 1;
      const first = stateIndex(timeline.visits[0]!.state);
      entryCounts.set(first, (entryCounts.get(first) ?? 0) + 1);
      if (kind) {
        kind.arrivals += 1;
        kind.entry.set(first, (kind.entry.get(first) ?? 0) + 1);
      }
    }
    for (const visit of timeline.visits) {
      const i = stateIndex(visit.state);
      if (inWindow(visit.enteredAt)) states[i]!.entries += 1;
      if (visit.exitedAt !== null && inWindow(visit.exitedAt)) {
        if (visit.durationReliable) {
          states[i]!.durations.push((visit.exitedAt - visit.enteredAt) / 1000);
          if (kind) kind.durations.set(i, [...(kind.durations.get(i) ?? []), (visit.exitedAt - visit.enteredAt) / 1000]);
        } else unreliableVisits += 1;
      }
    }
    for (const t of timeline.transitions) {
      if (!inWindow(t.at)) continue;
      const a = stateIndex(t.from);
      const b = stateIndex(t.to);
      states[a]!.exits += 1;
      states[a]!.counts.set(b, (states[a]!.counts.get(b) ?? 0) + 1);
      if (kind) {
        const counts = kind.counts.get(a) ?? new Map<number, number>();
        counts.set(b, (counts.get(b) ?? 0) + 1);
        kind.counts.set(a, counts);
      }
    }
    for (const event of bundle.events) {
      if (event.eventType === 'state.changed' && event.actorType === 'human' && event.actorId && inWindow(Date.parse(event.timestamp))) humans.add(event.actorId);
    }
    const finishedAt = completionTime(timeline);
    if (finishedAt !== null && inWindow(finishedAt)) {
      completions += 1;
      completedCases += 1;
      if (finishedAt >= timeline.createdAt) cycle.push((finishedAt - timeline.createdAt) / 1000);
      if (bundle.case.recordedEffortSeconds !== null) {
        effortCases += 1;
        effortSeconds += bundle.case.recordedEffortSeconds;
        effortVisits += timeline.visits.filter((v) => v.state.category === 'in_progress').length;
      }
    }
  }

  const pooled: number[] = [];
  for (const s of states) {
    s.samples = s.durations.length;
    s.visitsPerDay = s.entries / days;
    if (s.samples >= MIN_SAMPLES) s.quantiles = quantiles(s.durations);
    if (s.category !== 'done') pooled.push(...s.durations);
    const total = [...s.counts.values()].reduce((sum, n) => sum + n, 0);
    s.next = [...s.counts].sort((x, y) => x[0] - y[0]).map(([target, n]) => ({ to: target, p: n / total }));
    if (s.category === 'done') {
      s.exitChance = s.entries > 0 ? Math.min(s.exits / s.entries, 1) : 0;
    } else {
      s.exitChance = s.exits > 0 ? 1 : 0;
      if (s.exits === 0 && s.entries > 0) warnings.push(`No case was seen leaving "${s.name}", so simulated cases that reach it stay there.`);
    }
    if (s.category !== 'done' && s.exits > 0 && s.samples < MIN_SAMPLES) {
      warnings.push(`"${s.name}" has fewer than ${MIN_SAMPLES} measured visits, so its time per visit is borrowed from all statuses.`);
    }
  }
  const fallbackQuantiles = pooled.length >= MIN_SAMPLES ? quantiles(pooled) : null;
  if (!fallbackQuantiles) warnings.push('Too few completed status visits were measured to simulate this workflow reliably.');

  const entryTotal = [...entryCounts.values()].reduce((sum, n) => sum + n, 0);
  const weekTotal = weekdayCounts.reduce((sum, n) => sum + n, 0);
  if (arrivals < 30) warnings.push('Fewer than 30 cases were created in the period, so the arrival rate is uncertain.');

  const doneEntries = new Map<number, number>();
  for (const s of states) for (const { to: target, p } of s.next) if (states[target]!.category === 'done') doneEntries.set(target, (doneEntries.get(target) ?? 0) + p * s.exits);
  const doneState = [...doneEntries].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? states.findIndex((s) => s.category === 'done');

  // Best evidence first: work logged in each status, then total recorded effort spread over working visits, then assumptions.
  const byWorklog = cohort > 0 && loggingCases / cohort >= MEASURED_EFFORT_SHARE;
  const measured = completedCases > 0 && effortCases / completedCases >= MEASURED_EFFORT_SHARE && effortVisits > 0;
  const perVisit = measured ? effortSeconds / effortVisits / 60 : null;
  const workSourceByState: Record<string, ValueSource> = {};
  const workMinutes = Object.fromEntries(
    states.map((s, i) => {
      const log = logged.get(i);
      let minutes: number;
      if (s.category === 'done') minutes = 0;
      else if (byWorklog && log && log.visits >= MIN_LOGGED_VISITS) minutes = round1(log.seconds / 60 / log.visits);
      else if (s.category === 'in_progress' && perVisit !== null) minutes = round1(perVisit);
      else minutes = ASSUMED_WORK_MINUTES[s.category];
      workSourceByState[s.id] = s.category !== 'done' && ((byWorklog && log && log.visits >= MIN_LOGGED_VISITS) || (s.category === 'in_progress' && perVisit !== null)) ? 'measured' : 'assumed';
      return [s.id, minutes];
    }),
  );
  if (byWorklog) {
    const share = Math.round((loggingCases / cohort) * 100);
    warnings.push(`Hands-on minutes come from work logged on ${share}% of cases created in the period. Cases nobody logged may differ.`);
  }

  const statusChanges = states.reduce((sum, s) => sum + s.exits, 0);
  const workMinutesPerDay = states.reduce((sum, s) => sum + s.visitsPerDay * (workMinutes[s.id] ?? 0), 0);
  // History shows the team kept up, so it was at least large enough for the work it did.
  const peopleAvailable = Math.max(1, Math.round(humans.size * ASSUMED_AVAILABILITY), minimumTeam(workMinutesPerDay));

  return {
    version: SIMULATION_MODEL_VERSION,
    projectId: job.projectId,
    importJobId: job.id,
    window: job.window,
    states: states.map(({ durations: _d, exits: _x, entries: _e, counts: _c, ...state }) => state),
    entry: [...entryCounts].sort((a, b) => a[0] - b[0]).map(([state, n]) => ({ state, p: n / entryTotal })),
    arrivalsPerDay: arrivals / days,
    weekdayWeights: weekTotal >= 14 ? weekdayCounts.map((n) => (n * 7) / weekTotal) : [1, 1, 1, 1, 1, 1, 1],
    fallbackQuantiles,
    doneState: doneState === -1 ? null : doneState,
    observed: {
      medianCycleSeconds: cycle.length > 0 ? quantile([...cycle].sort((a, b) => a - b), 0.5) : null,
      completionsPerDay: completions / days,
      arrivalsPerDay: arrivals / days,
      humanActors: humans.size,
    },
    defaults: {
      peopleAvailable,
      workMinutes,
      workSource: Object.values(workSourceByState).includes('measured') ? 'measured' : 'assumed',
      workSourceByState,
    },
    workMinutesPerDay,
    evidence: { statusChanges, casesCreated: arrivals, unreliableVisits },
    ...workKinds(byKind, states.length, arrivals),
    dependencies: buildDependencyStats(observed, job),
    ...(job.source === 'sample' ? { sample: true } : {}),
    warnings,
  };
}

/** Smallest team that does this much hands-on work a day without passing the utilization ceiling. */
export function minimumTeam(workMinutesPerDay: number): number {
  return Math.max(1, Math.ceil(workMinutesPerDay / (1440 * MAX_CALIBRATION_UTILIZATION)));
}

/** The common kinds of work, each with its own times and routes where it has enough of them. Two or more, or none. */
function workKinds(
  byKind: Map<string, { arrivals: number; entry: Map<number, number>; durations: Map<number, number[]>; counts: Map<number, Map<number, number>> }>,
  stateCount: number,
  arrivals: number,
): { kinds?: WorkKind[] } {
  const kept = [...byKind]
    .filter(([, k]) => k.arrivals >= MIN_KIND_CASES)
    .sort((a, b) => b[1].arrivals - a[1].arrivals || a[0].localeCompare(b[0]))
    .slice(0, MAX_KINDS);
  if (kept.length < 2 || arrivals === 0) return {};
  const shares = (counts: Map<number, number>) => {
    const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
    return [...counts].sort((a, b) => a[0] - b[0]).map(([to, n]) => ({ to, p: n / total }));
  };
  return {
    kinds: kept.map(([name, k]) => ({
      name,
      share: k.arrivals / arrivals,
      entry: shares(k.entry).map(({ to, p }) => ({ state: to, p })),
      quantiles: Array.from({ length: stateCount }, (_, i) => {
        const d = k.durations.get(i) ?? [];
        return d.length >= MIN_KIND_SAMPLES ? quantilesOf(d, KIND_POINTS) : null;
      }),
      next: Array.from({ length: stateCount }, (_, i) => {
        const c = k.counts.get(i);
        return c && [...c.values()].reduce((sum, n) => sum + n, 0) >= MIN_KIND_SAMPLES ? shares(c) : null;
      }),
    })),
  };
}

function quantilesOf(values: number[], points: number): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  return Array.from({ length: points }, (_, i) => Math.round(quantile(sorted, i / (points - 1))));
}

function quantiles(values: number[]): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  return Array.from({ length: QUANTILE_POINTS }, (_, i) => Math.round(quantile(sorted, i / (QUANTILE_POINTS - 1))));
}

const round1 = (n: number) => Math.round(n * 10) / 10;
