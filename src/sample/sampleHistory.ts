import type { TimeWindow } from '../../shared/schemas/api';
import { JiraClient, type JiraCall, type JiraHttpResponse, type JiraTransport } from '../integrations/jira/client';
import { CLIENT_SERVICES } from './clientServices';
import { generateProject, SERVICE_FIELDS, type RawIssue, type SyntheticProject } from './syntheticJira';

/**
 * Sample history: an invented client services desk, for trying Plaudit on a site
 * whose projects have no history yet. Jira cannot backdate status changes, so
 * a new site cannot be given real history quickly.
 *
 * It runs through the same import as Jira data, through a stand-in for Jira's
 * API, and every screen and agent answer says it is sample history.
 */
export const SAMPLE_DAYS = 90;
const SAMPLE_SEED = 2026;
/** Requests a day, about what a small service desk receives. */
const SAMPLE_PER_DAY = 7.2;
const SAMPLE_KEY = 'SAMPLE';
/** Jira issue IDs are numeric, so these can never be mistaken for a real issue. */
export const SAMPLE_ID_PREFIX = 'sample-';
const DAY_MS = 86_400_000;

export function isSampleCase(caseId: string): boolean {
  return caseId.startsWith(SAMPLE_ID_PREFIX);
}

export function sampleWindow(now: number): TimeWindow {
  return { from: new Date(now - SAMPLE_DAYS * DAY_MS).toISOString(), to: new Date(now).toISOString() };
}

export function sampleCount(window: TimeWindow): number {
  return Math.max(1, Math.round(((Date.parse(window.to) - Date.parse(window.from)) / DAY_MS) * SAMPLE_PER_DAY));
}

/** The same history every time for the same window, so each import step sees the same issues. */
export function sampleProject(projectId: string, window: TimeWindow): SyntheticProject {
  return generateProject({
    seed: SAMPLE_SEED,
    count: sampleCount(window),
    activity: true,
    from: window.from,
    to: window.to,
    idPrefix: SAMPLE_ID_PREFIX,
    keyPrefix: SAMPLE_KEY,
    project: { id: projectId, key: SAMPLE_KEY, name: 'Client Services (sample)' },
    profile: CLIENT_SERVICES,
  });
}

export function sampleClient(projectId: string, window: TimeWindow): JiraClient {
  return new JiraClient(new SampleJiraTransport(sampleProject(projectId, window)));
}

/** Answers the calls an import makes, from the sample project. Every issue in it matches the import's window. */
export class SampleJiraTransport implements JiraTransport {
  constructor(private readonly project: SyntheticProject) {}

  async request(call: JiraCall): Promise<JiraHttpResponse> {
    const issues = this.project.issues;
    switch (call.op) {
      case 'searchIssues': {
        const { maxResults, nextPageToken, fields } = call.body as { maxResults: number; nextPageToken?: string; fields: string[] };
        const start = nextPageToken ? Number(nextPageToken) : 0;
        const next = start + maxResults;
        const isLast = next >= issues.length;
        return respond(200, {
          issues: issues.slice(start, next).map(({ issue }) => only(issue, fields)),
          isLast,
          ...(isLast ? {} : { nextPageToken: String(next) }),
        });
      }
      case 'countIssues':
        return respond(200, { count: issues.length });
      case 'bulkChangelogs': {
        const wanted = new Set((call.body as { issueIdsOrKeys: string[] }).issueIdsOrKeys);
        return respond(200, {
          issueChangeLogs: issues.filter(({ issue }) => wanted.has(issue.id)).map(({ issue, histories }) => ({ issueId: issue.id, changeHistories: histories })),
        });
      }
      case 'getProject':
        return respond(200, this.project.project);
      case 'projectStatuses':
        return respond(200, [{ id: '1', name: 'Request', statuses: this.project.statuses }]);
      case 'myPermissions':
        return respond(200, { permissions: Object.fromEntries(call.permissions.split(',').map((key) => [key, { key, havePermission: true }])) });
      case 'listFields':
        return respond(200, [
          { id: SERVICE_FIELDS.requestType, name: 'Request Type', custom: true, schema: { type: 'sd-customerrequesttype', custom: 'com.atlassian.servicedesk:vp-origin' } },
          { id: SERVICE_FIELDS.timeToResolution, name: 'Time to resolution', custom: true, schema: { type: 'sd-servicelevelagreement', custom: 'com.atlassian.servicedesk:sla-field' } },
          { id: SERVICE_FIELDS.timeToFirstResponse, name: 'Time to first response', custom: true, schema: { type: 'sd-servicelevelagreement', custom: 'com.atlassian.servicedesk:sla-field' } },
        ]);
      case 'issueWorklogs':
      case 'issueComments': {
        // Search results already hold every entry, so these are only asked for if that changes.
        const found = issues.find(({ issue }) => issue.id === call.issueId);
        const key = call.op === 'issueWorklogs' ? 'worklogs' : 'comments';
        const list = ((found?.issue.fields[call.op === 'issueWorklogs' ? 'worklog' : 'comment'] as Record<string, unknown[]> | undefined)?.[key] ?? []) as unknown[];
        return respond(200, { startAt: call.startAt, maxResults: call.maxResults, total: list.length, [key]: list.slice(call.startAt, call.startAt + call.maxResults) });
      }
      default:
        // Searching projects and checking issue permissions are never asked of sample history.
        return respond(404, {});
    }
  }
}

function only(issue: RawIssue, fields: readonly string[]): RawIssue {
  return { ...issue, fields: Object.fromEntries(Object.entries(issue.fields).filter(([key]) => fields.includes(key))) };
}

function respond(status: number, body: unknown): JiraHttpResponse {
  const text = JSON.stringify(body);
  return { status, retryAfterSeconds: null, json: async () => JSON.parse(text) };
}
