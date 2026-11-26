import { describe, expect, it, vi } from 'vitest';
import { dispatch } from '../../src/resolvers/dispatch';
import { beginImport, getOverview, getRecentTransitions, handlers, listProjects, type HandlerName } from '../../src/resolvers/handlers';
import { createHarness, NOW, smallProject } from '../support/harness';
import { configFor, flat, oneStepModel } from '../support/simulation';

const DAY = 86_400_000;
const VALID_CONFIG = configFor(oneStepModel({ arrivalsPerDay: 1, workMinutes: 1, quantiles: flat(60) }));

describe('authorization', () => {
  const names = (Object.keys(handlers) as HandlerName[]).filter((name) => name !== 'listProjects');

  it.each(names)('%s refuses a user who cannot browse the project', async (name) => {
    const h = createHarness(smallProject(5), { user: { permissions: [] } });
    expect(await dispatch(name, h.deps, { groupId: '0123456789abcdef', runId: 'run-1', draftId: 'draft-1', name: 'x', config: VALID_CONFIG, description: 'A valid description of a technology.', kind: 'tag' }, h.ctx)).toMatchObject({ ok: false, error: { code: 'PROJECT_ACCESS_DENIED' } });
  });

  it.each(['beginImport', 'loadSampleHistory', 'cancelImport', 'deleteProjectData'] as const)('%s needs a project administrator', async (name) => {
    const h = createHarness(smallProject(5), { user: { permissions: ['BROWSE_PROJECTS'] } });
    expect(await dispatch(name, h.deps, {}, h.ctx)).toMatchObject({ ok: false, error: { code: 'PROJECT_ADMIN_REQUIRED' } });
    expect(h.queue).toHaveLength(0);
  });

  it('accepts a Jira administrator as an administrator', async () => {
    const h = createHarness(smallProject(5), { user: { permissions: ['BROWSE_PROJECTS', 'ADMINISTER'] } });
    expect(await dispatch('beginImport', h.deps, {}, h.ctx)).toMatchObject({ ok: true });
  });

  it('does not accept administration without browse access', async () => {
    const h = createHarness(smallProject(5), { user: { permissions: ['ADMINISTER'] } });
    expect(await dispatch('beginImport', h.deps, {}, h.ctx)).toMatchObject({ error: { code: 'PROJECT_ACCESS_DENIED' } });
  });

  it('checks a project named in the payload, not just the page the user is on', async () => {
    const h = createHarness(smallProject(5));
    expect(await dispatch('getSnapshot', h.deps, { projectId: '999' }, h.ctx)).toMatchObject({ error: { code: 'PROJECT_ACCESS_DENIED' } });
  });

  it('reports a Jira outage as an outage, not as denied access', async () => {
    const h = createHarness(smallProject(5));
    for (let i = 0; i < 3; i += 1) h.userJira.failNext('myPermissions', 503);
    expect(await dispatch('getOverview', h.deps, {}, h.ctx)).toMatchObject({ error: { code: 'JIRA_UNAVAILABLE' } });
  });

  it('makes access checks as the user, never as the app', async () => {
    const h = createHarness(smallProject(5));
    await getOverview(h.deps, {}, h.ctx);
    expect(h.userJira.calls.some((c) => c.op === 'myPermissions')).toBe(true);
    expect(h.appJira.calls).toHaveLength(0);
  });

  it('refuses to import a project the app itself cannot browse', async () => {
    const h = createHarness(smallProject(5), { app: { permissions: [] } });
    expect(await dispatch('beginImport', h.deps, {}, h.ctx)).toMatchObject({ error: { code: 'APP_LACKS_PROJECT_ACCESS' } });
  });

  it('hides individual issues the user cannot see', async () => {
    const project = smallProject(40);
    const hidden = new Set(project.issues.slice(0, 15).map(({ issue }) => issue.id));
    const hiddenKeys = project.issues.slice(0, 15).map(({ issue }) => issue.key);
    const h = createHarness(project, { user: { hiddenIssueIds: hidden } });
    await beginImport(h.deps, { days: 90 }, h.ctx);
    await h.drain();
    const rows = await getRecentTransitions(h.deps, { limit: 100 }, h.ctx);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter((row) => hiddenKeys.includes(row.caseKey))).toEqual([]);
  });

  it('lists the newest transitions first, without scanning stored cases', async () => {
    const h = createHarness(smallProject(60));
    await beginImport(h.deps, { days: 90 }, h.ctx);
    await h.drain();
    const queriesBefore = h.kv.queries;
    const rows = await getRecentTransitions(h.deps, { limit: 10 }, h.ctx);
    expect(h.kv.queries).toBe(queriesBefore);

    const all = (await h.store.loadBundles('10042')).flatMap((b) => b.events).filter((e) => e.eventType === 'state.changed').map((e) => e.timestamp);
    expect(rows.map((row) => row.timestamp)).toEqual(all.sort().reverse().slice(0, 10));
    expect(rows[0]).not.toHaveProperty('caseId');
  });

  it('stores the list within the value size limit at full length', async () => {
    const h = createHarness(smallProject(600));
    await beginImport(h.deps, { days: 90 }, h.ctx);
    await h.drain();
    expect(await h.store.getRecent('10042')).toHaveLength(400);
  });

  it('lists projects as the user', async () => {
    const h = createHarness(smallProject(5));
    expect(await listProjects(h.deps, {}, h.ctx)).toHaveLength(1);
    expect(h.appJira.calls).toHaveLength(0);
  });
});

describe('input validation', () => {
  it.each([
    [{ days: 0 }], [{ days: 731 }], [{ days: 1.5 }], [{ days: '90' }],
    [{ from: '2026-01-01T00:00:00Z' }],
    [{ days: 30, from: '2026-01-01T00:00:00Z', to: '2026-02-01T00:00:00Z' }],
    [{ from: '2026-02-01T00:00:00Z', to: '2026-01-01T00:00:00Z' }],
    [{ from: '2027-02-01T00:00:00Z', to: '2027-03-01T00:00:00Z' }],
    [{ from: '2020-01-01T00:00:00Z', to: '2026-01-01T00:00:00Z' }],
    [{ from: 'last week', to: 'today' }],
    [{ projectId: '1 OR project = 2' }], [{ projectId: 'ABC' }], ['text'], [[]],
  ])('rejects %j', async (payload) => {
    const h = createHarness(smallProject(5));
    expect(await dispatch('beginImport', h.deps, payload, h.ctx)).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    expect(h.queue).toHaveLength(0);
  });

  it('defaults to 90 days', async () => {
    const h = createHarness(smallProject(5));
    const job = await beginImport(h.deps, {}, h.ctx);
    expect(job.window).toEqual({ from: new Date(NOW - 90 * DAY).toISOString(), to: new Date(NOW).toISOString() });
  });

  it('ends a range at the present', async () => {
    const h = createHarness(smallProject(5));
    const job = await beginImport(h.deps, { from: '2026-11-01T00:00:00Z', to: '2026-12-31T00:00:00Z' }, h.ctx);
    expect(job.window.to).toBe(new Date(NOW).toISOString());
  });

  it('asks for a project when there is no page context', async () => {
    const h = createHarness(smallProject(5));
    expect(await dispatch('getOverview', h.deps, {}, { contextProjectId: null })).toMatchObject({ error: { code: 'INVALID_INPUT' } });
  });
});

describe('errors', () => {
  it('lets Forge see a needs-authentication error, so it can ask for consent', async () => {
    const h = createHarness(smallProject(5));
    const error = Object.assign(new Error('Authentication Required'), { name: 'NEEDS_AUTHENTICATION_ERR' });
    vi.spyOn(h.userJira, 'request').mockRejectedValue(error);
    await expect(dispatch('getOverview', h.deps, {}, h.ctx)).rejects.toBe(error);
  });

  it('hides internal details from the browser', async () => {
    const h = createHarness(smallProject(5));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(h.store, 'getJob').mockRejectedValue(new Error('secret internals'));
    const result = await dispatch('getOverview', h.deps, {}, h.ctx);
    expect(result).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
    expect(JSON.stringify(result)).not.toContain('secret internals');
  });

  it('marks the job failed if the first message cannot be queued', async () => {
    const h = createHarness(smallProject(5));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.deps.enqueue = async () => {
      throw new Error('queue down');
    };
    expect(await dispatch('beginImport', h.deps, {}, h.ctx)).toMatchObject({ ok: false });
    expect(await h.store.getJob('10042')).toMatchObject({ status: 'failed' });
  });
});
