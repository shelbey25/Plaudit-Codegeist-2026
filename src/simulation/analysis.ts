import { formatDuration } from '../../shared/format';
import type {
  FinancialResult,
  ScenarioResult,
  SimulationConfig,
  SimulationResults,
  Spread,
  ValueSource,
} from '../../shared/schemas/simulation';
import type { ReplicationMetrics } from './engine';
import { breakEvenRealization, monthlyFinance, type MonthlyFinance } from './finance';
import type { WorkflowModel } from './model';

/** Calibration error above which the baseline is not trusted for decisions. Heuristic. */
export const MAX_TRUSTED_ERROR = 0.35;
export const PILOT_PROBABILITY = 0.7;
export const REVISE_PROBABILITY = 0.3;

type Metric = keyof ScenarioResult;

export function analyze(
  model: WorkflowModel,
  config: SimulationConfig,
  baseline: readonly ReplicationMetrics[],
  technology: readonly ReplicationMetrics[],
  workSource: ValueSource,
): SimulationResults {
  const perMonth = 30 / config.run.days;
  const scenario = (reps: readonly ReplicationMetrics[], withTech: boolean) => describe(reps.map((r) => values(r, config, perMonth, withTech)));
  const pairs = baseline.map((b, i) => ({ b: values(b, config, perMonth, false), t: values(technology[i]!, config, perMonth, true) }));
  const difference = describe(pairs.map(({ b, t }) => Object.fromEntries(METRICS.map((m) => [m, t[m] - b[m]])) as Record<Metric, number>));

  const money = pairs.map(({ b, t }) =>
    monthlyFinance({
      baselineHumanHours: b.humanHoursPerMonth,
      technologyHumanHours: t.humanHoursPerMonth,
      techCases: t.techCasesPerMonth,
      hourlyCost: config.operations.hourlyCost,
      savingsRealization: config.operations.savingsRealization,
      monthlyCost: config.technology.monthlyCost,
      costPerCase: config.technology.costPerCase,
      implementationCost: config.technology.implementationCost,
    }),
  );
  const financial = finance(money, config);
  const { probability, used } = successProbability(pairs, money, config);
  const validation = validate(model, baseline);
  const results: SimulationResults = {
    baseline: scenario(baseline, false),
    technology: scenario(technology, true),
    difference,
    financial,
    probabilityOfSuccess: probability,
    criteriaUsed: used,
    validation,
    recommendation: { verdict: 'gather_evidence', reasons: [] },
    assumptions: assumptions(model, config, workSource),
  };
  results.recommendation = recommend(results);
  return results;
}

const METRICS: Metric[] = [
  'meanResolutionHours', 'medianResolutionHours', 'p90ResolutionHours', 'completedPerDay', 'backlogAtEnd', 'averageQueue', 'humanUtilization',
  'humanHoursPerMonth', 'targetCompliance', 'reworkRate', 'escalationRate', 'techCasesPerMonth', 'operatingCostPerMonth',
];

/** Undefined values (no resolved cases, no technology use) become 0 only where 0 is the true answer. */
function values(r: ReplicationMetrics, config: SimulationConfig, perMonth: number, withTech: boolean): Record<Metric, number> {
  const humanHoursPerMonth = r.humanHours * perMonth;
  const techCasesPerMonth = r.techCases * perMonth;
  return {
    meanResolutionHours: r.meanResolutionHours,
    medianResolutionHours: r.medianResolutionHours,
    p90ResolutionHours: r.p90ResolutionHours,
    completedPerDay: r.completedPerDay,
    backlogAtEnd: r.backlogAtEnd,
    averageQueue: r.averageQueue,
    humanUtilization: r.humanUtilization,
    humanHoursPerMonth,
    targetCompliance: r.targetCompliance ?? Number.NaN,
    reworkRate: r.reworkRate,
    escalationRate: r.escalationRate ?? 0,
    techCasesPerMonth,
    operatingCostPerMonth: humanHoursPerMonth * config.operations.hourlyCost + (withTech ? config.technology.monthlyCost + techCasesPerMonth * config.technology.costPerCase : 0),
  };
}

function describe(rows: readonly Record<Metric, number>[]): ScenarioResult {
  return Object.fromEntries(METRICS.map((m) => [m, spread(rows.map((row) => row[m]))])) as unknown as ScenarioResult;
}

export function spread(values: readonly number[]): Spread {
  const finite = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (finite.length === 0) return { mean: Number.NaN, p5: Number.NaN, p50: Number.NaN, p95: Number.NaN };
  const at = (p: number) => {
    const rank = (finite.length - 1) * p;
    const low = Math.floor(rank);
    return finite[low]! + (finite[Math.min(low + 1, finite.length - 1)]! - finite[low]!) * (rank - low);
  };
  return { mean: finite.reduce((sum, v) => sum + v, 0) / finite.length, p5: at(0.05), p50: at(0.5), p95: at(0.95) };
}

function finance(money: readonly MonthlyFinance[], config: SimulationConfig): FinancialResult {
  const pick = (f: (m: MonthlyFinance) => number) => spread(money.map(f));
  const releasedValue = pick((m) => m.releasedValue);
  const techCost = pick((m) => m.techCost);
  const rois = money.map((m) => m.firstYearRoi);
  const meanNet = pick((m) => m.monthlyNetBenefit).mean;
  return {
    releasedHoursPerMonth: pick((m) => m.releasedHours),
    releasedValuePerMonth: releasedValue,
    techCostPerMonth: techCost,
    monthlyNetBenefit: pick((m) => m.monthlyNetBenefit),
    annualNetBenefit: pick((m) => m.annualNetBenefit),
    firstYearRoi: rois.every((r) => r === null) ? null : spread(rois.map((r) => r ?? Number.NaN)),
    paybackMonths: meanNet > 0 ? config.technology.implementationCost / meanNet : null,
    breakEvenRealization: breakEvenRealization(releasedValue.mean, techCost.mean, config.technology.implementationCost),
    probabilityPositive: money.filter((m) => m.annualNetBenefit > 0).length / Math.max(money.length, 1),
  };
}

function successProbability(
  pairs: readonly { b: Record<Metric, number>; t: Record<Metric, number> }[],
  money: readonly MonthlyFinance[],
  config: SimulationConfig,
): { probability: number | null; used: string[] } {
  const c = config.criteria;
  const tests: { label: string; pass: (i: number) => boolean }[] = [];
  if (c.medianReduction !== null) {
    tests.push({ label: `Median resolution time falls by at least ${Math.round(c.medianReduction * 100)}%`, pass: (i) => pairs[i]!.t.medianResolutionHours <= pairs[i]!.b.medianResolutionHours * (1 - c.medianReduction!) });
  }
  if (c.targetComplianceGain !== null) {
    tests.push({ label: `Cases resolved within target rise by at least ${Math.round(c.targetComplianceGain * 100)} points`, pass: (i) => pairs[i]!.t.targetCompliance - pairs[i]!.b.targetCompliance >= c.targetComplianceGain! - 1e-9 });
  }
  if (c.positiveNetBenefit) tests.push({ label: 'Annual net benefit is above zero', pass: (i) => money[i]!.annualNetBenefit > 0 });
  if (c.lessWorkNoMoreRework) {
    tests.push({ label: 'Human hours fall without more rework', pass: (i) => pairs[i]!.t.humanHoursPerMonth < pairs[i]!.b.humanHoursPerMonth && pairs[i]!.t.reworkRate <= pairs[i]!.b.reworkRate + 1e-9 });
  }
  if (tests.length === 0) return { probability: null, used: [] };
  const passed = pairs.filter((_, i) => tests.every((t) => t.pass(i))).length;
  return { probability: passed / pairs.length, used: tests.map((t) => t.label) };
}

function validate(model: WorkflowModel, baseline: readonly ReplicationMetrics[]): SimulationResults['validation'] {
  const simulatedMedian = spread(baseline.map((r) => r.medianResolutionHours)).mean;
  const simulatedThroughput = spread(baseline.map((r) => r.completedPerDay)).mean;
  const observedMedian = model.observed.medianCycleSeconds === null ? null : model.observed.medianCycleSeconds / 3600;
  const limitations = [
    'Compared with the same history the model was built from, not a separate holdout period. This shows the model reproduces the past; it is not a test of prediction.',
    ...model.warnings,
  ];
  return {
    observedMedianCycleHours: observedMedian,
    simulatedMedianResolutionHours: simulatedMedian,
    medianError: observedMedian && observedMedian > 0 && Number.isFinite(simulatedMedian) ? (simulatedMedian - observedMedian) / observedMedian : null,
    observedCompletionsPerDay: model.observed.completionsPerDay,
    simulatedCompletionsPerDay: simulatedThroughput,
    throughputError: model.observed.completionsPerDay > 0 ? (simulatedThroughput - model.observed.completionsPerDay) / model.observed.completionsPerDay : null,
    limitations,
  };
}

function recommend(r: SimulationResults): SimulationResults['recommendation'] {
  const reasons: string[] = [];
  const pct = (n: number) => `${Math.round(n * 100)}%`;
  // Averages across runs, matching every table and tile.
  const median = (s: ScenarioResult) => s.medianResolutionHours.mean;
  const change = (median(r.technology) - median(r.baseline)) / median(r.baseline);
  const net = r.financial.annualNetBenefit;
  const error = r.validation.medianError;
  const untrusted = error === null || Math.abs(error) > MAX_TRUSTED_ERROR;

  if (Number.isFinite(change)) {
    reasons.push(`Median resolution time ${change <= 0 ? 'falls' : 'rises'} by ${pct(Math.abs(change))}, from ${formatDuration(median(r.baseline) * 3600)} to ${formatDuration(median(r.technology) * 3600)}.`);
  }
  reasons.push(`Annual net benefit is ${usd(net.mean)} on average, between ${usd(net.p5)} and ${usd(net.p95)} in 90% of runs.`);
  if (r.probabilityOfSuccess !== null) reasons.push(`${pct(r.probabilityOfSuccess)} of runs meet every success criterion. This is conditional on the assumptions, not a measured probability.`);
  if (untrusted) {
    reasons.push(error === null ? 'The simulated baseline could not be compared with observed history.' : `The simulated baseline differs from observed history by ${pct(Math.abs(error))}, so the model is not yet trustworthy enough to decide on.`);
  }
  reasons.push('Technology performance figures are assumptions until they are measured in a controlled pilot.');

  let verdict: SimulationResults['recommendation']['verdict'] = 'gather_evidence';
  if (!untrusted && r.probabilityOfSuccess !== null && r.probabilityOfSuccess >= PILOT_PROBABILITY && net.p50 > 0) verdict = 'proceed_to_pilot';
  else if (!untrusted && (net.p95 < 0 || (r.probabilityOfSuccess !== null && r.probabilityOfSuccess < REVISE_PROBABILITY))) verdict = 'revise_technology';
  return { verdict, reasons };
}

function assumptions(model: WorkflowModel, config: SimulationConfig, workSource: ValueSource): SimulationResults['assumptions'] {
  const t = config.technology;
  const o = config.operations;
  const target = model.states.find((s) => s.id === t.targetStateId)?.name ?? 'Unknown';
  const hands = model.states
    .filter((s) => s.category !== 'done' && (o.workMinutes[s.id] ?? 0) > 0)
    .map((s) => `${s.name} ${o.workMinutes[s.id]} min`)
    .join(', ');
  return [
    { label: 'Arrivals per day', value: `${round(model.arrivalsPerDay * (1 + o.workloadChange))} (observed ${round(model.arrivalsPerDay)}, change ${Math.round(o.workloadChange * 100)}%)`, source: 'measured' },
    { label: 'Routes between statuses and time per visit', value: `From ${model.window.from.slice(0, 10)} to ${model.window.to.slice(0, 10)}`, source: 'measured' },
    { label: 'Hands-on human time per visit', value: hands || 'None', source: workSource },
    { label: 'People available at any moment', value: String(o.peopleAvailable), source: 'assumed' },
    { label: 'Technology', value: `${t.name}, ${t.mode.replace('_', ' ')} on "${target}"`, source: 'assumed' },
    { label: 'Cases it handles, and succeeds on', value: `${Math.round(t.adoptionRate * 100)}% handled, ${Math.round(t.successRate * 100)}% succeed`, source: 'assumed' },
    { label: 'Human review and failure recovery', value: `${Math.round(t.reviewRate * 100)}% reviewed for ${t.reviewMinutes} min; ${t.recoveryMinutes} min extra on failure`, source: 'assumed' },
    { label: 'Costs', value: `${usd(o.hourlyCost)} per hour of work, ${usd(t.implementationCost)} to implement, ${usd(t.monthlyCost)} per month, ${usd(t.costPerCase)} per case`, source: 'assumed' },
    { label: 'Released time that becomes savings', value: `${Math.round(o.savingsRealization * 100)}%`, source: 'assumed' },
    { label: 'Simulation', value: `${config.run.days} days after a ${14}-day warm-up, ${config.run.replications} runs, seed ${config.run.seed}`, source: 'assumed' },
  ];
}

const round = (n: number) => Math.round(n * 10) / 10;
/** Cents only where they matter, such as a price per case. */
export function usd(n: number): string {
  if (!Number.isFinite(n)) return 'Unknown';
  const abs = Math.abs(n);
  const text = abs < 100 && !Number.isInteger(abs) ? abs.toFixed(2) : Math.round(abs).toLocaleString('en-US');
  return `${n < 0 && Number(text.replace(/,/g, '')) !== 0 ? '-' : ''}$${text}`;
}

export function headline(r: SimulationResults): string {
  const b = r.baseline.medianResolutionHours.mean;
  const t = r.technology.medianResolutionHours.mean;
  return `Median resolution ${formatDuration(b * 3600)} to ${formatDuration(t * 3600)}, annual net benefit ${usd(r.financial.annualNetBenefit.mean)}`;
}
