import { z } from 'zod';
import type { OrganizationContext } from '../../../shared/schemas/api';

/**
 * Reads Atlassian's Teamwork Graph with curated queries, as the person viewing.
 * Results are filtered by that person's access, and a missing scope returns an
 * empty result rather than an error, so empty answers are reported as such,
 * never as zero. Only counts, team names, and goal names are kept.
 */
export interface GraphTransport {
  query(query: string, variables: Record<string, unknown>): Promise<{ status: number; body: unknown }>;
}

const PAGE = 25;
export const SAMPLE_SIZE = 20;
const MAX_MEMBER_PAGES = 8;
const CONCURRENCY = 5;

const connection = z.object({
  edges: z.array(z.object({ node: z.unknown() }).nullable().catch(null)).default([]),
  pageInfo: z.object({ hasNextPage: z.boolean().nullish(), endCursor: z.string().nullish() }).nullish(),
});
type Connection = z.infer<typeof connection>;
const response = z.object({ data: z.record(z.string(), z.unknown()).nullish(), errors: z.array(z.object({ message: z.string().nullish() })).nullish() });

const TEAMS = `query plaudit_teams($spaceAri: ID!, $after: String) {
  atlassianTeamsBySpace(spaceAri: $spaceAri, first: ${PAGE}, after: $after) {
    edges { node { __typename ... on AtlassianTeam { id displayName } } }
    pageInfo { hasNextPage endCursor }
  }
}`;
const MEMBERS = `query plaudit_teamMembers($teamAri: ID!, $after: String) {
  atlassianTeamMembers(teamAri: $teamAri, first: ${PAGE}, after: $after) {
    edges { node { __typename ... on AtlassianUser { id } } }
    pageInfo { hasNextPage endCursor }
  }
}`;
/** Spaces a team links to. Only Jira's are selected; Confluence spaces would need another scope. */
const SPACES = `query plaudit_teamSpaces($teamAri: ID!) {
  spacesByAtlassianTeam(teamAri: $teamAri, first: ${PAGE}) {
    edges { node { __typename ... on JiraSpace { id key name } } }
    pageInfo { hasNextPage endCursor }
  }
}`;
/** Per work item. Each is tried alone first, because one unsupported field fails a whole query. */
const ITEM_FIELDS = {
  goals: `goals: jiraWorkItemGoals(id: $id, first: ${PAGE}) { edges { node { __typename ... on AtlassianGoal { id name dueDateEndedAt archived } } } }`,
  pullRequests: `pullRequests: jiraWorkItemLinkedExternalPullRequests(id: $id, first: ${PAGE}) { edges { node { __typename ... on ExternalPullRequest { status } } } }`,
  deployments: `deployments: jiraWorkItemLinkedExternalDeployments(id: $id, first: ${PAGE}) { edges { node { __typename ... on ExternalDeployment { state environment { type } } } } }`,
} as const;
type ItemField = keyof typeof ITEM_FIELDS;
const itemQuery = (fields: readonly ItemField[]) => `query plaudit_workItemContext($id: ID!) {\n  ${fields.map((f) => ITEM_FIELDS[f]).join('\n  ')}\n}`;

const goalNode = z.object({ id: z.string(), name: z.string().min(1), dueDateEndedAt: z.string().nullish(), archived: z.boolean().nullish() });
const teamNode = z.object({ id: z.string(), displayName: z.string().nullish() });
const spaceNode = z.object({ id: z.string(), key: z.string().min(1), name: z.string().min(1) });
const prNode = z.object({ status: z.string().nullish() });
const deploymentNode = z.object({ state: z.string().nullish(), environment: z.object({ type: z.string().nullish() }).nullish() });

export class GraphError extends Error {}

/** One curated query. Throws GraphError when the whole request failed. */
async function run(transport: GraphTransport, query: string, variables: Record<string, unknown>): Promise<Record<string, unknown>> {
  const result = await transport.query(query, variables);
  const parsed = response.safeParse(result.body);
  if (result.status < 200 || result.status >= 300 || !parsed.success) throw new GraphError(`Teamwork Graph answered with status ${result.status}.`);
  if (!parsed.data.data) throw new GraphError(parsed.data.errors?.[0]?.message ?? 'Teamwork Graph returned no data.');
  return parsed.data.data;
}

const edgesOf = (data: Record<string, unknown>, key: string): Connection | null => {
  const parsed = connection.safeParse(data[key]);
  return parsed.success ? parsed.data : null;
};
const nodes = (c: Connection | null) => (c?.edges ?? []).flatMap((e) => (e ? [e.node] : []));

/** Runs tasks a few at a time, and stops starting new ones after the deadline. */
async function pool<T>(items: readonly T[], deadline: number, now: () => number, task: (item: T) => Promise<void>): Promise<boolean> {
  let next = 0;
  let late = false;
  const worker = async () => {
    while (next < items.length) {
      if (now() > deadline) {
        late = true;
        return;
      }
      const item = items[next++]!;
      await task(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
  return !late;
}

export interface CollectInput {
  cloudId: string;
  projectId: string;
  /** Most recent first. */
  workItemIds: readonly string[];
  sampleSize?: number;
  /** Milliseconds allowed, so a resolver or agent action finishes in time. */
  budgetMs: number;
  /** Why no work items are given, when it is not that history has yet to be imported. */
  noWorkItems?: string;
  now?: () => number;
}

export async function collectOrganizationContext(transport: GraphTransport, input: CollectInput): Promise<OrganizationContext> {
  const now = input.now ?? Date.now;
  const deadline = now() + input.budgetMs;
  const notes: string[] = [];
  const context: OrganizationContext = {
    fetchedAt: new Date(now()).toISOString(),
    reachable: true,
    teams: [],
    people: null,
    sampledWorkItems: 0,
    workItemsWithGoals: 0,
    goals: [],
    workItemsWithPullRequests: 0,
    pullRequests: { open: 0, merged: 0, declined: 0, other: 0 },
    workItemsWithDeployments: 0,
    deployments: { total: 0, production: 0, failed: 0 },
    notes,
  };

  // Teams linked to the project, and how many people are in them.
  const spaceAri = `ari:cloud:jira:${input.cloudId}:project/${input.projectId}`;
  try {
    const teams: { id: string; name: string }[] = [];
    let after: string | null = null;
    for (let page = 0; page < 4; page += 1) {
      const data = await run(transport, TEAMS, { spaceAri, after });
      const c = edgesOf(data, 'atlassianTeamsBySpace');
      for (const node of nodes(c)) {
        const team = teamNode.safeParse(node);
        if (team.success) teams.push({ id: team.data.id, name: (team.data.displayName ?? 'Unnamed team').slice(0, 120) });
      }
      after = c?.pageInfo?.hasNextPage ? (c.pageInfo.endCursor ?? null) : null;
      if (!after) break;
    }
    const memberIds = new Set<string>();
    let unidentified = 0;
    let peopleKnown = teams.length > 0;
    let projectsUnknown = 0;
    await pool(teams, deadline, now, async (team) => {
      let members = 0;
      let complete = false;
      try {
        let cursor: string | null = null;
        for (let page = 0; page < MAX_MEMBER_PAGES; page += 1) {
          const data = await run(transport, MEMBERS, { teamAri: team.id, after: cursor });
          const c = edgesOf(data, 'atlassianTeamMembers');
          for (const node of nodes(c)) {
            members += 1;
            const id = (node as { id?: unknown })?.id;
            if (typeof id === 'string') memberIds.add(id);
            else unidentified += 1;
          }
          cursor = c?.pageInfo?.hasNextPage ? (c.pageInfo.endCursor ?? null) : null;
          if (!cursor) {
            complete = true;
            break;
          }
        }
      } catch {
        peopleKnown = false;
      }
      if (!complete) peopleKnown = false;
      // The other Jira projects the team works in: its time is shared with them.
      let otherProjects: { key: string; name: string }[] | null = null;
      let moreProjects = false;
      try {
        const c = edgesOf(await run(transport, SPACES, { teamAri: team.id }), 'spacesByAtlassianTeam');
        if (c) {
          otherProjects = nodes(c).flatMap((node) => {
            const space = spaceNode.safeParse(node);
            return space.success && space.data.id !== spaceAri ? [{ key: space.data.key.slice(0, 20), name: space.data.name.slice(0, 120) }] : [];
          });
          moreProjects = c.pageInfo?.hasNextPage === true;
        }
      } catch {
        // Unknown, not none: said once below.
      }
      if (otherProjects === null) projectsUnknown += 1;
      context.teams.push({ name: team.name, members: complete || members > 0 ? members : null, membersComplete: complete, otherProjects, moreProjects });
    });
    context.teams.sort((a, b) => a.name.localeCompare(b.name));
    if (projectsUnknown > 0) notes.push(projectsUnknown === teams.length ? 'The other projects linked teams work in could not be read here.' : `The other projects of ${projectsUnknown} linked ${projectsUnknown === 1 ? 'team' : 'teams'} could not be read.`);
    // Member IDs are used only to avoid counting someone in two teams twice. They are not kept.
    context.people = peopleKnown ? memberIds.size + unidentified : null;
    if (teams.length === 0) notes.push('No Atlassian team is linked to this project, or you cannot see the linked teams.');
  } catch (error) {
    context.reachable = false;
    notes.push(error instanceof GraphError ? `Teamwork Graph could not be read: ${error.message}` : 'Teamwork Graph could not be read.');
    return context;
  }

  // Goals and engineering work linked to the most recent work items.
  const sample = input.workItemIds.slice(0, input.sampleSize ?? SAMPLE_SIZE);
  if (sample.length === 0) {
    notes.push(input.noWorkItems ?? 'Import history first, so recent work items can be checked for goals and linked engineering work.');
    return context;
  }
  const ari = (id: string) => `ari:cloud:jira:${input.cloudId}:issue/${id}`;
  const supported: ItemField[] = [];
  const probe = await Promise.all(
    (Object.keys(ITEM_FIELDS) as ItemField[]).map(async (field) => {
      try {
        return { field, data: await run(transport, itemQuery([field]), { id: ari(sample[0]!) }) };
      } catch {
        return { field, data: null };
      }
    }),
  );
  const goals = new Map<string, { name: string; due: string | null; workItems: number }>();
  const record = (data: Record<string, unknown>) => {
    context.sampledWorkItems += 1;
    const goalNodes = nodes(edgesOf(data, 'goals')).flatMap((n) => {
      const g = goalNode.safeParse(n);
      return g.success && !g.data.archived ? [g.data] : [];
    });
    if (goalNodes.length > 0) context.workItemsWithGoals += 1;
    for (const g of goalNodes) {
      const entry = goals.get(g.id) ?? { name: g.name.slice(0, 200), due: g.dueDateEndedAt ? g.dueDateEndedAt.slice(0, 10) : null, workItems: 0 };
      entry.workItems += 1;
      goals.set(g.id, entry);
    }
    const prs = nodes(edgesOf(data, 'pullRequests')).flatMap((n) => {
      const p = prNode.safeParse(n);
      return p.success ? [p.data] : [];
    });
    if (prs.length > 0) context.workItemsWithPullRequests += 1;
    for (const pr of prs) {
      const status = (pr.status ?? '').toUpperCase();
      if (status === 'OPEN' || status === 'DRAFT') context.pullRequests.open += 1;
      else if (status === 'MERGED') context.pullRequests.merged += 1;
      else if (status === 'DECLINED') context.pullRequests.declined += 1;
      else context.pullRequests.other += 1;
    }
    const deployments = nodes(edgesOf(data, 'deployments')).flatMap((n) => {
      const d = deploymentNode.safeParse(n);
      return d.success ? [d.data] : [];
    });
    if (deployments.length > 0) context.workItemsWithDeployments += 1;
    for (const d of deployments) {
      context.deployments.total += 1;
      if ((d.environment?.type ?? '').toUpperCase() === 'PRODUCTION') context.deployments.production += 1;
      if (['FAILED', 'ROLLED_BACK'].includes((d.state ?? '').toUpperCase())) context.deployments.failed += 1;
    }
  };
  const first: Record<string, unknown> = {};
  for (const { field, data } of probe) {
    if (data) {
      supported.push(field);
      Object.assign(first, data);
    }
  }
  if (supported.length === 0) {
    notes.push('Goals and linked engineering work could not be read for this project.');
    return context;
  }
  record(first);
  const query = itemQuery(supported);
  let failures = 0;
  const finished = await pool(sample.slice(1), deadline, now, async (id) => {
    try {
      record(await run(transport, query, { id: ari(id) }));
    } catch {
      failures += 1;
    }
  });
  if (!finished) notes.push(`Stopped after ${context.sampledWorkItems} work items to answer in time.`);
  if (failures > 0) notes.push(`${failures} work items could not be read.`);
  for (const field of Object.keys(ITEM_FIELDS) as ItemField[]) {
    if (!supported.includes(field)) notes.push(`${field === 'goals' ? 'Goals' : field === 'pullRequests' ? 'Pull requests' : 'Deployments'} are not available from Teamwork Graph here.`);
  }
  context.goals = [...goals.values()].sort((a, b) => b.workItems - a.workItems || a.name.localeCompare(b.name)).slice(0, 10);
  return context;
}

/** Sentences that relate the organizational context to the observed baseline. */
export function contextInsights(context: OrganizationContext, baseline: { activePeople: number | null; modelPeople: number | null }): string[] {
  const out: string[] = [];
  if (!context.reachable) return ['Teamwork Graph could not be read, so team size and goals stay unknown.'];
  const teamNames = context.teams.map((t) => t.name).join(', ');
  if (context.teams.length > 0 && context.people !== null) {
    out.push(`${context.teams.length === 1 ? `The team ${teamNames} is` : `${context.teams.length} teams (${teamNames}) are`} linked to this project, with ${context.people} ${context.people === 1 ? 'member' : 'members'}.`);
    for (const team of context.teams.filter((t) => (t.otherProjects?.length ?? 0) > 0).slice(0, 3)) {
      const names = team.otherProjects!.map((p) => p.name);
      const count = `${names.length}${team.moreProjects ? ' or more' : ''}`;
      const listed = names.length > 3 ? `${names.slice(0, 3).join(', ')}, and others` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
      out.push(`${team.name} also works in ${count} other ${names.length === 1 && !team.moreProjects ? 'project' : 'projects'} (${listed}), so only part of its time goes to this one.`);
    }
    if (baseline.activePeople !== null) out.push(`${baseline.activePeople} people moved work items during the observed period.`);
    if (baseline.modelPeople !== null) {
      out.push(
        baseline.modelPeople < context.people
          ? `The simulation assumes ${baseline.modelPeople} people working at any moment, out of ${context.people} on the team, which allows for shifts, leave, and other work.`
          : `The simulation assumes ${baseline.modelPeople} people working at any moment, at least the ${context.people} on the linked teams. Check whether others outside these teams also do this work.`,
      );
    }
  } else if (context.teams.length > 0) {
    out.push(`${teamNames} ${context.teams.length === 1 ? 'is' : 'are'} linked to this project, but their size could not be read.`);
  } else {
    out.push('No team is linked to this project in Atlassian, so team size remains an assumption. Linking the team to the project lets Plaudit compare it with the people seen in history.');
  }
  if (context.sampledWorkItems > 0) {
    const of = `of the ${context.sampledWorkItems} most recent work items`;
    const verb = (n: number, one: string, many: string) => (n === 1 ? one : many);
    out.push(
      context.workItemsWithGoals > 0
        ? `${context.workItemsWithGoals} ${of} ${verb(context.workItemsWithGoals, 'contributes', 'contribute')} to goals: ${context.goals.map((g) => g.name).join('; ')}. Use these to choose success criteria.`
        : `None ${of} is linked to a goal, so success criteria have to come from you.`,
    );
    if (context.workItemsWithPullRequests > 0) {
      out.push(`${context.workItemsWithPullRequests} ${of} ${verb(context.workItemsWithPullRequests, 'links', 'link')} to pull requests, so part of their hands-on time happens in development and review outside Jira, which worklogs may not show.`);
    }
    if (context.workItemsWithDeployments > 0) {
      out.push(`${context.workItemsWithDeployments} ${of} ${verb(context.workItemsWithDeployments, 'links', 'link')} to deployments${context.deployments.failed > 0 ? `, ${context.deployments.failed} of which failed or were rolled back` : ''}.`);
    }
  }
  return out;
}

/** "ari:cloud:jira::site/<cloudId>", as Forge passes it to functions, to the cloud ID. */
export function cloudIdFromInstallContext(installContext: unknown): string | null {
  if (typeof installContext !== 'string') return null;
  const match = /^ari:cloud:[a-z]+::site\/([0-9a-f-]{36})$/.exec(installContext);
  return match ? match[1]! : null;
}
