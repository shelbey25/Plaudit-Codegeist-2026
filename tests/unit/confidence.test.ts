import { describe, expect, it } from 'vitest';
import { meanInterval, relativeHalfWidth, runsFor, t975, wilson } from '../../src/simulation/confidence';
import { analyze, spread } from '../../src/simulation/analysis';
import { simulateReplication } from '../../src/simulation/engine';
import { mulberry32 } from '../../src/simulation/random';
import { branchingModel, configFor } from '../support/simulation';

describe('statistics across runs', () => {
  it('matches published t tables', () => {
    const table: [number, number][] = [[1, 12.706205], [2, 4.302653], [3, 3.182446], [4, 2.776445], [5, 2.570582], [9, 2.262157], [19, 2.093024], [29, 2.04523], [99, 1.984217], [999, 1.962341]];
    for (const [df, t] of table) expect(t975(df)).toBeCloseTo(t, 3);
    expect(t975(0)).toBeNaN();
  });

  it('gives the sample standard deviation and a t interval for the mean', () => {
    const m = meanInterval([2, 4, 4, 4, 5, 5, 7, 9]);
    expect(m.mean).toBe(5);
    // Sum of squares 32 over 7.
    expect(m.sd).toBeCloseTo(Math.sqrt(32 / 7), 12);
    const half = (t975(7) * Math.sqrt(32 / 7)) / Math.sqrt(8);
    expect(m.ci95[0]).toBeCloseTo(5 - half, 12);
    expect(m.ci95[1]).toBeCloseTo(5 + half, 12);
    expect(meanInterval([3])).toEqual({ n: 1, mean: 3, sd: 0, ci95: [3, 3] });
    expect(meanInterval([Number.NaN, 1, 3]).n).toBe(2);
  });

  it('covers the true mean about 95% of the time', () => {
    const rng = mulberry32(99);
    const normal = () => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
    let covered = 0;
    const trials = 2000;
    for (let i = 0; i < trials; i += 1) {
      const m = meanInterval(Array.from({ length: 10 }, () => 50 + 8 * normal()));
      if (m.ci95[0] <= 50 && 50 <= m.ci95[1]) covered += 1;
    }
    // Binomial 95% of 2,000 has a standard deviation under 0.5 points.
    expect(covered / trials).toBeGreaterThan(0.935);
    expect(covered / trials).toBeLessThan(0.965);
  });

  it('gives Wilson intervals that stay between 0 and 1', () => {
    const [low, high] = wilson(70, 100);
    expect(low).toBeCloseTo(0.6042, 4);
    expect(high).toBeCloseTo(0.7811, 4);
    expect(wilson(0, 10)[0]).toBe(0);
    expect(wilson(10, 10)[1]).toBe(1);
    expect(wilson(10, 10)[0]).toBeCloseTo(0.7225, 4);
    expect(wilson(0, 0)[0]).toBeNaN();
  });

  it('says how many runs would pin the mean to within 5%', () => {
    const m = { n: 100, mean: 10, sd: 5, ci95: [9, 11] as [number, number] };
    expect(relativeHalfWidth(m)).toBeCloseTo(0.1, 12);
    // Halving the interval takes four times the runs.
    expect(runsFor(m)).toBe(400);
    expect(runsFor({ ...m, ci95: [9.9, 10.1] })).toBe(100);
    expect(relativeHalfWidth({ ...m, mean: 0 })).toBeNull();
  });

  it('adds the standard deviation, run count, and interval to every spread', () => {
    const s = spread([1, 2, 3, 4, Number.NaN]);
    expect(s).toMatchObject({ mean: 2.5, n: 4 });
    expect(s.sd).toBeCloseTo(Math.sqrt(5 / 3), 12);
    expect(s.ci95![0]).toBeLessThan(2.5);
  });
});

describe('the confidence report', () => {
  const model = branchingModel(20);
  const runs = (config: ReturnType<typeof configFor>) => {
    const reps = Array.from({ length: config.run.replications }, (_, i) => [simulateReplication(model, config, 'baseline', i), simulateReplication(model, config, 'technology', i)] as const);
    return analyze(model, config, reps.map((r) => r[0]), reps.map((r) => r[1]), 'assumed', { aiFields: config.technology.adoptionRate === 0.6 ? ['adoptionRate'] : [] });
  };

  it('pairs each change run by run, and says how often it went the better way', () => {
    const config = configFor(model, { technology: { targetStateId: 'w', adoptionRate: 0.6, successRate: 0.9, waitingReduction: 0.8 }, run: { days: 28, replications: 20 } });
    const r = runs(config);
    const median = r.confidence!.precision.find((p) => p.label === 'Median resolution time')!;
    expect(median.change.mean).toBeCloseTo(r.difference.medianResolutionHours.mean, 9);
    expect(median.change.ci95![1]).toBeLessThan(0);
    expect(median.improved.share).toBeGreaterThan(0.9);
    expect(median.improved.low).toBeLessThan(median.improved.share);
    expect(r.confidence!.runs).toBe(20);
    const net = r.confidence!.precision.find((p) => p.label === 'Annual net benefit')!;
    expect(net.change.mean).toBeCloseTo(r.financial.annualNetBenefit.mean, 6);
    expect(r.confidence!.positiveInterval[0]).toBeLessThanOrEqual(r.financial.probabilityPositive);
    expect(r.confidence!.successInterval![0]).toBeLessThanOrEqual(r.probabilityOfSuccess!);
    expect(r.confidence!.successInterval![1]).toBeGreaterThanOrEqual(r.probabilityOfSuccess!);
  });

  it('rates data confidence from the factors the specification lists, never as a probability', () => {
    const config = configFor(model, { technology: { targetStateId: 'w', adoptionRate: 0.6 }, run: { days: 28, replications: 10 } });
    const r = runs(config);
    const labels = r.confidence!.data.factors.map((f) => f.label);
    expect(labels).toEqual(['Sample size', 'History covered', 'Hands-on time measured', 'Baseline against history', 'Technology figures measured', 'Simulation precision']);
    // An unchanged AI estimate makes the technology factor poor.
    expect(r.confidence!.data.factors.find((f) => f.label === 'Technology figures measured')!.level).toBe('poor');
    // No observed cycle time, so the baseline cannot be checked, which makes the whole rating low.
    expect(r.confidence!.data.factors.find((f) => f.label === 'Baseline against history')!.level).toBe('poor');
    expect(r.confidence!.data.level).toBe('low');
    expect(r.confidence!.notes.join(' ')).toMatch(/not a probability/);
    expect(r.recommendation.reasons.join(' ')).toMatch(/Data confidence is low, a heuristic rating/);
  });

  it('states the interval for the net benefit in the recommendation', () => {
    const config = configFor(model, { technology: { targetStateId: 'w', adoptionRate: 0.5 }, run: { days: 28, replications: 10 } });
    expect(runs(config).recommendation.reasons.join(' ')).toMatch(/95% confidence interval -?\$[\d,]+ to -?\$[\d,]+, given the inputs/);
  });
});

describe('the data confidence rating', () => {
  it('cannot be high until a pilot measures the technology, however good the history', async () => {
    const { generateProject } = await import('../../fixtures/syntheticJira');
    const { createHarness } = await import('../support/harness');
    const { beginImport, getSimulation, startSimulation } = await import('../../src/resolvers/handlers');
    const range = { from: '2026-08-28T00:00:00.000Z', to: '2026-11-25T00:00:00.000Z' };
    const h = createHarness(generateProject({ seed: 44, count: 700, activity: true, ...range }));
    await beginImport(h.deps, range, h.ctx);
    await h.drain();
    const m = (await h.store.getModel('10042'))!;
    const run = await startSimulation(h.deps, { name: 'R', config: configFor(m, { run: { replications: 20, days: 30 } }) }, h.ctx);
    await h.drainSimulations();
    const c = (await getSimulation(h.deps, { runId: run.id }, h.ctx)).results!.confidence!;
    const levels = Object.fromEntries(c.data.factors.map((f) => [f.label, f.level]));
    expect(levels['Sample size']).toBe('good');
    expect(levels['Baseline against history']).toBe('good');
    expect(levels['Technology figures measured']).toBe('fair');
    expect(c.data.level).toBe('medium');
  }, 60_000);
});
