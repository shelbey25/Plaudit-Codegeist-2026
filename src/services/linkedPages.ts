import type { JiraClient } from '../integrations/jira/client';
import type { ContextPage } from '../simulation/describe';

const SAMPLE = 25;
const MAX_PAGES = 8;
const PARALLEL = 5;
const CONFLUENCE = 'com.atlassian.confluence';

/**
 * The Confluence pages a team links to its recent work, by title, as the
 * person sees them. Jira records these as remote links on each work item, so
 * no Confluence permission is needed. Page content is not read.
 */
export async function linkedConfluencePages(client: JiraClient, caseIds: readonly string[], budgetMs: number, now: () => number): Promise<ContextPage[]> {
  // Newest first, as stored. Sample history has no Jira issues to ask about.
  const ids = caseIds.filter((id) => /^\d+$/.test(id)).slice(0, SAMPLE);
  const deadline = now() + budgetMs;
  const pages = new Map<string, { title: string; count: number }>();
  let checked = 0;
  for (let i = 0; i < ids.length && now() < deadline; i += PARALLEL) {
    const batch = ids.slice(i, i + PARALLEL);
    const results = await Promise.all(batch.map((id) => client.remoteLinks(id)));
    checked += batch.length;
    for (const links of results) {
      const seen = new Set<string>();
      for (const link of links ?? []) {
        const url = link?.object?.url ?? '';
        const isConfluence = link?.application?.type === CONFLUENCE || /\/wiki\//.test(url);
        const title = (link?.object?.title ?? '').replace(/[\p{Cc}<>]+/gu, ' ').trim().slice(0, 200);
        if (!isConfluence || !title) continue;
        const key = url || title;
        if (seen.has(key)) continue;
        seen.add(key);
        const page = pages.get(key) ?? { title, count: 0 };
        page.count += 1;
        pages.set(key, page);
      }
    }
  }
  return [...pages.values()]
    .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title))
    .slice(0, MAX_PAGES)
    .map((p) => ({ title: p.title, excerpt: `Linked from ${p.count} of the ${checked} most recent work items. Only the title is known.` }));
}
