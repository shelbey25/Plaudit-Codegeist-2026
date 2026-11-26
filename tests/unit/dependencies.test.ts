import { describe, expect, it } from 'vitest';
import { generateProject } from '../../fixtures/syntheticJira';
import { beginImport } from '../../src/resolvers/handlers';
import { linkDirection } from '../../src/services/dependencies';
import { simulateReplication, teamPlan } from '../../src/simulation/engine';
import type { WorkflowModel } from '../../src/simulation/model';
import { rolePeople, toSetup } from '../../src/simulation/setup';
import { createHarness } from '../support/harness';
import { branchingModel, configFor, oneStepModel, ramp } from '../support/simulation';

const RANGE = { from: '2026-08-28T00:00:00.000Z', to: '2026-11-25T00:00:00.000Z' };

async function importedModel(count = 400) {
  const project = generateProject({ seed: 31, count, activity: true, ...RANGE });
  const h = createHarness(project);
  await beginImport(h.deps, RANGE, h.ctx);
  await h.drain();
  return { model: (await h.store.getModel('10042'))!, truth: project.truth.activity!, project };
}

describe('dependencies found in history', () => {
  it('reads which side of a link waits', () => {
    expect(linkDirection('is blocked by')).toBe('waits');
    expect(linkDirection('depends on')).toBe('waits');
    expect(linkDirection('blocks')).toBe('holds_up');
    expect(linkDirection('is depended on by')).toBe('holds_up');
    expect(linkDirection('is a dependency of')).toBe('holds_up');
    expect(linkDirection('relates to')).toBeNull();
    expect(linkDirection('duplicates')).toBeNull();
  });

  it('counts blocked work and parent items exactly as generated', async () => {
    const { model, truth } = await importedModel();
    const d = model.dependencies!;
    expect(d.blocked.cases).toBe(truth.blocked);
    expect(d.blocked.share).toBeCloseTo(truth.blocked / 400, 12);
    expect(d.blocked.outside).toBe(0);
    expect(d.blocked.lagHours).toHaveLength(11);
    expect(d.children.cases).toBe(truth.children);
    expect(d.children.others).toBe(truth.parents);
    // Lags never go below zero, and the quantiles are in order.
    expect(d.children.lagHours![0]).toBeGreaterThanOrEqual(0);
    expect([...d.children.lagHours!].sort((a, b) => a - b)).toEqual(d.children.lagHours);
    expect(d.children.lagHours![10]).toBeGreaterThan(0);
  });

  it('finds the front desk, the back office, and the one person who does both', async () => {
    const { model } = await importedModel();
    const name = (id: string) => model.states.find((s) => s.id === id)!.name;
    const roles = model.dependencies!.people.roles.map((r) => ({ states: r.stateIds.map(name).sort(), people: r.people, shared: r.shared }));
    const front = ['Triage', 'Waiting for customer', 'Waiting for support'];
    const back = ['Escalated', 'In progress', 'Pending review'];
    expect(roles).toContainEqual({ states: front, people: 3, shared: false });
    expect(roles).toContainEqual({ states: back, people: 5, shared: false });
    expect(roles).toContainEqual({ states: [...back, ...front].sort(), people: 1, shared: true });
    // Every move is someone's: the roles' moves add up to all of them.
    const people = model.dependencies!.people;
    people.stateIds.forEach((_, s) => expect(people.roles.reduce((sum, r) => sum + r.movesByState[s]!, 0)).toBe(people.moves[s]));
  });

  it('sees one role where everyone does everything, and leaves the team shared', async () => {
    const project = generateProject({ seed: 31, count: 200, ...RANGE });
    const h = createHarness(project);
    await beginImport(h.deps, RANGE, h.ctx);
    await h.drain();
    const model = (await h.store.getModel('10042'))!;
    expect(model.dependencies!.people.roles).toHaveLength(1);
    expect(toSetup(model).defaults.operations.roles).toEqual({ enabled: false, people: { 'role-1': expect.any(Number) } });
  });

  it('offers roles and holds by default when history has them', async () => {
    const { model } = await importedModel();
    const setup = toSetup(model);
    expect(setup.defaults.operations.dependencies).toEqual({ blocked: true, children: true });
    expect(setup.defaults.operations.roles!.enabled).toBe(true);
    const people = rolePeople(model);
    expect(Object.values(people).every((n) => n >= 1)).toBe(true);
    expect(setup.defaults.operations.peopleAvailable).toBe(Object.values(people).reduce((sum, n) => sum + n, 0));
    expect(setup.dependencies!.roles.map((r) => r.suggested)).toEqual(Object.values(people));
  });
});

/** A model whose cases wait on each other, with or without the holds switched on. */
function holdingModel(blockedShare: number, childShare: number): WorkflowModel {
  // Widely varying times, so a blocker often finishes after the work waiting on it would have.
  const model = oneStepModel({ arrivalsPerDay: 30, workMinutes: 10, quantiles: ramp(600, 30 * 3600), people: 30 });
  const relation = (share: number) => ({ cases: 10, share, others: 10, outside: 0, lagHours: Array.from({ length: 11 }, (_, i) => i * 0.5), heldHours: 2, respected: 1 });
  return {
    ...model,
    dependencies: {
      blocked: relation(blockedShare),
      children: relation(childShare),
      people: { stateIds: ['w'], handlers: [3], moves: [100], shared: [[100]], roles: [] },
    },
  };
}

describe('holds in the simulation', () => {
  const run = (model: WorkflowModel, holds: { blocked: boolean; children: boolean } | undefined, scenario: 'baseline' | 'technology' = 'baseline', rep = 0, technology = {}) =>
    simulateReplication(model, configFor(model, { operations: { dependencies: holds }, technology: { adoptionRate: 0, targetStateId: 'w', ...technology }, run: { days: 28 } }), scenario, rep);

  it('changes nothing when switched off', () => {
    const model = holdingModel(0.3, 0.3);
    const off = run(model, { blocked: false, children: false });
    const none = run({ ...model, dependencies: undefined }, undefined);
    expect({ ...off, groupBusyHours: [] }).toEqual({ ...none, groupBusyHours: [] });
    expect(off.blockedCases).toBe(0);
    expect(off.heldHours).toBe(0);
  });

  it('holds blocked work until its blocker closes, without anyone working on it', () => {
    const model = holdingModel(0.4, 0);
    const off = run(model, { blocked: false, children: false });
    const on = run(model, { blocked: true, children: false });
    expect(on.blockedCases).toBeGreaterThan(200);
    expect(on.heldHours).toBeGreaterThan(0);
    // Holding costs time, never hands-on work.
    expect(on.humanHours).toBeCloseTo(off.humanHours, 0);
    expect(on.meanResolutionHours).toBeGreaterThan(off.meanResolutionHours);
  });

  it('holds a parent until its children close', () => {
    const model = holdingModel(0, 0.5);
    const on = run(model, { blocked: false, children: true });
    expect(on.parentCases).toBeGreaterThan(100);
    expect(on.parentResolutionHours).toBeGreaterThan(on.meanResolutionHours);
  });

  it('draws the same relations in both scenarios, so faster blockers mean sooner closes', () => {
    const model = holdingModel(0.4, 0);
    const holds = { blocked: true, children: false };
    const base = run(model, holds, 'baseline', 3);
    const fast = run(model, holds, 'technology', 3, { adoptionRate: 1, successRate: 1, waitingReduction: 0.9 });
    expect(fast.blockedCases).toBe(base.blockedCases);
    expect(fast.blockedResolutionHours).toBeLessThan(base.blockedResolutionHours);
  });

  it('never deadlocks, whatever waits on what', () => {
    const model = holdingModel(0.9, 0.9);
    const on = run(model, { blocked: true, children: true }, 'baseline', 7);
    // Every case created early enough still closes inside the period.
    expect(on.backlogAtEnd).toBeLessThan(120);
    expect(Number.isFinite(on.blockedResolutionHours)).toBe(true);
  });
});

describe('roles in the simulation', () => {
  const twoRoles = (): WorkflowModel => {
    const model = branchingModel(20);
    const ids = model.states.filter((s) => s.category !== 'done').map((s) => s.id);
    const role = (id: string, states: string[], shared = false) => ({ id, stateIds: states, people: 2, moves: 10, share: 0.5, movesByState: ids.map((s) => (states.includes(s) ? 10 : 0)), shared });
    return {
      ...model,
      dependencies: {
        blocked: { cases: 0, share: 0, others: 0, outside: 0, lagHours: null, heldHours: null, respected: null },
        children: { cases: 0, share: 0, others: 0, outside: 0, lagHours: null, heldHours: null, respected: null },
        people: { stateIds: ids, handlers: ids.map(() => 2), moves: ids.map(() => 10), shared: ids.map(() => ids.map(() => 10)), roles: [role('role-1', ['t']), role('role-2', ['w', 'e', 'r'])] },
      },
    };
  };

  it('gives each role only its own statuses, and lets anyone do a status nobody staffed', () => {
    const model = twoRoles();
    const plan = teamPlan(model, { ...configFor(model).operations, roles: { enabled: true, people: { 'role-1': 1, 'role-2': 0 } } });
    expect(plan.map((g) => g.size)).toEqual([1, 0]);
    // Work, Escalated, and Review are nobody's, so the one person may do them.
    expect(plan[0]!.canDo).toEqual([true, true, true, true, true]);
    const operations = { ...configFor(model).operations, peopleAvailable: 3, roles: { enabled: false, people: {} } };
    expect(teamPlan(model, operations)).toEqual([{ size: 3, canDo: [true, true, true, true, true] }]);
  });

  it('reports busy hours per role, adding up to the whole team', () => {
    const model = twoRoles();
    const config = configFor(model, { operations: { peopleAvailable: 4, roles: { enabled: true, people: { 'role-1': 1, 'role-2': 3 } } }, technology: { adoptionRate: 0 }, run: { days: 28 } });
    const r = simulateReplication(model, config, 'baseline', 0);
    expect(r.groupBusyHours).toHaveLength(2);
    expect(r.groupBusyHours.reduce((sum, h) => sum + h, 0)).toBeCloseTo(r.humanHours, 6);
    // Triage takes 5 of the 70 minutes per case, so its one person is far less busy.
    expect(r.groupBusyHours[0]! / r.groupOpenHours[0]!).toBeLessThan(r.groupBusyHours[1]! / r.groupOpenHours[1]!);
  });

  it('queues work behind a role that is too small, even with others idle', () => {
    const model = twoRoles();
    const split = configFor(model, { operations: { peopleAvailable: 4, roles: { enabled: true, people: { 'role-1': 3, 'role-2': 1 } } }, technology: { adoptionRate: 0 }, run: { days: 28 } });
    const pooled = configFor(model, { operations: { peopleAvailable: 4, roles: { enabled: false, people: {} } }, technology: { adoptionRate: 0 }, run: { days: 28 } });
    expect(simulateReplication(model, split, 'baseline', 0).averageQueue).toBeGreaterThan(simulateReplication(model, pooled, 'baseline', 0).averageQueue * 2);
  });

  it('records time and hands-on work by status, which add up to the totals', () => {
    const model = twoRoles();
    const r = simulateReplication(model, configFor(model, { technology: { adoptionRate: 0 }, run: { days: 28 } }), 'baseline', 0);
    expect(r.stateHandsOnHours[4]).toBe(0);
    // Scheduled hands-on work is close to what people were busy with; work crossing the period's edges differs.
    expect(Math.abs(r.stateHandsOnHours.reduce((sum, h) => sum + h, 0) / r.humanHours - 1)).toBeLessThan(0.02);
    expect(r.stateVisits[0]).toBeGreaterThan(500);
    expect(r.stateHours[0]! / r.stateVisits[0]!).toBeGreaterThan(0);
  });
});

describe('changing the team size with roles', () => {
  it('scales every role to the new total, by largest remainder', async () => {
    const { scaleRoles } = await import('../../src/simulation/setup');
    expect(scaleRoles({ a: 2, b: 1, c: 1 }, 8)).toEqual({ a: 4, b: 2, c: 2 });
    expect(scaleRoles({ a: 1, b: 1, c: 1 }, 2)).toEqual({ a: 1, b: 1, c: 0 });
    expect(scaleRoles({ a: 3, b: 1 }, 5)).toEqual({ a: 4, b: 1 });
    expect(scaleRoles({ a: 0, b: 0 }, 3)).toEqual({ a: 2, b: 1 });
    expect(scaleRoles({}, 3)).toEqual({});
  });

  it('lets the sensitivity on people reach the roles', async () => {
    const { sensitivityParameter } = await import('../../src/simulation/sensitivity');
    const model = branchingModel(40);
    const ids = model.states.filter((st) => st.category !== 'done').map((st) => st.id);
    const role = (id: string, states: string[]) => ({ id, stateIds: states, people: 1, moves: 10, share: 0.5, movesByState: ids.map((x) => (states.includes(x) ? 10 : 0)), shared: false });
    const withRoles: WorkflowModel = {
      ...model,
      dependencies: {
        blocked: { cases: 0, share: 0, others: 0, outside: 0, lagHours: null, heldHours: null, respected: null },
        children: { cases: 0, share: 0, others: 0, outside: 0, lagHours: null, heldHours: null, respected: null },
        people: { stateIds: ids, handlers: ids.map(() => 1), moves: ids.map(() => 10), shared: ids.map(() => ids.map(() => 10)), roles: [role('role-1', ['t']), role('role-2', ['w', 'e', 'r'])] },
      },
    };
    const config = configFor(withRoles, { operations: { peopleAvailable: 2, roles: { enabled: true, people: { 'role-1': 1, 'role-2': 1 } } }, run: { days: 28, replications: 10 } });
    const reps = Array.from({ length: 10 }, (_, i) => [simulateReplication(withRoles, config, 'baseline', i), simulateReplication(withRoles, config, 'technology', i)] as const);
    const p = sensitivityParameter('peopleAvailable', withRoles, config, reps.map((r) => r[0]), reps.map((r) => r[1]));
    const median = (people: number) => p.points.find((x) => x.value === people)!.medianResolutionHours;
    // One person each for 40 cases a day of 70 minutes is overloaded; more people bring the time down.
    expect(median(4)).toBeLessThan(median(2) * 0.8);
  });
});

describe('the team queue', () => {
  it('stays fast when one role is swamped and its backlog grows', () => {
    const model = branchingModel(60);
    const ids = model.states.filter((s) => s.category !== 'done').map((s) => s.id);
    const role = (id: string, states: string[]) => ({ id, stateIds: states, people: 1, moves: 10, share: 0.5, movesByState: ids.map((s) => (states.includes(s) ? 10 : 0)), shared: false });
    const swamped: WorkflowModel = {
      ...model,
      dependencies: {
        blocked: { cases: 0, share: 0, others: 0, outside: 0, lagHours: null, heldHours: null, respected: null },
        children: { cases: 0, share: 0, others: 0, outside: 0, lagHours: null, heldHours: null, respected: null },
        people: { stateIds: ids, handlers: ids.map(() => 1), moves: ids.map(() => 10), shared: ids.map(() => ids.map(() => 10)), roles: [role('role-1', ['t']), role('role-2', ['w', 'e', 'r'])] },
      },
    };
    // One person for 60 cases a day of 65 minutes each: the back office falls far behind.
    const config = configFor(swamped, { operations: { peopleAvailable: 6, roles: { enabled: true, people: { 'role-1': 5, 'role-2': 1 } } }, technology: { adoptionRate: 0 }, run: { days: 60 } });
    const started = performance.now();
    const r = simulateReplication(swamped, config, 'baseline', 0);
    expect(r.backlogAtEnd).toBeGreaterThan(1000);
    expect(performance.now() - started).toBeLessThan(2000);
    // The swamped person never idles while their work waits.
    expect(r.groupBusyHours[1]! / r.groupOpenHours[1]!).toBeGreaterThan(0.99);
  });
});

describe('defaults and the held-out check', () => {
  it('holds work only where history shows the waiting happened', async () => {
    const { holdsByDefault } = await import('../../src/simulation/setup');
    const relation = { cases: 10, share: 0.1, others: 9, outside: 0, lagHours: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], heldHours: 3, respected: 0.8 };
    expect(holdsByDefault(relation)).toBe(true);
    expect(holdsByDefault({ ...relation, respected: 0.79 })).toBe(false);
    expect(holdsByDefault({ ...relation, respected: null })).toBe(false);
    expect(holdsByDefault({ ...relation, share: 0 })).toBe(false);
    expect(holdsByDefault({ ...relation, lagHours: null })).toBe(false);
  });

  it('counts a new step under the status it follows', () => {
    const model = oneStepModel({ arrivalsPerDay: 20, workMinutes: 10, quantiles: ramp(600, 3600), people: 20 });
    const step = { kind: 'new_step' as const, label: 'Complaints', afterStateId: 'w', appliesTo: 'all' as const, chance: 1, workMinutes: 30, waitHours: 0 };
    const config = configFor(model, { technology: { adoptionRate: 0, targetStateId: 'w', sideEffects: [step] }, run: { days: 28 } });
    const b = simulateReplication(model, config, 'baseline', 0);
    const t = simulateReplication(model, config, 'technology', 0);
    expect(t.stateHandsOnHours[0]! - b.stateHandsOnHours[0]!).toBeCloseTo(t.sideEffectHours[0]!, 6);
  });

  it('matches roles in earlier history by their statuses, keeping the sizes chosen', async () => {
    const { validateHoldout } = await import('../../src/simulation/holdout');
    const base = branchingModel(20);
    const ids = base.states.filter((s) => s.category !== 'done').map((s) => s.id);
    const role = (id: string, states: string[]) => ({ id, stateIds: states, people: 1, moves: 10, share: 0.5, movesByState: ids.map((x) => (states.includes(x) ? 10 : 0)), shared: false });
    const people = (roles: ReturnType<typeof role>[]) => ({ stateIds: ids, handlers: ids.map(() => 1), moves: ids.map(() => 10), shared: ids.map(() => ids.map(() => 10)), roles });
    const none = { cases: 0, share: 0, others: 0, outside: 0, lagHours: null, heldHours: null, respected: null };
    const full: WorkflowModel = { ...base, dependencies: { blocked: none, children: none, people: people([role('role-1', ['t']), role('role-2', ['w', 'e', 'r'])]) } };
    // Earlier history numbered the same two roles the other way round.
    const training: WorkflowModel = { ...base, dependencies: { blocked: none, children: none, people: people([role('role-1', ['w', 'e', 'r']), role('role-2', ['t'])]) } };
    const config = configFor(full, { operations: { peopleAvailable: 4, roles: { enabled: true, people: { 'role-1': 1, 'role-2': 3 } } }, run: { days: 28 } });
    const swapped = configFor(full, { operations: { peopleAvailable: 4, roles: { enabled: true, people: { 'role-1': 3, 'role-2': 1 } } }, run: { days: 28 } });
    const data = { trainingModel: training, trainingDays: 60, holdoutDays: 28, cases: [[0, 3600]] as [number, number | null][], completionsPerDay: 20, openAtEnd: 5 };
    const median = (c: typeof config, m?: WorkflowModel) => validateHoldout(data as never, c, m).measures[0]!.simulated!;
    // Matched by statuses, the training run gets 3 people for the work and 1 for triage, as chosen.
    expect(median(config, full)).toBeCloseTo(median(swapped), 6);
    // An even split differs from what earlier history would suggest, so it must be carried over, not replaced.
    const even = configFor(full, { operations: { peopleAvailable: 4, roles: { enabled: true, people: { 'role-1': 2, 'role-2': 2 } } }, run: { days: 28 } });
    expect(median(even, full)).not.toBeCloseTo(median(even), 3);
  });
});

describe('the team, step by step', () => {
  const open = { isOpen: () => true, nextOpen: (t: number) => t, openSeconds: (a: number, b: number) => b - a } as never;

  it('serves waiting work oldest first', async () => {
    const { Clock, Team } = await import('../../src/simulation/engine');
    const clock = new Clock(1e9);
    const team = new Team(clock, [{ size: 1, canDo: [true, true] }], 0, 1e9, open);
    const finished: string[] = [];
    clock.at(0, () => {
      team.work(100, () => finished.push('first'), 0);
      team.work(10, () => finished.push('second'), 1);
      team.work(10, () => finished.push('third'), 0);
      team.work(10, () => finished.push('fourth'), 1);
    });
    clock.run();
    expect(finished).toEqual(['first', 'second', 'third', 'fourth']);
  });

  it('gives work to specialists before people who work across roles', async () => {
    const { Clock, Team } = await import('../../src/simulation/engine');
    const clock = new Clock(1e9);
    const team = new Team(clock, [{ size: 1, canDo: [true, true] }, { size: 1, canDo: [true, false] }], 0, 1e9, open);
    clock.at(0, () => team.work(50, () => {}, 0));
    clock.run();
    team.finish();
    expect(team.groupBusy).toEqual([0, 50]);
  });
});

describe('edge cases in the engine', () => {
  it('never lets work wait in a loop, so every case created in good time closes', () => {
    // Every case takes an hour, so without loops nothing should be left open for long.
    const model = oneStepModel({ arrivalsPerDay: 30, workMinutes: 5, quantiles: Array.from({ length: 101 }, () => 3600), people: 30 });
    // With no lag, a case is both blocked by the one before it and a part of it, which would be a loop.
    const relation = { cases: 10, share: 0.9, others: 10, outside: 0, lagHours: Array.from({ length: 11 }, () => 0), heldHours: 2, respected: 1 };
    const looped: WorkflowModel = { ...model, dependencies: { blocked: relation, children: relation, people: { stateIds: ['w'], handlers: [1], moves: [1], shared: [[1]], roles: [] } } };
    const config = configFor(looped, { operations: { dependencies: { blocked: true, children: true } }, technology: { adoptionRate: 0, targetStateId: 'w' }, run: { days: 28 } });
    for (const rep of [0, 1, 2]) expect(simulateReplication(looped, config, 'baseline', rep).backlogAtEnd).toBeLessThan(60);
  });

  it('counts time in visits still open when the period ends', () => {
    // Every visit lasts 40 days, longer than the period, so none ends inside it.
    const model = oneStepModel({ arrivalsPerDay: 5, workMinutes: 5, quantiles: Array.from({ length: 101 }, () => 40 * 86_400), people: 5 });
    const r = simulateReplication(model, configFor(model, { technology: { adoptionRate: 0, targetStateId: 'w' }, run: { days: 28 } }), 'baseline', 0);
    expect(r.stateVisits[0]).toBeGreaterThan(100);
    // On average each visit begun in the period is open for about half of it.
    expect(r.stateHours[0]! / r.stateVisits[0]!).toBeGreaterThan(10 * 24);
  });
});
