import type { ProjectSummary } from '../../../shared/schemas/api';
import type { StateCategory, StateRef } from '../../../shared/schemas/workflow';
import {
  bulkChangelogResponseSchema,
  bulkPermissionsSchema,
  commentPageSchema,
  countSchema,
  fieldListSchema,
  jiraIssueSchema,
  myPermissionsSchema,
  projectSchema,
  projectSearchSchema,
  projectStatusesSchema,
  requestTypeValueSchema,
  searchResponseSchema,
  slaValueSchema,
  worklogPageSchema,
  remoteLinksSchema,
  type RemoteLink,
  type JiraChangeHistory,
  type JiraIssue,
  type ServiceFields,
  type SlaCycle,
} from './schemas';
import type { z } from 'zod';

/** One HTTP exchange with Jira. The Forge adapter is the only production implementation. */
export interface JiraTransport {
  request(call: JiraCall): Promise<JiraHttpResponse>;
}

export type JiraCall =
  | { op: 'searchIssues'; body: Record<string, unknown> }
  | { op: 'countIssues'; body: Record<string, unknown> }
  | { op: 'bulkChangelogs'; body: Record<string, unknown> }
  | { op: 'getProject'; projectId: string }
  | { op: 'searchProjects'; query: string; startAt: number; maxResults: number }
  | { op: 'projectStatuses'; projectId: string }
  | { op: 'myPermissions'; projectId: string; permissions: string }
  | { op: 'checkPermissions'; body: Record<string, unknown> }
  | { op: 'listFields' }
  | { op: 'issueWorklogs'; issueId: string; startAt: number; maxResults: number }
  | { op: 'issueComments'; issueId: string; startAt: number; maxResults: number }
  | { op: 'remoteLinks'; issueId: string };

export interface JiraHttpResponse {
  status: number;
  retryAfterSeconds: number | null;
  json(): Promise<unknown>;
}

export class JiraApiError extends Error {
  constructor(
    readonly op: JiraCall['op'],
    readonly status: number,
  ) {
    super(`Jira ${op} failed with status ${status}`);
    this.name = 'JiraApiError';
  }
  get retryable(): boolean {
    return this.status >= 500 || this.status === 408;
  }
}

export class JiraRateLimitError extends Error {
  constructor(
    readonly op: JiraCall['op'],
    readonly retryAfterSeconds: number,
  ) {
    super(`Jira rate limited ${op}; retry after ${retryAfterSeconds}s`);
    this.name = 'JiraRateLimitError';
  }
}

export class JiraResponseError extends Error {
  constructor(
    readonly op: JiraCall['op'],
    readonly problem: string,
  ) {
    super(`Jira ${op} returned an unexpected response: ${problem}`);
    this.name = 'JiraResponseError';
  }
}

export interface IssuePage {
  issues: JiraIssue[];
  /** Records that failed validation. Counted and reported, never guessed at. */
  invalid: number;
  nextPageToken: string | null;
}

export const ISSUE_FIELDS = [
  'created',
  'updated',
  'status',
  'issuetype',
  'priority',
  'resolution',
  'resolutiondate',
  'assignee',
  'timespent',
  'labels',
  'reporter',
  'components',
  'issuelinks',
  'worklog',
  'comment',
  'parent',
] as const;

/** Site-specific IDs of Jira Service Management fields, found once per import. */
export interface ServiceFieldIds {
  requestType: string | null;
  slas: { id: string; name: string }[];
}
export const NO_SERVICE_FIELDS: ServiceFieldIds = { requestType: null, slas: [] };
const MAX_SLA_FIELDS = 6;

/** A further page of an issue's worklogs or comments. */
export interface EntryPage {
  entries: unknown[];
  total: number | null;
}

/** The API accepts at most 10 field IDs. */
export const CHANGELOG_FIELDS = [
  'status',
  'assignee',
  'priority',
  'resolution',
  'issuetype',
  'project',
] as const;

const DEFAULT_RETRY_AFTER_SECONDS = 30;
const MAX_CHANGELOG_PAGES = 200;

export interface JiraClientOptions {
  sleep?: (ms: number) => Promise<void>;
  /** Waits longer than this are handed back to the caller to reschedule. */
  maxInlineWaitSeconds?: number;
  maxAttempts?: number;
}

export class JiraClient {
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxInlineWaitSeconds: number;
  private readonly maxAttempts: number;

  constructor(
    private readonly transport: JiraTransport,
    options: JiraClientOptions = {},
  ) {
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.maxInlineWaitSeconds = options.maxInlineWaitSeconds ?? 5;
    this.maxAttempts = options.maxAttempts ?? 3;
  }

  async searchIssues(jql: string, pageToken: string | null, pageSize: number, service: ServiceFieldIds = NO_SERVICE_FIELDS): Promise<IssuePage> {
    const serviceIds = [...(service.requestType ? [service.requestType] : []), ...service.slas.map((sla) => sla.id)];
    const response = await this.call(
      {
        op: 'searchIssues',
        body: {
          jql,
          fields: [...ISSUE_FIELDS, ...serviceIds],
          maxResults: pageSize,
          ...(pageToken ? { nextPageToken: pageToken } : {}),
        },
      },
      searchResponseSchema,
    );
    const issues: JiraIssue[] = [];
    let invalid = 0;
    for (const raw of response.issues) {
      const parsed = jiraIssueSchema.safeParse(raw);
      if (!parsed.success) {
        invalid += 1;
        continue;
      }
      const issue: JiraIssue = parsed.data;
      if (serviceIds.length > 0) issue.service = readServiceFields(raw, service);
      issues.push(issue);
    }
    const nextPageToken = response.isLast === true ? null : (response.nextPageToken ?? null);
    return { issues, invalid, nextPageToken };
  }

  /** Finds the request type and SLA fields. Sites without Jira Service Management have none. */
  async serviceFieldIds(): Promise<ServiceFieldIds> {
    let fields: z.infer<typeof fieldListSchema>;
    try {
      fields = await this.call({ op: 'listFields' }, fieldListSchema);
    } catch (error) {
      // Missing permission or an unusual response only means these optional fields are skipped.
      if ((error instanceof JiraApiError && !error.retryable) || error instanceof JiraResponseError) return NO_SERVICE_FIELDS;
      throw error;
    }
    const custom = (key: string) => fields.filter((f) => f.schema?.custom === key);
    return {
      requestType: custom('com.atlassian.servicedesk:vp-origin')[0]?.id ?? null,
      slas: custom('com.atlassian.servicedesk:sla-field')
        .slice(0, MAX_SLA_FIELDS)
        .map((f) => ({ id: f.id, name: (f.name ?? f.id).slice(0, 120) })),
    };
  }

  /** Worklogs beyond those embedded in search results. Null when time tracking is off or hidden. */
  async issueWorklogs(issueId: string, startAt: number, maxResults = 1000): Promise<EntryPage | null> {
    return this.optional(async () => {
      const page = await this.call({ op: 'issueWorklogs', issueId, startAt, maxResults }, worklogPageSchema);
      return { entries: page.worklogs, total: page.total ?? null };
    });
  }

  /** Comments beyond those embedded in search results. Null when they cannot be read. */
  async issueComments(issueId: string, startAt: number, maxResults = 100): Promise<EntryPage | null> {
    return this.optional(async () => {
      const page = await this.call({ op: 'issueComments', issueId, startAt, maxResults }, commentPageSchema);
      return { entries: page.comments, total: page.total ?? null };
    });
  }

  /** Links from an issue to pages elsewhere, such as Confluence. Null when refused or unreadable. */
  async remoteLinks(issueId: string): Promise<RemoteLink[] | null> {
    return this.optional(async () => (await this.call({ op: 'remoteLinks', issueId }, remoteLinksSchema)).flatMap((l) => (l ? [l] : [])));
  }

  /** Optional extras never fail an import: a refusal or odd response just leaves them out. */
  private async optional<T>(read: () => Promise<T>): Promise<T | null> {
    try {
      return await read();
    } catch (error) {
      if ((error instanceof JiraApiError && !error.retryable) || error instanceof JiraResponseError) return null;
      throw error;
    }
  }

  async countIssues(jql: string): Promise<number> {
    return (await this.call({ op: 'countIssues', body: { jql } }, countSchema)).count;
  }

  /** Histories per issue ID, across all pages, with repeated entries removed. */
  async changelogs(issueIds: readonly string[]): Promise<Map<string, JiraChangeHistory[]>> {
    const merged = new Map<string, Map<string, JiraChangeHistory>>();
    for (const id of issueIds) merged.set(id, new Map());
    if (issueIds.length === 0) return new Map();

    let pageToken: string | null = null;
    for (let page = 0; ; page += 1) {
      if (page >= MAX_CHANGELOG_PAGES) {
        throw new JiraResponseError('bulkChangelogs', 'pagination did not terminate');
      }
      const response: z.infer<typeof bulkChangelogResponseSchema> = await this.call(
        {
          op: 'bulkChangelogs',
          body: {
            issueIdsOrKeys: [...issueIds],
            fieldIds: [...CHANGELOG_FIELDS],
            maxResults: 1000,
            ...(pageToken ? { nextPageToken: pageToken } : {}),
          },
        },
        bulkChangelogResponseSchema,
      );
      for (const entry of response.issueChangeLogs) {
        const histories = merged.get(entry.issueId);
        if (!histories) continue;
        for (const history of entry.changeHistories) histories.set(history.id, history);
      }
      pageToken = response.nextPageToken ?? null;
      if (!pageToken) break;
    }
    return new Map([...merged].map(([id, histories]) => [id, [...histories.values()]]));
  }

  async getProject(projectId: string): Promise<ProjectSummary> {
    return toProject(await this.call({ op: 'getProject', projectId }, projectSchema));
  }

  async searchProjects(query: string, maxResults = 50): Promise<ProjectSummary[]> {
    const page = await this.call(
      { op: 'searchProjects', query, startAt: 0, maxResults },
      projectSearchSchema,
    );
    return page.values.map(toProject);
  }

  async projectStatuses(projectId: string): Promise<Map<string, StateRef>> {
    const types = await this.call({ op: 'projectStatuses', projectId }, projectStatusesSchema);
    const states = new Map<string, StateRef>();
    for (const type of types) {
      for (const status of type.statuses) {
        states.set(status.id, {
          id: status.id,
          name: status.name,
          category: toCategory(status.statusCategory?.key),
        });
      }
    }
    return states;
  }

  async myPermissions(projectId: string, keys: readonly string[]): Promise<Set<string>> {
    const response = await this.call(
      { op: 'myPermissions', projectId, permissions: keys.join(',') },
      myPermissionsSchema,
    );
    return new Set(keys.filter((key) => response.permissions[key]?.havePermission === true));
  }

  /** Of the given issues, those the caller may browse. At most 1,000 per call. */
  async browsableIssues(issueIds: readonly string[]): Promise<Set<string>> {
    const numeric = issueIds.filter((id) => /^\d+$/.test(id)).slice(0, 1000);
    if (numeric.length === 0) return new Set();
    const response = await this.call(
      {
        op: 'checkPermissions',
        body: {
          globalPermissions: [],
          projectPermissions: [
            { permissions: ['BROWSE_PROJECTS'], issues: numeric.map(Number), projects: [] },
          ],
        },
      },
      bulkPermissionsSchema,
    );
    const grant = response.projectPermissions.find((p) => p.permission === 'BROWSE_PROJECTS');
    return new Set((grant?.issues ?? []).map(String));
  }

  private async call<S extends z.ZodType>(call: JiraCall, schema: S): Promise<z.infer<S>> {
    for (let attempt = 1; ; attempt += 1) {
      const response = await this.transport.request(call);
      if (response.status >= 200 && response.status < 300) {
        const parsed = schema.safeParse(await response.json());
        if (!parsed.success) {
          const issue = parsed.error.issues[0];
          throw new JiraResponseError(call.op, `${issue?.path.join('.') ?? ''} ${issue?.message ?? ''}`.trim());
        }
        return parsed.data;
      }
      const outOfAttempts = attempt >= this.maxAttempts;
      if (response.status === 429) {
        const wait = response.retryAfterSeconds ?? DEFAULT_RETRY_AFTER_SECONDS;
        if (outOfAttempts || wait > this.maxInlineWaitSeconds) {
          throw new JiraRateLimitError(call.op, wait);
        }
        await this.sleep(wait * 1000);
        continue;
      }
      const error = new JiraApiError(call.op, response.status);
      if (!error.retryable || outOfAttempts) throw error;
      await this.sleep(250 * 2 ** (attempt - 1));
    }
  }
}

/** Reads Service Management values by their site-specific field IDs. Anything unexpected is left out. */
export function readServiceFields(raw: unknown, ids: ServiceFieldIds): ServiceFields {
  const fields = (raw as { fields?: Record<string, unknown> }).fields ?? {};
  const own = (id: string) => (Object.hasOwn(fields, id) ? fields[id] : undefined);
  const requestType = ids.requestType ? requestTypeValueSchema.safeParse(own(ids.requestType)) : null;
  const seconds = (value: { millis?: number | null } | null | undefined) =>
    typeof value?.millis === 'number' && value.millis >= 0 ? value.millis / 1000 : null;
  const slas: ServiceFields['slas'] = [];
  for (const sla of ids.slas) {
    const parsed = slaValueSchema.safeParse(own(sla.id));
    if (!parsed.success) continue;
    const cycles: SlaCycle[] = [];
    for (const cycle of parsed.data.completedCycles ?? []) {
      if (cycle) cycles.push({ goalSeconds: seconds(cycle.goalDuration), elapsedSeconds: seconds(cycle.elapsedTime), breached: cycle.breached ?? null, completed: true });
    }
    const ongoing = parsed.data.ongoingCycle;
    if (ongoing) cycles.push({ goalSeconds: seconds(ongoing.goalDuration), elapsedSeconds: seconds(ongoing.elapsedTime), breached: ongoing.breached ?? null, completed: false });
    if (cycles.length > 0) slas.push({ name: sla.name, cycles });
  }
  return { requestType: requestType?.success ? (requestType.data.requestType?.name ?? null) : null, slas };
}

export function toCategory(key: string | null | undefined): StateCategory {
  switch (key) {
    case 'new':
      return 'todo';
    case 'indeterminate':
      return 'in_progress';
    case 'done':
      return 'done';
    default:
      return 'unknown';
  }
}

function toProject(project: z.infer<typeof projectSchema>): ProjectSummary {
  return {
    id: project.id,
    key: project.key,
    name: project.name,
    typeKey: project.projectTypeKey ?? 'unknown',
  };
}
