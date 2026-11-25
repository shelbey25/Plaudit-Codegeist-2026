import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { JiraCall } from '../../src/integrations/jira/client';

const requests: { identity: string; path: string; init: { method: string; body?: string } }[] = [];

vi.mock('@forge/api', () => {
  const client = (identity: string) => ({
    requestJira: async (path: { value: string }, init: { method: string; body?: string }) => {
      requests.push({ identity, path: path.value, init });
      return { status: 200, headers: { get: () => null }, json: async () => ({}) };
    },
  });
  return {
    default: { asUser: () => client('user'), asApp: () => client('app') },
    route: (parts: TemplateStringsArray, ...values: unknown[]) => ({
      value: parts.reduce((out, part, i) => out + part + (i < values.length ? encodeURIComponent(String(values[i])) : ''), ''),
    }),
  };
});

const { ForgeJiraTransport } = await import('../../src/integrations/jira/forgeTransport');

/** Method and path for each operation, checked against Atlassian's published OpenAPI document. */
const EXPECTED: [JiraCall, string, string][] = [
  [{ op: 'searchIssues', body: {} }, 'POST', '/rest/api/3/search/jql'],
  [{ op: 'countIssues', body: {} }, 'POST', '/rest/api/3/search/approximate-count'],
  [{ op: 'bulkChangelogs', body: {} }, 'POST', '/rest/api/3/changelog/bulkfetch'],
  [{ op: 'checkPermissions', body: {} }, 'POST', '/rest/api/3/permissions/check'],
  [{ op: 'getProject', projectId: '1' }, 'GET', '/rest/api/3/project/1'],
  [{ op: 'projectStatuses', projectId: '1' }, 'GET', '/rest/api/3/project/1/statuses'],
  [{ op: 'searchProjects', query: 'a b', startAt: 0, maxResults: 50 }, 'GET', '/rest/api/3/project/search?query=a%20b&startAt=0&maxResults=50&orderBy=name'],
  [{ op: 'myPermissions', projectId: '1', permissions: 'BROWSE_PROJECTS' }, 'GET', '/rest/api/3/mypermissions?projectId=1&permissions=BROWSE_PROJECTS'],
];

describe('ForgeJiraTransport', () => {
  beforeEach(() => {
    requests.length = 0;
  });

  it.each(EXPECTED)('sends %j', async (call, method, path) => {
    await new ForgeJiraTransport('user').request(call);
    expect(requests[0]).toMatchObject({ identity: 'user', path, init: { method } });
  });

  it('never calls the search endpoint that is being removed', () => {
    expect(EXPECTED.some(([, , path]) => path === '/rest/api/3/search')).toBe(false);
  });

  it('acts as the app only when asked to', async () => {
    await new ForgeJiraTransport('app').request({ op: 'getProject', projectId: '1' });
    expect(requests[0]!.identity).toBe('app');
  });
});
