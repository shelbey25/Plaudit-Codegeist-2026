import { SIMULATION_MODEL_VERSION, type ValueSource } from '../../shared/schemas/simulation';
import type { StateCategory } from '../../shared/schemas/workflow';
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

export interface WorkflowModel {
  version: typeof SIMULATION_MODEL_VERSION;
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
  defaults: { peopleAvailable: number; workMinutes: Record<string, number>; workSource: ValueSource };
  /** Hands-on minutes a day the observed workload needs, at the default minutes per visit. */
  workMinutesPerDay: number;
  /** For testing on a period the model never saw. Absent in models built before it existed. */
  holdout?: import('./holdout').HoldoutData | null;
  holdoutUnavailable?: string | null;
  warnings: string[];
}

export const MIN_SAMPLES = 5;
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

  for (const { bundle, timeline } of observed) {
    if (inWindow(timeline.createdAt)) {
      arrivals += 1;
      weekdayCounts[(new Date(timeline.createdAt).getUTCDay() + 6) % 7]! += 1;
      const first = stateIndex(timeline.visits[0]!.state);
      entryCounts.set(first, (entryCounts.get(first) ?? 0) + 1);
    }
    for (const visit of timeline.visits) {
      const i = stateIndex(visit.state);
      if (inWindow(visit.enteredAt)) states[i]!.entries += 1;
      if (visit.exitedAt !== null && inWindow(visit.exitedAt) && visit.durationReliable) {
        states[i]!.durations.push((visit.exitedAt - visit.enteredAt) / 1000);
      }
    }
    for (const t of timeline.transitions) {
      if (!inWindow(t.at)) continue;
      const a = stateIndex(t.from);
      const b = stateIndex(t.to);
      states[a]!.exits += 1;
      states[a]!.counts.set(b, (states[a]!.counts.get(b) ?? 0) + 1);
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

  const measured = completedCases > 0 && effortCases / completedCases >= MEASURED_EFFORT_SHARE && effortVisits > 0;
  const perVisit = measured ? effortSeconds / effortVisits / 60 : null;
  const workMinutes = Object.fromEntries(
    states.map((s) => [s.id, s.category === 'in_progress' && perVisit !== null ? round1(perVisit) : ASSUMED_WORK_MINUTES[s.category]]),
  );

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
      workSource: measured ? 'measured' : 'assumed',
    },
    workMinutesPerDay,
    warnings,
  };
}

/** Smallest team that does this much hands-on work a day without passing the utilization ceiling. */
export function minimumTeam(workMinutesPerDay: number): number {
  return Math.max(1, Math.ceil(workMinutesPerDay / (1440 * MAX_CALIBRATION_UTILIZATION)));
}

function quantiles(values: number[]): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  return Array.from({ length: QUANTILE_POINTS }, (_, i) => Math.round(quantile(sorted, i / (QUANTILE_POINTS - 1))));
}

const round1 = (n: number) => Math.round(n * 10) / 10;
