import { describe, expect, it, vi } from 'vitest';
import { canonicalizeEvents, type CaseBundle, type StateRef, type WorkflowEvent } from '../../shared/schemas/workflow';
import { jiraIssueSchema } from '../../src/integrations/jira/schemas';
import { dispatch } from '../../src/resolvers/dispatch';
import { beginImport, getGroup, getLifecycles, getOverview, LIFECYCLE_PAGE } from '../../src/resolvers/handlers';
import { runAction } from '../../src/rovo/actions';
import { buildGroups, groupIdOf, MAX_TAGS } from '../../src/services/groups';
import type { ImportJob } from '../../src/services/importJob';
import { toLifecycle } from '../../src/services/lifecycle';
import { selectObserved } from '../../src/services/observations';
import { createHarness, smallProject } from '../support/harness';
import type { FakeJiraOptions } from '../support/fakeJira';

type Any = Record<string, any>;
const OPEN: StateRef = { id: '1', name: 'Open', category: 'todo' };
const WORK: StateRef = { id: '3', name: 'In progress', category: 'in_progress' };
const DONE: StateRef = { id: '5', name: 'Resolved', category: 'done' };
const at = (day: number, hour = 0) => new Date(Date.UTC(2026, 9, day, hour)).toISOString();
const UNTIL = Date.parse(at(31));
const HOUR = 3600;

function makeCase(id: string, created: string, steps: [string, StateRef, StateRef?][], tags: string[] = [], type = 'Request'): CaseBundle {
  const base = { schemaVersion: 1 as const, installationId: 'i', projectId: '1', caseId: id, sourceSystem: 'test', metadata: {} };
  const events: WorkflowEvent[] = [{ ...base, id: `${id}:c`, eventType: 'case.created', activity: 'Open', timestamp: created, sequence: 0, actorId: null, actorType: 'unknown', previousState: null, newState: OPEN }];
  let state = OPEN;
  steps.forEach(([timestamp, to, claimed], i) => {
    events.push({ ...base, id: `${id}:${i}`, eventType: 'state.changed', activity: to.name, timestamp, sequence: i + 1, actorId: null, actorType: 'human', previousState: claimed ?? state, newState: to });
    state = to;
  });
  return {
    case: {
      schemaVersion: 1, installationId: 'i', projectId: '1', caseId: id, caseKey: `T-${id}`, caseType: { id: type, name: type }, priority: null, tags,
      createdAt: created, updatedAt: null, resolvedAt: null, currentState: state, assigneeId: null, recordedEffortSeconds: null, qualityFlags: [],
      sourceSystem: 'test', syncedAt: at(31), importJobId: 'job',
    },
    events: canonicalizeEvents(events),
  };
}
const job = { id: 'job', projectId: '1', projectKey: 'T', projectName: 'Test', window: { from: at(1), to: at(31) }, expectedCases: null, importedCases: 0, skippedCases: 0, droppedChanges: 0, truncated: false } as unknown as ImportJob;
const groups = (bundles: CaseBundle[]) => buildGroups(selectObserved(bundles, job), job, at(31));

describe('groups', () => {
  const bundles = [
    makeCase('1', at(2), [[at(2, 4), WORK], [at(2, 10), DONE]], ['booking', 'vip']),
    makeCase('2', at(3), [[at(3, 2), WORK], [at(3, 12), DONE]], ['booking']),
    makeCase('3', at(4), [[at(4, 1), WORK], [at(4, 5), DONE], [at(5), WORK], [at(5, 6), DONE]], ['booking'], 'Incident'),
    makeCase('4', at(6), [[at(6, 3), WORK]], ['booking'], 'Incident'),
    makeCase('5', at(7), []),
  ];
  const { index, records } = groups(bundles);
  const booking = records.get(groupIdOf('tag', 'booking'))!;

  it('counts each tag and work type, most common first', () => {
    expect(index.groups.map(({ kind, name, cases }) => [kind, name, cases])).toEqual([
      ['tag', 'booking', 4], ['tag', 'vip', 1], ['type', 'Request', 3], ['type', 'Incident', 2],
    ]);
    expect(index.omitted).toBe(0);
  });

  it('describes only the cases with the tag', () => {
    expect(booking.snapshot!.totals).toMatchObject({ cases: 4, casesCompleted: 3, casesReopened: 1, openAtWindowEnd: 1 });
    expect(booking.caseIds).toEqual(['4', '3', '2', '1']);
    // 10 h, 12 h, and 30 h.
    expect(booking.snapshot!.cycleTimeSeconds).toMatchObject({ n: 3, median: 12 * HOUR, max: 30 * HOUR });
  });

  it('lists the routes completed cases took, leaving out unfinished ones', () => {
    expect(booking.paths).toMatchObject({ completedCases: 3, distinctPaths: 2 });
    expect(booking.paths.variants.map((v) => [v.path.map((s) => s.name).join(' > '), v.cases])).toEqual([
      ['Open > In progress > Resolved', 2],
      ['Open > In progress > Resolved > In progress > Resolved', 1],
    ]);
    expect(booking.paths.variants.reduce((sum, v) => sum + v.share, 0)).toBeCloseTo(1, 12);
    expect(booking.paths.variants[0]!.cycleTimeSeconds!.median).toBe(11 * HOUR);
  });

  it('keeps tags apart that differ only by case, and from a work type of the same name', () => {
    const { index: mixed } = groups([makeCase('1', at(2), [], ['Booking', 'booking'], 'booking')]);
    expect(new Set(mixed.groups.map((g) => g.id)).size).toBe(3);
  });

  it('counts a case once even if its record repeats a tag', () => {
    expect(groups([makeCase('1', at(2), [], ['a', 'a'])]).index.groups[0]).toMatchObject({ name: 'a', cases: 1 });
  });

  it('leaves out of the routes a case finished before the period', () => {
    const CLOSED: StateRef = { id: '6', name: 'Closed', category: 'done' };
    // Resolved in September, then moved between done statuses inside the period.
    const early = makeCase('1', '2026-09-01T00:00:00.000Z', [['2026-09-02T00:00:00.000Z', DONE], [at(3), CLOSED]], ['x']);
    const { records } = groups([early]);
    expect(records.get(groupIdOf('tag', 'x'))!.paths).toMatchObject({ completedCases: 0, variants: [] });
  });

  it('makes a storage-safe ID from any name', () => {
    for (const name of ['Rückfrage / 確認', 'a:b:c', '😀', ' ', '../x']) expect(groupIdOf('tag', name)).toMatch(/^[0-9a-f]{16}$/);
  });

  it('says how many tags the limit left out', () => {
    const many = Array.from({ length: MAX_TAGS + 7 }, (_, i) => `tag-${i}`);
    expect(groups([makeCase('1', at(2), [], many)]).index.omitted).toBe(7);
  });

  it('ignores cases stored before tags existed', () => {
    const old = makeCase('1', at(2), []);
    delete (old.case as Partial<CaseBundle['case']>).tags;
    expect(groups([old]).index.groups.map((g) => g.kind)).toEqual(['type']);
  });
});

describe('lifecycle of one case', () => {
  it('gives the time in each step, and no duration for the final one', () => {
    const life = toLifecycle(makeCase('1', at(2), [[at(2, 4), WORK], [at(2, 10), DONE]], ['booking']), UNTIL)!;
    expect(life.steps.map((s) => [s.state.name, s.seconds, s.ongoing])).toEqual([['Open', 4 * HOUR, false], ['In progress', 6 * HOUR, false], ['Resolved', null, false]]);
    expect(life).toMatchObject({ totalSeconds: 10 * HOUR, completedAt: at(2, 10), reopened: false, reliable: true, tags: ['booking'] });
  });

  it('counts an open step up to the end of the window', () => {
    const life = toLifecycle(makeCase('1', at(29), [[at(30), WORK]]), UNTIL)!;
    expect(life.steps.at(-1)).toMatchObject({ seconds: 24 * HOUR, ongoing: true });
    expect(life).toMatchObject({ completedAt: null, totalSeconds: 48 * HOUR });
  });

  it('shows a reopened case, including the time it sat resolved', () => {
    const life = toLifecycle(makeCase('1', at(2), [[at(3), DONE], [at(4), WORK], [at(5), DONE]]), UNTIL)!;
    expect(life.steps.map((s) => s.state.name)).toEqual(['Open', 'Resolved', 'In progress', 'Resolved']);
    expect(life.steps[1]!.seconds).toBe(24 * HOUR);
    expect(life).toMatchObject({ reopened: true, totalSeconds: 72 * HOUR });
  });

  it('marks a contradictory history and gives no time for the affected step', () => {
    const life = toLifecycle(makeCase('1', at(2), [[at(3), WORK], [at(4), DONE, OPEN]]), UNTIL)!;
    expect(life.reliable).toBe(false);
    expect(life.steps[1]!.seconds).toBeNull();
  });

  it('never reports negative time', () => {
    const life = toLifecycle(makeCase('1', at(10), [[at(5), DONE]]), UNTIL)!;
    expect(life.totalSeconds).toBeNull();
    expect(life.steps.every((s) => s.seconds === null || s.seconds >= 0)).toBe(true);
  });

  it('is nothing before the case existed', () => {
    expect(toLifecycle(makeCase('1', at(20), []), Date.parse(at(10)))).toBeNull();
  });
});

describe('tags end to end', () => {
  async function imported(count = 300, user: FakeJiraOptions = {}) {
    const project = smallProject(count);
    const h = createHarness(project, { user });
    await beginImport(h.deps, { days: 90 }, h.ctx);
    await h.drain();
    return { ...h, project };
  }
  const bookingId = groupIdOf('tag', 'booking-client');

  it('counts match the labels the generator gave out', async () => {
    const h = await imported();
    const { groups: index } = await getOverview(h.deps, {}, h.ctx);
    const tags = Object.fromEntries(index!.groups.filter((g) => g.kind === 'tag').map((g) => [g.name, g.cases]));
    expect(tags).toEqual(h.project.truth.labels);
  });

  it('every task with the tag can be paged through exactly once', async () => {
    const h = await imported();
    const expected = h.project.issues.filter(({ issue }) => (issue.fields.labels as string[]).includes('booking-client')).map(({ issue }) => issue.key);
    const seen: string[] = [];
    let offset: number | null = 0;
    while (offset !== null) {
      const page: Any = await getLifecycles(h.deps, { groupId: bookingId, offset }, h.ctx);
      expect(page.items.length).toBeLessThanOrEqual(LIFECYCLE_PAGE);
      expect(page.total).toBe(expected.length);
      seen.push(...page.items.map((item: Any) => item.caseKey));
      offset = page.nextOffset;
    }
    expect(expected.length).toBeGreaterThan(LIFECYCLE_PAGE);
    expect([...seen].sort()).toEqual([...expected].sort());
  });

  it('a page of lifecycles reads one batch, not the whole project', async () => {
    const h = await imported();
    const queries = h.kv.queries;
    await getLifecycles(h.deps, {}, h.ctx);
    expect(h.kv.queries).toBe(queries);
  });

  it('hides tasks the person cannot see, whatever page they are on', async () => {
    const project = smallProject(120);
    const tagged = project.issues.filter(({ issue }) => (issue.fields.labels as string[]).includes('booking-client'));
    const hidden = new Set(tagged.slice(0, 5).map(({ issue }) => issue.id));
    const h = createHarness(project, { user: { hiddenIssueIds: hidden } });
    await beginImport(h.deps, { days: 90 }, h.ctx);
    await h.drain();
    const hiddenKeys = tagged.slice(0, 5).map(({ issue }) => issue.key);
    const all: Any = await getLifecycles(h.deps, { groupId: bookingId }, h.ctx);
    expect(all.items.length).toBeGreaterThan(0);
    expect(all.items.filter((item: Any) => hiddenKeys.includes(item.caseKey))).toEqual([]);
  });

  it.each([{ groupId: 'nope' }, { groupId: '../x' }, { groupId: bookingId, offset: -1 }, { groupId: bookingId, offset: 1.5 }])('rejects %j', async (payload) => {
    const h = await imported(20);
    expect(await dispatch('getLifecycles', h.deps, payload, h.ctx)).toMatchObject({ error: { code: 'INVALID_INPUT' } });
  });

  it('explains a tag that is not in the latest import', async () => {
    const h = await imported(20);
    expect(await dispatch('getGroup', h.deps, { groupId: groupIdOf('tag', 'gone') }, h.ctx)).toMatchObject({ error: { code: 'NOT_FOUND' } });
  });

  it('drops a tag that a later import no longer has', async () => {
    const h = await imported(100);
    for (const { issue } of h.project.issues) issue.fields.labels = (issue.fields.labels as string[]).filter((label) => label !== 'vip');
    await beginImport(h.deps, { days: 90 }, h.ctx);
    await h.drain();
    expect(h.kv.data.has(`group:10042:${groupIdOf('tag', 'vip')}`)).toBe(false);
    expect((await getOverview(h.deps, {}, h.ctx)).groups!.groups.map((g) => g.name)).not.toContain('vip');
  });

  it('works on a site with no labels at all', async () => {
    const project = smallProject(30);
    for (const { issue } of project.issues) delete issue.fields.labels;
    const h = createHarness(project);
    await beginImport(h.deps, { days: 90 }, h.ctx);
    await h.drain();
    expect((await getOverview(h.deps, {}, h.ctx)).groups!.groups.every((g) => g.kind === 'type')).toBe(true);
  });

  it('cleans labels without changing their meaning', () => {
    expect(jiraIssueSchema.parse({ id: '1', key: 'A-1', fields: { labels: ['a'] } }).fields.labels).toEqual(['a']);
  });

  it('the group matches the main snapshot when every task has the tag', async () => {
    const project = smallProject(60);
    for (const { issue } of project.issues) issue.fields.labels = [' everyone ', 'everyone', ''];
    const h = createHarness(project);
    await beginImport(h.deps, { days: 90 }, h.ctx);
    await h.drain();
    const detail = await getGroup(h.deps, { groupId: groupIdOf('tag', 'everyone') }, h.ctx);
    // Readiness to simulate belongs to the whole project, since simulations always cover all of it.
    const { readiness, ...project10042 } = (await h.store.getSnapshot('10042'))!;
    expect(readiness).toMatchObject({ ready: true });
    expect(detail.snapshot).toEqual(project10042);
  });

  describe('in the Rovo agent', () => {
    const ask = async (tag: unknown) => {
      const h = await imported(150);
      return { h, result: (await runAction('summary', h.deps, { projectKey: 'DEMO', tag } as never)) as Any };
    };
    it('answers for the tag and says so', async () => {
      const { h, result } = await ask('Booking-Client');
      const { totals } = (await h.store.getGroup('10042', bookingId))!.snapshot!;
      expect(result).toMatchObject({ status: 'OK', scope: 'Only tasks with the tag "booking-client"', result: { issuesObserved: String(totals.cases) } });
    });
    it('never answers with whole-project figures for an unknown tag', async () => {
      const { result } = await ask('made-up');
      expect(result).toMatchObject({ status: 'TAG_NOT_FOUND', knownTags: expect.arrayContaining(['booking-client']) });
      expect(result.result).toBeUndefined();
    });
    it.each([undefined, '', '  ', 7])('covers all tasks when no tag is given (%j)', async (tag) => {
      expect((await ask(tag)).result).toMatchObject({ status: 'OK', scope: 'All tasks in the project' });
    });
  });
});

describe('what slows work down', () => {
  const CHECK: StateRef = { id: '7', name: 'Quality check', category: 'in_progress' };
  const WAIT: StateRef = { id: '8', name: 'Waiting for client', category: 'todo' };
  const ESCALATED: StateRef = { id: '9', name: 'Escalated', category: 'in_progress' };
  const routes = (day: number, n: number, steps: [number, StateRef][]) =>
    Array.from({ length: n }, (_, i) => makeCase(`${day}-${i}`, at(day + i), steps.map(([hour, to]) => [at(day + i, hour), to] as [string, StateRef])));
  const bundles = [
    // The usual route: 10 hours.
    ...routes(1, 6, [[2, WORK], [10, DONE]]),
    // Waits for the client, then returns to work. Returning is not a second detour.
    ...routes(8, 5, [[2, WORK], [4, WAIT], [20, WORK], [40, DONE]]),
    // Through a check twice, with only usual work between.
    ...routes(14, 5, [[2, WORK], [6, CHECK], [12, WORK], [16, CHECK], [22, DONE]]),
    // Reopened after done: counted once, as done again.
    ...routes(20, 5, [[2, WORK], [6, DONE], [12, WORK], [16, DONE]]),
    // Too few to show.
    ...routes(26, 1, [[2, WORK], [4, ESCALATED], [8, WORK], [12, DONE]]),
  ];
  const paths = groups(bundles).records.get('all')!.paths;
  const named = (d: { kind: string; state: { name: string } }) => `${d.kind} ${d.state.name}`;

  it('measures each detour against the usual route, costliest first, with rare ones left out', () => {
    expect(paths.variants[0]!.path.map((s) => s.name)).toEqual(['Open', 'In progress', 'Resolved']);
    const detours = paths.detours!;
    // Waiting: 5 tasks 30 h over the usual; each check detour: 5 tasks 12 h over; reopened: 5 tasks 6 h over.
    expect(detours.map(named)[0]).toBe('extra Waiting for client');
    expect(detours.map(named).slice(1, 3).sort()).toEqual(['again Quality check', 'extra Quality check']);
    expect(detours.map(named)[3]).toBe('again Resolved');
    expect(detours).toHaveLength(4);
    expect(detours.every((d) => d.cases === 5 && d.share === 5 / 22)).toBe(true);
    // 22 h against the usual 10 h.
    expect(detours.find((d) => named(d) === 'extra Quality check')!.timesUsual).toBeCloseTo(2.2, 10);
    expect(paths.rareDetours).toBe(1);
  });

  it('never counts returning from a detour, or the step reopened into, as a detour of its own', () => {
    expect(paths.detours!.map(named)).not.toContain('again In progress');
  });
});

describe('what slows work down, on the sample history', () => {
  it('returns the routes and detours alone, reading no task, when asked for none', async () => {
    const { loadSampleHistory } = await import('../../src/resolvers/handlers');
    const h = createHarness(smallProject(5));
    await loadSampleHistory(h.deps, {}, h.ctx);
    await h.drain();
    const getCases = vi.spyOn(h.store, 'getCases');
    const getSnapshot = vi.spyOn(h.store, 'getSnapshot');
    const page = await getLifecycles(h.deps, { limit: 0 }, h.ctx);
    expect(page).toMatchObject({ items: [], nextOffset: null, total: 648 });
    expect(page.paths!.detours!.length).toBeGreaterThan(0);
    expect(getCases).not.toHaveBeenCalled();
    expect(getSnapshot).not.toHaveBeenCalled();
  });

  it('finds waiting for the client the costliest detour, several times the usual route', async () => {
    const { loadSampleHistory } = await import('../../src/resolvers/handlers');
    const h = createHarness(smallProject(5));
    await loadSampleHistory(h.deps, {}, h.ctx);
    await h.drain();
    const paths = (await getLifecycles(h.deps, {}, h.ctx)).paths!;
    expect(paths.variants[0]!.path.map((s) => s.name)).toEqual(['New request', 'Triage', 'In progress', 'Done']);
    const [first] = paths.detours!;
    expect(first).toMatchObject({ kind: 'extra', state: { name: 'Waiting for client' } });
    expect(first!.timesUsual!).toBeGreaterThan(3);
    expect(paths.detours!.some((d) => d.kind === 'again' && d.state.category === 'done')).toBe(true);
  });
});
