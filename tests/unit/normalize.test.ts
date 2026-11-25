import { describe, expect, it } from 'vitest';
import { workflowEventSchema, type StateRef } from '../../shared/schemas/workflow';
import { normalizeIssue, type NormalizeContext } from '../../src/integrations/jira/normalize';
import { changeHistorySchema, jiraIssueSchema } from '../../src/integrations/jira/schemas';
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
