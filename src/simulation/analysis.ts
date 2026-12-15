import { formatDuration } from '../../shared/format';
import type {
  FinancialResult,
  HoldoutValidation,
  SensitivityResult,
  ScenarioResult,
  SideEffect,
  SideEffectResult,
  SimulationConfig,
  SimulationResults,
  Spread,
  ValueSource,
} from '../../shared/schemas/simulation';
import type { ConfidenceFactor, ConfidenceReport, PrecisionRow, PrecisionUnit } from '../../shared/schemas/simulation';
import { meanInterval, relativeHalfWidth, runsFor, wilson } from './confidence';
import { dependencyReport } from './dependencyReport';
import type { ReplicationMetrics } from './engine';
import { readinessOf } from './readiness';
import { breakEvenRealization, learningAdjustment, monthlyFinance, projectedPayback, type MonthlyFinance } from './finance';
import type { WorkflowModel } from './model';

/** Calibration error above which the baseline is not trusted for decisions. Heuristic. */
export const MAX_TRUSTED_ERROR = 0.35;
export const PILOT_PROBABILITY = 0.7;
export const REVISE_PROBABILITY = 0.3;

type Metric = keyof ScenarioResult;

export interface AnalysisExtras {
  sensitivity?: SensitivityResult | null;
  holdout?: HoldoutValidation | null;
  holdoutUnavailable?: string | null;
  aiFields?: readonly string[];
}

export function analyze(
  model: WorkflowModel,
  config: SimulationConfig,
  baseline: readonly ReplicationMetrics[],
  technology: readonly ReplicationMetrics[],
  workSource: ValueSource,
  extras: AnalysisExtras = {},
): SimulationResults {
  const perMonth = 30 / config.run.days;
  const scenario = (reps: readonly ReplicationMetrics[], withTech: boolean) => describe(reps.map((r) => values(r, config, perMonth, withTech)));
  const pairs = pairUp(config, baseline, technology);
  const difference = describe(pairs.map(({ b, t }) => Object.fromEntries(METRICS.map((m) => [m, t[m] - b[m]])) as Record<Metric, number>));

  const money = financePerRun(pairs, config);
  const financial = finance(money, config);
  const sideEffects = sideEffectResults(config, technology, perMonth);
  const { probability, used } = successProbability(pairs, money, config);
  const validation = validate(model, config, baseline, extras);
  const results: SimulationResults = {
    baseline: scenario(baseline, false),
    technology: scenario(technology, true),
    difference,
    financial,
    probabilityOfSuccess: probability,
    criteriaUsed: used,
    validation,
    recommendation: { verdict: 'gather_evidence', reasons: [] },
    sensitivity: extras.sensitivity ?? null,
    sideEffects,
    assumptions: assumptions(model, config, workSource, extras.aiFields ?? []),
    dependencies: dependencyReport(model, config, baseline, technology, spread),
  };
  results.confidence = confidenceReport(model, config, pairs, money, results, extras.aiFields ?? []);
  results.recommendation = recommend(results);
  return results;
}

export type ScenarioValues = Record<Metric, number>;

export function pairUp(config: SimulationConfig, baseline: readonly ReplicationMetrics[], technology: readonly ReplicationMetrics[]) {
  const perMonth = 30 / config.run.days;
  return baseline.map((b, i) => ({
    b: values(b, config, perMonth, false),
    t: values(technology[i]!, config, perMonth, true),
    sideHours: technology[i]!.sideEffectHours ?? [],
  }));
}

/** Training hours for the whole team. */
export function trainingHours(config: SimulationConfig): number {
  return (config.technology.sideEffects ?? []).reduce(
    (sum, e) => sum + (e.kind === 'training' ? e.hoursPerPerson * (e.trainees ?? config.operations.peopleAvailable) : 0), 0,
  );
}

/** Paid once in the first year: implementation, and the hours spent training. */
export function oneTimeCost(config: SimulationConfig): number {
  return config.technology.implementationCost + trainingHours(config) * config.operations.hourlyCost;
}

function sideEffectResults(config: SimulationConfig, technology: readonly ReplicationMetrics[], perMonth: number): SideEffectResult[] {
  return (config.technology.sideEffects ?? []).map((effect, i) => ({
    label: effect.label,
    kind: effect.kind,
    hoursPerMonth: effect.kind === 'training' ? null : spread(technology.map((r) => (r.sideEffectHours?.[i] ?? 0) * perMonth)),
    casesPerMonth: effect.kind === 'new_step' ? spread(technology.map((r) => (r.sideEffectCases?.[i] ?? 0) * perMonth)) : null,
  }));
}

export function financePerRun(pairs: ReturnType<typeof pairUp>, config: SimulationConfig): MonthlyFinance[] {
  return pairs.map(({ b, t, sideHours }) =>
    monthlyFinance({
      baselineHumanHours: b.humanHoursPerMonth,
      technologyHumanHours: t.humanHoursPerMonth,
      techCases: t.techCasesPerMonth,
      hourlyCost: config.operations.hourlyCost,
      savingsRealization: config.operations.savingsRealization,
      monthlyCost: config.technology.monthlyCost,
      costPerCase: config.technology.costPerCase,
      implementationCost: oneTimeCost(config),
      learning: learningAdjustment(config.technology.sideEffects ?? [], sideHours, config.run.days),
    }),
  );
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
  const m = meanInterval(finite);
  return { mean: m.mean, p5: at(0.05), p50: at(0.5), p95: at(0.95), sd: m.sd, n: m.n, ci95: m.ci95 };
}

/**
 * How sure the results are, in two separate parts: statistics on the runs,
 * which are calibrated but cover only the simulation's own randomness, and a
 * heuristic rating of the data and inputs behind them (FR-024), which is not a probability.
 */
function confidenceReport(
  model: WorkflowModel,
  config: SimulationConfig,
  pairs: readonly { b: ScenarioValues; t: ScenarioValues }[],
  money: readonly MonthlyFinance[],
  results: SimulationResults,
  aiFields: readonly string[],
): ConfidenceReport {
  const n = pairs.length;
  const row = (label: string, unit: PrecisionUnit, changes: number[], better: 'lower' | 'higher'): PrecisionRow => {
    const m = meanInterval(changes);
    const finite = changes.filter(Number.isFinite);
    const wins = finite.filter((c) => (better === 'lower' ? c < 0 : c > 0)).length;
    const [low, high] = wilson(wins, finite.length);
    return { label, unit, change: spread(changes), improved: { share: finite.length > 0 ? wins / finite.length : Number.NaN, low, high }, relativeHalfWidth: relativeHalfWidth(m), runsForFivePercent: runsFor(m) };
  };
  const precision = [
    row('Median resolution time', 'hours', pairs.map((p) => p.t.medianResolutionHours - p.b.medianResolutionHours), 'lower'),
    row('Hands-on hours a month', 'workHours', pairs.map((p) => p.t.humanHoursPerMonth - p.b.humanHoursPerMonth), 'lower'),
    row('Resolved within target', 'points', pairs.map((p) => p.t.targetCompliance - p.b.targetCompliance), 'higher'),
    row('Backlog at the end', 'count', pairs.map((p) => p.t.backlogAtEnd - p.b.backlogAtEnd), 'lower'),
    row('Annual net benefit', 'money', money.map((m) => m.annualNetBenefit), 'higher'),
  ];
  const passed = results.probabilityOfSuccess === null ? null : Math.round(results.probabilityOfSuccess * n);
  const positive = money.filter((m) => m.annualNetBenefit > 0).length;

  const factors: ConfidenceFactor[] = [];
  const readiness = readinessOf(model);
  factors.push({
    label: 'Sample size',
    level: readiness.measuredVisits >= 1000 ? 'good' : readiness.measuredVisits >= 200 ? 'fair' : 'poor',
    detail: `${readiness.measuredVisits.toLocaleString('en-US')} steps timed from start to finish${readiness.casesCreated === null ? '' : `, from ${readiness.casesCreated.toLocaleString('en-US')} work items created in the period`}.`,
  });
  const days = Math.round((Date.parse(model.window.to) - Date.parse(model.window.from)) / 86_400_000);
  factors.push({
    label: 'History covered',
    level: days >= 90 ? 'good' : days >= 30 ? 'fair' : 'poor',
    detail: `${days} days of history${days < 90 ? '. Seasonal swings and rare events may be missing' : ''}.`,
  });
  const unreliable = model.evidence?.unreliableVisits;
  if (unreliable !== undefined) {
    const share = unreliable / Math.max(unreliable + readiness.measuredVisits, 1);
    factors.push({
      label: 'Missing or contradictory timestamps',
      level: share <= 0.02 ? 'good' : share <= 0.1 ? 'fair' : 'poor',
      detail: `${formatShare(share)} of finished steps have a history that contradicts itself, so their time is left out.`,
    });
  }
  const sources = model.defaults.workSourceByState ?? {};
  const weight = (s: (typeof model.states)[number]) => s.visitsPerDay * (config.operations.workMinutes[s.id] ?? 0);
  const open = model.states.filter((s) => s.category !== 'done');
  const totalWork = open.reduce((sum, s) => sum + weight(s), 0);
  const measuredWork = open.filter((s) => sources[s.id] === 'measured' && config.operations.workMinutes[s.id] === model.defaults.workMinutes[s.id]).reduce((sum, s) => sum + weight(s), 0);
  const measuredShare = totalWork > 0 ? measuredWork / totalWork : 0;
  factors.push({
    label: 'Hands-on time measured',
    level: measuredShare >= 0.7 ? 'good' : measuredShare >= 0.3 ? 'fair' : 'poor',
    detail: `${formatShare(measuredShare)} of hands-on time comes from work people logged; the rest is assumed.`,
  });
  const holdoutError = results.validation.holdout?.measures.find((m) => m.label === HOLDOUT_MEDIAN)?.error ?? null;
  const error = holdoutError ?? results.validation.medianError;
  factors.push({
    label: 'Baseline against history',
    level: error === null ? 'poor' : Math.abs(error) <= 0.1 ? 'good' : Math.abs(error) <= MAX_TRUSTED_ERROR ? 'fair' : 'poor',
    detail:
      error === null
        ? 'The simulated baseline could not be compared with history.'
        : `The simulated median resolution time is within ${formatShare(Math.abs(error))} of ${holdoutError !== null ? 'a later period the model never saw' : 'the history it was built from'}.`,
  });
  const techFields = ['adoptionRate', 'successRate', 'techMinutes', 'humanTimeSaved', 'waitingReduction', 'reviewRate', 'reviewMinutes', 'recoveryMinutes'];
  const aiTech = techFields.filter((f) => aiFields.includes(f)).length;
  factors.push({
    label: 'Technology figures measured',
    level: aiTech > 0 ? 'poor' : 'fair',
    detail:
      aiTech > 0
        ? `None. ${aiTech} of its performance figures are AI estimates nobody has changed. A pilot would measure them.`
        : 'None yet: its performance figures are your assumptions until a pilot measures them.',
  });
  const net = precision.find((p) => p.label === 'Annual net benefit')!;
  const median = precision.find((p) => p.label === 'Median resolution time')!;
  const widths = [net.relativeHalfWidth, median.relativeHalfWidth].filter((w): w is number => w !== null);
  const width = widths.length > 0 ? Math.max(...widths) : null;
  factors.push({
    label: 'Simulation precision',
    level: width === null ? 'fair' : width <= 0.05 ? 'good' : width <= 0.15 ? 'fair' : 'poor',
    detail:
      width === null
        ? 'The average change is zero, so its precision cannot be stated as a share.'
        : `The averages are pinned down to within ${formatShare(width)} either way by ${n} runs.${width > 0.05 ? ` About ${Math.max(...[net.runsForFivePercent, median.runsForFivePercent].filter((r): r is number => r !== null)).toLocaleString('en-US')} runs would bring that to 5%.` : ''}`,
  });

  const score = { good: 2, fair: 1, poor: 0 } as const;
  const critical = factors.filter((f) => f.label === 'Sample size' || f.label === 'Baseline against history');
  const average = factors.reduce((sum, f) => sum + score[f.level], 0) / factors.length;
  // Without measured technology figures, confidence in its effect cannot be high, however good the history.
  const techMeasured = factors.find((f) => f.label === 'Technology figures measured')!.level === 'good';
  const level = critical.some((f) => f.level === 'poor') || factors.filter((f) => f.level === 'poor').length >= 2 ? 'low' : average >= 1.5 && techMeasured ? 'high' : 'medium';

  return {
    runs: n,
    precision,
    successInterval: passed === null ? null : wilson(passed, n),
    positiveInterval: wilson(positive, n),
    data: { level, factors },
    notes: [
      `The 95% confidence intervals show how precisely ${n} runs pin down each average, given your inputs. More runs narrow them. They do not show whether the inputs are right: the sensitivity results do that.`,
      'The 90% of runs ranges show how much one month can differ from another, which is why they are wider.',
      'Variance is the standard deviation squared. Standard deviations are shown because they are in the same units as the result.',
      'The data confidence rating is a heuristic summary of the factors listed. It is not a probability, and it cannot be high until a pilot measures the technology.',
    ],
  };
}

const formatShare = (share: number) => `${Math.round(share * 100)}%`;

function finance(money: readonly MonthlyFinance[], config: SimulationConfig): FinancialResult {
  const pick = (f: (m: MonthlyFinance) => number) => spread(money.map(f));
  const releasedValue = pick((m) => m.releasedValue);
  const techCost = pick((m) => m.techCost);
  const rois = money.map((m) => m.firstYearRoi);
  const monthly = pick((m) => m.monthlyNetBenefit);
  const annual = pick((m) => m.annualNetBenefit);
  const projected = money[0]?.projected;
  const flows = projected?.monthlyNet.map((_, i) => pick((m) => m.projected!.monthlyNet[i]!).mean) ?? [];
  const settled = projected ? pick((m) => m.projected!.settledNet).mean : monthly.mean;
  const averageValue = projected ? pick((m) => m.projected!.annualReleasedValue / 12).mean : releasedValue.mean;
  return {
    releasedHoursPerMonth: pick((m) => m.releasedHours),
    releasedValuePerMonth: releasedValue,
    techCostPerMonth: techCost,
    monthlyNetBenefit: monthly,
    annualNetBenefit: annual,
    ...(projected ? { learning: {
      monthOne: flows[0]!, monthTwelve: flows[11]!, afterLearning: settled,
      firstYearAdjustment: annual.mean - (12 * monthly.mean - oneTimeCost(config)),
    } } : {}),
    firstYearRoi: rois.every((r) => r === null) ? null : spread(rois.map((r) => r ?? Number.NaN)),
    paybackMonths: projectedPayback(oneTimeCost(config), flows, settled),
    breakEvenRealization: breakEvenRealization(averageValue, techCost.mean, oneTimeCost(config)),
    probabilityPositive: money.filter((m) => m.annualNetBenefit > 0).length / Math.max(money.length, 1),
    trainingHours: trainingHours(config),
    trainingCost: trainingHours(config) * config.operations.hourlyCost,
  };
}

export function successProbability(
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

function validate(model: WorkflowModel, config: SimulationConfig, baseline: readonly ReplicationMetrics[], extras: AnalysisExtras): SimulationResults['validation'] {
  const simulatedMedian = spread(baseline.map((r) => r.medianResolutionHours)).mean;
  const simulatedThroughput = spread(baseline.map((r) => r.completedPerDay)).mean;
  const observedMedian = model.observed.medianCycleSeconds === null ? null : model.observed.medianCycleSeconds / 3600;
  const limitations = [
    extras.holdout
      ? 'These figures compare the model with the same history it was built from, which shows fit. The check below, on a period it never saw, tests prediction.'
      : 'Compared with the same history the model was built from, not a separate holdout period. This shows the model reproduces the past; it is not a test of prediction.',
    ...(config.operations.schedule?.enabled
      ? ['Observed times already include nights and weekends. With working hours on, hands-on work also waits for opening time, so the baseline can run slower than history.']
      : []),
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
    holdout: extras.holdout ?? null,
    holdoutUnavailable: extras.holdout ? null : (extras.holdoutUnavailable ?? 'Not calculated for this run.'),
  };
}

function recommend(r: SimulationResults): SimulationResults['recommendation'] {
  const reasons: string[] = [];
  const pct = (n: number) => `${Math.round(n * 100)}%`;
  // Averages across runs, matching every table and tile.
  const median = (s: ScenarioResult) => s.medianResolutionHours.mean;
  const change = (median(r.technology) - median(r.baseline)) / median(r.baseline);
  const net = r.financial.annualNetBenefit;
  // A prediction of a period the model never saw is the stronger test, so it decides when available.
  const holdoutMedian = r.validation.holdout?.measures.find((m) => m.label === HOLDOUT_MEDIAN)?.error;
  const error = holdoutMedian ?? r.validation.medianError;
  const untrusted = error === null || error === undefined || Math.abs(error) > MAX_TRUSTED_ERROR;

  if (Number.isFinite(change)) {
    reasons.push(`Median resolution time ${change <= 0 ? 'falls' : 'rises'} by ${pct(Math.abs(change))}, from ${formatDuration(median(r.baseline) * 3600)} to ${formatDuration(median(r.technology) * 3600)}.`);
  }
  reasons.push(
    `Annual net benefit is ${usd(net.mean)} on average${net.ci95 ? ` (95% confidence interval ${usd(net.ci95[0])} to ${usd(net.ci95[1])}, given the inputs)` : ''}, between ${usd(net.p5)} and ${usd(net.p95)} in 90% of runs.`,
  );
  if (r.probabilityOfSuccess !== null) reasons.push(`${pct(r.probabilityOfSuccess)} of runs meet every success criterion. This is conditional on the assumptions, not a measured probability.`);
  if (untrusted) {
    reasons.push(
      error === null || error === undefined
        ? 'The simulated baseline could not be compared with observed history.'
        : `The simulated baseline differs from ${holdoutMedian !== undefined && holdoutMedian !== null ? 'a later period it never saw' : 'observed history'} by ${pct(Math.abs(error))}, so the model is not yet trustworthy enough to decide on.`,
    );
  } else if (holdoutMedian !== undefined && holdoutMedian !== null) {
    reasons.push(`Built from earlier history, the baseline predicted the median resolution time of a later period within ${pct(Math.abs(holdoutMedian))}.`);
  }
  const added = (r.sideEffects ?? []).reduce((sum, e) => sum + (e.hoursPerMonth?.mean ?? 0), 0);
  if (added > 0) {
    reasons.push(`The new time it brings, such as slower work or new steps, adds about ${Math.round(added)} hands-on hours a month, which these results already include.`);
  }
  // Work that moves onto people who also do other steps can slow those steps down.
  for (const role of r.dependencies?.roles ?? []) {
    const change = role.handsOnHoursPerMonth.change;
    if (change.ci95 && change.ci95[0] > 0 && change.mean >= 1) {
      reasons.push(`People who handle ${role.states.join(', ')} take on about ${Math.round(change.mean)} more hands-on hours a month, which could slow their other work.`);
    }
  }
  if (r.confidence) reasons.push(`Data confidence is ${r.confidence.data.level}, a heuristic rating of the history and inputs, not a probability.`);
  reasons.push('Technology performance figures are assumptions until they are measured in a controlled pilot.');

  let verdict: SimulationResults['recommendation']['verdict'] = 'gather_evidence';
  if (!untrusted && r.probabilityOfSuccess !== null && r.probabilityOfSuccess >= PILOT_PROBABILITY && net.p50 > 0) verdict = 'proceed_to_pilot';
  else if (!untrusted && (net.p95 < 0 || (r.probabilityOfSuccess !== null && r.probabilityOfSuccess < REVISE_PROBABILITY))) verdict = 'revise_technology';
  return { verdict, reasons };
}

function assumptions(model: WorkflowModel, config: SimulationConfig, workSource: ValueSource, aiFields: readonly string[]): SimulationResults['assumptions'] {
  const ai = (...fields: string[]): ValueSource => (fields.some((f) => aiFields.includes(f)) ? 'ai_estimate' : 'assumed');
  const peopleSource: ValueSource = config.operations.peopleFrom === 'teams' ? 'atlassian' : 'assumed';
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
    { label: 'Hands-on human time per visit', value: hands || 'None', source: model.states.some((s) => s.category !== 'done' && o.workMinutes[s.id] !== model.defaults.workMinutes[s.id]) ? 'assumed' : workSource },
    o.schedule?.enabled
      ? { label: 'People working during working hours', value: `${o.peopleAvailable}, ${scheduleText(o.schedule)}${o.peopleFrom === 'teams' ? ', the size of the linked teams' : ''}`, source: peopleSource }
      : { label: 'People available at any moment', value: `${o.peopleAvailable}, around the clock${o.peopleFrom === 'teams' ? ', the size of the linked teams' : ''}`, source: peopleSource },
    { label: 'Technology', value: `${t.name}, ${t.mode.replace('_', ' ')} on "${target}"`, source: ai('mode', 'targetStateId', 'category') },
    { label: 'Cases it handles, and succeeds on', value: `${Math.round(t.adoptionRate * 100)}% handled, ${Math.round(t.successRate * 100)}% succeed, ${t.techMinutes} min each`, source: ai('adoptionRate', 'successRate', 'techMinutes') },
    {
      label: 'Time it removes when it succeeds',
      value: t.mode === 'auto_resolve' ? 'Successful cases go straight to resolution after any review' : `${t.mode === 'assist' ? `${Math.round(t.humanTimeSaved * 100)}% of hands-on time, ` : ''}${Math.round(t.waitingReduction * 100)}% of waiting`,
      source: t.mode === 'auto_resolve' ? ai('mode') : ai(...(t.mode === 'assist' ? ['humanTimeSaved'] : []), 'waitingReduction'),
    },
    { label: 'Human review and failure recovery', value: `${Math.round(t.reviewRate * 100)}% of successes reviewed for ${t.reviewMinutes} min. Failures add ${t.recoveryMinutes} min`, source: ai('reviewRate', 'reviewMinutes', 'recoveryMinutes') },
    { label: 'Technology costs', value: `${usd(t.implementationCost)} to implement, ${usd(t.monthlyCost)} per month, ${usd(t.costPerCase)} per case`, source: ai('implementationCost', 'monthlyCost', 'costPerCase') },
    { label: 'Cost of an hour of work', value: usd(o.hourlyCost), source: 'assumed' },
    { label: 'Released time that becomes savings', value: `${Math.round(o.savingsRealization * 100)}%`, source: 'assumed' },
    { label: 'Simulation', value: `${config.run.days} days after a ${14}-day warm-up, ${config.run.replications} runs, seed ${config.run.seed}`, source: 'assumed' },
    ...(t.sideEffects ?? []).map((effect, i) => ({ label: `New time: ${effect.label}`, value: describeEffect(effect, model, o.peopleAvailable), source: ai(`sideEffects.${i}`) })),
  ];
}

const round = (n: number) => Math.round(n * 10) / 10;

export const HOLDOUT_MEDIAN = 'Median resolution time';
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** One new time cost in words, for the assumptions list and the agent. */
export function describeEffect(effect: SideEffect, model: WorkflowModel, people: number): string {
  const name = (id: string | null) => (id === null ? 'every activity' : `"${model.states.find((s) => s.id === id)?.name ?? 'Unknown'}"`);
  const pctOf = (share: number) => `${Math.round(share * 100)}%`;
  switch (effect.kind) {
    case 'slower_work':
      return effect.learningDays > 0
        ? `Hands-on work at ${name(effect.stateId)} takes ${pctOf(effect.extraShare)} longer at first, ${effect.extraShare >= effect.lastingShare ? 'falling' : 'rising'} to ${pctOf(effect.lastingShare)} over ${effect.learningDays} days`
        : `Hands-on work at ${name(effect.stateId)} takes ${pctOf(effect.lastingShare)} longer`;
    case 'new_step': {
      const which = effect.appliesTo === 'all' ? 'cases' : effect.appliesTo === 'handled' ? 'cases it handles' : 'cases where it fails';
      return `After ${name(effect.afterStateId)}, ${pctOf(effect.chance)} of ${which} need ${effect.workMinutes} min of extra work, after waiting ${effect.waitHours} h on average`;
    }
    case 'training':
      people = effect.trainees ?? people;
      return `${effect.hoursPerPerson} hours per person, ${Math.round(effect.hoursPerPerson * people)} hours for ${people} people, once`;
  }
}

/** Same wording as the form, so the review and the results read alike. */
export function scheduleText(s: SimulationConfig['operations']['schedule']): string {
  const weekdays = s.workingDays.slice(0, 5).every(Boolean) && !s.workingDays[5] && !s.workingDays[6];
  const days = weekdays ? 'Mon to Fri' : DAY_NAMES.filter((_, i) => s.workingDays[i]).join(', ');
  const hour = (h: number) => `${String(h).padStart(2, '0')}:00`;
  const offset = s.utcOffsetHours === 0 ? 'UTC' : `UTC${s.utcOffsetHours > 0 ? '+' : '-'}${Math.abs(s.utcOffsetHours)}`;
  return `${days}, ${hour(s.startHour)} to ${hour(s.endHour)} ${offset}`;
}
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
