import type { RunStatus, SimulationConfig, SimulationResults, SimulationRunView, SimulationSummary } from '../../shared/schemas/simulation';
import { SIMULATION_MODEL_VERSION } from '../../shared/schemas/simulation';
import { AppError } from '../services/errors';
import { analyze, headline } from './analysis';
import { simulateReplication, type ReplicationMetrics } from './engine';
import type { WorkflowModel } from './model';

/**
 * Simulations run in the background, a batch of replications per queue message,
 * so progress is visible and no step nears a time limit. Delivery is at least
 * once, so steps are numbered and repeats are ignored, as for imports.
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
  baseline: ReplicationMetrics[];
  technology: ReplicationMetrics[];
  results: SimulationResults | null;
}

export interface SimulationMessage extends Record<string, unknown> {
  projectId: string;
  runId: string;
  /** First replication of this batch. */
  from: number;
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

export async function startRun(deps: RunDeps, projectId: string, name: string, config: SimulationConfig): Promise<StoredRun> {
  const model = await deps.store.getModel(projectId);
  if (!model) throw new AppError('NOT_FOUND', 'Import history again to enable simulation. The last import was made before it existed.');
  const target = model.states.find((s) => s.id === config.technology.targetStateId);
  if (!target) throw new AppError('INVALID_INPUT', 'Choose an activity from the latest import for the technology to act on.');
  if (target.category === 'done') throw new AppError('INVALID_INPUT', 'The technology must act on an activity that is not already done.');
  if (!model.fallbackQuantiles) throw new AppError('INVALID_INPUT', 'There is not enough measured history to simulate this workflow. Import a longer period.');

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
    baseline: [],
    technology: [],
    results: null,
  };
  // The model is copied, so the run can be reproduced after the next import.
  await deps.store.putRunModel(projectId, run.id, model);
  await deps.store.putRun(run);
  await deps.store.putRunIndex(projectId, [summarize(run), ...runs]);
  await deps.enqueue({ projectId, runId: run.id, from: 0 });
  return run;
}

export async function runBatch(deps: RunDeps, message: SimulationMessage): Promise<'processed' | 'ignored' | 'resent'> {
  const run = await deps.store.getRun(message.projectId, message.runId);
  if (!run || (run.status !== 'queued' && run.status !== 'running')) return 'ignored';
  const done = run.baseline.length;
  if (message.from < done) {
    // The batch just finished may have lost its follow-up message.
    if (message.from + BATCH >= done) {
      await next(deps, run);
      return 'resent';
    }
    return 'ignored';
  }
  if (message.from > done) return 'ignored';

  const model = await deps.store.getRunModel(run.projectId, run.id);
  if (!model) throw new AppError('NOT_FOUND', 'The model for this simulation is missing.');
  const until = Math.min(done + BATCH, run.config.run.replications);
  for (let rep = done; rep < until; rep += 1) {
    run.baseline.push(simulateReplication(model, run.config, 'baseline', rep));
    run.technology.push(simulateReplication(model, run.config, 'technology', rep));
  }
  run.status = 'running';
  if (until >= run.config.run.replications) {
    run.results = analyze(model, run.config, run.baseline, run.technology, model.defaults.workSource);
    run.status = 'completed';
    run.completedAt = new Date(deps.now()).toISOString();
  }
  await saveIfPresent(deps, run);
  await next(deps, run);
  return 'processed';
}

async function next(deps: RunDeps, run: StoredRun): Promise<void> {
  if (run.status === 'running' || run.status === 'queued') {
    await deps.enqueue({ projectId: run.projectId, runId: run.id, from: run.baseline.length });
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

/** A deleted run must not come back because a batch finished afterwards. */
async function saveIfPresent(deps: RunDeps, run: StoredRun): Promise<void> {
  if (!(await deps.store.getRun(run.projectId, run.id))) return;
  await deps.store.putRun(run);
  const runs = await deps.store.listRuns(run.projectId);
  await deps.store.putRunIndex(run.projectId, runs.map((r) => (r.id === run.id ? summarize(run) : r)));
}

export function summarize(run: StoredRun): SimulationSummary {
  return {
    id: run.id,
    name: run.name,
    status: run.status,
    progress: run.baseline.length / run.config.run.replications,
    createdAt: run.createdAt,
    completedAt: run.completedAt,
    headline: run.results ? headline(run.results) : null,
  };
}

export function toView(run: StoredRun): SimulationRunView {
  return { ...summarize(run), config: run.config, modelVersion: run.modelVersion, importJobId: run.importJobId, error: run.error, results: run.results };
}
