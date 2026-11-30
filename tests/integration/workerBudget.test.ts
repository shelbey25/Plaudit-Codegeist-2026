import { describe, expect, it, vi } from 'vitest';
import { generateProject } from '../../fixtures/syntheticJira';
import { JiraApiError } from '../../src/integrations/jira/client';
import { dispatch } from '../../src/resolvers/dispatch';
import { beginImport, getSimulation, listSimulations, startSimulation } from '../../src/resolvers/handlers';
import { STEP_BUDGET_MS as IMPORT_BUDGET } from '../../src/services/importService';
import { plan, SHOW_PROGRESS_MS, STEP_BUDGET_MS as SIM_BUDGET, type StoredRun } from '../../src/simulation/runService';
import { createHarness } from '../support/harness';
import { configFor } from '../support/simulation';

/**
 * Workers run steps back to back while their budget lasts, because each hop through the Forge queue waits far
 * longer than a step takes. These tests give the harness a budget; the rest of the suite runs one step a message.
 */
const RANGE = { from: '2026-08-28T00:00:00.000Z', to: '2026-11-25T00:00:00.000Z' };
const project = (count: number) => generateProject({ seed: 11, count, ...RANGE });

/** A clock that moves on by `tick` milliseconds every time it is read, so budgets run out. */
function ticking(h: ReturnType<typeof createHarness>, tick: number) {
  let clock = h.deps.now();
  const now = () => (clock += tick);
  h.deps.now = now;
  h.runDeps.now = now;
}

const withoutRunIds = <T extends { importJobId: string; generatedAt: string }>({ importJobId: _a, generatedAt: _b, ...rest }: T) => rest;

describe('an import worker with a budget', () => {
  it('runs every page and the analysis from one message, with the same result as one step a message', async () => {
    const stepwise = createHarness(project(350));
    await beginImport(stepwise.deps, RANGE, stepwise.ctx);
    await stepwise.drain();

    const h = createHarness(project(350));
    h.deps.budgetMs = IMPORT_BUDGET;
    await beginImport(h.deps, RANGE, h.ctx);
    expect(await h.consume(h.queue.shift()!)).toEqual({ action: 'done' });
    expect(h.queue).toEqual([]);
    expect(await h.store.getJob('10042')).toMatchObject({ status: 'completed', importedCases: 350, lastCompletedStep: 4 });
    expect(withoutRunIds((await h.store.getSnapshot('10042'))!)).toEqual(withoutRunIds((await stepwise.store.getSnapshot('10042'))!));
  });

  it('hands the rest to the queue when its time is up', async () => {
    const h = createHarness(project(350));
    h.deps.budgetMs = 25_000;
    await beginImport(h.deps, RANGE, h.ctx);
    // A page reads the clock about a hundred times, so two or three pages fit in the budget.
    ticking(h, 100);
    let messages = 0;
    while (h.queue.length > 0) {
      await h.consume(h.queue.shift()!);
      expect((messages += 1)).toBeLessThan(5);
    }
    expect(messages).toBeGreaterThan(1);
    expect(await h.store.getJob('10042')).toMatchObject({ status: 'completed', importedCases: 350 });
  });

  it('when a later page fails, the retried message sends that page again, and nothing is counted twice', async () => {
    const h = createHarness(project(350));
    h.deps.budgetMs = IMPORT_BUDGET;
    await beginImport(h.deps, RANGE, h.ctx);
    const search = h.deps.appClient.searchIssues.bind(h.deps.appClient);
    let searches = 0;
    vi.spyOn(h.deps.appClient, 'searchIssues').mockImplementation(async (...args) => {
      if ((searches += 1) === 3) throw new JiraApiError('searchIssues', 503);
      return search(...args);
    });
    const first = h.queue.shift()!;
    expect(await h.consume(first)).toMatchObject({ action: 'retry', reason: 'transient' });
    expect(await h.store.getJob('10042')).toMatchObject({ status: 'running', lastCompletedStep: 1, savedByStep: 0, importedCases: 200 });
    expect(h.queue).toEqual([]);

    // Its worker stopped before sending page 2. The queue retries the message that started it.
    expect(await h.consume(first, 1)).toEqual({ action: 'done' });
    expect(h.queue.map((m) => m.step)).toEqual([{ kind: 'page', step: 2, pageToken: expect.any(String) }]);
    await h.drain();
    expect(await h.store.getJob('10042')).toMatchObject({ status: 'completed', importedCases: 350 });
  });
});

async function imported(count = 200) {
  const h = createHarness(project(count));
  await beginImport(h.deps, RANGE, h.ctx);
  await h.drain();
  return { ...h, model: (await h.store.getModel('10042'))! };
}

const simKeys = (h: ReturnType<typeof createHarness>) => [...h.kv.data.keys()].filter((key) => key.startsWith('simrep:'));

describe('a simulation worker with a budget', () => {
  it('runs the whole simulation from one message, storing no replications, with the same results', async () => {
    const h = await imported();
    const config = configFor(h.model, { run: { replications: 60 } });
    const stepwise = await startSimulation(h.deps, { name: 'Step by step', config }, h.ctx);
    await h.drainSimulations();

    h.runDeps.budgetMs = SIM_BUDGET;
    const putBatch = vi.spyOn(h.store, 'putRunBatch');
    const run = await startSimulation(h.deps, { name: 'One worker', config }, h.ctx);
    await h.consumeSimulation(h.simQueue.shift()!);
    expect(h.simQueue).toEqual([]);
    expect(putBatch).not.toHaveBeenCalled();
    const [a, b] = [await getSimulation(h.deps, { runId: stepwise.id }, h.ctx), await getSimulation(h.deps, { runId: run.id }, h.ctx)];
    expect(b.status).toBe('completed');
    expect(b.results).toEqual(a.results);
  });

  it('hands over when its time is up, passing on the replications it computed', async () => {
    const h = await imported();
    const config = configFor(h.model, { run: { replications: 60 } });
    const reference = await startSimulation(h.deps, { name: 'Reference', config }, h.ctx);
    await h.drainSimulations();

    h.runDeps.budgetMs = 10_000;
    ticking(h, 2_000);
    const run = await startSimulation(h.deps, { name: 'Handed over', config }, h.ctx);
    let messages = 0;
    let stored = 0;
    while (h.simQueue.length > 0) {
      await h.consumeSimulation(h.simQueue.shift()!);
      stored = Math.max(stored, simKeys(h).length);
      expect((messages += 1)).toBeLessThan(plan(config).length);
    }
    expect(messages).toBeGreaterThan(1);
    expect(stored).toBeGreaterThan(0);
    expect(simKeys(h)).toEqual([]);
    expect((await getSimulation(h.deps, { runId: run.id }, h.ctx)).results).toEqual((await getSimulation(h.deps, { runId: reference.id }, h.ctx)).results);
  });

  it('computes again any replications storage lost, with the same results', async () => {
    const h = await imported();
    const config = configFor(h.model, { run: { replications: 60 } });
    const reference = await startSimulation(h.deps, { name: 'Reference', config }, h.ctx);
    await h.drainSimulations();

    h.runDeps.budgetMs = 10_000;
    ticking(h, 2_000);
    const run = await startSimulation(h.deps, { name: 'Lost', config }, h.ctx);
    await h.consumeSimulation(h.simQueue.shift()!);
    expect(simKeys(h).length).toBeGreaterThan(0);
    for (const key of simKeys(h)) h.kv.data.delete(key);
    await h.drainSimulations();
    expect((await getSimulation(h.deps, { runId: run.id }, h.ctx)).results).toEqual((await getSimulation(h.deps, { runId: reference.id }, h.ctx)).results);
  });

  it('shows progress as it goes, without moving where a retry resumes', async () => {
    const h = await imported();
    const config = configFor(h.model, { run: { replications: 60 } });
    h.runDeps.budgetMs = SIM_BUDGET;
    ticking(h, SHOW_PROGRESS_MS);
    const saved: StoredRun[] = [];
    const putRun = h.store.putRun.bind(h.store);
    vi.spyOn(h.store, 'putRun').mockImplementation(async (run) => {
      saved.push(structuredClone(run));
      return putRun(run);
    });
    const run = await startSimulation(h.deps, { name: 'A', config }, h.ctx);
    await h.consumeSimulation(h.simQueue.shift()!);
    const shown = saved.filter((r) => r.id === run.id && r.shownSteps !== undefined);
    expect(shown.length).toBeGreaterThan(2);
    for (const r of shown) expect(r).toMatchObject({ status: 'running', stepsDone: 0 });
    expect(shown.map((r) => r.shownSteps)).toEqual([...shown.map((r) => r.shownSteps!)].sort((x, y) => x - y));
    expect(await getSimulation(h.deps, { runId: run.id }, h.ctx)).toMatchObject({ status: 'completed', progress: 1 });
  });

  it('starts again from the saved point when a step fails, with the same results', async () => {
    const h = await imported();
    const config = configFor(h.model, { run: { replications: 60 } });
    const reference = await startSimulation(h.deps, { name: 'Reference', config }, h.ctx);
    await h.drainSimulations();

    h.runDeps.budgetMs = SIM_BUDGET;
    const putRun = h.store.putRun.bind(h.store);
    let failed = false;
    vi.spyOn(h.store, 'putRun').mockImplementation(async (run) => {
      if (run.status === 'completed' && !failed) {
        failed = true;
        throw new Error('storage unavailable');
      }
      return putRun(run);
    });
    const run = await startSimulation(h.deps, { name: 'Retried', config }, h.ctx);
    const message = h.simQueue.shift()!;
    expect(await h.consumeSimulation(message)).toBe('retry');
    expect(await getSimulation(h.deps, { runId: run.id }, h.ctx)).toMatchObject({ status: 'queued' });
    expect(await h.consumeSimulation(message, 1)).toBe('done');
    expect((await getSimulation(h.deps, { runId: run.id }, h.ctx)).results).toEqual((await getSimulation(h.deps, { runId: reference.id }, h.ctx)).results);
  });

  it('re-sends the next message when the one that saved progress is delivered again', async () => {
    const h = await imported();
    const config = configFor(h.model, { run: { replications: 60 } });
    h.runDeps.budgetMs = 10_000;
    ticking(h, 2_000);
    const run = await startSimulation(h.deps, { name: 'A', config }, h.ctx);
    const first = h.simQueue.shift()!;
    await h.consumeSimulation(first);
    const saved = (await h.store.getRun('10042', run.id))!;
    expect(saved.stepsDone).toBeGreaterThan(1);
    expect(saved.savedByStep).toBe(0);
    h.simQueue.length = 0;
    await h.consumeSimulation(first);
    expect(h.simQueue.map((m) => m.step)).toEqual([saved.stepsDone]);
    await h.drainSimulations();
    expect((await getSimulation(h.deps, { runId: run.id }, h.ctx)).status).toBe('completed');
  });

  it('stops when the run is cancelled while it computes, and leaves nothing behind', async () => {
    const h = await imported();
    const config = configFor(h.model, { run: { replications: 60 } });
    h.runDeps.budgetMs = SIM_BUDGET;
    ticking(h, SHOW_PROGRESS_MS);
    const run = await startSimulation(h.deps, { name: 'A', config }, h.ctx);
    const getRun = h.store.getRun.bind(h.store);
    let reads = 0;
    let cancelling = false;
    vi.spyOn(h.store, 'getRun').mockImplementation(async (projectId, runId) => {
      // The worker's second read is its first progress save: cancel just before it.
      if ((reads += 1) === 2 && !cancelling) {
        cancelling = true;
        await dispatch('cancelSimulation', h.deps, { runId }, h.ctx);
      }
      return getRun(projectId, runId);
    });
    await h.consumeSimulation(h.simQueue.shift()!);
    expect(cancelling).toBe(true);
    expect(await getSimulation(h.deps, { runId: run.id }, h.ctx)).toMatchObject({ status: 'cancelled', results: null });
    expect((await listSimulations(h.deps, {}, h.ctx))[0]).toMatchObject({ status: 'cancelled' });
    expect(simKeys(h)).toEqual([]);
    expect(h.simQueue).toEqual([]);
  });
});
