import { describe, expect, it } from 'vitest';
import { cloudIdFromInstallContext, collectOrganizationContext, contextInsights } from '../../src/integrations/graph/teamworkGraph';
import { FakeGraph, type FakeGraphOptions } from '../support/fakeGraph';

const CLOUD = '0b6c2b8e-3f0a-4d6e-9a51-2d3c4e5f6a7b';
const ari = (id: string) => `ari:cloud:jira:${CLOUD}:issue/${id}`;
const ids = Array.from({ length: 30 }, (_, i) => String(20_000 + i));
const goal = { id: 'ari:cloud:townsquare:x:goal/1', name: 'Halve time to resolve support requests', dueDateEndedAt: '2027-03-31T00:00:00.000Z' };
const collect = (options: FakeGraphOptions, extra: { sampleSize?: number; budgetMs?: number; now?: () => number } = {}) => {
  const graph = new FakeGraph(options);
  return { graph, result: collectOrganizationContext(graph, { cloudId: CLOUD, projectId: '10042', workItemIds: ids, budgetMs: 15_000, ...extra }) };
};

describe('organizational context from Teamwork Graph', () => {
  it('counts the people in linked teams once each, across pages, and keeps no identities', async () => {
    const many = Array.from({ length: 30 }, (_, i) => `ari:cloud:identity::user/${i}`);
    const { result, graph } = collect({
      teams: [
        { id: 'ari:cloud:identity::team/a', displayName: 'Service desk', members: many },
        { id: 'ari:cloud:identity::team/b', displayName: 'Escalations', members: [many[0]!, 'ari:cloud:identity::user/x'] },
      ],
    });
    const context = await result;
    expect(context.teams).toEqual([
      { name: 'Escalations', members: 2, membersComplete: true, otherProjects: [], moreProjects: false },
      { name: 'Service desk', members: 30, membersComplete: true, otherProjects: [], moreProjects: false },
    ]);
    expect(context.people).toBe(31);
    expect(JSON.stringify(context)).not.toContain('identity::user');
    expect(graph.calls[0]!.variables).toMatchObject({ spaceAri: `ari:cloud:jira:${CLOUD}:project/10042` });
  });

  it('summarizes goals and engineering work on the most recent work items', async () => {
    const { result } = collect({
      items: {
        [ari(ids[0]!)]: { goals: [goal], pullRequests: [{ status: 'MERGED' }, { status: 'OPEN' }] },
        [ari(ids[1]!)]: { goals: [goal, { id: 'g2', name: 'Old goal', archived: true }], deployments: [{ state: 'FAILED', environment: { type: 'PRODUCTION' } }] },
        [ari(ids[25]!)]: { goals: [{ id: 'g3', name: 'Outside the sample' }] },
      },
    });
    const context = await result;
    expect(context.sampledWorkItems).toBe(20);
    expect(context.workItemsWithGoals).toBe(2);
    expect(context.goals).toEqual([{ name: goal.name, due: '2027-03-31', workItems: 2 }]);
    expect(context.workItemsWithPullRequests).toBe(1);
    expect(context.pullRequests).toEqual({ open: 1, merged: 1, declined: 0, other: 0 });
    expect(context.deployments).toEqual({ total: 1, production: 1, failed: 1 });
  });

  it('keeps the queries a site supports, and says which it does not', async () => {
    const { result, graph } = collect({ unsupported: ['deployments'], items: { [ari(ids[3]!)]: { pullRequests: [{ status: 'DECLINED' }] } } });
    const context = await result;
    expect(context.sampledWorkItems).toBe(20);
    expect(context.pullRequests.declined).toBe(1);
    expect(context.notes).toContain('Deployments are not available from Teamwork Graph here.');
    const later = graph.calls.filter((c) => c.query.includes('plaudit_workItemContext')).slice(3);
    expect(later.every((c) => !c.query.includes('deployments:') && c.query.includes('goals:'))).toBe(true);
  });

  it('reports an unreachable graph as unknown, never as zero', async () => {
    const context = await collect({ status: 403 }).result;
    expect(context.reachable).toBe(false);
    expect(context.people).toBeNull();
    expect(contextInsights(context, { activePeople: 9, modelPeople: 3 })).toEqual(['Teamwork Graph could not be read, so team size and goals stay unknown.']);
  });

  it('says when no team is linked, and leaves team size unknown', async () => {
    const context = await collect({}).result;
    expect(context.people).toBeNull();
    expect(context.notes[0]).toMatch(/No Atlassian team is linked/);
    expect(contextInsights(context, { activePeople: 9, modelPeople: 3 })[0]).toMatch(/team size remains an assumption/);
  });

  it('stops sampling at the deadline, and says so', async () => {
    const clock = { now: 0 };
    const context = await collect({ delay: 1000, clock }, { budgetMs: 6000, now: () => clock.now }).result;
    expect(context.sampledWorkItems).toBeGreaterThan(0);
    expect(context.sampledWorkItems).toBeLessThan(20);
    expect(context.notes.join(' ')).toMatch(/Stopped after \d+ work items/);
  });

  it('relates teams and goals to the baseline in plain sentences', async () => {
    const context = await collect({
      teams: [{ id: 't', displayName: 'Service desk', members: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] }],
      items: { [ari(ids[0]!)]: { goals: [goal], pullRequests: [{ status: 'MERGED' }] } },
    }).result;
    const insights = contextInsights(context, { activePeople: 11, modelPeople: 2 });
    expect(insights).toEqual([
      'The team Service desk is linked to this project, with 8 members.',
      '11 people moved work items during the observed period.',
      'The simulation assumes 2 people working at any moment, out of 8 on the team, which allows for shifts, leave, and other work.',
      `1 of the 20 most recent work items contributes to goals: ${goal.name}. Use these to choose success criteria.`,
      '1 of the 20 most recent work items links to pull requests, so part of their hands-on time happens in development and review outside Jira, which worklogs may not show.',
    ]);
  });

  it('names the other Jira projects each linked team works in, leaving out this one and Confluence spaces', async () => {
    const jira = (id: string, key: string, name: string) => ({ __typename: 'JiraSpace' as const, id: `ari:cloud:jira:${CLOUD}:project/${id}`, key, name });
    const context = await collect({
      teams: [
        {
          id: 't',
          displayName: 'Service desk',
          members: ['a', 'b'],
          spaces: [jira('10042', 'SUP', 'Support'), jira('10050', 'BILL', 'Billing'), jira('10051', 'ONB', 'Onboarding'), { __typename: 'ConfluenceSpace', id: 'c', key: 'DOCS', name: 'Docs' }],
        },
        { id: 'u', displayName: 'Escalations', members: ['c'], spaces: [jira('10042', 'SUP', 'Support')] },
      ],
    }).result;
    expect(context.teams.map((t) => [t.name, t.otherProjects])).toEqual([
      ['Escalations', []],
      ['Service desk', [{ key: 'BILL', name: 'Billing' }, { key: 'ONB', name: 'Onboarding' }]],
    ]);
    expect(contextInsights(context, { activePeople: null, modelPeople: null })).toContain('Service desk also works in 2 other projects (Billing and Onboarding), so only part of its time goes to this one.');
  });

  it('says once when the projects a team works in cannot be read, rather than reporting none', async () => {
    const context = await collect({ unsupported: ['spaces'], teams: [{ id: 't', displayName: 'Service desk', members: ['a'] }] }).result;
    expect(context.teams[0]!.otherProjects).toBeNull();
    expect(context.people).toBe(1);
    expect(context.notes).toContain('The other projects linked teams work in could not be read here.');
    expect(contextInsights(context, { activePeople: null, modelPeople: null }).join(' ')).not.toMatch(/also works in/);
  });

  it('reads the site from Forge install context', () => {
    expect(cloudIdFromInstallContext(`ari:cloud:jira::site/${CLOUD}`)).toBe(CLOUD);
    expect(cloudIdFromInstallContext('ari:cloud:jira::site/../../x')).toBeNull();
    expect(cloudIdFromInstallContext(undefined)).toBeNull();
  });
});

describe('team size in a simulation', () => {
  it('labels people taken from the linked teams as from Atlassian', async () => {
    const { analyze } = await import('../../src/simulation/analysis');
    const { simulateReplication } = await import('../../src/simulation/engine');
    const { configFor, flat, oneStepModel } = await import('../support/simulation');
    const model = oneStepModel({ arrivalsPerDay: 5, workMinutes: 10, quantiles: flat(3600), people: 8 });
    const label = async (peopleFrom?: 'teams') => {
      const config = configFor(model, { operations: { peopleAvailable: 8, ...(peopleFrom ? { peopleFrom } : {}) }, run: { days: 7, replications: 10 } });
      const reps = Array.from({ length: 10 }, (_, i) => [simulateReplication(model, config, 'baseline', i), simulateReplication(model, config, 'technology', i)] as const);
      return analyze(model, config, reps.map((r) => r[0]), reps.map((r) => r[1]), 'assumed').assumptions.find((a) => a.label.startsWith('People'))!;
    };
    expect(await label('teams')).toMatchObject({ source: 'atlassian', value: '8, around the clock, the size of the linked teams' });
    expect(await label()).toMatchObject({ source: 'assumed', value: '8, around the clock' });
  });
});
