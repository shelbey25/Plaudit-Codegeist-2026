import { describe, expect, it } from 'vitest';
import { aiLabels, sameSideEffect } from '../../shared/aiLabels';
import type { SideEffect, SimulationConfig } from '../../shared/schemas/simulation';
import { analyze, oneTimeCost, trainingHours } from '../../src/simulation/analysis';
import { learningAdjustment, monthlyFinance, projectedPayback } from '../../src/simulation/finance';
import { DAY, simulateReplication, slowdownAt, WARMUP_DAYS } from '../../src/simulation/engine';
import { branchingModel, configFor, flat, oneStepModel } from '../support/simulation';

// One activity, 20 minutes of work per case, plenty of people, so queues never form.
const model = oneStepModel({ arrivalsPerDay: 20, workMinutes: 20, quantiles: flat(3600), people: 20 });
const base = (sideEffects: SideEffect[], technology: Partial<SimulationConfig['technology']> = {}) =>
  configFor(model, { technology: { adoptionRate: 0, sideEffects, ...technology }, run: { days: 28, replications: 10 } });
const run = (config: SimulationConfig, scenario: 'baseline' | 'technology', rep = 0) => simulateReplication(model, config, scenario, rep);
const slower = (over: Partial<Extract<SideEffect, { kind: 'slower_work' }>> = {}): SideEffect => ({ kind: 'slower_work', label: 'Slower', stateId: null, extraShare: 1, lastingShare: 1, learningDays: 0, ...over });
const step = (over: Partial<Extract<SideEffect, { kind: 'new_step' }>> = {}): SideEffect => ({ kind: 'new_step', label: 'Complaints', afterStateId: 'w', appliesTo: 'all', chance: 1, workMinutes: 30, waitHours: 0, ...over });

describe('slower work', () => {
  it('adds the stated share of hands-on time, and counts it', () => {
    const config = base([slower({ extraShare: 0.5, lastingShare: 0.5 })]);
    const b = run(config, 'baseline');
    const t = run(config, 'technology');
    // Work running across the start or end of the period is cut, so the match is close rather than exact.
    expect(Math.abs(t.humanHours / (b.humanHours * 1.5) - 1)).toBeLessThan(0.002);
    // Added hours are counted when work is scheduled, busy hours as it happens.
    expect(Math.abs(t.sideEffectHours[0]! / (b.humanHours * 0.5) - 1)).toBeLessThan(0.01);
    expect(b.sideEffectHours[0]).toBe(0);
  });

  it('adds slowdowns together rather than compounding them', () => {
    const config = base([slower({ extraShare: 0.5, lastingShare: 0.5 }), slower({ extraShare: 0.5, lastingShare: 0.5 })]);
    const b = run(config, 'baseline');
    const t = run(config, 'technology');
    expect(Math.abs(t.humanHours / (b.humanHours * 2) - 1)).toBeLessThan(0.005);
  });

  it('falls evenly from the first measured day while people learn', () => {
    const effect = slower({ extraShare: 1, lastingShare: 0.2, learningDays: 10 }) as Extract<SideEffect, { kind: 'slower_work' }>;
    const start = WARMUP_DAYS * DAY;
    expect(slowdownAt(effect, start - 1, start)).toBe(1);
    expect(slowdownAt(effect, start, start)).toBe(1);
    expect(slowdownAt(effect, start + 5 * DAY, start)).toBeCloseTo(0.6, 12);
    expect(slowdownAt(effect, start + 10 * DAY, start)).toBeCloseTo(0.2, 12);
    expect(slowdownAt(effect, start + 40 * DAY, start)).toBeCloseTo(0.2, 12);
    expect(slowdownAt({ ...effect, learningDays: 0 }, 0, start)).toBe(0.2);
  });

  it('over a learning period as long as the run, adds about half the first slowdown', () => {
    const config = base([slower({ extraShare: 1, lastingShare: 0, learningDays: 28 })]);
    const b = run(config, 'baseline');
    const t = run(config, 'technology');
    expect(t.humanHours / b.humanHours).toBeGreaterThan(1.4);
    expect(t.humanHours / b.humanHours).toBeLessThan(1.6);
  });

  it('applies only to the activity named', () => {
    const m = branchingModel(20);
    const config = configFor(m, { technology: { adoptionRate: 0, sideEffects: [slower({ stateId: 'r', extraShare: 1, lastingShare: 1 })] }, operations: { peopleAvailable: 50 }, run: { days: 28 } });
    const b = simulateReplication(m, config, 'baseline', 0);
    const t = simulateReplication(m, config, 'technology', 0);
    const reviewHours = t.sideEffectHours[0]!;
    expect(reviewHours).toBeGreaterThan(0);
    expect(t.humanHours - b.humanHours).toBeCloseTo(reviewHours, 6);
    // Review takes 10 of the 70 minutes per case, so the added share is far below double.
    expect(t.humanHours / b.humanHours).toBeLessThan(1.3);
  });
});

describe('new steps', () => {
  it('adds work and time to every case it follows', () => {
    const config = base([step()]);
    const b = run(config, 'baseline');
    const t = run(config, 'technology');
    expect(t.sideEffectCases[0]).toBeGreaterThan(400);
    expect(t.sideEffectHours[0]).toBeCloseTo(t.sideEffectCases[0]! * 0.5, 6);
    expect(t.humanHours - b.humanHours).toBeCloseTo(t.sideEffectHours[0]!, 0);
    expect(t.meanResolutionHours - b.meanResolutionHours).toBeCloseTo(0.5, 1);
  });

  it('waits the stated time on average before the work', () => {
    const config = base([step({ waitHours: 10, workMinutes: 0 })]);
    const b = run(config, 'baseline');
    const t = run(config, 'technology');
    expect(t.meanResolutionHours - b.meanResolutionHours).toBeGreaterThan(9);
    expect(t.meanResolutionHours - b.meanResolutionHours).toBeLessThan(11);
  });

  it('follows only the cases chosen: handled, failed, or all', () => {
    const handled = base([step({ appliesTo: 'handled' })], { adoptionRate: 0.5, successRate: 1, targetStateId: 'w' });
    const failed = base([step({ appliesTo: 'failed' })], { adoptionRate: 0.5, successRate: 1, targetStateId: 'w' });
    const all = base([step({ appliesTo: 'all' })], { adoptionRate: 0.5, successRate: 1, targetStateId: 'w' });
    const h = run(handled, 'technology').sideEffectCases[0]!;
    const a = run(all, 'technology').sideEffectCases[0]!;
    expect(run(failed, 'technology').sideEffectCases[0]).toBe(0);
    expect(h / a).toBeGreaterThan(0.4);
    expect(h / a).toBeLessThan(0.6);
    expect(run(base([step({ appliesTo: 'handled' })]), 'technology').sideEffectCases[0]).toBe(0);
  });

  it('follows failures only when the technology fails', () => {
    const config = (appliesTo: 'handled' | 'failed') => base([step({ appliesTo })], { adoptionRate: 1, successRate: 0.5, targetStateId: 'w' });
    const failed = run(config('failed'), 'technology').sideEffectCases[0]!;
    const handled = run(config('handled'), 'technology').sideEffectCases[0]!;
    expect(failed / handled).toBeGreaterThan(0.4);
    expect(failed / handled).toBeLessThan(0.6);
  });

  it('takes the chance stated', () => {
    const some = run(base([step({ chance: 0.25 })]), 'technology').sideEffectCases[0]!;
    const every = run(base([step({ chance: 1 })]), 'technology').sideEffectCases[0]!;
    expect(some / every).toBeGreaterThan(0.2);
    expect(some / every).toBeLessThan(0.3);
  });

  it('leaves every other random draw alone, so a step nobody takes changes nothing', () => {
    const none = run(base([]), 'technology');
    const unused = run(base([step({ chance: 0 })]), 'technology');
    expect({ ...unused, sideEffectHours: [], sideEffectCases: [] }).toEqual({ ...none, sideEffectHours: [], sideEffectCases: [] });
  });

  it('never changes the baseline', () => {
    expect(run(base([step(), slower()]), 'baseline')).toEqual({ ...run(base([]), 'baseline'), sideEffectHours: [0, 0], sideEffectCases: [0, 0] });
  });
});

describe('first-year learning projection', () => {
  const effect = slower({ extraShare: 0.5, lastingShare: 0.1, learningDays: 30 });
  const terms = {
    baselineHumanHours: 100, technologyHumanHours: 90, techCases: 0, hourlyCost: 10,
    savingsRealization: 1, monthlyCost: 20, costPerCase: 0, implementationCost: 200,
  };

  it.each([[30, 9, 90], [60, 12, 87]])('charges a 30-day ramp once when measuring %i days', (days, hours, technologyHumanHours) => {
    // 30 underlying hours of work each month, adding 9 hours in month one and 3 thereafter.
    const learning = learningAdjustment([effect], [hours], days);
    const money = monthlyFinance({ ...terms, technologyHumanHours, learning });
    expect(money.projected!.monthlyNet[0]).toBeCloseTo(80);
    expect(money.projected!.monthlyNet[1]).toBeCloseTo(140);
    expect(money.projected!.settledNet).toBeCloseTo(140);
    expect(money.annualNetBenefit).toBeCloseTo(80 + 11 * 140 - 200);
    expect(money.firstYearRoi).toBeCloseTo(1420 / 440);
    expect(money.paybackMonths).toBeCloseTo(1 + 120 / 140);
  });

  it('keeps flat costs and new steps fixed, with no cash credit at zero realization', () => {
    expect(learningAdjustment([step(), slower(), slower({ learningDays: 20 })], [15, 20, 30], 30)).toBeUndefined();
    const learning = learningAdjustment([step(), effect], [90, 9], 30);
    expect(learning!.settledHours).toBeCloseTo(6);
    const money = monthlyFinance({ ...terms, savingsRealization: 0, learning });
    expect(money.annualNetBenefit).toBe(-440);
    expect(money.paybackMonths).toBeNull();
  });

  it('handles overlapping effects, a rising rate, and learning beyond the first year', () => {
    const rising = slower({ extraShare: 0, lastingShare: 0.4, learningDays: 30 });
    const both = learningAdjustment([effect, rising], [9, 6], 30)!;
    expect(both.settledHours).toBeCloseTo(0);
    const long = learningAdjustment([slower({ extraShare: 1, lastingShare: 0, learningDays: 365 })], [30], 30)!;
    expect(long.monthlyHours[12]).toBeGreaterThan(long.monthlyHours[11]!);
    expect(long.monthlyHours[12]).toBeLessThan(long.settledHours);
    expect(projectedPayback(100, [-20, 20], 50)).toBeCloseTo(4);
  });
});

describe('training and money', () => {
  it('trains an explicit headcount independently of the concurrent staffing assumption', () => {
    const config = base([{ kind: 'training', label: 'Course', hoursPerPerson: 3, trainees: 9 }]);
    config.operations.peopleAvailable = 2;
    expect(trainingHours(config)).toBe(27);
    expect(oneTimeCost(config)).toBe(config.technology.implementationCost + 27 * config.operations.hourlyCost);
  });

  it('is paid once, for every person, at the hourly cost', () => {
    const config = configFor(model, {
      technology: { adoptionRate: 0, sideEffects: [{ kind: 'training', label: 'Course', hoursPerPerson: 6 }, { kind: 'training', label: 'Refresher', hoursPerPerson: 2 }] },
      operations: { peopleAvailable: 5, hourlyCost: 50 },
      run: { days: 14, replications: 10 },
    });
    expect(trainingHours(config)).toBe(40);
    expect(oneTimeCost(config)).toBe(config.technology.implementationCost + 2000);
    const reps = Array.from({ length: 10 }, (_, i) => [run(config, 'baseline', i), run(config, 'technology', i)] as const);
    const withTraining = analyze(model, config, reps.map((r) => r[0]), reps.map((r) => r[1]), 'assumed');
    const without = analyze(model, { ...config, technology: { ...config.technology, sideEffects: [] } }, reps.map((r) => r[0]), reps.map((r) => r[1]), 'assumed');
    expect(withTraining.financial.annualNetBenefit.mean).toBeCloseTo(without.financial.annualNetBenefit.mean - 2000, 6);
    expect(withTraining.financial).toMatchObject({ trainingHours: 40, trainingCost: 2000 });
    expect(withTraining.sideEffects!.map((e) => e.hoursPerMonth)).toEqual([null, null]);
    expect(withTraining.assumptions.find((a) => a.label === 'New time: Course')!.value).toBe('6 hours per person, 30 hours for 5 people, once');
  });

  it('reports what each cost added, and says so in the recommendation', () => {
    const config = base([step({ label: 'Complaints' }), slower({ label: 'New screen', extraShare: 0.2, lastingShare: 0.2 })]);
    const reps = Array.from({ length: 10 }, (_, i) => [run(config, 'baseline', i), run(config, 'technology', i)] as const);
    const r = analyze(model, config, reps.map((x) => x[0]), reps.map((x) => x[1]), 'assumed', { aiFields: ['sideEffects.1'] });
    expect(r.sideEffects!.map((e) => e.label)).toEqual(['Complaints', 'New screen']);
    expect(r.sideEffects![0]!.casesPerMonth!.mean).toBeGreaterThan(400);
    expect(r.sideEffects![1]!.casesPerMonth).toBeNull();
    expect(r.recommendation.reasons.join(' ')).toMatch(/adds about \d+ hands-on hours a month/);
    expect(r.assumptions.find((a) => a.label === 'New time: Complaints')!.source).toBe('assumed');
    expect(r.assumptions.find((a) => a.label === 'New time: New screen')!.source).toBe('ai_estimate');
  });
});

describe('AI labels', () => {
  const technology = configFor(model, { technology: { adoptionRate: 0.6, sideEffects: [step(), slower()] } }).technology;
  const origin = { technology, aiFields: ['adoptionRate', 'sideEffects.0', 'sideEffects.1'] };

  it('keeps labels on unchanged figures, wherever a cost now sits', () => {
    expect(aiLabels(origin, technology)).toEqual(['adoptionRate', 'sideEffects.0', 'sideEffects.1']);
    expect(aiLabels(origin, { ...technology, sideEffects: [slower(), step()] })).toEqual(['adoptionRate', 'sideEffects.0', 'sideEffects.1']);
  });

  it('drops a label when its figures change, but not when only its words do', () => {
    expect(aiLabels(origin, { ...technology, adoptionRate: 0.5, sideEffects: [step({ chance: 0.5 }), slower({ label: 'Renamed', reason: 'Edited' })] })).toEqual(['sideEffects.1']);
    expect(sameSideEffect(step(), step({ label: 'Other' }))).toBe(true);
    expect(sameSideEffect(step(), step({ workMinutes: 31 }))).toBe(false);
  });

  it('never labels a cost the AI did not draft, even with the same figures as a field name', () => {
    expect(aiLabels({ technology, aiFields: ['adoptionRate'] }, technology)).toEqual(['adoptionRate']);
    expect(aiLabels({ technology, aiFields: ['sideEffects.5'] }, technology)).toEqual([]);
  });
});
