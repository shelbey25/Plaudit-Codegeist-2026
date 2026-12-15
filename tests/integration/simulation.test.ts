import { describe, expect, it, vi } from 'vitest';
import { generateProject } from '../../fixtures/syntheticJira';
import { dispatch } from '../../src/resolvers/dispatch';
import { beginImport, deleteDraft, getSimulation, getSimulationSetup, listDrafts, listSimulations, startSimulation } from '../../src/resolvers/handlers';
import { runAction } from '../../src/rovo/actions';
import { buildModel } from '../../src/simulation/model';
import { MAX_RUNS, plan } from '../../src/simulation/runService';
import { KV_VALUE_LIMIT_BYTES } from '../../src/storage/kvPort';
import { buildHoldout, MIN_HOLDOUT_DAYS, MIN_TRAINING_DAYS } from '../../src/simulation/holdout';
import { SENSITIVITY_KEYS } from '../../src/simulation/sensitivity';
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
    const partway = await getSimulation(h.deps, { runId: started.id }, h.ctx);
    expect(partway.status).toBe('running');
    expect(partway.progress).toBeCloseTo(1 / plan(config).length, 10);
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
    await h.consumeSimulation({ projectId: '10042', runId: run.id, step: 3 });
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
    // The batch it had just computed is not left behind, and nothing more is queued for it.
    expect([...h.kv.data.keys()].filter((key) => key.startsWith('simrep:'))).toEqual([]);
    expect(h.simQueue).toEqual([]);
  });

  it('keeps raw replications out of the run, which every poll and view reads, and clears them once finished', async () => {
    const h = await imported(200);
    const config = configFor(h.model, { run: { replications: 60 } });
    const run = await startSimulation(h.deps, { name: 'A', config }, h.ctx);
    const record = () => h.kv.data.get(`sim:10042:${run.id}`)!;
    const batches = () => [...h.kv.data.keys()].filter((key) => key.startsWith(`simrep:10042:${run.id}:`)).sort();
    for (let step = 0; h.simQueue.length > 0; step += 1) {
      await h.consumeSimulation(h.simQueue.shift()!);
      if (step < 3) expect(batches()).toEqual([0, 20, 40].slice(0, step + 1).map((from) => `simrep:10042:${run.id}:${from}`).sort());
      if (h.simQueue.length > 0) expect(Buffer.byteLength(record())).toBeLessThan(16 * 1024);
    }
    expect(batches()).toEqual([]);
    const stored = JSON.parse(record());
    expect(stored).toMatchObject({ status: 'completed' });
    for (const working of ['baseline', 'technology', 'sensitivity', 'holdout']) expect(stored).not.toHaveProperty(working);
    expect((await getSimulation(h.deps, { runId: run.id }, h.ctx)).results!.sensitivity!.parameters).toHaveLength(SENSITIVITY_KEYS.length);
  });

  it('runs the most replications allowed, more than one stored value could hold', async () => {
    const h = await imported(200);
    const config = configFor(h.model, { run: { replications: 200 } });
    const run = await startSimulation(h.deps, { name: 'A', config }, h.ctx);
    let raw = 0;
    while (h.simQueue.length > 0) {
      await h.consumeSimulation(h.simQueue.shift()!);
      raw = Math.max(raw, [...h.kv.data.entries()].filter(([key]) => key.startsWith('simrep:')).reduce((sum, [, value]) => sum + Buffer.byteLength(value), 0));
    }
    expect(raw).toBeGreaterThan(KV_VALUE_LIMIT_BYTES);
    expect((await getSimulation(h.deps, { runId: run.id }, h.ctx)).status).toBe('completed');
  });

  it('finishes a run started before replications moved out, with the same results', async () => {
    const h = await imported(100);
    const config = configFor(h.model, { run: { replications: 40 } });
    const current = await startSimulation(h.deps, { name: 'New', config }, h.ctx);
    await h.drainSimulations();
    const older = await startSimulation(h.deps, { name: 'Old', config }, h.ctx);
    await h.store.putRun({ ...(await h.store.getRun('10042', older.id))!, baseline: [], technology: [] });
    await h.drainSimulations();
    const [a, b] = [await getSimulation(h.deps, { runId: current.id }, h.ctx), await getSimulation(h.deps, { runId: older.id }, h.ctx)];
    expect(b.status).toBe('completed');
    expect(b.results).toEqual(a.results);
    expect([...h.kv.data.keys()].filter((key) => key.startsWith('simrep:'))).toEqual([]);
  });

  it('clears raw replications when a run is cancelled or deleted partway', async () => {
    const h = await imported(100);
    const config = configFor(h.model, { run: { replications: 60 } });
    const raw = () => [...h.kv.data.keys()].filter((key) => key.startsWith('simrep:'));
    const cancelled = await startSimulation(h.deps, { name: 'A', config }, h.ctx);
    await h.consumeSimulation(h.simQueue.shift()!);
    await h.consumeSimulation(h.simQueue.shift()!);
    expect(raw()).toHaveLength(2);
    await dispatch('cancelSimulation', h.deps, { runId: cancelled.id }, h.ctx);
    expect(raw()).toEqual([]);
    h.simQueue.length = 0;
    const deleted = await startSimulation(h.deps, { name: 'B', config }, h.ctx);
    await h.consumeSimulation(h.simQueue.shift()!);
    expect(raw()).toHaveLength(1);
    await dispatch('deleteSimulation', h.deps, { runId: deleted.id }, h.ctx);
    expect(raw()).toEqual([]);
  });

  it('cancels between batches, and a deleted run stays deleted', async () => {
    const h = await imported(200);
    const config = configFor(h.model, { run: { replications: 60 } });
    const run = await startSimulation(h.deps, { name: 'A', config }, h.ctx);
    await h.consumeSimulation(h.simQueue.shift()!);
    expect(await dispatch('cancelSimulation', h.deps, { runId: run.id }, h.ctx)).toMatchObject({ ok: true, data: { cancelled: true } });
    await h.drainSimulations();
    const cancelled = await getSimulation(h.deps, { runId: run.id }, h.ctx);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.progress).toBeCloseTo(1 / plan(config).length, 10);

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

  it('refuses to queue a simulation reviewed on an import that has since been replaced', async () => {
    const h = await imported(50);
    const input = { name: 'Outdated', config: configFor(h.model), importJobId: 'another-import' };
    expect(await dispatch('startSimulation', h.deps, input, h.ctx)).toMatchObject({
      error: { code: 'INVALID_INPUT', message: expect.stringContaining('history changed') },
    });
    expect(h.simQueue).toHaveLength(0);
    expect(await listSimulations(h.deps, {}, h.ctx)).toEqual([]);
    await startSimulation(h.deps, { ...input, importJobId: h.model.importJobId }, h.ctx);
    expect(h.simQueue).toHaveLength(1);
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

describe('held-out validation', () => {
  it('builds the training model only from events before the split', async () => {
    const h = await imported(300);
    const holdout = h.model.holdout!;
    expect(holdout).toBeTruthy();
    // Changing anything after the split must not change the training model.
    const bundles = await h.store.loadBundles('10042');
    const split = Date.parse(holdout.split);
    const altered = bundles.map((b) => ({ ...b, events: b.events.filter((e) => Date.parse(e.timestamp) <= split || e.eventType === 'case.created') }));
    const again = buildHoldout(altered, { ...(await h.store.getJob('10042'))! }).data!;
    expect(again.trainingModel).toEqual(holdout.trainingModel);
  });

  it('keeps only cases created after the split as the period to predict', async () => {
    const h = await imported(300);
    const holdout = h.model.holdout!;
    expect(holdout.cases.every(([created, done]) => created >= 0 && (done === null || done >= created))).toBe(true);
    expect(holdout.trainingDays + holdout.holdoutDays).toBeGreaterThanOrEqual(88);
    // The last third of the 89-day window is held out.
    expect([holdout.trainingDays, holdout.holdoutDays]).toEqual([59, 30]);
    expect(Date.parse(holdout.split)).toBe(Date.parse(RANGE.from) + ((Date.parse(RANGE.to) - Date.parse(RANGE.from)) * 2) / 3);
  });

  it('is unavailable, with a reason, for short histories', async () => {
    const h = createHarness(generateProject({ seed: 2, count: 100, from: '2026-11-01T00:00:00.000Z', to: '2026-11-25T00:00:00.000Z' }));
    await beginImport(h.deps, { days: MIN_TRAINING_DAYS + MIN_HOLDOUT_DAYS - 10 }, h.ctx);
    await h.drain();
    const model = (await h.store.getModel('10042'))!;
    expect(model.holdout).toBeNull();
    expect(model.holdoutUnavailable).toMatch(/at least 42 days/);
  });

  it('a finished run predicts the later period, and says how well', async () => {
    const h = await imported(600);
    const run = await startSimulation(h.deps, { name: 'A', config: configFor(h.model, { run: { replications: 20 } }) }, h.ctx);
    await h.drainSimulations();
    const v = (await getSimulation(h.deps, { runId: run.id }, h.ctx)).results!.validation;
    expect(v.holdout!.measures.map((m) => m.label)).toEqual(['Median resolution time', 'Resolved per day', 'Open at the end', 'Resolved within target']);
    expect(Math.abs(v.holdout!.measures[0]!.error!)).toBeLessThan(0.35);
    expect(Math.abs(v.holdout!.measures[1]!.error!)).toBeLessThan(0.25);
    expect(v.holdout!.limitations.join(' ')).toMatch(/never saw/);
  });
});

describe('sensitivity in a finished run', () => {
  it('covers every input, and break-even for accuracy matches the points around it', async () => {
    const h = await imported(300);
    const config = configFor(h.model, { run: { replications: 20 }, operations: { savingsRealization: 1, hourlyCost: 80 }, technology: { implementationCost: 2000, monthlyCost: 100 } });
    const run = await startSimulation(h.deps, { name: 'A', config }, h.ctx);
    await h.drainSimulations();
    const s = (await getSimulation(h.deps, { runId: run.id }, h.ctx)).results!.sensitivity!;
    expect(s.parameters.map((p) => p.key)).toEqual(SENSITIVITY_KEYS);
    const accuracy = s.parameters.find((p) => p.key === 'successRate')!;
    const nets = accuracy.points.map((p) => p.annualNetBenefit);
    expect(nets.at(-1)!).toBeGreaterThan(nets[0]!);
    if (accuracy.breakEven) {
      const below = accuracy.points.filter((p) => p.value < accuracy.breakEven!.value).at(-1)!;
      const above = accuracy.points.find((p) => p.value > accuracy.breakEven!.value)!;
      expect(below.annualNetBenefit).toBeLessThan(0);
      expect(above.annualNetBenefit).toBeGreaterThan(0);
      expect(accuracy.summary).toMatch(/above \d+%/);
    }
    const current = accuracy.points.find((p) => p.value === config.technology.successRate)!;
    const main = (await getSimulation(h.deps, { runId: run.id }, h.ctx)).results!.financial.annualNetBenefit.mean;
    expect(current.annualNetBenefit).toBeCloseTo(main, 6);
  });
});

describe('drafts from the agent', () => {
  const inProject = { context: { jira: { projectKey: 'DEMO', projectId: 10042 } } };

  it('keeps AI estimates labelled through to the run, unless the person changed them', async () => {
    const h = await imported(200);
    const activity = h.model.states.find((s) => s.category !== 'done' && s.exitChance > 0)!;
    await runAction('draft', h.deps, { ...inProject, name: 'Bot', targetActivity: activity.name, handlesPercent: 50, correctPercent: 70, otherEstimates: 'waitingRemovedPercent=40' } as never);
    const [draft] = await listDrafts(h.deps, {}, h.ctx);
    expect(draft!.aiFields.sort()).toEqual(['adoptionRate', 'successRate', 'targetStateId', 'waitingReduction']);

    // The person keeps two estimates and replaces one with their own figure.
    const config = configFor(h.model, { technology: { ...draft!.technology, successRate: 0.85 }, run: { replications: 10, days: 14 } });
    const run = await startSimulation(h.deps, { name: 'From draft', config, draftId: draft!.id }, h.ctx);
    expect(run.aiEstimatedFields.sort()).toEqual(['adoptionRate', 'targetStateId', 'waitingReduction']);
    await h.drainSimulations();
    const done = await getSimulation(h.deps, { runId: run.id }, h.ctx);
    expect(done.status).toBe('completed');
    // The draft now lives on as the run.
    expect(await listDrafts(h.deps, {}, h.ctx)).toEqual([]);
    // Running it again keeps the labels on estimates that are still unchanged.
    const again = await startSimulation(h.deps, { name: 'Again', config: { ...config, technology: { ...config.technology, adoptionRate: 0.4 } }, fromRunId: run.id }, h.ctx);
    expect(again.aiEstimatedFields.sort()).toEqual(['targetStateId', 'waitingReduction']);
    const assumption = (label: RegExp) => done.results!.assumptions.find((a) => label.test(a.label))!;
    expect(assumption(/^Technology$/).source).toBe('ai_estimate');
    expect(assumption(/handles/i).source).toBe('ai_estimate');
    expect(assumption(/^Technology costs$/).source).toBe('assumed');
    expect(assumption(/^Time it removes/).source).toBe('ai_estimate');
  });

  it('runs without labels when no draft is named, and ignores a draft that does not exist', async () => {
    const h = await imported(100);
    const config = configFor(h.model, { run: { replications: 10, days: 7 } });
    expect((await startSimulation(h.deps, { name: 'Plain', config }, h.ctx)).aiEstimatedFields).toEqual([]);
    expect((await startSimulation(h.deps, { name: 'Gone', config, draftId: 'missing' }, h.ctx)).aiEstimatedFields).toEqual([]);
  });

  it('deletes a draft, and says when there was nothing to delete', async () => {
    const h = await imported(100);
    await runAction('draft', h.deps, { ...inProject, name: 'Bot' } as never);
    const [draft] = await listDrafts(h.deps, {}, h.ctx);
    expect(await deleteDraft(h.deps, { draftId: draft!.id }, h.ctx)).toEqual({ deleted: true });
    expect(await deleteDraft(h.deps, { draftId: draft!.id }, h.ctx)).toEqual({ deleted: false });
    expect(await listDrafts(h.deps, {}, h.ctx)).toEqual([]);
  });
});
