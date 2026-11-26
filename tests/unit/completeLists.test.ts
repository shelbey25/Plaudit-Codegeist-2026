import { describe, expect, it } from 'vitest';
import type { EntryPage, JiraClient } from '../../src/integrations/jira/client';
import type { JiraIssue } from '../../src/integrations/jira/schemas';
import { completeLists, MAX_EXTRA_CALLS_PER_PAGE } from '../../src/services/importService';

const issue = (id: string, worklogTotal: number, commentTotal = 0): JiraIssue => ({
  id,
  key: `T-${id}`,
  fields: { worklog: { worklogs: [{}], total: worklogTotal }, comment: { comments: [], total: commentTotal } },
});

/** Pages of one entry each, so every entry costs a request. */
function client(pages: (id: string, startAt: number) => EntryPage | null) {
  const calls: string[] = [];
  const stub = {
    issueWorklogs: async (id: string, startAt: number) => (calls.push(`w:${id}:${startAt}`), pages(id, startAt)),
    issueComments: async (id: string, startAt: number) => (calls.push(`c:${id}:${startAt}`), pages(id, startAt)),
  };
  return { stub: stub as unknown as JiraClient, calls };
}

describe('reading the rest of long lists', () => {
  it('stops at the total, without asking for another page', async () => {
    const { stub, calls } = client((_, startAt) => ({ entries: [{ n: startAt }], total: 3 }));
    const extras = await completeLists(stub, [issue('1', 3)]);
    expect(calls).toEqual(['w:1:0', 'w:1:1', 'w:1:2']);
    expect(extras.get('1')).toEqual({ worklogs: [{ n: 0 }, { n: 1 }, { n: 2 }] });
  });

  it('stops at the budget, keeps what it read, and marks the list incomplete', async () => {
    const { stub, calls } = client((_, startAt) => ({ entries: [{ n: startAt }], total: 500 }));
    const extras = await completeLists(stub, [issue('1', 500), issue('2', 500, 9)]);
    expect(calls).toHaveLength(MAX_EXTRA_CALLS_PER_PAGE);
    expect(extras.get('1')).toMatchObject({ truncated: true });
    expect(extras.get('1')!.worklogs).toHaveLength(MAX_EXTRA_CALLS_PER_PAGE);
    // Nothing left for the second issue: its embedded part is kept and marked incomplete.
    expect(extras.get('2')).toEqual({ truncated: true });
  });

  it('marks a list that could not be read, and leaves complete lists alone', async () => {
    const { stub } = client(() => null);
    const extras = await completeLists(stub, [issue('1', 5), issue('2', 1)]);
    expect(extras.get('1')).toEqual({ truncated: true });
    expect(extras.has('2')).toBe(false);
  });
});
