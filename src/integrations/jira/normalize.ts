import {
  MAX_ENTRIES_PER_CASE,
  WORKFLOW_SCHEMA_VERSION,
  canonicalizeEvents,
  workflowCaseSchema,
  workflowEventSchema,
  type ActorType,
  type CaseBundle,
  type CaseQualityFlag,
  type Interaction,
  type ServiceTarget,
  type StateRef,
  type WorkEntry,
  type WorkflowEvent,
  type WorkflowEventType,
} from '../../../shared/schemas/workflow';
import type { Pseudonymizer } from '../../security/pseudonymize';
import { toCategory } from './client';
import { commentSchema, worklogSchema, type JiraChangeHistory, type JiraChangeItem, type JiraIssue } from './schemas';
import { parseJiraTimestamp } from './timestamps';

export const JIRA_SOURCE = 'jira';

export interface NormalizeContext {
  installationId: string;
  projectId: string;
  importJobId: string;
  syncedAt: string;
  states: ReadonlyMap<string, StateRef>;
  pseudonymize: Pseudonymizer;
}

/**
 * Complete lists fetched separately, when search results held only part of
 * them. They replace the embedded lists. truncated says some could not be read.
 */
export interface IssueExtras {
  worklogs?: unknown[];
  comments?: unknown[];
  truncated?: boolean;
}

export type NormalizeResult =
  | { ok: true; bundle: CaseBundle; droppedChanges: number }
  | { ok: false; reason: 'missing_created' | 'missing_status' };

const FIELD_EVENTS: Record<string, WorkflowEventType> = {
  status: 'state.changed',
  assignee: 'assignment.changed',
  priority: 'priority.changed',
  issuetype: 'type.changed',
  project: 'case.moved',
};

/**
 * Converts one issue and its changelog into a case with ordered events.
 *
 * Event IDs derive from Jira's own change IDs, so importing the same issue twice,
 * or receiving the same change live, produces the same events.
 */
export function normalizeIssue(
  issue: JiraIssue,
  histories: readonly JiraChangeHistory[],
  ctx: NormalizeContext,
  extras: IssueExtras = {},
): NormalizeResult {
  const createdAt = parseJiraTimestamp(issue.fields.created);
  if (!createdAt) return { ok: false, reason: 'missing_created' };
  const status = issue.fields.status;
  if (!status) return { ok: false, reason: 'missing_status' };

  const flags = new Set<CaseQualityFlag>();
  const currentState: StateRef = {
    id: status.id,
    name: status.name,
    category: status.statusCategory
      ? toCategory(status.statusCategory.key)
      : (ctx.states.get(status.id)?.category ?? 'unknown'),
  };
  const resolveState = (id: string | null | undefined, label: string | null | undefined): StateRef | null => {
    if (!id) return null;
    if (id === currentState.id) return currentState;
    const known = ctx.states.get(id);
    // Deleted statuses are absent from the catalog. The changelog still has a label.
    return known ?? { id, name: label || `Status ${id}`, category: 'unknown' };
  };

  const base = {
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    installationId: ctx.installationId,
    projectId: ctx.projectId,
    caseId: issue.id,
    sourceSystem: JIRA_SOURCE,
  } as const;

  const { changes, dropped: undated } = orderedChanges(histories);
  let dropped = undated;

  const firstStatusChange = changes.find((change) => change.fieldId === 'status');
  const initialState =
    resolveState(firstStatusChange?.item.from, firstStatusChange?.item.fromLabel) ?? currentState;

  const events: WorkflowEvent[] = [
    {
      ...base,
      id: `${JIRA_SOURCE}:${issue.id}:created`,
      eventType: 'case.created',
      activity: initialState.name,
      timestamp: createdAt,
      sequence: 0,
      actorId: null,
      actorType: 'unknown',
      previousState: null,
      newState: initialState,
      metadata: {},
    },
  ];

  let state = initialState;
  let sequence = 0;
  for (const change of changes) {
    sequence += 1;
    if (change.timestamp < createdAt) flags.add('event_before_creation');

    let eventType = FIELD_EVENTS[change.fieldId];
    if (change.fieldId === 'resolution') {
      eventType = change.item.to ? 'resolution.set' : 'resolution.cleared';
    }
    if (!eventType) continue;

    let previousState: StateRef | null = null;
    let newState: StateRef | null = null;
    const metadata: WorkflowEvent['metadata'] = {};

    switch (eventType) {
      case 'state.changed': {
        previousState = resolveState(change.item.from, change.item.fromLabel);
        newState = resolveState(change.item.to, change.item.toLabel);
        if (!newState) {
          // Without a destination the change says nothing about the workflow.
          dropped += 1;
          continue;
        }
        if (previousState && previousState.id !== state.id) flags.add('discontinuous_history');
        if (previousState?.category === 'done' && newState.category !== 'done') {
          metadata.lifecycle = 'reopened';
        } else if (previousState?.category !== 'done' && newState.category === 'done') {
          metadata.lifecycle = 'completed';
        }
        state = newState;
        break;
      }
      case 'assignment.changed':
        metadata.fromActorId = ctx.pseudonymize(change.item.from);
        metadata.toActorId = ctx.pseudonymize(change.item.to);
        break;
      case 'case.moved':
        flags.add('moved_between_projects');
        break;
      default:
        metadata.from = change.item.fromLabel ?? null;
        metadata.to = change.item.toLabel ?? null;
    }

    events.push({
      ...base,
      id: `${JIRA_SOURCE}:${issue.id}:${change.historyId}:${change.fieldId}:${change.occurrence}`,
      eventType,
      activity: state.name,
      timestamp: change.timestamp,
      sequence,
      actorId: ctx.pseudonymize(change.accountId),
      actorType: toActorType(change.accountType),
      previousState,
      newState,
      metadata,
    });
  }

  if (state.id !== currentState.id) flags.add('current_state_mismatch');
  const observedStates = events.flatMap((e) => [e.previousState, e.newState]);
  if ([currentState, ...observedStates].some((s) => s?.category === 'unknown')) {
    flags.add('unknown_state_category');
  }

  const bundle: CaseBundle = {
    case: workflowCaseSchema.parse({
      ...base,
      caseKey: issue.key,
      caseType: issue.fields.issuetype ?? null,
      priority: issue.fields.priority ?? null,
      tags: toTags(issue.fields.labels),
      createdAt,
      updatedAt: parseJiraTimestamp(issue.fields.updated),
      resolvedAt: parseJiraTimestamp(issue.fields.resolutiondate),
      currentState,
      assigneeId: ctx.pseudonymize(issue.fields.assignee?.accountId),
      recordedEffortSeconds: issue.fields.timespent ?? null,
      ...activityOf(issue, extras),
      qualityFlags: [...flags].sort(),
      syncedAt: ctx.syncedAt,
      importJobId: ctx.importJobId,
    }),
    events: canonicalizeEvents(events).map((event) => workflowEventSchema.parse(event)),
  };
  return { ok: true, bundle, droppedChanges: dropped };
}

/** Work, conversation, links, and service targets, with no text and no authors. */
function activityOf(issue: JiraIssue, extras: IssueExtras) {
  const f = issue.fields;
  const embeddedWork = f.worklog?.worklogs ?? [];
  const embeddedComments = f.comment?.comments ?? [];
  // Search results may hold only the first part of each list.
  let truncated =
    extras.truncated === true ||
    (!extras.worklogs && (f.worklog?.total ?? 0) > embeddedWork.length) ||
    (!extras.comments && (f.comment?.total ?? 0) > embeddedComments.length);

  const work: WorkEntry[] = [];
  const seenWork = new Set<string>();
  for (const raw of extras.worklogs ?? embeddedWork) {
    const parsed = worklogSchema.safeParse(raw);
    if (!parsed.success) continue;
    const at = parseJiraTimestamp(parsed.data.started);
    const seconds = parsed.data.timeSpentSeconds;
    if (!at || typeof seconds !== 'number') continue;
    if (parsed.data.id) {
      if (seenWork.has(parsed.data.id)) continue;
      seenWork.add(parsed.data.id);
    }
    work.push({ at, seconds });
  }

  const requester = f.reporter?.accountId ?? null;
  const interactions: Interaction[] = [];
  const seenComments = new Set<string>();
  for (const raw of extras.comments ?? embeddedComments) {
    const parsed = commentSchema.safeParse(raw);
    if (!parsed.success) continue;
    const at = parseJiraTimestamp(parsed.data.created);
    if (!at) continue;
    if (parsed.data.id) {
      if (seenComments.has(parsed.data.id)) continue;
      seenComments.add(parsed.data.id);
    }
    const author = parsed.data.author?.accountId ?? null;
    interactions.push({
      at,
      actorType: toActorType(parsed.data.author?.accountType),
      byRequester: requester !== null && author === requester,
      visibleToRequester: parsed.data.jsdPublic ?? null,
    });
  }

  // An entry naming the outward issue reads "this <outward> that", for example "this blocks that".
  const links = (f.issuelinks ?? []).flatMap((link) => {
    const other = link?.outwardIssue ?? link?.inwardIssue ?? null;
    const label = link?.outwardIssue ? link.type?.outward : link?.inwardIssue ? link.type?.inward : null;
    if (!label?.trim()) return [];
    const targetCaseId = other && /^[\w-]{1,64}$/.test(other.id) ? other.id : undefined;
    return [{ label: label.trim().slice(0, 120), ...(targetCaseId ? { targetCaseId } : {}) }];
  });

  const serviceTargets: ServiceTarget[] = (issue.service?.slas ?? []).flatMap((sla) => sla.cycles.map((cycle) => ({ name: sla.name, ...cycle })));

  const capped = <T>(list: T[], limit = MAX_ENTRIES_PER_CASE): T[] => {
    if (list.length > limit) truncated = true;
    return list.slice(0, limit);
  };
  const byTime = (a: { at: string }, b: { at: string }) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0);
  return {
    resolution: f.resolution?.name?.trim().slice(0, 120) || null,
    parentCaseId: f.parent?.id && /^[\w-]{1,64}$/.test(f.parent.id) ? f.parent.id : null,
    requestType: issue.service?.requestType?.trim().slice(0, 255) || null,
    components: [...new Set((f.components ?? []).map((c) => c.name.trim().slice(0, 255)).filter(Boolean))].sort(),
    work: capped(work.sort(byTime)),
    interactions: capped(interactions.sort(byTime)),
    links: capped(links),
    serviceTargets: capped(serviceTargets, 20),
    entriesTruncated: truncated,
  };
}

interface OrderedChange {
  historyId: string;
  fieldId: string;
  /** Index among changes to the same field within one history entry. */
  occurrence: number;
  timestamp: string;
  accountId: string | null | undefined;
  accountType: string | null | undefined;
  item: JiraChangeItem;
}

function orderedChanges(histories: readonly JiraChangeHistory[]): {
  changes: OrderedChange[];
  dropped: number;
} {
  let dropped = 0;
  const unique = new Map<string, JiraChangeHistory>();
  for (const history of histories) unique.set(history.id, history);

  const dated: { history: JiraChangeHistory; timestamp: string }[] = [];
  for (const history of unique.values()) {
    const timestamp = parseJiraTimestamp(history.created);
    if (timestamp) dated.push({ history, timestamp });
    else dropped += 1;
  }
  dated.sort((a, b) =>
    a.timestamp !== b.timestamp
      ? a.timestamp < b.timestamp
        ? -1
        : 1
      : compareIds(a.history.id, b.history.id),
  );

  const changes: OrderedChange[] = [];
  for (const { history, timestamp } of dated) {
    const seen = new Map<string, number>();
    for (const item of history.items) {
      const fieldId = item.fieldId ?? item.field;
      if (!fieldId) continue;
      const occurrence = seen.get(fieldId) ?? 0;
      seen.set(fieldId, occurrence + 1);
      changes.push({
        historyId: history.id,
        fieldId,
        occurrence,
        timestamp,
        accountId: history.author?.accountId,
        accountType: history.author?.accountType,
        item,
      });
    }
  }
  return { changes, dropped };
}

/** Jira IDs are numeric strings, so "9" must sort before "10". */
function compareIds(a: string, b: string): number {
  const [x, y] = [Number(a), Number(b)];
  if (Number.isFinite(x) && Number.isFinite(y)) return x - y;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Jira labels, without blanks or repeats. */
function toTags(labels: readonly string[] | null | undefined): string[] {
  return [...new Set((labels ?? []).map((label) => label.trim().slice(0, 255)).filter(Boolean))].sort();
}

function toActorType(accountType: string | null | undefined): ActorType {
  switch (accountType) {
    case 'atlassian':
      return 'human';
    case 'app':
      return 'automation';
    case 'customer':
      return 'customer';
    default:
      return 'unknown';
  }
}
