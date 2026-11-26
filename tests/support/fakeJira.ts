import { SERVICE_FIELDS, type SyntheticProject } from '../../fixtures/syntheticJira';
import type { JiraCall, JiraHttpResponse, JiraTransport } from '../../src/integrations/jira/client';
import { parseJiraTimestamp } from '../../src/integrations/jira/timestamps';

export interface FakeJiraOptions {
  permissions?: string[];
  /** Changelog entries per page. Small values split one issue across pages. */
  changelogPageSize?: number;
  /** Repeats the first entry of each changelog page on the previous one. */
  duplicateChangelogs?: boolean;
  /** Issues hidden from this identity. */
  hiddenIssueIds?: Set<string>;
  /** Worklogs and comments embedded per issue in search results. Jira embeds a limited number. */
  embeddedLimit?: number;
  /** Status returned for worklog requests, for example 404 when time tracking is off. */
  worklogStatus?: number;
  /** Status returned for the field catalog. */
  fieldsStatus?: number;
  /** Remote links by issue ID. */
  remoteLinks?: Record<string, unknown[]>;
}

/** Stands in for Jira's HTTP API. For tests and local preview only. */
export class FakeJira implements JiraTransport {
  readonly calls: JiraCall[] = [];
  private readonly injected: { op: JiraCall['op']; status: number; retryAfter?: number }[] = [];

  constructor(
    public project: SyntheticProject,
    private readonly options: FakeJiraOptions = {},
  ) {}

  failNext(op: JiraCall['op'], status: number, retryAfter?: number): void {
    this.injected.push({ op, status, ...(retryAfter === undefined ? {} : { retryAfter }) });
  }

  async request(call: JiraCall): Promise<JiraHttpResponse> {
    this.calls.push(call);
    const index = this.injected.findIndex((failure) => failure.op === call.op);
    if (index !== -1) {
      const [failure] = this.injected.splice(index, 1);
      return respond(failure!.status, {}, failure!.retryAfter ?? null);
    }
    switch (call.op) {
      case 'searchIssues': {
        const { jql, maxResults, nextPageToken, fields } = call.body as { jql: string; maxResults: number; nextPageToken?: string; fields: string[] };
        const matches = this.match(jql);
        const start = nextPageToken ? Number(nextPageToken.slice(1)) : 0;
        const page = matches.slice(start, start + maxResults);
        const next = start + maxResults;
        const isLast = next >= matches.length;
        return respond(200, {
          issues: page.map(({ issue }) => ({
            ...issue,
            fields: Object.fromEntries(Object.entries(issue.fields).filter(([key]) => fields.includes(key)).map(([key, value]) => [key, this.embed(key, value)])),
          })),
          isLast,
          ...(isLast ? {} : { nextPageToken: `t${next}` }),
        });
      }
      case 'countIssues':
        return respond(200, { count: this.match((call.body as { jql: string }).jql).length });
      case 'bulkChangelogs': {
        const { issueIdsOrKeys, nextPageToken } = call.body as { issueIdsOrKeys: string[]; nextPageToken?: string };
        const all = this.project.issues
          .filter(({ issue }) => issueIdsOrKeys.includes(issue.id))
          .flatMap(({ issue, histories }) => histories.map((history) => ({ issueId: issue.id, history })));
        const size = this.options.changelogPageSize ?? 1000;
        const start = nextPageToken ? Number(nextPageToken.slice(1)) : 0;
        const end = start + size + (this.options.duplicateChangelogs ? 1 : 0);
        const grouped = new Map<string, unknown[]>();
        for (const { issueId, history } of all.slice(start, end)) {
          grouped.set(issueId, [...(grouped.get(issueId) ?? []), history]);
        }
        const next = start + size;
        return respond(200, {
          issueChangeLogs: [...grouped].map(([issueId, changeHistories]) => ({ issueId, changeHistories })),
          ...(next < all.length ? { nextPageToken: `c${next}` } : {}),
        });
      }
      case 'getProject':
        return [this.project.project.id, this.project.project.key].includes(call.projectId) ? respond(200, this.project.project) : respond(404, {});
      case 'searchProjects':
        return respond(200, { values: [this.project.project], isLast: true });
      case 'projectStatuses':
        return respond(200, [{ id: '1', name: 'Request', statuses: this.project.statuses }]);
      case 'myPermissions': {
        const held = this.options.permissions ?? ['BROWSE_PROJECTS', 'ADMINISTER_PROJECTS'];
        if (call.projectId !== this.project.project.id) return respond(404, {});
        return respond(200, {
          permissions: Object.fromEntries(call.permissions.split(',').map((key) => [key, { key, havePermission: held.includes(key) }])),
        });
      }
      case 'listFields':
        if (this.options.fieldsStatus) return respond(this.options.fieldsStatus, {});
        return respond(200, [
          { id: 'status', name: 'Status', custom: false, schema: { type: 'status', system: 'status' } },
          { id: 'labels', name: 'Labels', custom: false, schema: { type: 'array', system: 'labels' } },
          ...(this.project.truth.activity
            ? [
                { id: SERVICE_FIELDS.requestType, name: 'Request Type', custom: true, schema: { type: 'sd-customerrequesttype', custom: 'com.atlassian.servicedesk:vp-origin' } },
                { id: SERVICE_FIELDS.timeToResolution, name: 'Time to resolution', custom: true, schema: { type: 'sd-servicelevelagreement', custom: 'com.atlassian.servicedesk:sla-field' } },
                { id: SERVICE_FIELDS.timeToFirstResponse, name: 'Time to first response', custom: true, schema: { type: 'sd-servicelevelagreement', custom: 'com.atlassian.servicedesk:sla-field' } },
              ]
            : []),
        ]);
      case 'remoteLinks':
        if (this.options.hiddenIssueIds?.has(call.issueId)) return respond(404, {});
        return respond(200, this.options.remoteLinks?.[call.issueId] ?? []);
      case 'issueWorklogs':
      case 'issueComments': {
        if (call.op === 'issueWorklogs' && this.options.worklogStatus) return respond(this.options.worklogStatus, {});
        const found = this.project.issues.find(({ issue }) => issue.id === call.issueId);
        if (!found) return respond(404, {});
        const key = call.op === 'issueWorklogs' ? 'worklogs' : 'comments';
        const list = ((found.issue.fields[call.op === 'issueWorklogs' ? 'worklog' : 'comment'] as Record<string, unknown[]> | undefined)?.[key] ?? []) as unknown[];
        return respond(200, { startAt: call.startAt, maxResults: call.maxResults, total: list.length, [key]: list.slice(call.startAt, call.startAt + call.maxResults) });
      }
      case 'checkPermissions': {
        const request = call.body as { projectPermissions: { issues: number[] }[] };
        const issues = (request.projectPermissions[0]?.issues ?? []).filter((id) => !this.options.hiddenIssueIds?.has(String(id)));
        return respond(200, { globalPermissions: [], projectPermissions: [{ permission: 'BROWSE_PROJECTS', issues, projects: [] }] });
      }
    }
  }

  /** Jira embeds only the first worklogs and comments, with the total. */
  private embed(key: string, value: unknown): unknown {
    if ((key !== 'worklog' && key !== 'comment') || !value) return value;
    const listKey = key === 'worklog' ? 'worklogs' : 'comments';
    const list = (value as Record<string, unknown[]>)[listKey] ?? [];
    const limit = this.options.embeddedLimit ?? 20;
    return { startAt: 0, maxResults: limit, total: list.length, [listKey]: list.slice(0, limit) };
  }

  private match(jql: string) {
    const created = Number(/created <= (\d+)/.exec(jql)?.[1]);
    const updated = Number(/updated >= (\d+)/.exec(jql)?.[1]);
    if (!jql.includes(`project = ${this.project.project.id} `) || Number.isNaN(created) || Number.isNaN(updated)) {
      throw new Error(`FakeJira cannot evaluate: ${jql}`);
    }
    const time = (value: unknown) => Date.parse(parseJiraTimestamp(value)!);
    return this.project.issues
      .filter(({ issue }) => !this.options.hiddenIssueIds?.has(issue.id))
      .filter(({ issue }) => {
        const status = issue.fields.status as { statusCategory: { key: string } } | undefined;
        return time(issue.fields.created) <= created && (time(issue.fields.updated) >= updated || status?.statusCategory.key !== 'done');
      })
      .sort((a, b) => time(a.issue.fields.created) - time(b.issue.fields.created));
  }
}

function respond(status: number, body: unknown, retryAfter: number | null = null): JiraHttpResponse {
  // Round-trips through JSON, as a real response would.
  const text = JSON.stringify(body);
  return { status, retryAfterSeconds: retryAfter, json: async () => JSON.parse(text) };
}
