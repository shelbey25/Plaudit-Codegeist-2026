import { rolePeople, scaleRoles } from './setup';
import type { HoldoutValidation, SimulationConfig } from '../../shared/schemas/simulation';
import type { CaseBundle } from '../../shared/schemas/workflow';
import { buildTimeline, completionTime, isOpenAt } from '../services/caseTimeline';
import type { ImportJob } from '../services/importJob';
import { selectObserved } from '../services/observations';
import { quantile } from '../services/statistics';
import { HOLDOUT_MEDIAN, spread } from './analysis';
import { simulateReplication } from './engine';
import { buildModel, type WorkflowModel } from './model';

/**
 * Out-of-sample check (FR-023). History is split by time: the model is built
 * only from the earlier part, with every case replayed no further than the
 * split, so nothing from the later part can leak in. The later part is kept as
 * what the model must reproduce.
 */
export interface HoldoutData {
  trainingModel: WorkflowModel;
  split: string;
  to: string;
  trainingDays: number;
  holdoutDays: number;
  /** Seconds after the split: created, and completed if it was by the end. */
  cases: [number, number | null][];
  completionsPerDay: number;
  openAtStart: number;
  openAtEnd: number;
}

export const MIN_TRAINING_DAYS = 28;
export const MIN_HOLDOUT_DAYS = 14;
const MIN_HOLDOUT_CASES = 20;
const HOLDOUT_REPLICATIONS = 20;
const DAY_MS = 86_400_000;

export function buildHoldout(bundles: readonly CaseBundle[], job: ImportJob): { data: HoldoutData | null; reason: string | null } {
  const from = Date.parse(job.window.from);
  const to = Date.parse(job.window.to);
  const days = (to - from) / DAY_MS;
  if (days < MIN_TRAINING_DAYS + MIN_HOLDOUT_DAYS) {
    return { data: null, reason: `Import at least ${MIN_TRAINING_DAYS + MIN_HOLDOUT_DAYS} days of history to test the model on a period it never saw.` };
  }
  const split = from + ((to - from) * 2) / 3;
  const trainingJob = { ...job, window: { from: job.window.from, to: new Date(split).toISOString() } };
  const trainingModel = buildModel(selectObserved(bundles, trainingJob), trainingJob);
  if (!trainingModel.fallbackQuantiles) return { data: null, reason: 'The earlier part of the history has too few measured visits to build a model from.' };

  const cases: [number, number | null][] = [];
  let completions = 0;
  let openAtStart = 0;
  let openAtEnd = 0;
  for (const bundle of bundles) {
    const timeline = buildTimeline(bundle, to);
    if (!timeline) continue;
    if (isOpenAt(timeline, split)) openAtStart += 1;
    if (isOpenAt(timeline, to)) openAtEnd += 1;
    const finished = completionTime(timeline);
    if (finished !== null && finished >= split && finished <= to) completions += 1;
    if (timeline.createdAt >= split && timeline.createdAt <= to) {
      cases.push([Math.round((timeline.createdAt - split) / 1000), finished === null ? null : Math.round((finished - split) / 1000)]);
    }
  }
  if (cases.length < MIN_HOLDOUT_CASES) return { data: null, reason: `Fewer than ${MIN_HOLDOUT_CASES} cases were created in the last third of the history.` };
  const holdoutDays = (to - split) / DAY_MS;
  return {
    data: {
      trainingModel: { ...trainingModel, holdout: null, holdoutUnavailable: 'Training model' },
      split: new Date(split).toISOString(),
      to: job.window.to,
      trainingDays: Math.round((split - from) / DAY_MS),
      holdoutDays: Math.round(holdoutDays),
      cases,
      completionsPerDay: completions / holdoutDays,
      openAtStart,
      openAtEnd,
    },
    reason: null,
  };
}

/** Simulates the later period from the earlier model, with the run's own team and hands-on times. */
/**
 * Earlier history can show slightly different roles, with their own IDs. Each
 * keeps the size chosen for the role doing the same statuses, or else its
 * suggested size, scaled so the team is the size chosen.
 */
function rolesFor(training: WorkflowModel, config: SimulationConfig, full: WorkflowModel | undefined): SimulationConfig['operations'] {
  const o = config.operations;
  const roles = training.dependencies?.people.roles ?? [];
  if (!o.roles?.enabled || roles.length === 0) return o;
  const key = (ids: readonly string[]) => [...ids].sort().join('|');
  const chosen = new Map((full?.dependencies?.people.roles ?? []).map((r) => [key(r.stateIds), o.roles!.people[r.id] ?? 0]));
  const suggested = rolePeople(training);
  const people = Object.fromEntries(roles.map((r) => [r.id, chosen.get(key(r.stateIds)) ?? suggested[r.id] ?? 1]));
  return { ...o, roles: { enabled: true, people: scaleRoles(people, o.peopleAvailable) } };
}

export function validateHoldout(data: HoldoutData, config: SimulationConfig, fullModel?: WorkflowModel): HoldoutValidation {
  const period = { ...config, operations: rolesFor(data.trainingModel, config, fullModel), run: { ...config.run, days: Math.max(7, data.holdoutDays) } };
  const reps = Array.from({ length: HOLDOUT_REPLICATIONS }, (_, rep) => simulateReplication(data.trainingModel, period, 'baseline', rep));
  const seconds = data.holdoutDays * 86_400;
  const target = config.operations.resolutionTargetHours * 3600;

  const resolved = data.cases.filter(([, done]) => done !== null).map(([created, done]) => (done! - created) / 3600).sort((a, b) => a - b);
  const due = data.cases.filter(([created]) => created + target <= seconds);
  const met = due.filter(([created, done]) => done !== null && done - created <= target).length;

  const relative = (simulated: number, observed: number | null) => (observed && observed > 0 && Number.isFinite(simulated) ? (simulated - observed) / observed : null);
  const measure = (label: string, unit: HoldoutValidation['measures'][number]['unit'], observed: number | null, simulated: number, error: number | null) => ({ label, unit, observed, simulated, error });

  const simulatedMedian = spread(reps.map((r) => r.medianResolutionHours)).mean;
  const simulatedPerDay = spread(reps.map((r) => r.completedPerDay)).mean;
  const simulatedBacklog = spread(reps.map((r) => r.backlogAtEnd)).mean;
  const simulatedCompliance = spread(reps.map((r) => r.targetCompliance ?? Number.NaN)).mean;
  const observedMedian = resolved.length > 0 ? quantile(resolved, 0.5) : null;
  const observedCompliance = due.length > 0 ? met / due.length : null;

  return {
    trainingDays: data.trainingDays,
    holdoutDays: data.holdoutDays,
    measures: [
      measure(HOLDOUT_MEDIAN, 'hours', observedMedian, simulatedMedian, relative(simulatedMedian, observedMedian)),
      measure('Resolved per day', 'per_day', data.completionsPerDay, simulatedPerDay, relative(simulatedPerDay, data.completionsPerDay)),
      measure('Open at the end', 'cases', data.openAtEnd, simulatedBacklog, relative(simulatedBacklog, data.openAtEnd)),
      // For a share, the error is the difference in points.
      measure('Resolved within target', 'share', observedCompliance, simulatedCompliance, observedCompliance === null || !Number.isFinite(simulatedCompliance) ? null : simulatedCompliance - observedCompliance),
    ],
    limitations: [
      `Built from the first ${data.trainingDays} days of history and compared with the following ${data.holdoutDays} days, which it never saw.`,
      `Simulated runs start empty and warm up for 14 days. The real period began with ${data.openAtStart} open cases, which affects the comparison of open cases at the end most.`,
      'One split of the history, so this is a single check rather than a statistical test.',
    ],
  };
}
