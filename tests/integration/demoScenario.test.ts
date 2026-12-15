import { beforeAll, describe, expect, it } from 'vitest';
import { sampleScenarios } from '../../shared/sampleScenarios';
import type { SimulationResults } from '../../shared/schemas/simulation';
import { beginImport, getLifecycleGroups, getSimulation, getSimulationSetup, loadSampleHistory, startSimulation } from '../../src/resolvers/handlers';
import { runAction } from '../../src/rovo/actions';
import { SAMPLE_NOTE } from '../../src/rovo/present';
import { KV_VALUE_LIMIT_BYTES } from '../../src/storage/kvPort';
import { createHarness, NOW, smallProject } from '../support/harness';

/**
 * The Codegeist demo, as a test. It loads the sample history a judge gets with
 * one click, then runs the editable examples in docs/codegeist-demo.md with
 * the same inputs a person can review and change. Each beat of the story is asserted, so
 * a change that would break the demo fails here first. Run with DEMO_PRINT=1
 * to print the figures the script quotes.
 */

const inProject = { context: { jira: { projectKey: 'DEMO', projectId: 10042 } } };
type Any = Record<string, any>; // Agent results are untyped JSON by design.

let h: ReturnType<typeof createHarness>;
const results: Record<string, SimulationResults> = {};

beforeAll(async () => {
  h = createHarness(smallProject(5));
  await loadSampleHistory(h.deps, {}, h.ctx);
  await h.drain();
  const setup = await getSimulationSetup(h.deps, {}, h.ctx);
  const examples = sampleScenarios(setup);
  expect(examples).toHaveLength(4);
  for (const { id, config } of examples) {
    const started = await startSimulation(h.deps, { name: id, config, importJobId: setup.importJobId }, h.ctx);
    await h.drainSimulations();
    results[id] = (await getSimulation(h.deps, { runId: started.id }, h.ctx)).results!;
  }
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

  it('changing only accuracy flips the decision and the stress test counts learning once', () => {
    const point = results.drafting!.sensitivity!.parameters.find((p) => p.key === 'successRate')!.breakEven!;
    expect(point.value).toBeGreaterThan(0.7);
    expect(point.value).toBeLessThan(0.85);
    expect(results.lowerAccuracy!.recommendation.verdict).toBe('revise_technology');
    expect(results.lowerAccuracy!.financial.annualNetBenefit.ci95![1]).toBeLessThan(0);
    expect(results.realistic!.financial.learning!.firstYearAdjustment).toBeGreaterThan(0);
    expect(results.realistic!.financial.learning!.monthTwelve).toBeCloseTo(results.realistic!.financial.learning!.afterLearning);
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
  process.stdout.write(`DEMO ${JSON.stringify({ asSold: summarise(results.asSold!), realistic: summarise(results.realistic!), drafting: summarise(results.drafting!), lowerAccuracy: summarise(results.lowerAccuracy!) }, null, 1)}\n`);
}

// Optional rehearsal against rolling dates. Keep the regular test suite deterministic and fast.
if (process.env.DEMO_WEEK === '1') {
  it('imports 5,000 synthetic Jira cases and finishes a standard run without sample presets', async () => {
    const site = createHarness(smallProject(5000));
    const startedAt = performance.now();
    await beginImport(site.deps, { from: '2026-08-28T00:00:00.000Z', to: '2026-11-25T00:00:00.000Z' }, site.ctx);
    await site.drain();
    const loadedAt = performance.now();
    const setup = await getSimulationSetup(site.deps, {}, site.ctx);
    expect((await site.store.getSnapshot('10042'))!.totals.cases).toBe(5000);
    expect(sampleScenarios(setup)).toHaveLength(0);
    const config = { ...setup.defaults, run: { days: 30, replications: 100, seed: 2026 } };
    const run = await startSimulation(site.deps, { name: 'Large project', config, importJobId: setup.importJobId }, site.ctx);
    await site.drainSimulations();
    const saved = await getSimulation(site.deps, { runId: run.id }, site.ctx);
    expect(saved.status).toBe('completed');
    expect(saved.results!.sensitivity!.parameters).toHaveLength(7);
    expect(saved.results!.financial.annualNetBenefit.mean).toBeLessThan(0);
    const largest = Array.from(site.kv.data.values()).reduce((n, value) => Math.max(n, Buffer.byteLength(value)), 0);
    expect(largest).toBeLessThanOrEqual(KV_VALUE_LIMIT_BYTES);
    process.stdout.write(`Local test doubles only | 5,000 items | import ${Math.round(loadedAt - startedAt)} ms | simulation ${Math.round(performance.now() - loadedAt)} ms | largest saved value ${largest} bytes\n`);
  }, 300_000);

  const today = new Date();
  const noon = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate(), 12);
  it.each(Array.from({ length: 7 }, (_, day) => new Date(noon + day * 86_400_000).toISOString()))(
    'keeps the decision change reproducible with the sample ending %s', async (end) => {
      const site = createHarness(smallProject(5));
      site.advance(Date.parse(end) - NOW);
      await loadSampleHistory(site.deps, {}, site.ctx);
      await site.drain();
      const setup = await getSimulationSetup(site.deps, {}, site.ctx);
      const examples = sampleScenarios(setup);
      expect(examples).toHaveLength(4);
      const figures: string[] = [];
      for (const { id, config } of examples) {
        const started = await startSimulation(site.deps, { name: id, config, importJobId: setup.importJobId }, site.ctx);
        await site.drainSimulations();
        const saved = await getSimulation(site.deps, { runId: started.id }, site.ctx);
        expect(saved.status).toBe('completed');
        const r = saved.results!;
        const net = Math.round(r.financial.annualNetBenefit.mean);
        figures.push(`${id} ${net}`);
        expect(r.recommendation.verdict, id).toBe(id === 'drafting' ? 'proceed_to_pilot' : 'revise_technology');
        if (id === 'drafting') {
          const point = r.sensitivity!.parameters.find((p) => p.key === 'successRate')!.breakEven!;
          expect(point.direction).toBe('above');
          expect(point.value).toBeGreaterThan(0.7);
          expect(point.value).toBeLessThan(0.85);
          figures.push(`break-even ${(100 * point.value).toFixed(1)}%`);
        }
      }
      process.stdout.write(`${end.slice(0, 10)} | ${figures.join(' | ')}\n`);
    }, 300_000,
  );
}
