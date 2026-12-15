import { scaleRoles } from './setup';
import type { SensitivityKey, SensitivityParameter, SimulationConfig } from '../../shared/schemas/simulation';
import { financePerRun, pairUp, spread, successProbability } from './analysis';
import { simulateReplication, type ReplicationMetrics } from './engine';
import type { WorkflowModel } from './model';

/**
 * How the outcome changes when one input changes and the rest stay put
 * (FR-022). Each point reuses the run's seeds, so differences between points
 * come from the input, not from chance.
 */
export const SENSITIVITY_KEYS: SensitivityKey[] = ['successRate', 'adoptionRate', 'techMinutes', 'reviewRate', 'costMultiplier', 'workloadChange', 'peopleAvailable'];
export const POINT_REPLICATIONS = 20;

const LABELS: Record<SensitivityKey, { label: string; unit: SensitivityParameter['unit'] }> = {
  successRate: { label: 'Cases it gets right', unit: 'share' },
  adoptionRate: { label: 'Cases it handles', unit: 'share' },
  techMinutes: { label: 'Its processing time', unit: 'minutes' },
  reviewRate: { label: 'Outputs a person checks', unit: 'share' },
  costMultiplier: { label: 'Technology costs', unit: 'multiplier' },
  workloadChange: { label: 'Workload change', unit: 'share' },
  peopleAvailable: { label: 'People available', unit: 'people' },
};

export function sensitivityGrid(key: SensitivityKey, config: SimulationConfig): { current: number; values: number[] } {
  const t = config.technology;
  const o = config.operations;
  const uniq = (xs: number[]) => [...new Set(xs.map((x) => Math.round(x * 1000) / 1000))].sort((a, b) => a - b);
  switch (key) {
    case 'successRate':
      return { current: t.successRate, values: uniq([...Array.from({ length: 11 }, (_, i) => i / 10), t.successRate]) };
    case 'adoptionRate':
      return { current: t.adoptionRate, values: uniq([0, 0.2, 0.4, 0.6, 0.8, 1, t.adoptionRate]) };
    case 'techMinutes':
      return { current: t.techMinutes, values: uniq([0, 1, 5, 15, 30, 60, t.techMinutes]) };
    case 'reviewRate':
      return { current: t.reviewRate, values: uniq([0, 0.25, 0.5, 0.75, 1, t.reviewRate]) };
    case 'costMultiplier':
      return { current: 1, values: [0, 0.5, 1, 1.5, 2, 3] };
    case 'workloadChange':
      return { current: o.workloadChange, values: uniq([-0.3, -0.15, 0, 0.15, 0.3, 0.5, o.workloadChange].filter((w) => w >= -0.9 && w <= 5)) };
    case 'peopleAvailable':
      return { current: o.peopleAvailable, values: uniq([o.peopleAvailable - 1, o.peopleAvailable, o.peopleAvailable + 1, o.peopleAvailable + 2].filter((p) => p >= 1)) };
  }
}

function withValue(config: SimulationConfig, key: SensitivityKey, value: number): SimulationConfig {
  const t = { ...config.technology };
  const o = { ...config.operations };
  if (key === 'successRate' || key === 'adoptionRate' || key === 'techMinutes' || key === 'reviewRate') t[key] = value;
  if (key === 'costMultiplier') {
    t.implementationCost *= value;
    t.monthlyCost *= value;
    t.costPerCase *= value;
  }
  if (key === 'workloadChange') o.workloadChange = value;
  if (key === 'peopleAvailable') {
    o.peopleAvailable = value;
    // With roles, the team is the roles, so they change together.
    if (o.roles?.enabled) o.roles = { ...o.roles, people: scaleRoles(o.roles.people, value) };
  }
  return { ...config, technology: t, operations: o };
}

/** Inputs that change the baseline too. The others only change the technology scenario. */
const CHANGES_BASELINE: SensitivityKey[] = ['workloadChange', 'peopleAvailable'];
/** Inputs that only change money, so no new simulation is needed. */
const MONEY_ONLY: SensitivityKey[] = ['costMultiplier'];

export function sensitivityParameter(
  key: SensitivityKey,
  model: WorkflowModel,
  config: SimulationConfig,
  baseline: readonly ReplicationMetrics[],
  technology: readonly ReplicationMetrics[],
): SensitivityParameter {
  const reps = Math.min(POINT_REPLICATIONS, baseline.length);
  const { current, values } = sensitivityGrid(key, config);
  const points = values.map((value) => {
    const varied = withValue(config, key, value);
    let b = baseline.slice(0, reps);
    let t = technology.slice(0, reps);
    if (!MONEY_ONLY.includes(key)) {
      if (CHANGES_BASELINE.includes(key)) b = Array.from({ length: reps }, (_, rep) => simulateReplication(model, varied, 'baseline', rep));
      t = Array.from({ length: reps }, (_, rep) => simulateReplication(model, varied, 'technology', rep));
    }
    const pairs = pairUp(varied, b, t);
    const money = financePerRun(pairs, varied);
    return {
      value,
      annualNetBenefit: spread(money.map((m) => m.annualNetBenefit)).mean,
      medianResolutionHours: spread(t.map((r) => r.medianResolutionHours)).mean,
      probabilityOfSuccess: successProbability(pairs, money, varied).probability,
    };
  });
  const breakEven = crossing(points);
  return { key, ...LABELS[key], current, points, breakEven, summary: describe(key, points, breakEven) };
}

/** Where annual net benefit changes sign, interpolated between grid points. */
export function crossing(points: readonly { value: number; annualNetBenefit: number }[]): SensitivityParameter['breakEven'] {
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (!Number.isFinite(a.annualNetBenefit) || !Number.isFinite(b.annualNetBenefit)) continue;
    // Positive means above zero: a first year of exactly $0 has not paid back.
    if ((a.annualNetBenefit > 0) === (b.annualNetBenefit > 0)) continue;
    const value = a.value + ((0 - a.annualNetBenefit) / (b.annualNetBenefit - a.annualNetBenefit)) * (b.value - a.value);
    return { value, direction: b.annualNetBenefit > a.annualNetBenefit ? 'above' : 'below' };
  }
  return null;
}

function describe(key: SensitivityKey, points: readonly { value: number; annualNetBenefit: number }[], breakEven: SensitivityParameter['breakEven']): string {
  const { label, unit } = LABELS[key];
  const show = (v: number) =>
    unit === 'share' ? `${Math.round(v * 100)}%` : unit === 'minutes' ? `${Math.round(v * 10) / 10} min` : unit === 'multiplier' ? `${Math.round(v * 100)}% of the stated amount` : `${Math.round(v * 10) / 10}`;
  const subject = label.toLowerCase();
  if (breakEven) {
    const quantity = key === 'successRate' ? 'accuracy' : key === 'adoptionRate' ? 'the share of cases handled' : key === 'reviewRate' ? 'the share of outputs reviewed' : subject;
    return `Holding other inputs fixed, the model estimates a positive first-year return for ${quantity} ${breakEven.direction} ${show(breakEven.value)}.`;
  }
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return 'Not calculated.';
  const positive = points.every((p) => p.annualNetBenefit > 0);
  return positive
    ? `Has a positive first year at every value tried, from ${show(first.value)} to ${show(last.value)}.`
    : `Has no positive first year at any value tried, from ${show(first.value)} to ${show(last.value)}.`;
}
