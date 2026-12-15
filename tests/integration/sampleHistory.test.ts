import { afterEach, describe, expect, it, vi } from 'vitest';
import { READINESS_HELP, readinessText } from '../../shared/readiness';
import {
  beginImport,
  getLifecycles,
  getOrganizationContext,
  getRecentTransitions,
  getSimulationSetup,
  loadSampleHistory,
  SAMPLE_GRAPH_NOTE,
  startSimulation,
} from '../../src/resolvers/handlers';
import { runAction } from '../../src/rovo/actions';
import { SAMPLE_NOTE } from '../../src/rovo/present';
import { isSampleCase, sampleCount, sampleProject, SampleJiraTransport } from '../../src/sample/sampleHistory';
import { readinessOf } from '../../src/simulation/readiness';
import type { WorkflowModel } from '../../src/simulation/model';
import { FakeGraph } from '../support/fakeGraph';
import { createHarness, smallProject } from '../support/harness';
import { configFor } from '../support/simulation';

const inProject = { context: { jira: { projectKey: 'DEMO', projectId: 10042 } } };
type Any = Record<string, any>; // Agent results are untyped JSON by design.

async function withSample(count = 40) {
  const h = createHarness(smallProject(count));
  const progress = await loadSampleHistory(h.deps, {}, h.ctx);
  await h.drain();
  return { ...h, progress, job: (await h.store.getJob('10042'))!, snapshot: (await h.store.getSnapshot('10042'))! };
}

afterEach(() => vi.restoreAllMocks());

describe('sample history', () => {
  it('runs through the real import, without asking Jira for a single issue', async () => {
    const { progress, job, snapshot, appJira, store } = await withSample();
    expect(progress.sample).toBe(true);
    expect(job).toMatchObject({ status: 'completed', source: 'sample' });
    expect(appJira.calls).toEqual([]);
    expect(snapshot.sample).toBe(true);
    expect(snapshot.totals.cases).toBe(sampleCount(job.window));
    expect(snapshot.readiness).toMatchObject({ ready: true, needed: 5 });
    expect(snapshot.readiness!.measuredVisits).toBeGreaterThan(1000);
    expect(snapshot.activity!.available).toMatchObject({ work: true, conversation: true, serviceTargets: true, requestTypes: true });
    const bundles = await store.loadBundles('10042');
    expect(bundles.every((b) => isSampleCase(b.case.caseId) && b.case.caseKey.startsWith('SAMPLE-'))).toBe(true);
  });

  it('is the same history for every import step, with IDs no Jira issue can have', () => {
    const window = { from: '2026-08-27T12:00:00.000Z', to: '2026-11-25T12:00:00.000Z' };
    expect(sampleProject('10042', window)).toEqual(sampleProject('10042', window));
    expect(sampleCount(window)).toBe(648);
    expect(isSampleCase('20001')).toBe(false);
    expect(sampleProject('10042', window).issues.every(({ issue }) => isSampleCase(issue.id))).toBe(true);
  });

  it('pages exactly like Jira, ending on the last full page', async () => {
    const window = { from: '2026-10-26T00:00:00.000Z', to: '2026-11-25T00:00:00.000Z' };
    const project = sampleProject('10042', window);
    project.issues = project.issues.slice(0, 200);
    const transport = new SampleJiraTransport(project);
    const page = async (token?: string) => (await (await transport.request({ op: 'searchIssues', body: { maxResults: 100, fields: ['status'], ...(token ? { nextPageToken: token } : {}) } })).json()) as Any;
    const first = await page();
    expect(first).toMatchObject({ isLast: false, nextPageToken: '100' });
    expect(Object.keys(first.issues[0].fields)).toEqual(['status']);
    const second = await page(first.nextPageToken);
    expect(second.isLast).toBe(true);
    expect(second.nextPageToken).toBeUndefined();
    expect(second.issues).toHaveLength(100);
  });

  it('is replaced by the next real import, and replaces it in turn', async () => {
    const h = await withSample();
    await beginImport(h.deps, { days: 90 }, h.ctx);
    await h.drain();
    const real = await h.store.loadBundles('10042');
    expect(real.length).toBe(40);
    expect(real.some((b) => isSampleCase(b.case.caseId))).toBe(false);
    expect((await h.store.getSnapshot('10042'))!.sample).toBeUndefined();

    await loadSampleHistory(h.deps, {}, h.ctx);
    await h.drain();
    expect((await h.store.loadBundles('10042')).every((b) => isSampleCase(b.case.caseId))).toBe(true);
  });

  it('shows its invented work items without asking Jira, which could never know them', async () => {
    const h = await withSample();
    const page = await getLifecycles(h.deps, {}, h.ctx);
    expect(page.items).toHaveLength(25);
    expect(page.items.every((item) => item.caseKey.startsWith('SAMPLE-'))).toBe(true);
    expect((await getRecentTransitions(h.deps, {}, h.ctx)).length).toBeGreaterThan(0);
    expect(h.userJira.calls.some((call) => call.op === 'checkPermissions')).toBe(false);
  });

  it('never looks up its work items in Teamwork Graph, or sets its invented people beside the real team', async () => {
    const h = await withSample();
    const graph = new FakeGraph({ teams: [{ id: 'team-1', displayName: 'Real team', members: ['a', 'b', 'c'] }] });
    const response = await getOrganizationContext({ ...h.deps, graph }, {}, { ...h.ctx, cloudId: '0b6c2b8e-3f0a-4d6e-9a51-2d3c4e5f6a7b' });
    expect(response.context.sampledWorkItems).toBe(0);
    // One note says why, not a second asking for an import that has happened.
    expect(response.context.notes).toEqual([SAMPLE_GRAPH_NOTE]);
    expect(response.insights.join(' ')).not.toMatch(/moved (issues|work items)|simulation assumes/);
    expect(graph.calls.every((call) => !call.query.includes('plaudit_workItemContext'))).toBe(true);
  });

  it('labels simulations run on it, and every agent answer', async () => {
    const h = await withSample();
    const setup = await getSimulationSetup(h.deps, {}, h.ctx);
    expect(setup).toMatchObject({ sample: true, readiness: { ready: true } });
    const model = (await h.store.getModel('10042'))!;
    const run = await startSimulation(h.deps, { name: 'Sample run', config: configFor(model, { run: { replications: 10 } }) }, h.ctx);
    expect(run.sampleHistory).toBe(true);
    await h.drainSimulations();
    expect((await h.store.listRuns('10042'))[0]).toMatchObject({ sampleHistory: true, importJobId: setup.importJobId });

    const summary = (await runAction('summary', h.deps, inProject)) as Any;
    expect(summary.historySource).toBe(SAMPLE_NOTE);
    expect(((await runAction('simulation', h.deps, inProject)) as Any).historySource).toBe(SAMPLE_NOTE);
    expect(((await runAction('walkthrough', h.deps, inProject)) as Any).historySource).toBe(SAMPLE_NOTE);
  });

  it('labels nothing when the history is real', async () => {
    const h = createHarness(smallProject(40));
    await beginImport(h.deps, { days: 90 }, h.ctx);
    await h.drain();
    expect(((await runAction('summary', h.deps, inProject)) as Any).historySource).toBeUndefined();
    expect((await getSimulationSetup(h.deps, {}, h.ctx)).sample).toBeUndefined();
  });
});

describe('readiness to simulate', () => {
  it('explains a project where nothing changed status, before and instead of a failed run', async () => {
    const project = smallProject(30);
    for (const issue of project.issues) issue.histories = [];
    const h = createHarness(project);
    await beginImport(h.deps, { days: 90 }, h.ctx);
    await h.drain();
    const readiness = { ready: false, measuredVisits: 0, needed: 5, statusChanges: 0, casesCreated: 30 };
    expect((await h.store.getSnapshot('10042'))!.readiness).toEqual(readiness);
    expect((await getSimulationSetup(h.deps, {}, h.ctx)).readiness).toEqual(readiness);
    expect(readinessText(readiness)).toMatch(/^No work item changed status in this period/);

    const model = (await h.store.getModel('10042'))!;
    const config = configFor(model, { technology: { targetStateId: model.states.find((s) => s.category !== 'done')!.id } });
    await expect(startSimulation(h.deps, { name: 'Too soon', config }, h.ctx)).rejects.toThrow(`${readinessText(readiness)} ${READINESS_HELP}`);
  });

  it('counts the steps that were timed when there are too few', async () => {
    const project = smallProject(30);
    // Three issues move once, out of their first status. Nothing else moves.
    project.issues.forEach((issue, i) => (issue.histories = i < 3 ? issue.histories.slice(0, 1) : []));
    const h = createHarness(project);
    await beginImport(h.deps, { days: 90 }, h.ctx);
    await h.drain();
    const readiness = (await h.store.getSnapshot('10042'))!.readiness!;
    expect(readiness).toMatchObject({ ready: false, measuredVisits: 3, statusChanges: 3 });
    expect(readinessText(readiness)).toBe(
      'Only 3 steps were timed from start to finish in this period, and simulation needs at least 5. A step is timed when a work item enters a status and later leaves it, both inside the period.',
    );
    expect(readinessText({ ...readiness, measuredVisits: 1 })).toMatch(/^Only 1 step was timed/);
    expect(readinessText({ ...readiness, ready: true, measuredVisits: 2795 })).toBe('Ready to simulate. 2,795 steps were timed from start to finish in this period.');
  });

  it('counts only steps in open statuses, which are what a simulation times', () => {
    const model = {
      fallbackQuantiles: null,
      evidence: { statusChanges: 9, casesCreated: 4 },
      states: [
        { category: 'todo', samples: 2 },
        { category: 'in_progress', samples: 1 },
        { category: 'done', samples: 7 },
      ],
    } as unknown as WorkflowModel;
    expect(readinessOf(model)).toEqual({ ready: false, measuredVisits: 3, needed: 5, statusChanges: 9, casesCreated: 4 });
  });

  it('explains status changes that could not be timed differently from no changes at all', () => {
    const none = { ready: false, measuredVisits: 0, needed: 5, statusChanges: 4, casesCreated: 10 };
    expect(readinessText(none)).toBe(
      'Work items changed status 4 times in this period, but no step could be timed from start to finish, and simulation needs at least 5. A step is timed when a work item enters an open status and later leaves it, with a history that agrees with itself.',
    );
    expect(readinessText({ ...none, statusChanges: 1 })).toMatch(/^Work items changed status 1 time in this period/);
    expect(readinessText({ ...none, statusChanges: null })).toMatch(/^Work items changed status in this period, but/);
  });

  it('logs counts at the end of an import, and nothing about the work itself', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await withSample(5);
    const lines = log.mock.calls.map(([line]) => JSON.parse(String(line)) as Any).filter((line) => line.msg === 'import finished');
    expect(lines).toHaveLength(1);
    expect(Object.keys(lines[0]!).sort()).toEqual(['cases', 'created', 'jobId', 'measuredVisits', 'msg', 'ready', 'sample', 'statusChanges']);
    expect(lines[0]).toMatchObject({ sample: true, ready: true });
  });
});
