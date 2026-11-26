import { describe, expect, it } from 'vitest';
import { generateProject } from '../../fixtures/syntheticJira';
import { beginImport, getSimulation, startSimulation } from '../../src/resolvers/handlers';
import { runAction } from '../../src/rovo/actions';
import { createHarness } from '../support/harness';
import { configFor } from '../support/simulation';

const RANGE = { from: '2026-08-28T00:00:00.000Z', to: '2026-11-25T00:00:00.000Z' };
const inProject = { context: { jira: { projectKey: 'DEMO', projectId: 10042 } } };
type Any = Record<string, any>; // Agent results are untyped JSON by design.

async function simulated(operations: Record<string, unknown> = {}) {
  const project = generateProject({ seed: 44, count: 700, activity: true, ...RANGE });
  const h = createHarness(project);
  await beginImport(h.deps, RANGE, h.ctx);
  await h.drain();
  const model = (await h.store.getModel('10042'))!;
  const triage = model.states.find((s) => s.name === 'Triage')!.id;
  const config = configFor(model, {
    technology: { targetStateId: triage, mode: 'automate', adoptionRate: 0.7, successRate: 0.85 },
    operations,
    run: { replications: 20, days: 30 },
  });
  const run = await startSimulation(h.deps, { name: 'Receptionist', config }, h.ctx);
  await h.drainSimulations();
  const view = await getSimulation(h.deps, { runId: run.id }, h.ctx);
  return { h, model, config, results: view.results! };
}

describe('dependencies and roles, end to end', () => {
  it('simulates roles and holds by default, and still matches history', async () => {
    const { config, results } = await simulated();
    expect(config.operations.roles!.enabled).toBe(true);
    expect(config.operations.dependencies).toEqual({ blocked: true, children: true });
    // Holding cases and splitting the team change the baseline only a little.
    expect(Math.abs(results.validation.medianError!)).toBeLessThan(0.2);
    expect(Math.abs(results.validation.throughputError!)).toBeLessThan(0.1);
  });

  it('says what the technology changes for each role and for work that waits on other work', async () => {
    const { results } = await simulated();
    const d = results.dependencies!;
    expect(d.rolesSimulated).toBe(true);
    const front = d.roles.find((r) => r.states.includes('Triage') && !r.states.includes('In progress'))!;
    const back = d.roles.find((r) => r.states.includes('In progress') && !r.states.includes('Triage'))!;
    // Triage is the front desk's, so the front desk gets time back and the back office barely changes.
    expect(front.shareOfTarget).toBeGreaterThan(0.6);
    expect(front.handsOnHoursPerMonth.change.ci95![1]).toBeLessThan(0);
    expect(Math.abs(back.handsOnHoursPerMonth.change.mean)).toBeLessThan(Math.abs(front.handsOnHoursPerMonth.change.mean));
    expect(front.utilization!.technology.mean).toBeLessThan(front.utilization!.baseline.mean);
    expect(d.sharedWith.map((x) => x.state)).toEqual(expect.arrayContaining(['Waiting for support']));

    const blocked = d.relations.find((r) => r.kind === 'blocked')!;
    expect(blocked.simulated).toBe(true);
    expect(blocked.resolutionHours!.change.mean).toBeLessThan(0);
    expect(d.relations.find((r) => r.kind === 'children')!.simulated).toBe(true);
    expect(d.findings.join(' ')).toMatch(/The people who move work out of Triage also make \d+% of the moves out of/);
    expect(d.findings.join(' ')).toMatch(/Work that waits on other work before it can close \(\d+% of items\): resolves .+ sooner on average \(95% confidence interval/);
  });

  it('splits hours by role from history when one shared team is simulated', async () => {
    const { results } = await simulated({ roles: { enabled: false, people: {} } });
    const d = results.dependencies!;
    expect(d.rolesSimulated).toBe(false);
    expect(d.roles.every((r) => r.utilization === null && r.peopleSimulated === null)).toBe(true);
    // Shares of each status's moves add to one, so the roles' hours add up to all hands-on hours.
    const sum = d.roles.reduce((total, r) => total + r.handsOnHoursPerMonth.baseline.mean, 0);
    expect(sum).toBeCloseTo(results.baseline.humanHoursPerMonth.mean, -1);
    expect(d.notes.join(' ')).toMatch(/One shared team was simulated/);
  });

  it('gives the agent the same intervals and findings', async () => {
    const { h } = await simulated();
    const answer = (await runAction('simulation', h.deps, inProject)) as Any;
    expect(answer.result.confidence.dataConfidence).toMatch(/^(High|Medium|Low), a heuristic rating/);
    expect(answer.result.confidence.precision[0]).toMatchObject({ measure: 'Median resolution time' });
    expect(answer.result.confidence.precision[0].interval95).toMatch(/ to /);
    expect(answer.result.whatElseItTouches.join(' ')).toMatch(/Triage/);
  });
});
