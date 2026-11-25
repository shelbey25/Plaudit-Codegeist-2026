import { describe, expect, it } from 'vitest';
import { simulationConfigSchema } from '../../shared/schemas/simulation';
import { analyze, spread, usd } from '../../src/simulation/analysis';
import { simulateReplication, type ReplicationMetrics, type Scenario } from '../../src/simulation/engine';
import { breakEvenRealization, monthlyFinance } from '../../src/simulation/finance';
import type { WorkflowModel } from '../../src/simulation/model';
import { fromQuantiles, mulberry32, poisson } from '../../src/simulation/random';
import { branchingModel, configFor, flat, oneStepModel, ramp } from '../support/simulation';

const runMany = (model: WorkflowModel, config: ReturnType<typeof configFor>, scenario: Scenario, reps = config.run.replications) =>
  Array.from({ length: reps }, (_, rep) => simulateReplication(model, config, scenario, rep));
const mean = (rows: ReplicationMetrics[], key: keyof ReplicationMetrics) => spread(rows.map((r) => r[key] as number)).mean;

describe('random numbers', () => {
  it('Poisson draws have the right mean and variance', () => {
    const rng = mulberry32(1);
    const draws = Array.from({ length: 20_000 }, () => poisson(rng, 7.5));
    const m = draws.reduce((s, x) => s + x, 0) / draws.length;
    const v = draws.reduce((s, x) => s + (x - m) ** 2, 0) / draws.length;
    expect(m).toBeCloseTo(7.5, 1);
    expect(v).toBeCloseTo(7.5, 0);
  });
  it('inverse transform hits the quantiles exactly and interpolates between them', () => {
    const points = ramp(0, 100);
    expect([0, 0.5, 1].map((u) => fromQuantiles(points, u))).toEqual([0, 50, 100]);
    expect(fromQuantiles(points, 0.255)).toBeCloseTo(25.5, 10);
  });
});

describe('queueing theory', () => {
  // M/D/1: Poisson arrivals, fixed service, one server. Pollaczek-Khinchine: Wq = λS² / 2(1 − ρ).
  const lambdaPerMin = 20 / 1440;
  const service = 50;
  const rho = lambdaPerMin * service;
  const wq = (lambdaPerMin * service ** 2) / (2 * (1 - rho));
  const model = oneStepModel({ arrivalsPerDay: 20, workMinutes: service, quantiles: flat(0) });
  const config = configFor(model, { operations: { peopleAvailable: 1 }, run: { days: 120, replications: 30 }, technology: { adoptionRate: 0 } });
  const reps = runMany(model, config, 'baseline');

  it('matches the mean time in system within 10%', () => {
    const theory = (wq + service) / 60;
    expect(Math.abs(mean(reps, 'meanResolutionHours') - theory) / theory).toBeLessThan(0.1);
  });
  it('matches utilization within 3 points', () => {
    expect(Math.abs(mean(reps, 'humanUtilization') - rho)).toBeLessThan(0.03);
  });
  it('matches the mean queue length (Little: Lq = λWq) within 15%', () => {
    const lq = lambdaPerMin * wq;
    expect(Math.abs(mean(reps, 'averageQueue') - lq) / lq).toBeLessThan(0.15);
  });
  it('a second person removes most of the queue', () => {
    const two = runMany(model, { ...config, operations: { ...config.operations, peopleAvailable: 2 } }, 'baseline', 10);
    expect(mean(two, 'averageQueue')).toBeLessThan(mean(reps, 'averageQueue') / 5);
  });
  it('an overloaded team builds a growing backlog', () => {
    const overloaded = runMany(model, { ...config, operations: { ...config.operations, workloadChange: 0.8 } }, 'baseline', 5);
    expect(mean(overloaded, 'backlogAtEnd')).toBeGreaterThan(100);
  });
});

describe('scenario comparison', () => {
  const model = branchingModel();
  const base = configFor(model, { run: { replications: 15 } });
  const run = (technology: Partial<typeof base.technology>, scenario: Scenario = 'technology') =>
    runMany(model, { ...base, technology: { ...base.technology, ...technology } }, scenario);
  const baseline = run({}, 'baseline');

  it('is exactly repeatable for the same inputs and seed', () => {
    expect(run({}, 'baseline')).toEqual(baseline);
  });
  it('changes with the seed', () => {
    expect(runMany(model, { ...base, run: { ...base.run, seed: 7 } }, 'baseline')).not.toEqual(baseline);
  });
  it('zero adoption reproduces the baseline exactly', () => {
    expect(run({ adoptionRate: 0 })).toEqual(baseline);
  });
  it('a technology with no effect reproduces the baseline exactly', () => {
    expect(run({ mode: 'assist', adoptionRate: 1, successRate: 1, techMinutes: 0, humanTimeSaved: 0, waitingReduction: 0, reviewRate: 0 }).map(({ techCases: _t, escalationRate: _e, ...rest }) => rest)).toEqual(
      baseline.map(({ techCases: _t, escalationRate: _e, ...rest }) => rest),
    );
  });
  it('slower technology never makes resolution faster, run by run', () => {
    const fast = run({ techMinutes: 1, waitingReduction: 0 });
    const slow = run({ techMinutes: 240, waitingReduction: 0 });
    fast.forEach((f, i) => expect(slow[i]!.meanResolutionHours).toBeGreaterThanOrEqual(f.meanResolutionHours - 1e-9));
  });
  // Only Work needs people here, so the technology's effect on hours is isolated.
  const onlyWork = { ...base, operations: { ...base.operations, workMinutes: { t: 0, w: 25, e: 0, r: 0, d: 0 } } };
  const isolated = (technology: Partial<typeof base.technology>, scenario: Scenario = 'technology') =>
    runMany(model, { ...onlyWork, technology: { ...onlyWork.technology, targetStateId: 'w', ...technology } }, scenario);
  it('failures send cases to people with recovery work', () => {
    const failing = isolated({ adoptionRate: 1, successRate: 0, recoveryMinutes: 15 });
    expect(mean(failing, 'escalationRate')).toBe(1);
    expect(mean(failing, 'humanHours') / mean(isolated({}, 'baseline'), 'humanHours')).toBeCloseTo(40 / 25, 1);
  });
  it('successful automation removes human work, and review adds some back', () => {
    const automated = isolated({ adoptionRate: 1, successRate: 1, reviewRate: 0 });
    const reviewed = isolated({ adoptionRate: 1, successRate: 1, reviewRate: 1, reviewMinutes: 5 });
    expect(mean(automated, 'humanHours')).toBe(0);
    expect(mean(reviewed, 'humanHours') / mean(isolated({}, 'baseline'), 'humanHours')).toBeCloseTo(5 / 25, 1);
  });
  it('auto-resolution skips the activity entirely', () => {
    const resolved = run({ mode: 'auto_resolve', adoptionRate: 1, successRate: 1, techMinutes: 1, reviewRate: 0 });
    expect(mean(resolved, 'medianResolutionHours')).toBeLessThan(0.1);
  });
  it('technology decisions nest: everything handled at 40% adoption is handled the same way at 80%', () => {
    for (let rep = 0; rep < 5; rep += 1) {
      // A technology with no effect on timing, so only the alignment of random draws is tested.
      const noTiming = { mode: 'assist' as const, techMinutes: 0, humanTimeSaved: 0, waitingReduction: 0, reviewRate: 0, recoveryMinutes: 0 };
      const seen = (adoptionRate: number) => {
        const decisions: string[] = [];
        const visits = new Map<number, number>();
        simulateReplication(model, { ...base, technology: { ...base.technology, ...noTiming, adoptionRate, successRate: 0.7, targetStateId: 'w' } }, 'technology', rep, (d) => {
          const visit = visits.get(d.caseIndex) ?? 0;
          visits.set(d.caseIndex, visit + 1);
          if (d.handled) decisions.push(`${d.caseIndex}:${visit}:${d.succeeded}`);
        });
        return decisions;
      };
      const low = seen(0.4);
      const high = new Set(seen(0.8));
      expect(low.length).toBeGreaterThan(20);
      expect(low.filter((d) => !high.has(d))).toEqual([]);
    }
  });

  it('replications differ from one another', () => {
    expect(baseline[0]).not.toEqual(baseline[1]);
    const medians = spread(baseline.map((r) => r.medianResolutionHours));
    expect(medians.p95).toBeGreaterThan(medians.p5);
  });

  it('with enough people, the time in a status is the observed time, with nothing added', () => {
    const exact = oneStepModel({ arrivalsPerDay: 10, workMinutes: 30, quantiles: flat(3600) });
    const [rep] = runMany(exact, configFor(exact, { operations: { peopleAvailable: 100 } }), 'baseline', 1);
    expect(rep!.meanResolutionHours).toBeCloseTo(1, 9);
  });

  it('a case that reopens is not resolved until it finishes again', () => {
    const reopening = oneStepModel({ arrivalsPerDay: 10, workMinutes: 5, quantiles: flat(600) });
    reopening.states[1] = { ...reopening.states[1]!, exitChance: 1, quantiles: flat(3600), next: [{ to: 0, p: 1 }] };
    const [rep] = runMany(reopening, configFor(reopening, { operations: { peopleAvailable: 5 } }), 'baseline', 1);
    // About 300 cases arrive and every one keeps reopening. Counting a case as resolved at its first
    // visit to Done would count nearly all of them; only those sitting in Done at the end may count.
    expect(rep!.resolvedInPeriod).toBeLessThan(100);
  });

  it('measures only cases created after the warm-up', () => {
    const slow = oneStepModel({ arrivalsPerDay: 5, workMinutes: 1, quantiles: flat(20 * 86_400) });
    const [rep] = runMany(slow, configFor(slow, { run: { days: 7 }, operations: { peopleAvailable: 5 } }), 'baseline', 1);
    expect(rep!.resolvedInPeriod).toBeGreaterThan(0);
    expect(Number.isNaN(rep!.medianResolutionHours)).toBe(true);
  });

  it('counts work still under way at the end of the period', () => {
    const long = oneStepModel({ arrivalsPerDay: 3, workMinutes: 10_000, quantiles: flat(0) });
    const [rep] = runMany(long, configFor(long, { run: { days: 7 } }), 'baseline', 1);
    expect(rep!.humanUtilization).toBeGreaterThan(0.95);
  });

  it('a case resolved after its target misses it', () => {
    const late = oneStepModel({ arrivalsPerDay: 10, workMinutes: 5, quantiles: flat(10 * 3600) });
    const [rep] = runMany(late, configFor(late, { operations: { peopleAvailable: 5, resolutionTargetHours: 1 } }), 'baseline', 1);
    expect(rep!.targetCompliance).toBe(0);
  });

  it('counts cases that never finish as backlog', () => {
    const stuck = oneStepModel({ arrivalsPerDay: 10, workMinutes: 5, quantiles: flat(60), exitChance: 0 });
    const [rep] = runMany(stuck, configFor(stuck), 'baseline', 1);
    expect(rep!.resolvedInPeriod).toBe(0);
    expect(rep!.backlogAtEnd).toBeGreaterThan(300);
    expect(Number.isNaN(rep!.medianResolutionHours)).toBe(true);
  });
  it('never produces negative times, counts, or costs', () => {
    const rng = mulberry32(99);
    for (let i = 0; i < 25; i += 1) {
      const config = configFor(model, {
        technology: { mode: (['automate', 'assist', 'auto_resolve'] as const)[i % 3], adoptionRate: rng(), successRate: rng(), techMinutes: rng() * 60, humanTimeSaved: rng(), waitingReduction: rng(), reviewRate: rng(), reviewMinutes: rng() * 30, recoveryMinutes: rng() * 60 },
        operations: { peopleAvailable: 1 + Math.floor(rng() * 4), workloadChange: rng() - 0.5 },
        run: { replications: 2, seed: i },
      });
      for (const scenario of ['baseline', 'technology'] as const) {
        for (const r of runMany(model, config, scenario)) {
          for (const [key, value] of Object.entries(r)) if (typeof value === 'number' && !Number.isNaN(value)) expect(value, key).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });
});

describe('finance', () => {
  // Worked by hand: 200 h released at $50 = $10,000; 60% realized = $6,000.
  // Tech: $1,000 + 400 cases x $0.50 = $1,200. Net $4,800 a month.
  // Annual: 12 x 4,800 - 20,000 = $37,600. First-year cost: 20,000 + 12 x 1,200 = $34,400.
  const base = { baselineHumanHours: 500, technologyHumanHours: 300, techCases: 400, hourlyCost: 50, savingsRealization: 0.6, monthlyCost: 1000, costPerCase: 0.5, implementationCost: 20_000 };

  it('matches figures worked out by hand', () => {
    const f = monthlyFinance(base);
    expect(f).toEqual({
      releasedHours: 200, releasedValue: 10_000, realizedBenefit: 6000, techCost: 1200, monthlyNetBenefit: 4800,
      annualNetBenefit: 37_600, firstYearTechCost: 34_400, firstYearRoi: 37_600 / 34_400, paybackMonths: 20_000 / 4800,
    });
  });
  it('includes the implementation and recurring costs', () => {
    expect(monthlyFinance({ ...base, implementationCost: 0 }).annualNetBenefit - monthlyFinance(base).annualNetBenefit).toBe(20_000);
    expect(monthlyFinance({ ...base, monthlyCost: 0 }).monthlyNetBenefit - monthlyFinance(base).monthlyNetBenefit).toBe(1000);
  });
  it('does not count released time as cash unless it is realized', () => {
    const f = monthlyFinance({ ...base, savingsRealization: 0 });
    expect(f.releasedValue).toBe(10_000);
    expect(f.realizedBenefit).toBe(0);
    expect(f.monthlyNetBenefit).toBe(-1200);
  });
  it('reports no payback, and no ROI to divide by zero', () => {
    expect(monthlyFinance({ ...base, savingsRealization: 0 }).paybackMonths).toBeNull();
    expect(monthlyFinance({ ...base, monthlyCost: 0, costPerCase: 0, implementationCost: 0 }).firstYearRoi).toBeNull();
  });
  it('finds the realization share that breaks even', () => {
    const share = breakEvenRealization(10_000, 1200, 20_000)!;
    expect(monthlyFinance({ ...base, savingsRealization: share }).annualNetBenefit).toBeCloseTo(0, 6);
    expect(breakEvenRealization(0, 1200, 20_000)).toBeNull();
  });
});

describe('money formatting', () => {
  it('keeps cents where they matter and never shows -$0', () => {
    expect([0.1, 0.005, -0.001, 45, 15_000, -7918.4, 99.5].map(usd)).toEqual(['$0.10', '$0.01', '$0.00', '$45', '$15,000', '-$7,918', '$99.50']);
  });
});

describe('analysis', () => {
  const model = oneStepModel({ arrivalsPerDay: 30, workMinutes: 20, quantiles: ramp(600, 36_000), people: 2 });
  model.observed.medianCycleSeconds = 5 * 3600;
  const config = configFor(model, { run: { replications: 20 }, technology: { adoptionRate: 0.8, successRate: 0.9 }, operations: { savingsRealization: 1 } });
  const results = analyze(model, config, runMany(model, config, 'baseline'), runMany(model, config, 'technology'), 'assumed');

  it('reports technology minus baseline, run by run', () => {
    expect(results.difference.humanHoursPerMonth.mean).toBeCloseTo(results.technology.humanHoursPerMonth.mean - results.baseline.humanHoursPerMonth.mean, 6);
    expect(results.difference.humanHoursPerMonth.p95).toBeLessThan(0);
  });
  it('gives a probability only for the criteria chosen, and lists them', () => {
    expect(results.criteriaUsed).toHaveLength(2);
    expect(results.probabilityOfSuccess).toBeGreaterThanOrEqual(0);
    const none = analyze(model, { ...config, criteria: { medianReduction: null, targetComplianceGain: null, positiveNetBenefit: false, lessWorkNoMoreRework: false } }, runMany(model, config, 'baseline', 3), runMany(model, config, 'technology', 3), 'assumed');
    expect(none.probabilityOfSuccess).toBeNull();
  });
  it('requires every chosen criterion, not just one', () => {
    const strict = { ...config, criteria: { medianReduction: 0.99, targetComplianceGain: null, positiveNetBenefit: false, lessWorkNoMoreRework: true } };
    const r = analyze(model, strict, runMany(model, strict, 'baseline', 5), runMany(model, strict, 'technology', 5), 'assumed');
    expect(r.criteriaUsed).toHaveLength(2);
    expect(r.probabilityOfSuccess).toBe(0);
  });

  it('labels every assumption with where it came from', () => {
    expect(results.assumptions.every((a) => a.source === 'measured' || a.source === 'assumed')).toBe(true);
    expect(results.assumptions.find((a) => a.label.startsWith('Cases it handles'))!.source).toBe('assumed');
  });
  it('never promises success, and cites numbers in its reasons', () => {
    const text = results.recommendation.reasons.join(' ');
    expect(text).toMatch(/assumptions/);
    expect(text).toMatch(/\$/);
    expect(text).not.toMatch(/guarantee|will succeed|certain/i);
  });
  it('asks for more evidence when the baseline does not reproduce history', () => {
    const off = { ...model, observed: { ...model.observed, medianCycleSeconds: 200 * 3600 } };
    expect(analyze(off, config, runMany(model, config, 'baseline', 5), runMany(model, config, 'technology', 5), 'assumed').recommendation.verdict).toBe('gather_evidence');
  });
  it('rejects configurations outside the allowed ranges', () => {
    for (const bad of [{ technology: { adoptionRate: 1.5 } }, { operations: { peopleAvailable: 0 } }, { run: { replications: 5000 } }, { technology: { costPerCase: -1 } }]) {
      const config2 = structuredClone(config) as Record<string, Record<string, unknown>>;
      for (const [k, v] of Object.entries(bad)) Object.assign(config2[k]!, v);
      expect(simulationConfigSchema.safeParse(config2).success).toBe(false);
    }
  });
});
