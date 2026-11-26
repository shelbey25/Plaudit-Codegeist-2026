import { describe, expect, it } from 'vitest';
import { generateProject } from '../../fixtures/syntheticJira';
import type { ImportMessage } from '../../src/services/importJob';
import { beginImport, cancelImport, deleteProjectData, getOverview } from '../../src/resolvers/handlers';
import { createHarness, smallProject } from '../support/harness';

const RANGE = { from: '2026-08-28T00:00:00.000Z', to: '2026-11-25T00:00:00.000Z' };

async function importAll(h: ReturnType<typeof createHarness>, input: object = { days: 90 }) {
  await beginImport(h.deps, input, h.ctx);
  await h.drain();
  return (await h.store.getJob('10042'))!;
}

describe('importing a project end to end', () => {
  it('imports 600 issues and reproduces the generator ground truth', async () => {
    const project = generateProject({ seed: 2026, count: 600, ...RANGE });
    const h = createHarness(project, { app: { changelogPageSize: 37, duplicateChangelogs: true } });
    const job = await importAll(h);
    const snapshot = (await h.store.getSnapshot('10042'))!;

    expect(job).toMatchObject({ status: 'completed', importedCases: 600, skippedCases: 0, expectedCases: 600, truncated: false });
    expect(snapshot.totals).toMatchObject({
      cases: project.truth.issues,
      casesCreated: project.truth.issues,
      transitions: project.truth.statusChanges,
      assignmentChanges: project.truth.assignmentChanges,
      casesReopened: project.truth.reopenedIssues,
      casesCompleted: project.truth.doneIssues,
      openAtWindowEnd: project.truth.openIssues,
    });
    // 600 issues at 100 per page, plus one step to analyze.
    expect(h.appJira.calls.filter((c) => c.op === 'searchIssues')).toHaveLength(6);
    expect(snapshot.quality.warnings.map((w) => w.code)).not.toContain('APP_VISIBILITY_GAP');
  });

  it('reconstructs every case in chronological order with unique event IDs', async () => {
    const h = createHarness(smallProject(120), { app: { changelogPageSize: 5 } });
    await importAll(h);
    const ids = new Set<string>();
    let events = 0;
    for (const bundle of await h.store.loadBundles('10042')) {
      const times = bundle.events.map((e) => e.timestamp);
      expect(times).toEqual([...times].sort());
      for (const event of bundle.events) ids.add(event.id);
      events += bundle.events.length;
    }
    expect(ids.size).toBe(events);
  });

  it('importing twice leaves the same cases, events, and observations', async () => {
    const h = createHarness(smallProject(80));
    // A fixed range, so both imports describe the same period.
    await importAll(h, RANGE);
    const [first, firstSnapshot] = [await h.store.loadBundles('10042'), (await h.store.getSnapshot('10042'))!];
    await importAll(h, RANGE);
    const [second, secondSnapshot] = [await h.store.loadBundles('10042'), (await h.store.getSnapshot('10042'))!];

    expect(second.map((b) => b.events)).toEqual(first.map((b) => b.events));
    const { importJobId: _a, generatedAt: _b, ...before } = firstSnapshot;
    const { importJobId: _c, generatedAt: _d, ...after } = secondSnapshot;
    expect(after).toEqual(before);
  });

  it('survives every message being delivered twice', async () => {
    const once = createHarness(smallProject(250));
    await importAll(once);

    const h = createHarness(smallProject(250));
    await beginImport(h.deps, { days: 90 }, h.ctx);
    let deliveries = 0;
    while (h.queue.length > 0) {
      const message = h.queue.shift()!;
      h.advance(1000);
      await h.consume(message);
      await h.consume(message);
      expect((deliveries += 1)).toBeLessThan(50);
    }
    const [expected, job] = [(await once.store.getJob('10042'))!, (await h.store.getJob('10042'))!];
    expect(job).toMatchObject({ status: 'completed', importedCases: expected.importedCases, importedEvents: expected.importedEvents });
  });

  it('ignores an old message that arrives late, and one from the future', async () => {
    const h = createHarness(smallProject(350));
    await beginImport(h.deps, { days: 90 }, h.ctx);
    const first = h.queue[0]!;
    await h.consume(h.queue.shift()!);
    await h.consume(h.queue.shift()!);
    const before = (await h.store.getJob('10042'))!;
    expect(before).toMatchObject({ lastCompletedStep: 1, importedCases: 200 });

    await h.consume(first);
    await h.consume({ ...first, step: { kind: 'page', step: 9, pageToken: null } });
    expect(await h.store.getJob('10042')).toEqual(before);
    expect(h.queue).toHaveLength(1);

    await h.drain();
    expect(await h.store.getJob('10042')).toMatchObject({ status: 'completed', importedCases: 350 });
  });

  it('recovers when the next message is lost after progress was saved', async () => {
    const h = createHarness(smallProject(250));
    await beginImport(h.deps, { days: 90 }, h.ctx);
    const first = h.queue.shift()!;
    await h.consume(first);
    h.queue.length = 0;
    await h.consume(first);
    await h.drain();
    expect(await h.store.getJob('10042')).toMatchObject({ status: 'completed', importedCases: 250 });
  });

  it('retries a page after a storage failure without double counting', async () => {
    const h = createHarness(smallProject(60));
    await beginImport(h.deps, { days: 90 }, h.ctx);
    const message = h.queue.shift()!;
    h.kv.failNextBatchSet = true;
    expect(await h.consume(message)).toMatchObject({ action: 'retry', reason: 'transient' });
    await h.consume(message, 1);
    await h.drain();
    expect(await h.store.getJob('10042')).toMatchObject({ status: 'completed', importedCases: 60 });
  });

  it('pauses on a long rate limit and shows when it will resume', async () => {
    const h = createHarness(smallProject(20));
    await beginImport(h.deps, { days: 90 }, h.ctx);
    h.appJira.failNext('searchIssues', 429, 600);
    const message = h.queue.shift()!;
    expect(await h.consume(message)).toEqual({ action: 'retry', afterSeconds: 600, reason: 'rate_limited' });
    expect((await h.store.getJob('10042'))!.waitingUntil).not.toBeNull();
    await h.consume(message, 1);
    await h.drain();
    expect(await h.store.getJob('10042')).toMatchObject({ status: 'completed', waitingUntil: null });
  });

  it('stops at once on a permission failure and explains it', async () => {
    const h = createHarness(smallProject(20));
    await beginImport(h.deps, { days: 90 }, h.ctx);
    h.appJira.failNext('bulkChangelogs', 403);
    expect(await h.consume(h.queue.shift()!)).toEqual({ action: 'done' });
    expect(await h.store.getJob('10042')).toMatchObject({ status: 'failed', error: { code: 'PROJECT_ACCESS_DENIED' } });
  });

  it('fails after the retry limit instead of retrying forever', async () => {
    const h = createHarness(smallProject(20));
    await beginImport(h.deps, { days: 90 }, h.ctx);
    const message = h.queue.shift()!;
    h.kv.failNextBatchSet = true;
    expect(await h.consume(message, 5)).toEqual({ action: 'done' });
    expect(await h.store.getJob('10042')).toMatchObject({ status: 'failed' });
  });

  it('cancels between pages', async () => {
    const h = createHarness(smallProject(250));
    await beginImport(h.deps, { days: 90 }, h.ctx);
    await h.consume(h.queue.shift()!);
    expect(await cancelImport(h.deps, {}, h.ctx)).toEqual({ requested: true });
    await h.drain();
    expect(await h.store.getJob('10042')).toMatchObject({ status: 'cancelled', importedCases: 100 });
    expect(await h.store.getSnapshot('10042')).toBeUndefined();
  });

  it('rejects a second import while one is running, and allows it once stalled', async () => {
    const h = createHarness(smallProject(20));
    await beginImport(h.deps, { days: 90 }, h.ctx);
    await expect(beginImport(h.deps, { days: 90 }, h.ctx)).rejects.toMatchObject({ code: 'IMPORT_ALREADY_RUNNING' });
    h.advance(21 * 60 * 1000);
    await expect(beginImport(h.deps, { days: 90 }, h.ctx)).resolves.toMatchObject({ status: 'queued' });
  });

  it('ignores messages left over from a replaced import', async () => {
    const h = createHarness(smallProject(20));
    await beginImport(h.deps, { days: 90 }, h.ctx);
    const stale: ImportMessage = h.queue.shift()!;
    h.advance(21 * 60 * 1000);
    await beginImport(h.deps, { days: 90 }, h.ctx);
    await h.consume(stale);
    expect((await h.store.getJob('10042'))!.importedCases).toBe(0);
  });

  it('drops cases that a later import no longer returns', async () => {
    const project = smallProject(50);
    const h = createHarness(project);
    await importAll(h);
    project.issues.splice(0, 10);
    await importAll(h);
    expect(await h.store.loadBundles('10042')).toHaveLength(40);
  });

  it('reports issues hidden from the app', async () => {
    const project = smallProject(100);
    const hidden = new Set(project.issues.slice(0, 20).map(({ issue }) => issue.id));
    const h = createHarness(project, { app: { hiddenIssueIds: hidden } });
    await importAll(h);
    expect((await h.store.getSnapshot('10042'))!.quality.warnings).toContainEqual(
      expect.objectContaining({ code: 'APP_VISIBILITY_GAP', severity: 'critical', affected: 20, total: 100 }),
    );
  });

  it('skips unusable issues, counts them, and finishes', async () => {
    const project = smallProject(30);
    project.issues[0]!.issue.fields.status = undefined;
    delete project.issues[1]!.issue.fields.resolutiondate;
    const h = createHarness(project);
    expect(await importAll(h)).toMatchObject({ status: 'completed', importedCases: 29, skippedCases: 1 });
  });

  it('stores no synthetic names, emails, summaries, or raw account IDs', async () => {
    const h = createHarness(smallProject(60));
    await importAll(h);
    expect([...h.kv.data.values()].join()).not.toMatch(/Synthetic Person|example\.invalid|must never be stored|"agent-\d|app-router/);
  });

  it('stores no comment text, worklog comments, or requester IDs, even when it reads them', async () => {
    const h = createHarness(generateProject({ seed: 5, count: 80, activity: true, ...RANGE }));
    await importAll(h, RANGE);
    const stored = [...h.kv.data.values()].join();
    expect(stored).toMatch(/"interactions":\[\{/);
    expect(stored).not.toMatch(/Synthetic (Person|Customer)|example\.invalid|never stored|"(agent|customer)-\d|app-router/);
  });

  it('deletes everything on request, but not underneath a running import', async () => {
    const h = createHarness(smallProject(30));
    await beginImport(h.deps, { days: 90 }, h.ctx);
    await expect(deleteProjectData(h.deps, {}, h.ctx)).rejects.toMatchObject({ code: 'IMPORT_ALREADY_RUNNING' });
    await h.drain();
    await deleteProjectData(h.deps, {}, h.ctx);
    expect([...h.kv.data.keys()]).toEqual([]);
    expect(await getOverview(h.deps, {}, h.ctx)).toMatchObject({ importJob: null, snapshot: null });
  });
});
