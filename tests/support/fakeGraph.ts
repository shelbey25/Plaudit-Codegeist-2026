import type { GraphTransport } from '../../src/integrations/graph/teamworkGraph';

export interface FakeTeam {
  id: string;
  displayName: string;
  members: string[];
  /** Jira and Confluence spaces the team links to. */
  spaces?: { __typename: 'JiraSpace' | 'ConfluenceSpace'; id: string; key: string; name: string }[];
}
export interface FakeItem {
  goals?: { id: string; name: string; dueDateEndedAt?: string | null; archived?: boolean }[];
  pullRequests?: { status: string }[];
  deployments?: { state: string; environment: { type: string } }[];
}
export interface FakeGraphOptions {
  teams?: FakeTeam[];
  /** By work item ARI. */
  items?: Record<string, FakeItem>;
  /** Curated fields the site does not support. */
  unsupported?: ('goals' | 'pullRequests' | 'deployments' | 'spaces')[];
  status?: number;
  /** Milliseconds each call advances the fake clock. */
  delay?: number;
  clock?: { now: number };
}

/** Stands in for Teamwork Graph's curated queries. Pages of 25, as the real API. */
export class FakeGraph implements GraphTransport {
  readonly calls: { query: string; variables: Record<string, unknown> }[] = [];
  constructor(private readonly options: FakeGraphOptions = {}) {}

  async query(query: string, variables: Record<string, unknown>) {
    this.calls.push({ query, variables });
    if (this.options.clock) this.options.clock.now += this.options.delay ?? 0;
    if (this.options.status) return { status: this.options.status, body: {} };
    const page = <T>(list: T[], after: unknown) => {
      const start = typeof after === 'string' ? Number(after) : 0;
      const slice = list.slice(start, start + 25);
      const next = start + 25 < list.length ? String(start + 25) : null;
      return { edges: slice.map((node) => ({ node })), pageInfo: { hasNextPage: next !== null, endCursor: next } };
    };
    if (query.includes('plaudit_teams')) {
      const teams = (this.options.teams ?? []).map((t) => ({ __typename: 'AtlassianTeam', id: t.id, displayName: t.displayName }));
      return { status: 200, body: { data: { atlassianTeamsBySpace: page(teams, variables.after) } } };
    }
    if (query.includes('plaudit_teamMembers')) {
      const team = (this.options.teams ?? []).find((t) => t.id === variables.teamAri);
      const members = (team?.members ?? []).map((id) => ({ __typename: 'AtlassianUser', id }));
      return { status: 200, body: { data: { atlassianTeamMembers: page(members, variables.after) } } };
    }
    if (query.includes('plaudit_teamSpaces')) {
      if (this.options.unsupported?.includes('spaces')) return { status: 200, body: { data: null, errors: [{ message: 'Cannot query field "spacesByAtlassianTeam" on type "Query".' }] } };
      const team = (this.options.teams ?? []).find((t) => t.id === variables.teamAri);
      // Confluence spaces come back without fields, as the query selects only Jira's.
      const spaces = (team?.spaces ?? []).map((space) => (space.__typename === 'JiraSpace' ? space : { __typename: space.__typename }));
      return { status: 200, body: { data: { spacesByAtlassianTeam: page(spaces, null) } } };
    }
    if (query.includes('plaudit_workItemContext')) {
      const fields = (['goals', 'pullRequests', 'deployments'] as const).filter((f) => query.includes(`${f}:`));
      if (fields.some((f) => this.options.unsupported?.includes(f))) {
        return { status: 200, body: { data: null, errors: [{ message: 'Cannot query field on type Query' }] } };
      }
      const item = this.options.items?.[String(variables.id)] ?? {};
      const typed = {
        goals: (item.goals ?? []).map((g) => ({ __typename: 'AtlassianGoal', ...g })),
        pullRequests: (item.pullRequests ?? []).map((p) => ({ __typename: 'ExternalPullRequest', ...p })),
        deployments: (item.deployments ?? []).map((d) => ({ __typename: 'ExternalDeployment', ...d })),
      };
      return { status: 200, body: { data: Object.fromEntries(fields.map((f) => [f, page(typed[f] as unknown[], null)])) } };
    }
    return { status: 200, body: { data: null, errors: [{ message: 'Unknown query' }] } };
  }
}
