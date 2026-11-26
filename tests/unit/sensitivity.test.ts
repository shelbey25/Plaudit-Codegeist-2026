import { describe, expect, it } from 'vitest';
import { simulateReplication } from '../../src/simulation/engine';
import { crossing, sensitivityGrid, sensitivityParameter } from '../../src/simulation/sensitivity';
import { branchingModel, configFor } from '../support/simulation';

describe('break-even crossing', () => {
  it('interpolates where net benefit crosses zero, upward or downward', () => {
    const up = crossing([{ value: 0.4, annualNetBenefit: -100 }, { value: 0.5, annualNetBenefit: 300 }])!;
    expect(up.direction).toBe('above');
    expect(up.value).toBeCloseTo(0.425, 12);
    const down = crossing([{ value: 1, annualNetBenefit: 50 }, { value: 2, annualNetBenefit: -150 }])!;
    expect(down.direction).toBe('below');
    expect(down.value).toBeCloseTo(1.25, 12);
  });
  it('counts only a benefit above zero as positive', () => {
    // Free technology with no savings counted gives exactly $0, which is not a positive first year.
    expect(crossing([{ value: 0, annualNetBenefit: 0 }, { value: 0.5, annualNetBenefit: -500 }, { value: 1, annualNetBenefit: -1000 }])).toBeNull();
    expect(crossing([{ value: 1, annualNetBenefit: -100 }, { value: 2, annualNetBenefit: 0 }, { value: 3, annualNetBenefit: 100 }])).toEqual({ value: 2, direction: 'above' });
  });
  it('reports none when the sign never changes', () => {
    expect(crossing([{ value: 0, annualNetBenefit: -1 }, { value: 1, annualNetBenefit: -2 }])).toBeNull();
  });
});

describe('sensitivity', () => {
  const model = branchingModel();
  const config = configFor(model, { run: { replications: 6 }, technology: { targetStateId: 'w', adoptionRate: 0.7, successRate: 0.8 }, operations: { savingsRealization: 1 } });
  const baseline = Array.from({ length: 6 }, (_, rep) => simulateReplication(model, config, 'baseline', rep));
  const technology = Array.from({ length: 6 }, (_, rep) => simulateReplication(model, config, 'technology', rep));

  it('always includes the current value in the grid', () => {
    const odd = { ...config, technology: { ...config.technology, successRate: 0.83, techMinutes: 7 } };
    expect(sensitivityGrid('successRate', odd).values).toContain(0.83);
    expect(sensitivityGrid('techMinutes', odd).values).toContain(7);
    expect(sensitivityGrid('peopleAvailable', { ...config, operations: { ...config.operations, peopleAvailable: 1 } }).values).toEqual([1, 2, 3]);
  });

  it('reproduces the run itself at the current value', () => {
    const p = sensitivityParameter('successRate', model, config, baseline, technology);
    const at = p.points.find((x) => x.value === 0.8)!;
    const direct = sensitivityParameter('costMultiplier', model, config, baseline, technology).points.find((x) => x.value === 1)!;
    expect(at.annualNetBenefit).toBeCloseTo(direct.annualNetBenefit, 6);
  });

  it('more costly technology never earns more', () => {
    const nets = sensitivityParameter('costMultiplier', model, config, baseline, technology).points.map((x) => x.annualNetBenefit);
    nets.slice(1).forEach((n, i) => expect(n).toBeLessThan(nets[i]!));
  });

  it('more accuracy saves more human time, step by step', () => {
    const nets = sensitivityParameter('successRate', model, config, baseline, technology).points.map((x) => x.annualNetBenefit);
    nets.slice(1).forEach((n, i) => expect(n).toBeGreaterThanOrEqual(nets[i]! - 1e-6));
  });

  it('at zero adoption the technology only costs money', () => {
    const p = sensitivityParameter('adoptionRate', model, config, baseline, technology).points[0]!;
    const t = config.technology;
    expect(p.annualNetBenefit).toBeCloseTo(-(12 * t.monthlyCost + t.implementationCost), 6);
  });

  it('more people shorten resolution times', () => {
    const times = sensitivityParameter('peopleAvailable', model, { ...config, operations: { ...config.operations, peopleAvailable: 1 } }, baseline, technology).points.map((x) => x.medianResolutionHours);
    expect(times.at(-1)!).toBeLessThan(times[0]!);
  });
});
