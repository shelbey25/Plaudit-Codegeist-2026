import api, { route, type APIResponse, type Route } from '@forge/api';
import type { JiraCall, JiraHttpResponse, JiraTransport } from './client';

/**
 * Who a request is made as.
 *  - user: the person in the browser. Used for every access decision.
 *  - app:  the app's own account. Used only in background work, where Forge
 *          provides no user session, and only after a user check has passed.
 */
export type Identity = 'user' | 'app';

export class ForgeJiraTransport implements JiraTransport {
  constructor(private readonly identity: Identity) {}

  async request(call: JiraCall): Promise<JiraHttpResponse> {
    const { path, body } = toRequest(call);
    const requester = this.identity === 'user' ? api.asUser() : api.asApp();
    const response: APIResponse = await requester.requestJira(path, {
      method: body ? 'POST' : 'GET',
      headers: {
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return {
      status: response.status,
      retryAfterSeconds: parseRetryAfter(response.headers.get('Retry-After')),
      json: () => response.json(),
    };
  }
}

function toRequest(call: JiraCall): { path: Route; body?: Record<string, unknown> } {
  switch (call.op) {
    case 'searchIssues':
      return { path: route`/rest/api/3/search/jql`, body: call.body };
    case 'countIssues':
      return { path: route`/rest/api/3/search/approximate-count`, body: call.body };
    case 'bulkChangelogs':
      return { path: route`/rest/api/3/changelog/bulkfetch`, body: call.body };
    case 'checkPermissions':
      return { path: route`/rest/api/3/permissions/check`, body: call.body };
    case 'getProject':
      return { path: route`/rest/api/3/project/${call.projectId}` };
    case 'projectStatuses':
      return { path: route`/rest/api/3/project/${call.projectId}/statuses` };
    case 'searchProjects':
      return {
        path: route`/rest/api/3/project/search?query=${call.query}&startAt=${call.startAt}&maxResults=${call.maxResults}&orderBy=name`,
      };
    case 'listFields':
      return { path: route`/rest/api/3/field` };
    case 'issueWorklogs':
      return { path: route`/rest/api/3/issue/${call.issueId}/worklog?startAt=${call.startAt}&maxResults=${call.maxResults}` };
    case 'remoteLinks':
      return { path: route`/rest/api/3/issue/${call.issueId}/remotelink` };
    case 'issueComments':
      return { path: route`/rest/api/3/issue/${call.issueId}/comment?startAt=${call.startAt}&maxResults=${call.maxResults}&orderBy=created` };
    case 'myPermissions':
      return {
        path: route`/rest/api/3/mypermissions?projectId=${call.projectId}&permissions=${call.permissions}`,
      };
  }
}

/** Accepts both forms allowed by HTTP: delay in seconds, or a date. */
export function parseRetryAfter(value: string | null, now: number = Date.now()): number | null {
  if (value === null || value.trim() === '') return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, Math.ceil(seconds));
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, Math.ceil((date - now) / 1000));
}
