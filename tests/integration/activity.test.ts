import { describe, expect, it } from 'vitest';
import { generateProject, LOGGED_MINUTES } from '../../fixtures/syntheticJira';
import { beginImport } from '../../src/resolvers/handlers';
import { MAX_EXTRA_CALLS_PER_PAGE } from '../../src/services/importService';
import { runAction } from '../../src/rovo/actions';
import { quantile } from '../../src/services/statistics';
import { createHarness } from '../support/harness';
import type { FakeJiraOptions } from '../support/fakeJira';

const RANGE = { from: '2026-08-28T00:00:00.000Z', to: '2026-11-25T00:00:00.000Z' };
const inProject = { context: { jira: { projectKey: 'DEMO', projectId: 10042 } } };
type Any = Record<string, any>; // Agent results are untyped JSON by design.

async function imported(count = 300, app: FakeJiraOptions = {}, seed = 21) {
  const project = generateProject({ seed, count, activity: true, ...RANGE });
  const h = createHarness(project, { app });
  await beginImport(h.deps, RANGE, h.ctx);
  await h.drain();
  const snapshot = (await h.store.getSnapshot('10042'))!;
  return { ...h, project, truth: project.truth.activity!, activity: snapshot.activity!, job: (await h.store.getJob('10042'))! };
}

describe('importing work, conversations, links, and service targets', () => {
  it('reproduces the generator ground truth', async () => {
    const { activity: a, truth, job } = await imported();
    expect(job.status).toBe('completed');
    expect(a.available).toEqual({ work: true, conversation: true, links: true, serviceTargets: true, requestTypes: true, components: true, resolutions: true });
    expect(a.work.casesWithWork).toBe(truth.issuesWithWork);
    const loggedHours = Object.values(truth.workSecondsByStatus).reduce((sum, s) => sum + s, 0) / 3600;
    expect(a.work.hours).toBeCloseTo(loggedHours, 6);
    expect(a.conversation.messages).toBe(truth.comments);
    expect(a.conversation.requesterMessages).toBe(truth.requesterComments);
    const firsts = [...truth.firstResponseHours].sort((x, y) => x - y);
    expect(a.conversation.firstResponseSeconds!.median / 3600).toBeCloseTo(quantile(firsts, 0.5), 6);
    expect(a.conversation.hiddenFromRequester).toBeGreaterThan(0);
    expect(Object.fromEntries(a.links.map((l) => [l.name, l.count]))).toEqual(truth.links);
    expect(Object.fromEntries(a.resolutions.map((r) => [r.name, r.count]))).toEqual(truth.resolutions);
    expect(a.requestTypes.map((r) => r.name)).toContain('Reset my password');
    expect(a.components.map((c) => c.name)).toContain('Laptops');
    const resolution = a.serviceTargets.find((t) => t.name === 'Time to resolution')!;
    expect(resolution).toMatchObject({ completed: truth.slaCompleted, breached: truth.slaBreached });
    expect(resolution.met).toBeCloseTo((truth.slaCompleted - truth.slaBreached) / truth.slaCompleted, 12);
    expect(a.truncatedCases).toBe(0);
  });

  it('attributes logged work to the status it started in', async () => {
    const { activity: a, truth, project } = await imported();
    const name = (id: string) => project.statuses.find((s) => s.id === id)!.name;
    for (const [id, seconds] of Object.entries(truth.workSecondsByStatus)) {
      expect(a.work.byState.find((s) => s.state.name === name(id))!.hours).toBeCloseTo(seconds / 3600, 6);
    }
    expect(a.work.byState.find((s) => s.state.name === 'Waiting for customer')).toBeUndefined();
  });

  it('reads the rest of long lists, and gets the same answer', async () => {
    const full = await imported(15);
    const paged = await imported(15, { embeddedLimit: 1 });
    expect(paged.activity).toEqual(full.activity);
    expect(paged.appJira.calls.some((c) => c.op === 'issueWorklogs')).toBe(true);
    expect(paged.appJira.calls.some((c) => c.op === 'issueComments')).toBe(true);
  });

  it('stops reading long lists at a budget per page, and says the counts are lower bounds', async () => {
    const full = await imported(120);
    const paged = await imported(120, { embeddedLimit: 1 });
    // The first page of 100 uses its whole budget; the second, of 20, needs less.
    const extra = paged.appJira.calls.filter((c) => c.op === 'issueWorklogs' || c.op === 'issueComments').length;
    expect(extra).toBeGreaterThanOrEqual(MAX_EXTRA_CALLS_PER_PAGE);
    expect(extra).toBeLessThanOrEqual(MAX_EXTRA_CALLS_PER_PAGE * 2);
    expect(paged.activity.truncatedCases).toBeGreaterThan(0);
    expect(paged.activity.conversation.messages).toBeLessThan(full.activity.conversation.messages);
  });

  it('finishes when worklogs cannot be read, and says the counts are incomplete', async () => {
    const { activity: a, job } = await imported(120, { embeddedLimit: 1, worklogStatus: 404 });
    expect(job.status).toBe('completed');
    expect(a.truncatedCases).toBeGreaterThan(0);
    // The first embedded worklog of each issue is still counted.
    expect(a.work.casesWithWork).toBeGreaterThan(0);
  });

  it('finishes without request types or service targets when the field list is refused', async () => {
    const { activity: a, job } = await imported(80, { fieldsStatus: 403 });
    expect(job.status).toBe('completed');
    expect(a.available.requestTypes).toBe(false);
    expect(a.available.serviceTargets).toBe(false);
    expect(a.available.work).toBe(true);
  });

  it('offers components and request types as filters', async () => {
    const h = await imported(200);
    const groups = (await h.store.getGroupIndex('10042'))!.groups;
    expect(groups.some((g) => g.kind === 'component' && g.name === 'Laptops')).toBe(true);
    expect(groups.some((g) => g.kind === 'request_type' && g.name === 'Reset my password')).toBe(true);
  });
});

describe('hands-on time from logged work', () => {
  it('measures minutes per visit for each status from worklogs', async () => {
    const h = await imported(500);
    const model = (await h.store.getModel('10042'))!;
    expect(model.defaults.workSource).toBe('measured');
    for (const [id, minutes] of Object.entries(LOGGED_MINUTES)) {
      const state = model.states.find((s) => s.id === id)!;
      expect(model.defaults.workSourceByState![id]).toBe('measured');
      // Each logged visit has minutes times a factor from 0.5 to 1.5.
      expect(model.defaults.workMinutes[id]).toBeGreaterThan(minutes * 0.85);
      expect(model.defaults.workMinutes[id]).toBeLessThan(minutes * 1.15);
      expect(state).toBeTruthy();
    }
    // Nobody logs work while waiting for the customer.
    expect(model.defaults.workMinutes['11']).toBe(0);
    expect(model.warnings.join(' ')).toMatch(/work logged on \d+% of cases/);
  });

  it('keeps assumptions when too few cases log work', async () => {
    const project = generateProject({ seed: 4, count: 200, activity: true, ...RANGE });
    // Keep worklogs on one issue in ten.
    project.issues.forEach(({ issue }, i) => {
      if (i % 10 !== 0) {
        issue.fields.worklog = { startAt: 0, maxResults: 0, total: 0, worklogs: [] };
        issue.fields.timespent = null;
      }
    });
    const h = createHarness(project);
    await beginImport(h.deps, RANGE, h.ctx);
    await h.drain();
    const model = (await h.store.getModel('10042'))!;
    expect(model.defaults.workSource).toBe('assumed');
    expect(model.defaults.workMinutes['3']).toBe(20);
  });
});

describe('the agent with the new data', () => {
  it('reports work and conversations exactly, in the summary', async () => {
    const h = await imported();
    const result = (await runAction('summary', h.deps, inProject)) as Any;
    const view = result.result.workAndConversation;
    expect(view.conversation.issuesWhereTheRequesterReplied).toContain(String(h.activity.conversation.casesWithRequesterReply));
    expect(view.serviceTargets.map((t: Any) => t.name)).toEqual(['Time to first response', 'Time to resolution']);
  });

  it('walks through the steps in their usual order, with evidence', async () => {
    const h = await imported();
    const result = (await runAction('walkthrough', h.deps, inProject)) as Any;
    expect(result.status).toBe('OK');
    expect(result.rules[0]).toMatch(/Never say what the technology will achieve/);
    expect(result.result.steps.map((s: Any) => s.activity).slice(0, 3)).toEqual(['Waiting for support', 'Triage', 'In progress']);
    expect(result.result.steps[1].handsOnMinutesPerVisit).toMatch(/measured from logged work/);
    expect(result.result.technology).toMatch(/No draft yet/);
  });

  it('preserves a training headcount from Rovo across shifts and rejects fractional people', async () => {
    const h = await imported(200);
    await runAction('draft', h.deps, { ...inProject, name: 'Receptionist', targetActivity: 'Triage', mode: 'automate' } as never);
    const addTraining = (trainees: number) => runAction('addTimeCost', h.deps, {
      ...inProject, kind: 'training', label: 'Induction', otherFigures: `hoursPerPerson=2; trainees=${trainees}`,
    } as never);
    expect(await addTraining(1.5)).toMatchObject({ status: 'ERROR' });
    expect(await addTraining(9)).toMatchObject({ status: 'DRAFT_UPDATED', added: expect.stringContaining('18 hours for 9 people') });
    const [saved] = await h.store.listDrafts('10042');
    expect(saved!.technology.sideEffects).toMatchObject([{ trainees: 9, hoursPerPerson: 2 }]);
  });

  it('adds new time costs to a draft as AI estimates, and refuses impossible ones', async () => {
    const h = await imported(200);
    await runAction('draft', h.deps, { ...inProject, name: 'AI receptionist', targetActivity: 'Triage', mode: 'auto_resolve' } as never);
    const added = (await runAction('addTimeCost', h.deps, {
      ...inProject,
      kind: 'new_step',
      label: 'Handling complaints',
      activity: 'Triage',
      appliesTo: 'failed',
      percent: 40,
      minutes: 20,
      otherFigures: 'waitHours=4',
      reason: 'Customers whose request the receptionist got wrong will complain.',
    } as never)) as Any;
    expect(added).toMatchObject({ status: 'DRAFT_UPDATED', draft: 'AI receptionist', added: expect.stringContaining('40% of cases where it fails need 20 min') });
    const slower = (await runAction('addTimeCost', h.deps, { ...inProject, kind: 'slower_work', label: 'New interface', activity: 'all', percent: 30 } as never)) as Any;
    expect(slower.defaultsUsed).toEqual(['no lasting slowdown once learned', '30 days to learn']);
    const [draft] = await h.store.listDrafts('10042');
    expect(draft!.technology.sideEffects).toHaveLength(2);
    expect(draft!.aiFields).toEqual(expect.arrayContaining(['sideEffects.0', 'sideEffects.1']));
    expect(draft!.technology.sideEffects![1]).toMatchObject({ kind: 'slower_work', stateId: null, extraShare: 0.3, lastingShare: 0, learningDays: 30 });

    expect(await runAction('addTimeCost', h.deps, { ...inProject, kind: 'new_step', label: 'x', activity: 'Billing', percent: 5, minutes: 5 } as never)).toMatchObject({ status: 'ERROR', message: expect.stringContaining('Triage') });
    expect(await runAction('addTimeCost', h.deps, { ...inProject, kind: 'slower_work', label: 'x', percent: 10, otherFigures: 'lastingPercent=20' } as never)).toMatchObject({ status: 'ERROR', message: expect.stringContaining('cannot be more') });
    expect(await runAction('addTimeCost', h.deps, { ...inProject, kind: 'teleport', label: 'x' } as never)).toMatchObject({ status: 'ERROR', message: expect.stringContaining('slower_work, new_step, training') });
    expect(await runAction('addTimeCost', h.deps, { ...inProject, kind: 'training', label: 'x', otherFigures: 'hoursPerPerson=4', draftName: 'nope' } as never)).toMatchObject({ status: 'NO_DRAFT', drafts: ['AI receptionist'] });

    const walk = (await runAction('walkthrough', h.deps, inProject)) as Any;
    expect(walk.result.technology.newTimeCostsSoFar).toHaveLength(2);
    expect(walk.result.steps.find((s: Any) => s.activity === 'Triage').proposedTechnologyActsHere).toBe(true);
  });
});

describe('organizational context in the app', () => {
  it('reads teams and goals live as the viewer, relates them to the baseline, and stores nothing', async () => {
    const { FakeGraph } = await import('../support/fakeGraph');
    const { getOrganizationContext } = await import('../../src/resolvers/handlers');
    const h = await imported(120);
    const cloudId = '0b6c2b8e-3f0a-4d6e-9a51-2d3c4e5f6a7b';
    const graph = new FakeGraph({ teams: [{ id: 't', displayName: 'Service desk', members: ['a', 'b', 'c'] }] });
    const before = h.kv.data.size;
    const response = await getOrganizationContext({ ...h.deps, graph }, {}, { ...h.ctx, cloudId });
    expect(response.context.people).toBe(3);
    expect(response.context.sampledWorkItems).toBe(20);
    expect(response.insights[0]).toBe('The team Service desk is linked to this project, with 3 members.');
    expect(response.insights[1]).toMatch(/people moved work items during the observed period/);
    expect(h.kv.data.size).toBe(before);
    // The most recent imported issues are the ones checked.
    const sampled = graph.calls.filter((c) => c.query.includes('plaudit_workItemContext')).map((c) => String(c.variables.id));
    expect(sampled.every((id) => id.startsWith(`ari:cloud:jira:${cloudId}:issue/`))).toBe(true);
  });

  it('says plainly when Teamwork Graph is not available', async () => {
    const { getOrganizationContext } = await import('../../src/resolvers/handlers');
    const h = await imported(30);
    await expect(getOrganizationContext(h.deps, {}, h.ctx)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('adds teams and goals to the walkthrough when they can be read in chat, and carries on when not', async () => {
    const { FakeGraph } = await import('../support/fakeGraph');
    const h = await imported(120);
    const graph = new FakeGraph({ teams: [{ id: 't', displayName: 'Service desk', members: ['a', 'b'] }] });
    const withGraph = (await runAction('walkthrough', { ...h.deps, graph, cloudId: '0b6c2b8e-3f0a-4d6e-9a51-2d3c4e5f6a7b' }, inProject)) as Any;
    expect(withGraph.result.organization.teams).toEqual([{ team: 'Service desk', members: '2', alsoWorksIn: 'Only this project' }]);
    const without = (await runAction('walkthrough', h.deps, inProject)) as Any;
    expect(without.result.organization).toMatch(/Not available in chat/);
  });
});
