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
 * analysis. Delivery is at least once, so a step runs only when it is next,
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
  /** Absent on runs saved before steps were numbered. */
  stepsDone?: number;
  baseline: ReplicationMetrics[];
  technology: ReplicationMetrics[];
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
}

export interface RunDeps {
  store: RunStore;
  enqueue: (message: SimulationMessage) => Promise<void>;
  now: () => number;
  newId: () => string;
}

export const BATCH = 20;
export const MAX_RUNS = 30;

type Step = { kind: 'batch'; from: number; to: number } | { kind: 'sensitivity'; key: (typeof SENSITIVITY_KEYS)[number] } | { kind: 'holdout' } | { kind: 'analysis' };

export function plan(config: SimulationConfig): Step[] {
  const steps: Step[] = [];
  for (let from = 0; from < config.run.replications; from += BATCH) steps.push({ kind: 'batch', from, to: Math.min(from + BATCH, config.run.replications) });
  for (const key of SENSITIVITY_KEYS) steps.push({ kind: 'sensitivity', key });
  steps.push({ kind: 'holdout' }, { kind: 'analysis' });
  return steps;
}

export async function startRun(deps: RunDeps, projectId: string, name: string, config: SimulationConfig, aiEstimatedFields: string[] = []): Promise<StoredRun> {
  const model = await deps.store.getModel(projectId);
  if (!model) throw new AppError('NOT_FOUND', 'Import history again to enable simulation. The last import was made before it existed.');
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
    baseline: [],
    technology: [],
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

export async function runStep(deps: RunDeps, message: SimulationMessage): Promise<'processed' | 'ignored' | 'resent'> {
  const run = await deps.store.getRun(message.projectId, message.runId);
  if (!run || (run.status !== 'queued' && run.status !== 'running') || typeof message.step !== 'number') return 'ignored';
  const done = run.stepsDone ?? 0;
  if (message.step === done - 1) {
    // The step just finished may have lost its follow-up message.
    await next(deps, run);
    return 'resent';
  }
  if (message.step !== done) return 'ignored';

  const model = await deps.store.getRunModel(run.projectId, run.id);
  if (!model) throw new AppError('NOT_FOUND', 'The model for this simulation is missing.');
  const steps = plan(run.config);
  const step = steps[done]!;
  switch (step.kind) {
    case 'batch':
      for (let rep = step.from; rep < step.to; rep += 1) {
        run.baseline.push(simulateReplication(model, run.config, 'baseline', rep));
        run.technology.push(simulateReplication(model, run.config, 'technology', rep));
      }
      break;
    case 'sensitivity':
      run.sensitivity = [...(run.sensitivity ?? []), sensitivityParameter(step.key, model, run.config, run.baseline, run.technology)];
      break;
    case 'holdout':
      run.holdout = model.holdout ? validateHoldout(model.holdout, run.config, model) : null;
      break;
    case 'analysis':
      run.results = analyze(model, run.config, run.baseline, run.technology, model.defaults.workSource, {
        sensitivity: { replicationsPerPoint: Math.min(POINT_REPLICATIONS, run.baseline.length), parameters: run.sensitivity ?? [] },
        holdout: run.holdout ?? null,
        holdoutUnavailable: model.holdoutUnavailable ?? 'Import again to test the model on a period it never saw.',
        aiFields: run.aiEstimatedFields ?? [],
      });
      run.status = 'completed';
      run.completedAt = new Date(deps.now()).toISOString();
      break;
  }
  run.stepsDone = done + 1;
  if (run.status === 'queued') run.status = 'running';
  await saveIfPresent(deps, run);
  await next(deps, run);
  return 'processed';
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
}

export async function cancelRun(deps: RunDeps, projectId: string, runId: string): Promise<boolean> {
  const run = await deps.store.getRun(projectId, runId);
  if (!run || (run.status !== 'queued' && run.status !== 'running')) return false;
  run.status = 'cancelled';
  run.completedAt = new Date(deps.now()).toISOString();
  await saveIfPresent(deps, run);
  return true;
}

export async function deleteRun(deps: RunDeps, projectId: string, runId: string): Promise<void> {
  await deps.store.deleteRun(projectId, runId);
  await deps.store.putRunIndex(projectId, (await deps.store.listRuns(projectId)).filter((r) => r.id !== runId));
}

/** A deleted run must not come back because a step finished afterwards. */
async function saveIfPresent(deps: RunDeps, run: StoredRun): Promise<void> {
  if (!(await deps.store.getRun(run.projectId, run.id))) return;
  await deps.store.putRun(run);
  const runs = await deps.store.listRuns(run.projectId);
  await deps.store.putRunIndex(run.projectId, runs.map((r) => (r.id === run.id ? summarize(run) : r)));
}

export function summarize(run: StoredRun): SimulationSummary {
  const total = plan(run.config).length;
  return {
    id: run.id,
    name: run.name,
    status: run.status,
    progress: run.status === 'completed' ? 1 : Math.min((run.stepsDone ?? 0) / total, 1),
    createdAt: run.createdAt,
    completedAt: run.completedAt,
    headline: run.results ? headline(run.results) : null,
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
    ...(run.sampleHistory ? { sampleHistory: true } : {}),
  };
}
