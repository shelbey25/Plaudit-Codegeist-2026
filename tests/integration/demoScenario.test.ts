import { beforeAll, describe, expect, it } from 'vitest';
import type { SimulationConfig, SimulationResults } from '../../shared/schemas/simulation';
import { getLifecycleGroups, getSimulation, getSimulationSetup, loadSampleHistory, startSimulation } from '../../src/resolvers/handlers';
import { runAction } from '../../src/rovo/actions';
import { SAMPLE_NOTE } from '../../src/rovo/present';
import type { WorkflowModel } from '../../src/simulation/model';
import { createHarness, smallProject } from '../support/harness';
import { configFor } from '../support/simulation';

/**
 * The Codegeist demo, as a test. It loads the sample history a judge gets with
 * one click, then runs the three simulations in docs/codegeist-demo.md with
 * exactly the inputs the script types. Each beat of the story is asserted, so
 * a change that would break the demo fails here first. Run with DEMO_PRINT=1
 * to print the figures the script quotes.
 */

const inProject = { context: { jira: { projectKey: 'DEMO', projectId: 10042 } } };
type Any = Record<string, any>; // Agent results are untyped JSON by design.

/** Success means it pays for itself in the first year: the business test a manager would apply. */
const CRITERIA: SimulationConfig['criteria'] = { medianReduction: null, targetComplianceGain: null, positiveNetBenefit: true, lessWorkNoMoreRework: false };
const MONEY = { hourlyCost: 45, savingsRealization: 0.5 };

export const DEMO = {
  receptionistAsSold: (triage: string) => ({
    name: 'AI receptionist, as sold',
    technology: { name: 'AI receptionist', category: 'ai_support_agent' as const, targetStateId: triage, mode: 'automate' as const, adoptionRate: 0.7, successRate: 0.9, techMinutes: 1, waitingReduction: 0.8, humanTimeSaved: 0.5, reviewRate: 0.1, reviewMinutes: 2, recoveryMinutes: 10, implementationCost: 8000, monthlyCost: 900, costPerCase: 0.1 },
  }),
  receptionistRealistic: (triage: string) => ({
    name: 'AI receptionist, realistic',
    technology: {
      ...DEMO.receptionistAsSold(triage).technology,
      adoptionRate: 0.6,
      successRate: 0.8,
      reviewRate: 0.2,
      reviewMinutes: 3,
      recoveryMinutes: 15,
      sideEffects: [
        { kind: 'new_step' as const, label: 'Callers it got wrong complain', afterStateId: triage, appliesTo: 'failed' as const, chance: 0.5, workMinutes: 20, waitHours: 4 },
        { kind: 'slower_work' as const, label: 'Learning the new console', stateId: triage, extraShare: 0.3, lastingShare: 0.05, learningDays: 30 },
        { kind: 'training' as const, label: 'Training', hoursPerPerson: 3 },
      ],
    },
  }),
  draftingAssistant: (inProgress: string) => ({
    name: 'AI drafting assistant',
    technology: {
      name: 'AI drafting assistant', category: 'ai_support_agent' as const, targetStateId: inProgress, mode: 'assist' as const, adoptionRate: 0.8, successRate: 0.85, techMinutes: 1, humanTimeSaved: 0.35, waitingReduction: 0.2, reviewRate: 0, reviewMinutes: 0, recoveryMinutes: 10, implementationCost: 3000, monthlyCost: 400, costPerCase: 0.05,
      sideEffects: [{ kind: 'training' as const, label: 'Training', hoursPerPerson: 2 }],
    },
  }),
};

let h: ReturnType<typeof createHarness>;
let model: WorkflowModel;
const results: Record<string, SimulationResults> = {};

async function simulate(run: { name: string; technology: Partial<SimulationConfig['technology']> }): Promise<SimulationResults> {
  const config = configFor(model, { technology: run.technology, operations: MONEY, criteria: CRITERIA, run: { replications: 100, days: 30 } });
  const started = await startSimulation(h.deps, { name: run.name, config }, h.ctx);
  await h.drainSimulations();
  return (await getSimulation(h.deps, { runId: started.id }, h.ctx)).results!;
}

beforeAll(async () => {
  h = createHarness(smallProject(5));
  await loadSampleHistory(h.deps, {}, h.ctx);
  await h.drain();
  model = (await h.store.getModel('10042'))!;
  const id = (name: string) => model.states.find((s) => s.name === name)!.id;
  results.asSold = await simulate(DEMO.receptionistAsSold(id('Triage')));
  results.realistic = await simulate(DEMO.receptionistRealistic(id('Triage')));
  results.drafting = await simulate(DEMO.draftingAssistant(id('In progress')));
  if (process.env.DEMO_PRINT) print();
}, 300_000);

describe('the demo story', () => {
  it('1. a client services desk whose demand grew through the quarter', async () => {
    const snapshot = (await h.store.getSnapshot('10042'))!;
    expect(snapshot.sample).toBe(true);
    expect(snapshot.totals.cases).toBe(648);
    const weeks = snapshot.weekly.filter((w) => !w.partial).map((w) => w.arrivals);
    const average = (xs: number[]) => xs.reduce((sum, x) => sum + x, 0) / xs.length;
    expect(average(weeks.slice(-4))).toBeGreaterThan(average(weeks.slice(0, 4)) * 1.15);
  });

  it('2. each kind of work moves differently: bookings fast, onboarding slow and waiting on clients, billing reopened', async () => {
    const { groups } = await getLifecycleGroups(h.deps, { kind: 'tag' }, h.ctx);
    const tag = (name: string) => groups.find((g) => g.name === name)!;
    const median = (name: string) => tag(name).cycleTimeSeconds!.median;
    expect(groups[0]!.name).toBe('booking-client');
    expect(median('booking-client')).toBeLessThan(median('billing'));
    expect(median('onboarding')).toBe(Math.max(...groups.map((g) => g.cycleTimeSeconds!.median)));
    expect(tag('onboarding').timeByStatus[0]!.state.name).toBe('Waiting for client');
    const reopenRate = (name: string) => tag(name).reopened / tag(name).completed;
    expect(reopenRate('billing')).toBe(Math.max(...groups.map((g) => g.reopened / g.completed)));
  });

  it('3. a front desk, a back office, and one person in both; parent items and blockers held where history shows', async () => {
    const setup = await getSimulationSetup(h.deps, {}, h.ctx);
    const roles = setup.dependencies!.roles;
    expect(roles.find((r) => !r.shared && r.states.includes('Triage'))!.states).toEqual(['New request', 'Triage', 'Waiting for client']);
    expect(roles.find((r) => !r.shared && r.states.includes('In progress'))!.states).toEqual(['In progress', 'Quality check', 'Escalated']);
    expect(roles.filter((r) => r.shared)).toHaveLength(1);
    expect(setup.defaults.operations.roles!.enabled).toBe(true);
    expect(setup.defaults.operations.dependencies).toEqual({ blocked: true, children: true });
    expect(setup.readiness.ready).toBe(true);
  });

  it('4. the baseline reproduces history closely, and a busier later period it never saw fairly', () => {
    for (const r of Object.values(results)) {
      expect(Math.abs(r.validation.medianError!)).toBeLessThan(0.1);
      // Built from the quieter first two months, it is trusted but not exact on the busier last one. The app says so.
      expect(Math.abs(r.validation.holdout!.measures[0]!.error!)).toBeLessThan(0.25);
      expect(r.confidence!.data.level).toBe('medium');
    }
  });

  it('5. the AI receptionist the vendor pitches loses money, and pays only below a third of its price', () => {
    const r = results.asSold!;
    expect(r.recommendation.verdict).toBe('revise_technology');
    expect(r.financial.annualNetBenefit.ci95![1]).toBeLessThan(0);
    expect(r.technology.medianResolutionHours.mean).toBeLessThan(r.baseline.medianResolutionHours.mean);
    const cost = r.sensitivity!.parameters.find((p) => p.key === 'costMultiplier')!;
    expect(cost.breakEven!.value).toBeLessThan(0.34);
    const front = r.dependencies!.roles.find((x) => x.label === 'Group A')!;
    expect(front.handsOnHoursPerMonth.change.ci95![1]).toBeLessThan(0);
  });

  it('6. realistically, complaints and learning eat the front desk savings', () => {
    const asSold = results.asSold!;
    const realistic = results.realistic!;
    const saving = (r: SimulationResults) => r.dependencies!.roles.find((x) => x.label === 'Group A')!.handsOnHoursPerMonth.change.mean;
    expect(saving(realistic)).toBeGreaterThan(saving(asSold) * 0.25);
    expect(realistic.financial.annualNetBenefit.mean).toBeLessThan(asSold.financial.annualNetBenefit.mean);
    expect(realistic.sideEffects!.find((e) => e.kind === 'new_step')!.hoursPerMonth!.mean).toBeGreaterThan(1);
  });

  it('7. the drafting assistant for the back office pays back within a year: pilot it', () => {
    const r = results.drafting!;
    expect(r.recommendation.verdict).toBe('proceed_to_pilot');
    expect(r.financial.annualNetBenefit.ci95![0]).toBeGreaterThan(0);
    expect(r.financial.paybackMonths!).toBeLessThan(12);
    expect(r.probabilityOfSuccess!).toBeGreaterThanOrEqual(0.7);
    const back = r.dependencies!.roles.find((x) => x.label === 'Group B')!;
    expect(back.handsOnHoursPerMonth.change.mean).toBeLessThan(-20);
  });

  it('8. the agent says it is sample history before any figure', async () => {
    const summary = (await runAction('summary', h.deps, inProject)) as Any;
    expect(summary.historySource).toBe(SAMPLE_NOTE);
    expect(((await runAction('simulation', h.deps, inProject)) as Any).historySource).toBe(SAMPLE_NOTE);
  });
});

function print(): void {
  const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
  const summarise = (r: SimulationResults) => ({
    verdict: r.recommendation.verdict,
    medianHours: [round(r.baseline.medianResolutionHours.mean), round(r.technology.medianResolutionHours.mean)],
    withinTarget: [round(r.baseline.targetCompliance.mean * 100, 0), round(r.technology.targetCompliance.mean * 100, 0)],
    handsOnPerMonth: [round(r.baseline.humanHoursPerMonth.mean, 0), round(r.technology.humanHoursPerMonth.mean, 0)],
    net: round(r.financial.annualNetBenefit.mean, 0),
    netCi: r.financial.annualNetBenefit.ci95!.map((x) => round(x, 0)),
    payback: r.financial.paybackMonths && round(r.financial.paybackMonths),
    success: r.probabilityOfSuccess,
    costBreakEven: r.sensitivity!.parameters.find((p) => p.key === 'costMultiplier')!.breakEven,
    accuracyBreakEven: r.sensitivity!.parameters.find((p) => p.key === 'successRate')!.breakEven,
    roles: r.dependencies!.roles.map((x) => [x.label, round(x.handsOnHoursPerMonth.change.mean), x.utilization && [round(x.utilization.baseline.mean * 100, 0), round(x.utilization.technology.mean * 100, 0)]]),
    newTime: r.sideEffects?.map((e) => [e.label, e.hoursPerMonth && round(e.hoursPerMonth.mean)]),
    validation: [round(r.validation.medianError! * 100, 0), round(r.validation.holdout!.measures[0]!.error! * 100, 0)],
    confidence: r.confidence!.data.level,
    findings: r.dependencies!.findings,
  });
  process.stdout.write(`DEMO ${JSON.stringify({ asSold: summarise(results.asSold!), realistic: summarise(results.realistic!), drafting: summarise(results.drafting!) }, null, 1)}\n`);
}
