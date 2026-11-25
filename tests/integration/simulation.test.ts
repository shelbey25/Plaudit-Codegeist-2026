import { describe, expect, it, vi } from 'vitest';
import { generateProject } from '../../fixtures/syntheticJira';
import { dispatch } from '../../src/resolvers/dispatch';
import { beginImport, getSimulation, getSimulationSetup, listSimulations, startSimulation } from '../../src/resolvers/handlers';
import { buildModel } from '../../src/simulation/model';
import { BATCH, MAX_RUNS } from '../../src/simulation/runService';
import { selectObserved } from '../../src/services/observations';
import { createHarness } from '../support/harness';
import { configFor } from '../support/simulation';

const RANGE = { from: '2026-08-28T00:00:00.000Z', to: '2026-11-25T00:00:00.000Z' };

async function imported(count = 400) {
  const project = generateProject({ seed: 11, count, ...RANGE });
  const h = createHarness(project);
  await beginImport(h.deps, RANGE, h.ctx);
  await h.drain();
  const model = (await h.store.getModel('10042'))!;
  return { ...h, project, model };
}

describe('workflow model', () => {
  it('has normalized routes, entries, and weekday weights', async () => {
    const { model } = await imported();
    for (const state of model.states) {
      if (state.next.length > 0) expect(state.next.reduce((s, n) => s + n.p, 0)).toBeCloseTo(1, 12);
    }
    expect(model.entry.reduce((s, e) => s + e.p, 0)).toBeCloseTo(1, 12);
    expect(model.weekdayWeights.reduce((s, w) => s + w, 0)).toBeCloseTo(7, 12);
  });

  it('keeps time-per-visit quantiles in order', async () => {
    const { model } = await imported();
    for (const state of model.states) {
      if (state.quantiles) expect(state.quantiles).toEqual([...state.quantiles].sort((a, b) => a - b));
    }
  });

  it('matches the arrival rate observed', async () => {
    const { model, project } = await imported();
    expect(model.arrivalsPerDay * 89).toBeCloseTo(project.truth.issues, 0);
  });

  it('treats done as the end unless cases were seen reopening', async () => {
    const { model } = await imported();
    const resolved = model.states.find((s) => s.name === 'Resolved')!;
    expect(resolved.exitChance).toBeGreaterThan(0);
    expect(resolved.exitChance).toBeLessThan(0.2);
    expect(model.states[model.doneState!]!.name).toBe('Resolved');
  });

  it('labels hands-on time as assumed without time tracking, and measured with it', async () => {
    const { model } = await imported(100);
    expect(model.defaults.workSource).toBe('assumed');
    const tracked = generateProject({ seed: 3, count: 100, ...RANGE });
    for (const { issue } of tracked.issues) issue.fields.timespent = 3600;
    const h = createHarness(tracked);
    await beginImport(h.deps, RANGE, h.ctx);
    await h.drain();
    const measured = (await h.store.getModel('10042'))!;
    expect(measured.defaults.workSource).toBe('measured');
    expect(measured.defaults.workMinutes[measured.states.find((s) => s.name === 'In progress')!.id]).toBeGreaterThan(0);
  });

  it('sizes the default team so the observed workload fits', async () => {
    const { model } = await imported(5000);
    const util = model.workMinutesPerDay / (1440 * model.defaults.peopleAvailable);
    expect(util).toBeLessThanOrEqual(0.85);
    expect(model.defaults.peopleAvailable).toBeGreaterThan(Math.round(model.observed.humanActors * (6 / 24) * (5 / 7)));
  }, 30_000);

  it('reproduces history for a large, busy project too', async () => {
    const h = await imported(3000);
    await startSimulation(h.deps, { name: 'Big', config: configFor(h.model, { run: { replications: 20 } }) }, h.ctx);
    await h.drainSimulations();
    const [summary] = await listSimulations(h.deps, {}, h.ctx);
    const v = (await getSimulation(h.deps, { runId: summary!.id }, h.ctx)).results!.validation;
    expect(Math.abs(v.medianError!)).toBeLessThan(0.35);
    expect(Math.abs(v.throughputError!)).toBeLessThan(0.15);
  }, 30_000);

  it('warns when history is too thin', () => {
    const model = buildModel(selectObserved([], { window: RANGE } as never), { id: 'j', projectId: '1', window: RANGE } as never);
    expect(model.warnings.join(' ')).toMatch(/Too few completed status visits/);
    expect(model.fallbackQuantiles).toBeNull();
  });
});

describe('simulating an imported project', () => {
  it('reproduces observed history closely enough to trust', async () => {
    const h = await imported(600);
    const config = configFor(h.model, { run: { replications: 40, days: 30 } });
    await startSimulation(h.deps, { name: 'Check', config }, h.ctx);
    await h.drainSimulations();
    const [summary] = await listSimulations(h.deps, {}, h.ctx);
    const run = await getSimulation(h.deps, { runId: summary!.id }, h.ctx);
    const v = run.results!.validation;
    expect(Math.abs(v.medianError!)).toBeLessThan(0.35);
    expect(Math.abs(v.throughputError!)).toBeLessThan(0.15);
  });

  it('runs in batches, reports progress, and finishes with results', async () => {
    const h = await imported(200);
    const config = configFor(h.model, { run: { replications: 50 } });
    const started = await startSimulation(h.deps, { name: 'Triage agent', config }, h.ctx);
    expect(started).toMatchObject({ status: 'queued', progress: 0 });
    await h.consumeSimulation(h.simQueue.shift()!);
    expect(await getSimulation(h.deps, { runId: started.id }, h.ctx)).toMatchObject({ status: 'running', progress: BATCH / 50 });
    await h.drainSimulations();
    const done = await getSimulation(h.deps, { runId: started.id }, h.ctx);
    expect(done).toMatchObject({ status: 'completed', progress: 1, headline: expect.stringContaining('Median resolution') });
    expect(done.results!.recommendation.reasons.length).toBeGreaterThan(2);
  });

  it('gives identical results when run again with the same inputs', async () => {
    const h = await imported(200);
    const config = configFor(h.model, { run: { replications: 20 } });
    const a = await startSimulation(h.deps, { name: 'A', config }, h.ctx);
    const b = await startSimulation(h.deps, { name: 'B', config }, h.ctx);
    await h.drainSimulations();
    const [ra, rb] = await Promise.all([getSimulation(h.deps, { runId: a.id }, h.ctx), getSimulation(h.deps, { runId: b.id }, h.ctx)]);
    expect(rb.results).toEqual(ra.results);
  });

  it('can still be reproduced after the next import', async () => {
    const h = await imported(200);
    const started = await startSimulation(h.deps, { name: 'A', config: configFor(h.model, { run: { replications: 10 } }) }, h.ctx);
    await beginImport(h.deps, { days: 30 }, h.ctx);
    await h.drain();
    await h.drainSimulations();
    expect((await h.store.getRunModel('10042', started.id))!.importJobId).toBe(h.model.importJobId);
  });

  it('survives every message being delivered twice, and a lost message', async () => {
    const h = await imported(200);
    const config = configFor(h.model, { run: { replications: 60 } });
    const once = await startSimulation(h.deps, { name: 'Once', config }, h.ctx);
    await h.drainSimulations();
    const twice = await startSimulation(h.deps, { name: 'Twice', config }, h.ctx);
    while (h.simQueue.length > 0) {
      const message = h.simQueue.shift()!;
      await h.consumeSimulation(message);
      h.simQueue.length = 0;
      await h.consumeSimulation(message);
    }
    const [a, b] = [await getSimulation(h.deps, { runId: once.id }, h.ctx), await getSimulation(h.deps, { runId: twice.id }, h.ctx)];
    expect(b.status).toBe('completed');
    expect(b.results).toEqual(a.results);
  });

  it('ignores a batch that arrives before its turn', async () => {
    const h = await imported(100);
    const run = await startSimulation(h.deps, { name: 'A', config: configFor(h.model, { run: { replications: 60 } }) }, h.ctx);
    await h.consumeSimulation({ projectId: '10042', runId: run.id, from: 40 });
    expect(await getSimulation(h.deps, { runId: run.id }, h.ctx)).toMatchObject({ status: 'queued', progress: 0 });
  });

  it('a run deleted while a batch is computing does not come back', async () => {
    const h = await imported(100);
    const run = await startSimulation(h.deps, { name: 'A', config: configFor(h.model, { run: { replications: 40 } }) }, h.ctx);
    const original = h.store.getRunModel.bind(h.store);
    vi.spyOn(h.store, 'getRunModel').mockImplementation(async (projectId, runId) => {
      const model = await original(projectId, runId);
      await dispatch('deleteSimulation', h.deps, { runId }, h.ctx);
      return model;
    });
    await h.consumeSimulation(h.simQueue.shift()!);
    expect(await h.store.getRun('10042', run.id)).toBeUndefined();
    expect(await listSimulations(h.deps, {}, h.ctx)).toEqual([]);
  });

  it('cancels between batches, and a deleted run stays deleted', async () => {
    const h = await imported(200);
    const config = configFor(h.model, { run: { replications: 60 } });
    const run = await startSimulation(h.deps, { name: 'A', config }, h.ctx);
    await h.consumeSimulation(h.simQueue.shift()!);
    expect(await dispatch('cancelSimulation', h.deps, { runId: run.id }, h.ctx)).toMatchObject({ ok: true, data: { cancelled: true } });
    await h.drainSimulations();
    expect(await getSimulation(h.deps, { runId: run.id }, h.ctx)).toMatchObject({ status: 'cancelled', progress: BATCH / 60 });

    const second = await startSimulation(h.deps, { name: 'B', config }, h.ctx);
    await dispatch('deleteSimulation', h.deps, { runId: second.id }, h.ctx);
    await h.drainSimulations();
    expect(await dispatch('getSimulation', h.deps, { runId: second.id }, h.ctx)).toMatchObject({ error: { code: 'NOT_FOUND' } });
    expect((await listSimulations(h.deps, {}, h.ctx)).map((r) => r.name)).toEqual(['A']);
  });

  it('marks a run failed rather than retrying forever', async () => {
    const h = await imported(100);
    const run = await startSimulation(h.deps, { name: 'A', config: configFor(h.model, { run: { replications: 10 } }) }, h.ctx);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(h.store, 'getRunModel').mockRejectedValue(new Error('storage down'));
    await h.consumeSimulation(h.simQueue.shift()!, 3);
    expect(await getSimulation(h.deps, { runId: run.id }, h.ctx)).toMatchObject({ status: 'failed', error: expect.any(String) });
  });

  it('offers defaults, each labelled as measured or assumed', async () => {
    const h = await imported(200);
    const setup = await getSimulationSetup(h.deps, {}, h.ctx);
    expect(setup.sources).toEqual({ peopleAvailable: 'assumed', workMinutes: 'assumed', arrivals: 'measured' });
    expect(setup.defaults.technology.targetStateId).not.toBeNull();
    expect(setup.states.find((s) => s.id === setup.defaults.technology.targetStateId)!.category).not.toBe('done');
    expect(setup.defaults.operations.savingsRealization).toBe(0);
  });

  it.each([
    ['an unknown activity', { targetStateId: 'nope' }, 'INVALID_INPUT'],
    ['a done activity', { targetStateId: '5' }, 'INVALID_INPUT'],
  ])('refuses to target %s', async (_name, technology, code) => {
    const h = await imported(100);
    const config = configFor(h.model, { technology });
    expect(await dispatch('startSimulation', h.deps, { name: 'x', config }, h.ctx)).toMatchObject({ error: { code } });
  });

  it('asks for a new import when the last one predates simulation', async () => {
    const h = await imported(50);
    await h.kv.delete('model:10042');
    expect(await dispatch('getSimulationSetup', h.deps, {}, h.ctx)).toMatchObject({ error: { code: 'NOT_FOUND', message: expect.stringContaining('Import history again') } });
  });

  it(`keeps at most ${MAX_RUNS} simulations`, async () => {
    const h = await imported(50);
    const config = configFor(h.model, { run: { replications: 10 } });
    for (let i = 0; i < MAX_RUNS; i += 1) await startSimulation(h.deps, { name: `R${i}`, config }, h.ctx);
    expect(await dispatch('startSimulation', h.deps, { name: 'one more', config }, h.ctx)).toMatchObject({ error: { code: 'INVALID_INPUT' } });
  });

  it('only a project administrator can delete a simulation', async () => {
    const h = await imported(50);
    const run = await startSimulation(h.deps, { name: 'A', config: configFor(h.model, { run: { replications: 10 } }) }, h.ctx);
    const viewer = createHarness(h.project, { user: { permissions: ['BROWSE_PROJECTS'] } });
    expect(await dispatch('deleteSimulation', { ...h.deps, userClient: viewer.deps.userClient }, { runId: run.id }, h.ctx)).toMatchObject({ error: { code: 'PROJECT_ADMIN_REQUIRED' } });
  });

  it('deleting project data removes simulations and the model', async () => {
    const h = await imported(50);
    await startSimulation(h.deps, { name: 'A', config: configFor(h.model, { run: { replications: 10 } }) }, h.ctx);
    await h.drainSimulations();
    await dispatch('deleteProjectData', h.deps, {}, h.ctx);
    expect([...h.kv.data.keys()]).toEqual([]);
  });
});
