import { describe, expect, it } from 'vitest';
import { MAX_ENTRIES_PER_CASE, workflowEventSchema, type StateRef } from '../../shared/schemas/workflow';
import { readServiceFields } from '../../src/integrations/jira/client';
import { normalizeIssue, type NormalizeContext } from '../../src/integrations/jira/normalize';
import { changeHistorySchema, jiraIssueSchema, type JiraIssue } from '../../src/integrations/jira/schemas';
import { createPseudonymizer } from '../../src/security/pseudonymize';

const states = new Map<string, StateRef>([
  ['1', { id: '1', name: 'Open', category: 'todo' }],
  ['3', { id: '3', name: 'In progress', category: 'in_progress' }],
  ['5', { id: '5', name: 'Resolved', category: 'done' }],
]);
const ctx: NormalizeContext = {
  installationId: 'install',
  projectId: '10042',
  importJobId: 'job-1',
  syncedAt: '2026-11-25T12:00:00.000Z',
  states,
  pseudonymize: createPseudonymizer('s'.repeat(64)),
};

const raw = (fields: Record<string, unknown> = {}) =>
  jiraIssueSchema.parse({
    id: '20001',
    key: 'DEMO-1',
    fields: {
      created: '2026-10-01T09:00:00.000+0000',
      updated: '2026-10-03T09:00:00.000+0000',
      resolutiondate: null,
      status: { id: '5', name: 'Resolved', statusCategory: { key: 'done' } },
      issuetype: { id: '101', name: 'Request' },
      priority: { id: '3', name: 'Medium' },
      ...fields,
    },
  });
const statusChange = (id: string, created: string | number, from: string, to: string, author = 'agent-1') =>
  changeHistorySchema.parse({
    id,
    created,
    author: { accountId: author, accountType: 'atlassian', displayName: 'Real Name' },
    items: [{ field: 'status', fieldId: 'status', from, fromString: states.get(from)?.name, to, toString: states.get(to)?.name ?? `S${to}` }],
  });
const standard = () => [
  statusChange('100', '2026-10-01T10:00:00.000+0000', '1', '3'),
  statusChange('101', '2026-10-02T10:00:00.000+0000', '3', '5'),
];
const ok = (result: ReturnType<typeof normalizeIssue>) => {
  if (!result.ok) throw new Error(result.reason);
  return result;
};

describe('normalizeIssue', () => {
  it('produces ordered events that satisfy the generic schema', () => {
    const { bundle } = ok(normalizeIssue(raw(), standard().reverse(), ctx));
    expect(bundle.events.map((e) => [e.eventType, e.previousState?.name, e.newState?.name])).toEqual([
      ['case.created', undefined, 'Open'],
      ['state.changed', 'Open', 'In progress'],
      ['state.changed', 'In progress', 'Resolved'],
    ]);
    for (const event of bundle.events) expect(() => workflowEventSchema.parse(event)).not.toThrow();
    expect(bundle.case.qualityFlags).toEqual([]);
  });

  it('infers the initial state from the first change, or the current state if none', () => {
    expect(ok(normalizeIssue(raw(), standard(), ctx)).bundle.events[0]!.newState!.id).toBe('1');
    expect(ok(normalizeIssue(raw(), [], ctx)).bundle.events[0]!.newState!.id).toBe('5');
  });

  it('is deterministic and ignores repeated histories', () => {
    const once = ok(normalizeIssue(raw(), standard(), ctx)).bundle;
    const twice = ok(normalizeIssue(raw(), [...standard(), ...standard()], ctx)).bundle;
    expect(twice).toEqual(once);
    expect(new Set(once.events.map((e) => e.id)).size).toBe(once.events.length);
  });

  it('orders changes at the same instant by numeric ID', () => {
    const at = '2026-10-01T10:00:00.000+0000';
    const { bundle } = ok(normalizeIssue(raw(), [statusChange('1000', at, '3', '5'), statusChange('999', at, '1', '3')], ctx));
    expect(bundle.events.map((e) => e.newState?.id)).toEqual(['1', '3', '5']);
  });

  it('marks completion and reopening', () => {
    const histories = [...standard(), statusChange('102', '2026-10-03T10:00:00.000+0000', '5', '3')];
    const issue = raw({ status: { id: '3', name: 'In progress', statusCategory: { key: 'indeterminate' } } });
    const { bundle } = ok(normalizeIssue(issue, histories, ctx));
    expect(bundle.events.map((e) => e.metadata.lifecycle)).toEqual([undefined, undefined, 'completed', 'reopened']);
  });

  it('gives each item its own event when one history changes several fields', () => {
    const history = changeHistorySchema.parse({
      id: '100',
      created: 1759312800000,
      author: { accountId: 'agent-1', accountType: 'app' },
      items: [
        { fieldId: 'status', from: '1', to: '5', toString: 'Resolved' },
        { fieldId: 'resolution', from: null, to: '1', toString: 'Done' },
        { fieldId: 'assignee', from: null, to: 'agent-2' },
      ],
    });
    const { bundle } = ok(normalizeIssue(raw(), [history], ctx));
    expect(bundle.events.map((e) => e.eventType)).toEqual(['case.created', 'state.changed', 'resolution.set', 'assignment.changed']);
    expect(bundle.events[1]!.actorType).toBe('automation');
  });

  it('stores no account IDs, names, or text', () => {
    const history = changeHistorySchema.parse({
      id: '1', created: 1759312800000,
      author: { accountId: 'raw-account-author', displayName: 'Real Name' },
      items: [{ fieldId: 'assignee', from: 'raw-account-a', fromString: 'Real Name', to: 'raw-account-b', toString: 'Real Name' }],
    });
    const stored = JSON.stringify(ok(normalizeIssue(raw({ assignee: { accountId: 'raw-account-b' } }), [history], ctx)).bundle);
    expect(stored).not.toMatch(/raw-account|Real Name/);
    expect(stored).toMatch(/act_[0-9a-f]{24}/);
  });

  it('flags a history that skips a step', () => {
    const histories = [statusChange('100', '2026-10-01T10:00:00.000+0000', '1', '3'), statusChange('101', '2026-10-02T10:00:00.000+0000', '1', '5')];
    expect(ok(normalizeIssue(raw(), histories, ctx)).bundle.case.qualityFlags).toContain('discontinuous_history');
  });

  it('flags a current status the history does not explain', () => {
    expect(ok(normalizeIssue(raw(), standard().slice(0, 1), ctx)).bundle.case.qualityFlags).toContain('current_state_mismatch');
  });

  it('flags changes dated before creation', () => {
    const histories = [statusChange('100', '2026-09-01T10:00:00.000+0000', '1', '3'), statusChange('101', '2026-10-02T10:00:00.000+0000', '3', '5')];
    expect(ok(normalizeIssue(raw(), histories, ctx)).bundle.case.qualityFlags).toContain('event_before_creation');
  });

  it('keeps the label of a status that no longer exists', () => {
    const histories = [statusChange('100', '2026-10-01T10:00:00.000+0000', '1', '77'), statusChange('101', '2026-10-02T10:00:00.000+0000', '77', '5')];
    const { bundle } = ok(normalizeIssue(raw(), histories, ctx));
    expect(bundle.events[1]!.newState).toEqual({ id: '77', name: 'S77', category: 'unknown' });
    expect(bundle.case.qualityFlags).toContain('unknown_state_category');
  });

  it('skips issues it cannot place in time or in the workflow', () => {
    expect(normalizeIssue(raw({ created: null }), [], ctx)).toEqual({ ok: false, reason: 'missing_created' });
    expect(normalizeIssue(raw({ status: null }), [], ctx)).toEqual({ ok: false, reason: 'missing_status' });
  });

  it('tolerates missing optional fields and keeps unknown effort as null', () => {
    const { bundle } = ok(normalizeIssue(raw({ issuetype: null, priority: null, assignee: null, updated: null }), standard(), ctx));
    expect(bundle.case).toMatchObject({ caseType: null, priority: null, assigneeId: null, updatedAt: null, recordedEffortSeconds: null });
  });

  it('counts changes it had to drop', () => {
    const undated = changeHistorySchema.parse({ id: '1', created: null, items: [{ fieldId: 'status', from: '1', to: '3' }] });
    const noDestination = changeHistorySchema.parse({ id: '2', created: 1759312800000, items: [{ fieldId: 'status', from: '1', to: null }] });
    expect(ok(normalizeIssue(raw(), [undated, noDestination], ctx)).droppedChanges).toBe(2);
  });
});

describe('work, conversations, links, and service fields', () => {
  const bundleOf = (fields: Record<string, unknown>, extras = {}) => {
    const result = normalizeIssue(raw(fields), standard(), ctx, extras);
    if (!result.ok) throw new Error('not normalized');
    return result.bundle.case;
  };
  const comment = (id: string, created: string, accountId: string, extra: Record<string, unknown> = {}) => ({ id, created, author: { accountId, accountType: accountId.startsWith('app') ? 'app' : 'atlassian' }, body: 'secret text', ...extra });

  it('keeps when work was logged and how long, and nothing else', () => {
    const c = bundleOf({
      worklog: {
        total: 3,
        worklogs: [
          { id: '1', started: '2026-10-01T11:00:00.000+0000', timeSpentSeconds: 1800, comment: 'secret', author: { accountId: 'agent-1' } },
          { id: '1', started: '2026-10-01T11:00:00.000+0000', timeSpentSeconds: 1800 },
          { id: '2', started: 'not a date', timeSpentSeconds: 60 },
        ],
      },
    });
    expect(c.work).toEqual([{ at: '2026-10-01T11:00:00.000Z', seconds: 1800 }]);
    expect(JSON.stringify(c)).not.toMatch(/secret|agent-1/);
  });

  it('tells messages from the requester apart from everyone else, and keeps no text', () => {
    const c = bundleOf({
      reporter: { accountId: 'customer-1' },
      comment: {
        total: 3,
        comments: [
          comment('9', '2026-10-01T12:00:00.000+0000', 'customer-1', { jsdPublic: true }),
          comment('8', '2026-10-01T10:30:00.000+0000', 'agent-2', { jsdPublic: false }),
          comment('7', '2026-10-01T10:00:00.000+0000', 'app-bot'),
        ],
      },
    });
    expect(c.interactions).toEqual([
      { at: '2026-10-01T10:00:00.000Z', actorType: 'automation', byRequester: false, visibleToRequester: null },
      { at: '2026-10-01T10:30:00.000Z', actorType: 'human', byRequester: false, visibleToRequester: false },
      { at: '2026-10-01T12:00:00.000Z', actorType: 'human', byRequester: true, visibleToRequester: true },
    ]);
    expect(JSON.stringify(c)).not.toMatch(/secret|customer-1|agent-2/);
  });

  it('never treats a message as the requester\'s when the requester is unknown', () => {
    const c = bundleOf({ comment: { total: 1, comments: [comment('1', '2026-10-01T12:00:00.000+0000', 'customer-1')] } });
    expect(c.interactions![0]!.byRequester).toBe(false);
    // Neither side known: still not the requester.
    const anonymous = bundleOf({ comment: { total: 1, comments: [{ id: '2', created: '2026-10-01T12:00:00.000+0000' }] } });
    expect(anonymous.interactions![0]!).toMatchObject({ byRequester: false, actorType: 'unknown' });
  });

  it('reads each link from this side, and skips broken ones', () => {
    const type = { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' };
    const c = bundleOf({ issuelinks: [{ type, outwardIssue: { id: '2' } }, { type, inwardIssue: { id: '3' } }, { type }, 'junk', null] });
    expect(c.links).toEqual([{ label: 'blocks', targetCaseId: '2' }, { label: 'is blocked by', targetCaseId: '3' }]);
  });

  it('keeps the parent, and refuses IDs that are not plain identifiers', () => {
    expect(bundleOf({ parent: { id: 77 } }).parentCaseId).toBe('77');
    expect(bundleOf({}).parentCaseId).toBeNull();
    expect(bundleOf({ parent: { id: '1/../2' } }).parentCaseId).toBeNull();
    const type = { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' };
    expect(bundleOf({ issuelinks: [{ type, inwardIssue: { id: 'x'.repeat(65) } }] }).links).toEqual([{ label: 'is blocked by' }]);
  });

  it('keeps the resolution, components, and Service Management values', () => {
    const issue: JiraIssue = raw({ resolution: { name: "Won't Do" }, components: [{ name: 'Laptops' }, { name: 'Laptops' }, { name: ' ' }] });
    issue.service = { requestType: 'Get IT help', slas: [{ name: 'Time to resolution', cycles: [{ goalSeconds: 3600, elapsedSeconds: 7200, breached: true, completed: true }] }] };
    const result = normalizeIssue(issue, standard(), ctx);
    expect(result.ok && result.bundle.case).toMatchObject({
      resolution: "Won't Do",
      components: ['Laptops'],
      requestType: 'Get IT help',
      serviceTargets: [{ name: 'Time to resolution', goalSeconds: 3600, elapsedSeconds: 7200, breached: true, completed: true }],
      entriesTruncated: false,
    });
  });

  it('marks lists it could not read in full', () => {
    expect(bundleOf({ worklog: { total: 30, worklogs: [] } }).entriesTruncated).toBe(true);
    expect(bundleOf({ comment: { total: 2, comments: [] } }, { comments: [] }).entriesTruncated).toBe(false);
    expect(bundleOf({}, { truncated: true }).entriesTruncated).toBe(true);
    const many = Array.from({ length: MAX_ENTRIES_PER_CASE + 5 }, (_, i) => ({ id: String(i), started: '2026-10-01T11:00:00.000+0000', timeSpentSeconds: 60 }));
    const capped = bundleOf({ worklog: { total: many.length, worklogs: many } });
    expect(capped.work).toHaveLength(MAX_ENTRIES_PER_CASE);
    expect(capped.entriesTruncated).toBe(true);
  });

  it('uses complete lists fetched separately in place of the embedded part', () => {
    const c = bundleOf(
      { worklog: { total: 2, worklogs: [{ id: '1', started: '2026-10-01T11:00:00.000+0000', timeSpentSeconds: 60 }] } },
      { worklogs: [{ id: '1', started: '2026-10-01T11:00:00.000+0000', timeSpentSeconds: 60 }, { id: '2', started: '2026-10-01T13:00:00.000+0000', timeSpentSeconds: 120 }] },
    );
    expect(c.work!.map((w) => w.seconds)).toEqual([60, 120]);
    expect(c.entriesTruncated).toBe(false);
  });
});

describe('Service Management fields', () => {
  const ids = { requestType: 'customfield_1', slas: [{ id: 'customfield_2', name: 'Time to first response' }] };
  it('reads request types and every SLA cycle', () => {
    const service = readServiceFields(
      {
        fields: {
          customfield_1: { requestType: { name: 'Get IT help' } },
          customfield_2: {
            completedCycles: [{ breached: false, goalDuration: { millis: 14_400_000 }, elapsedTime: { millis: 3_600_000 } }, null],
            ongoingCycle: { breached: true, goalDuration: { millis: 14_400_000 }, elapsedTime: { millis: 20_000_000 } },
          },
        },
      },
      ids,
    );
    expect(service).toEqual({
      requestType: 'Get IT help',
      slas: [{ name: 'Time to first response', cycles: [{ goalSeconds: 14_400, elapsedSeconds: 3600, breached: false, completed: true }, { goalSeconds: 14_400, elapsedSeconds: 20_000, breached: true, completed: false }] }],
    });
  });

  it('leaves out values it does not recognise, and reads nothing inherited', () => {
    expect(readServiceFields({ fields: { customfield_1: 'text', customfield_2: [1, 2] } }, ids)).toEqual({ requestType: null, slas: [] });
    expect(readServiceFields({ fields: Object.create({ customfield_1: { requestType: { name: 'x' } } }) }, ids)).toEqual({ requestType: null, slas: [] });
    expect(readServiceFields({}, ids)).toEqual({ requestType: null, slas: [] });
  });
});
