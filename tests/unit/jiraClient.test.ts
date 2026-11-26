import { describe, expect, it, vi } from 'vitest';
import {
  JiraApiError,
  JiraClient,
  JiraRateLimitError,
  JiraResponseError,
  type JiraCall,
  type JiraTransport,
} from '../../src/integrations/jira/client';
import { parseRetryAfter } from '../../src/integrations/jira/forgeTransport';
import { FakeJira } from '../support/fakeJira';
import { smallProject } from '../support/harness';

const JQL = 'project = 10042 AND created <= 9999999999999 AND (updated >= 1 OR statusCategory != Done)';

function scripted(responses: { status: number; body?: unknown; retryAfter?: number }[]) {
  const calls: JiraCall[] = [];
  const transport: JiraTransport = {
    async request(call) {
      calls.push(call);
      const next = responses.shift() ?? { status: 200, body: {} };
      return { status: next.status, retryAfterSeconds: next.retryAfter ?? null, json: async () => next.body ?? {} };
    },
  };
  return { transport, calls };
}

describe('JiraClient pagination', () => {
  it('walks every search page and returns each issue once', async () => {
    const project = smallProject(95);
    const client = new JiraClient(new FakeJira(project));
    const seen: string[] = [];
    let token: string | null = null;
    let pages = 0;
    do {
      const page = await client.searchIssues(JQL, token, 20);
      seen.push(...page.issues.map((issue) => issue.id));
      token = page.nextPageToken;
      pages += 1;
    } while (token);
    expect(pages).toBe(5);
    expect(seen).toHaveLength(95);
    expect(new Set(seen).size).toBe(95);
  });

  it('merges one issue whose changelog spans pages, and drops repeated entries', async () => {
    const project = smallProject(30);
    const client = new JiraClient(new FakeJira(project, { changelogPageSize: 3, duplicateChangelogs: true }));
    const result = await client.changelogs(project.issues.map(({ issue }) => issue.id));
    for (const { issue, histories } of project.issues) {
      expect(result.get(issue.id)!.map((h) => h.id).sort()).toEqual(histories.map((h) => h.id).sort());
    }
  });

  it('stops when the last page is flagged, even if a token is present', async () => {
    const { transport } = scripted([{ status: 200, body: { issues: [], isLast: true, nextPageToken: 'x' } }]);
    expect((await new JiraClient(transport).searchIssues(JQL, null, 10)).nextPageToken).toBeNull();
  });

  it('fails rather than looping when changelog paging never ends', async () => {
    const transport: JiraTransport = {
      request: async () => ({ status: 200, retryAfterSeconds: null, json: async () => ({ issueChangeLogs: [], nextPageToken: 'same' }) }),
    };
    await expect(new JiraClient(transport).changelogs(['1'])).rejects.toBeInstanceOf(JiraResponseError);
  });

  it('makes no changelog request for no issues', async () => {
    const { transport, calls } = scripted([]);
    expect(await new JiraClient(transport).changelogs([])).toEqual(new Map());
    expect(calls).toHaveLength(0);
  });

  it('counts malformed issues instead of failing the page', async () => {
    const { transport } = scripted([{ status: 200, body: { issues: [{ id: '1' }, { id: '2', key: 'A-2', fields: {} }] } }]);
    const page = await new JiraClient(transport).searchIssues(JQL, null, 10);
    expect(page.issues.map((issue) => issue.id)).toEqual(['2']);
    expect(page.invalid).toBe(1);
  });

  it('requests no summary, description, or other free-text fields', async () => {
    const { transport, calls } = scripted([{ status: 200, body: { issues: [] } }]);
    await new JiraClient(transport).searchIssues(JQL, null, 10);
    const fields = (calls[0] as Extract<JiraCall, { op: 'searchIssues' }>).body.fields as string[];
    for (const forbidden of ['summary', 'description', 'environment', 'creator', '*all', '*navigable']) {
      expect(fields).not.toContain(forbidden);
    }
    // Comments and the reporter are read to count conversations. Their text and IDs are never stored: see the import tests.
    expect(fields).toEqual(expect.arrayContaining(['comment', 'reporter', 'worklog']));
  });

  it('asks for at most ten changelog fields, the documented maximum', async () => {
    const { transport, calls } = scripted([{ status: 200, body: {} }]);
    await new JiraClient(transport).changelogs(['1']);
    const body = (calls[0] as Extract<JiraCall, { op: 'bulkChangelogs' }>).body;
    expect((body.fieldIds as string[]).length).toBeLessThanOrEqual(10);
  });
});

describe('JiraClient resilience', () => {
  it('waits out a short rate limit and succeeds', async () => {
    const sleep = vi.fn(async () => {});
    const { transport } = scripted([{ status: 429, retryAfter: 2 }, { status: 200, body: { count: 4 } }]);
    expect(await new JiraClient(transport, { sleep }).countIssues(JQL)).toBe(4);
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it('hands a long rate limit back to the caller without sleeping', async () => {
    const sleep = vi.fn(async () => {});
    const { transport } = scripted([{ status: 429, retryAfter: 600 }]);
    await expect(new JiraClient(transport, { sleep }).countIssues(JQL)).rejects.toMatchObject({ retryAfterSeconds: 600 });
    expect(sleep).not.toHaveBeenCalled();
  });

  it('gives up after repeated short rate limits', async () => {
    const { transport } = scripted(Array.from({ length: 3 }, () => ({ status: 429, retryAfter: 1 })));
    await expect(new JiraClient(transport, { sleep: async () => {} }).countIssues(JQL)).rejects.toBeInstanceOf(JiraRateLimitError);
  });

  it('retries server errors', async () => {
    const { transport, calls } = scripted([{ status: 503 }, { status: 500 }, { status: 200, body: { count: 1 } }]);
    expect(await new JiraClient(transport, { sleep: async () => {} }).countIssues(JQL)).toBe(1);
    expect(calls).toHaveLength(3);
  });

  it.each([400, 401, 403, 404])('does not retry status %i', async (status) => {
    const { transport, calls } = scripted([{ status }]);
    await expect(new JiraClient(transport).countIssues(JQL)).rejects.toMatchObject({ status, retryable: false });
    expect(calls).toHaveLength(1);
  });

  it('reports an unexpected response shape', async () => {
    const { transport } = scripted([{ status: 200, body: { count: 'many' } }]);
    await expect(new JiraClient(transport).countIssues(JQL)).rejects.toBeInstanceOf(JiraResponseError);
  });

  it('marks 5xx as retryable', () => {
    expect(new JiraApiError('countIssues', 502).retryable).toBe(true);
  });
});

describe('browsableIssues', () => {
  it('returns only issues Jira confirms', async () => {
    const project = smallProject(5);
    const hidden = project.issues[1]!.issue.id;
    const client = new JiraClient(new FakeJira(project, { hiddenIssueIds: new Set([hidden]) }));
    const visible = await client.browsableIssues(project.issues.map(({ issue }) => issue.id));
    expect(visible.size).toBe(4);
    expect(visible.has(hidden)).toBe(false);
  });
});

describe('parseRetryAfter', () => {
  it('reads seconds, dates, and absence', () => {
    expect(parseRetryAfter('12')).toBe(12);
    expect(parseRetryAfter('Wed, 25 Nov 2026 12:00:30 GMT', Date.parse('2026-11-25T12:00:00Z'))).toBe(30);
    expect(parseRetryAfter(null)).toBeNull();
    expect(parseRetryAfter('soon')).toBeNull();
  });
});
