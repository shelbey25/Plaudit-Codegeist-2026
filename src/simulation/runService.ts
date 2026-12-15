import type { HoldoutValidation, RunStatus, SensitivityParameter, SimulationConfig, SimulationResults, SimulationRunView, SimulationSummary } from '../../shared/schemas/simulation';
import { SIMULATION_MODEL_VERSION } from '../../shared/schemas/simulation';
import { AppError } from '../services/errors';
import { analyze, headline } from './analysis';
import { simulateReplication, type ReplicationMetrics } from './engine';
import { validateHoldout } from './holdout';
import type { WorkflowModel } from './model';
import { READINESS_HELP, readinessText } from '../../shared/readiness';
import { readinessOf } from './readiness';
import { POINT_REPLICATIONS, SENSITIVITY_KEYS, sensitivityParameter } from './sensitivity';

/**
 * Simulations run in the background as numbered steps: batches of
 * replications, one step per sensitivity input, the held-out check, then the
 * analysis. A worker runs steps back to back while its budget lasts, keeping
 * replications in memory, and saves where it got to only when it stops: so a
 * retry of the message that started it always resumes from the saved point.
 * Delivery is at least once, so a message runs only when its step is next,
 * and repeating the latest step re-sends the one after it.
 */
export interface StoredRun {
  id: string;
  projectId: string;
  name: string;
  status: RunStatus;
  config: SimulationConfig;
  modelVersion: number;
  importJobId: string;
  createdAt: string;
  completedAt: string | null;
  error: string | null;
  /** Absent on runs saved before steps were numbered. Where the next worker resumes. */
  stepsDone?: number;
  /** Steps a running worker has finished but not saved, for the progress bar only. */
  shownSteps?: number;
  /**
   * The step of the message whose worker saved stepsDone. A worker runs several steps, so that message can be
   * well behind; delivered again, it re-sends the next. Absent on older runs: stepsDone - 1.
   */
  savedByStep?: number;
  /**
   * Raw replications, only on runs started before they moved to their own
   * records. Newer runs keep them in batches (see ReplicationBatch), so the run
   * itself, which is read on every poll and view, stays small.
   */
  baseline?: ReplicationMetrics[];
  technology?: ReplicationMetrics[];
  /** Working results of the sensitivity and held-out steps, dropped once the analysis holds them. */
  sensitivity?: SensitivityParameter[];
  holdout?: HoldoutValidation | null;
  aiEstimatedFields?: string[];
  results: SimulationResults | null;
  /** Run on sample history Plaudit generated. */
  sampleHistory?: boolean;
}

export interface SimulationMessage extends Record<string, unknown> {
  projectId: string;
  runId: string;
  step: number;
  /** When the queue adapter sent it, in epoch milliseconds, so the log can show how long it waited. */
  sentAt?: number;
}

/** One step's replications, stored on their own and read only by the steps that need them. */
export interface ReplicationBatch {
  baseline: ReplicationMetrics[];
  technology: ReplicationMetrics[];
}

export interface RunStore {
  getModel(projectId: string): Promise<WorkflowModel | undefined>;
  getRunModel(projectId: string, runId: string): Promise<WorkflowModel | undefined>;
  putRunModel(projectId: string, runId: string, model: WorkflowModel): Promise<void>;
  getRun(projectId: string, runId: string): Promise<StoredRun | undefined>;
  putRun(run: StoredRun): Promise<void>;
  listRuns(projectId: string): Promise<SimulationSummary[]>;
  putRunIndex(projectId: string, runs: SimulationSummary[]): Promise<void>;
  deleteRun(projectId: string, runId: string): Promise<void>;
  putRunBatch(projectId: string, runId: string, from: number, batch: ReplicationBatch): Promise<void>;
  /** By the replication each starts at. Missing batches are left out. */
  getRunBatches(projectId: string, runId: string, froms: readonly number[]): Promise<Map<number, ReplicationBatch>>;
  deleteRunBatches(projectId: string, runId: string, froms: readonly number[]): Promise<void>;
}

export interface RunDeps {
  store: RunStore;
  enqueue: (message: SimulationMessage) => Promise<void>;
  now: () => number;
  newId: () => string;
  /** How long a worker may keep starting steps. Absent or 0: one step a message. */
  budgetMs?: number;
}

export const BATCH = 20;
export const MAX_RUNS = 30;
/**
 * How long one worker invocation keeps starting steps before it hands the rest to the queue. A hop through the
 * queue waits 10 to 25 seconds, while a step usually takes well under one, so most runs finish in one invocation.
 * Forge stops a worker at 300 seconds.
 */
export const STEP_BUDGET_MS = 120_000;
/** While steps run back to back, progress is shown at least this often. */
export const SHOW_PROGRESS_MS = 3_000;

type Step = { kind: 'batch'; from: number; to: number } | { kind: 'sensitivity'; key: (typeof SENSITIVITY_KEYS)[number] } | { kind: 'holdout' } | { kind: 'analysis' };

export function plan(config: SimulationConfig): Step[] {
  const steps: Step[] = [];
  for (let from = 0; from < config.run.replications; from += BATCH) steps.push({ kind: 'batch', from, to: Math.min(from + BATCH, config.run.replications) });
  for (const key of SENSITIVITY_KEYS) steps.push({ kind: 'sensitivity', key });
  steps.push({ kind: 'holdout' }, { kind: 'analysis' });
  return steps;
}

export async function startRun(deps: RunDeps, projectId: string, name: string, config: SimulationConfig, aiEstimatedFields: string[] = [], expectedImport?: string): Promise<StoredRun> {
  const model = await deps.store.getModel(projectId);
  if (!model) throw new AppError('NOT_FOUND', 'Import history again to enable simulation. The last import was made before it existed.');
  if (expectedImport !== undefined && model.importJobId !== expectedImport) {
    throw new AppError('INVALID_INPUT', 'Project history changed while you were reviewing. Reload Plaudit and check the inputs against the latest import.');
  }
  const target = model.states.find((s) => s.id === config.technology.targetStateId);
  if (!target) throw new AppError('INVALID_INPUT', 'Choose an activity from the latest import for the technology to act on.');
  if (target.category === 'done') throw new AppError('INVALID_INPUT', 'The technology must act on an activity that is not already done.');
  if (!model.fallbackQuantiles) throw new AppError('INVALID_INPUT', `${readinessText(readinessOf(model))} ${READINESS_HELP}`);

  const runs = await deps.store.listRuns(projectId);
  if (runs.length >= MAX_RUNS) throw new AppError('INVALID_INPUT', `Delete an old simulation first. Up to ${MAX_RUNS} are kept per project.`);

  const run: StoredRun = {
    id: deps.newId(),
    projectId,
    name,
    status: 'queued',
    config,
    modelVersion: SIMULATION_MODEL_VERSION,
    importJobId: model.importJobId,
    createdAt: new Date(deps.now()).toISOString(),
    completedAt: null,
    error: null,
    stepsDone: 0,
    sensitivity: [],
    aiEstimatedFields,
    results: null,
    ...(model.sample ? { sampleHistory: true } : {}),
  };
  // The model is copied, so the run can be reproduced after the next import.
  await deps.store.putRunModel(projectId, run.id, model);
  await deps.store.putRun(run);
  await deps.store.putRunIndex(projectId, [summarize(run), ...runs]);
  await deps.enqueue({ projectId, runId: run.id, step: 0 });
  return run;
}

export async function runStep(deps: RunDeps, message: SimulationMessage): Promise<{ outcome: 'processed' | 'ignored' | 'resent'; steps: number }> {
  const deadline = deps.now() + (deps.budgetMs ?? 0);
  const stored = await deps.store.getRun(message.projectId, message.runId);
  if (!stored || (stored.status !== 'queued' && stored.status !== 'running') || typeof message.step !== 'number') return { outcome: 'ignored', steps: 0 };
  const start = stored.stepsDone ?? 0;
  if (message.step === (stored.savedByStep ?? start - 1) && message.step < start) {
    // Its worker saved progress but may have stopped before the follow-up message went out.
    await next(deps, stored);
    return { outcome: 'resent', steps: 0 };
  }
  if (message.step !== start) return { outcome: 'ignored', steps: 0 };

  const model = await deps.store.getRunModel(stored.projectId, stored.id);
  if (!model) throw new AppError('NOT_FOUND', 'The model for this simulation is missing.');
  const steps = plan(stored.config);
  const run = structuredClone(stored);
  delete run.shownSteps;
  delete run.savedByStep;
  const cache: BatchCache = new Map();
  let shownAt = deps.now();
  for (let done = start; ; ) {
    await runOne(deps, run, model, steps, done, cache);
    done += 1;
    run.stepsDone = done;
    if (run.status === 'queued') run.status = 'running';
    const finished = run.status === 'completed';
    if (finished || deps.now() >= deadline) {
      // The next worker reads what this one computed.
      if (!finished) await keepBatches(deps, run, cache);
      const kept = await saveIfPresent(deps, finished ? run : { ...run, savedByStep: message.step });
      // Only after the results are saved, so a retried analysis step still finds its batches.
      // A run deleted or cancelled while this worker computed goes without them too.
      if (!kept || finished) await dropBatches(deps, run);
      else await next(deps, run);
      return { outcome: 'processed', steps: done - start };
    }
    if (deps.now() - shownAt >= SHOW_PROGRESS_MS) {
      // Progress for the page only: where a retry resumes stays as it was.
      if (!(await saveIfPresent(deps, { ...stored, status: 'running', shownSteps: done }))) {
        await dropBatches(deps, run);
        return { outcome: 'processed', steps: done - start };
      }
      shownAt = deps.now();
    }
  }
}

/** Replication batches by where each starts, and whether storage already holds them. */
type BatchCache = Map<number, { batch: ReplicationBatch; stored: boolean }>;

async function runOne(deps: RunDeps, run: StoredRun, model: WorkflowModel, steps: readonly Step[], done: number, cache: BatchCache): Promise<void> {
  const step = steps[done]!;
  switch (step.kind) {
    case 'batch': {
      const batch = computeBatch(model, run.config, step.from, step.to);
      if (run.baseline && run.technology) {
        run.baseline.push(...batch.baseline);
        run.technology.push(...batch.technology);
      } else {
        cache.set(step.from, { batch, stored: false });
      }
      break;
    }
    case 'sensitivity': {
      // Each input is varied over the first replications only, so only their batches are needed.
      const reps = await replications(deps, run, model, steps, cache, POINT_REPLICATIONS);
      run.sensitivity = [...(run.sensitivity ?? []), sensitivityParameter(step.key, model, run.config, reps.baseline, reps.technology)];
      break;
    }
    case 'holdout':
      run.holdout = model.holdout ? validateHoldout(model.holdout, run.config, model) : null;
      break;
    case 'analysis': {
      const reps = await replications(deps, run, model, steps, cache);
      run.results = analyze(model, run.config, reps.baseline, reps.technology, model.defaults.workSource, {
        sensitivity: { replicationsPerPoint: Math.min(POINT_REPLICATIONS, reps.baseline.length), parameters: run.sensitivity ?? [] },
        holdout: run.holdout ?? null,
        holdoutUnavailable: model.holdoutUnavailable ?? 'Import again to test the model on a period it never saw.',
        aiFields: run.aiEstimatedFields ?? [],
      });
      run.status = 'completed';
      run.completedAt = new Date(deps.now()).toISOString();
      // The results now hold everything shown; the working data would only make every read larger.
      delete run.baseline;
      delete run.technology;
      delete run.sensitivity;
      delete run.holdout;
      break;
    }
  }
}

function computeBatch(model: WorkflowModel, config: SimulationConfig, from: number, to: number): ReplicationBatch {
  const batch: ReplicationBatch = { baseline: [], technology: [] };
  for (let rep = from; rep < to; rep += 1) {
    batch.baseline.push(simulateReplication(model, config, 'baseline', rep));
    batch.technology.push(simulateReplication(model, config, 'technology', rep));
  }
  return batch;
}

/**
 * The replications so far: from the run itself on older runs, otherwise from this worker's memory, then storage.
 * A batch found in neither is computed again: each replication has its own seed, so it comes out the same.
 * With a limit, only the batches that start below it.
 */
async function replications(deps: RunDeps, run: StoredRun, model: WorkflowModel, steps: readonly Step[], cache: BatchCache, limit = Number.POSITIVE_INFINITY): Promise<ReplicationBatch> {
  if (run.baseline && run.technology) return { baseline: run.baseline, technology: run.technology };
  const wanted = steps.flatMap((s) => (s.kind === 'batch' && s.from < limit ? [s] : []));
  const missing = wanted.filter((s) => !cache.has(s.from)).map((s) => s.from);
  if (missing.length > 0) {
    for (const [from, batch] of await deps.store.getRunBatches(run.projectId, run.id, missing)) cache.set(from, { batch, stored: true });
  }
  for (const s of wanted) if (!cache.has(s.from)) cache.set(s.from, { batch: computeBatch(model, run.config, s.from, s.to), stored: false });
  const batches = wanted.map((s) => cache.get(s.from)!.batch);
  return { baseline: batches.flatMap((b) => b.baseline), technology: batches.flatMap((b) => b.technology) };
}

/** Stores the batches only this worker holds, for the worker that carries on. */
async function keepBatches(deps: RunDeps, run: StoredRun, cache: BatchCache): Promise<void> {
  for (const [from, entry] of cache) {
    if (entry.stored) continue;
    await deps.store.putRunBatch(run.projectId, run.id, from, entry.batch);
    entry.stored = true;
  }
}

const batchStarts = (steps: readonly Step[]): number[] => steps.flatMap((s) => (s.kind === 'batch' ? [s.from] : []));

async function dropBatches(deps: RunDeps, run: StoredRun): Promise<void> {
  await deps.store.deleteRunBatches(run.projectId, run.id, batchStarts(plan(run.config)));
}

async function next(deps: RunDeps, run: StoredRun): Promise<void> {
  if (run.status === 'running' || run.status === 'queued') {
    await deps.enqueue({ projectId: run.projectId, runId: run.id, step: run.stepsDone ?? 0 });
  }
}

export async function failRun(deps: RunDeps, message: SimulationMessage, error: unknown): Promise<void> {
  const run = await deps.store.getRun(message.projectId, message.runId);
  if (!run || run.status === 'completed' || run.status === 'cancelled') return;
  run.status = 'failed';
  run.error = error instanceof AppError ? error.message : 'The simulation could not finish.';
  run.completedAt = new Date(deps.now()).toISOString();
  await saveIfPresent(deps, run);
  await dropBatches(deps, run);
}

export async function cancelRun(deps: RunDeps, projectId: string, runId: string): Promise<boolean> {
  const run = await deps.store.getRun(projectId, runId);
  if (!run || (run.status !== 'queued' && run.status !== 'running')) return false;
  run.status = 'cancelled';
  run.completedAt = new Date(deps.now()).toISOString();
  await saveIfPresent(deps, run);
  await dropBatches(deps, run);
  return true;
}

export async function deleteRun(deps: RunDeps, projectId: string, runId: string): Promise<void> {
  const run = await deps.store.getRun(projectId, runId);
  await deps.store.deleteRun(projectId, runId);
  if (run) await dropBatches(deps, run);
  await deps.store.putRunIndex(projectId, (await deps.store.listRuns(projectId)).filter((r) => r.id !== runId));
}

/** A run deleted or cancelled while a worker computed must not come back. Says whether it was saved. */
async function saveIfPresent(deps: RunDeps, run: StoredRun): Promise<boolean> {
  const current = await deps.store.getRun(run.projectId, run.id);
  if (!current || (current.status === 'cancelled' && run.status !== 'cancelled')) return false;
  await deps.store.putRun(run);
  const runs = await deps.store.listRuns(run.projectId);
  await deps.store.putRunIndex(run.projectId, runs.map((r) => (r.id === run.id ? summarize(run) : r)));
  return true;
}

export function summarize(run: StoredRun): SimulationSummary {
  const total = plan(run.config).length;
  return {
    id: run.id,
    name: run.name,
    status: run.status,
    progress: run.status === 'completed' ? 1 : Math.min(Math.max(run.stepsDone ?? 0, run.shownSteps ?? 0) / total, 1),
    createdAt: run.createdAt,
    completedAt: run.completedAt,
    headline: run.results ? headline(run.results) : null,
    importJobId: run.importJobId,
    ...(run.sampleHistory ? { sampleHistory: true } : {}),
  };
}

export function toView(run: StoredRun): SimulationRunView {
  return {
    ...summarize(run),
    config: run.config,
    aiEstimatedFields: run.aiEstimatedFields ?? [],
    modelVersion: run.modelVersion,
    importJobId: run.importJobId,
    error: run.error,
    results: run.results ? { ...run.results, sensitivity: run.results.sensitivity ?? null } : null,
  };
}
