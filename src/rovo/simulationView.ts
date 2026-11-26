import { formatDuration, formatPercent } from '../../shared/format';
import type { HoldoutMeasure, SimulationResults } from '../../shared/schemas/simulation';
import { usd } from '../simulation/analysis';
import type { StoredRun } from '../simulation/runService';
import { plain } from './present';

export const SIMULATION_RULE =
  'These are model estimates from a simulation, conditional on the assumptions listed. Report them exactly as given. Say they are estimates, not guarantees, and name the main assumptions behind them.';

const VERDICT = {
  proceed_to_pilot: 'Proceed to a controlled pilot',
  revise_technology: 'Revise the proposed technology',
  gather_evidence: 'Gather more evidence before proceeding',
} as const;

/** A finished run, already formatted, so the agent repeats rather than calculates. */
export function simulationView(run: StoredRun, results: SimulationResults) {
  const b = results.baseline;
  const t = results.technology;
  const f = results.financial;
  const hours = (h: number) => (Number.isFinite(h) ? formatDuration(h * 3600) : 'Unknown');
  const share = (n: number) => (Number.isFinite(n) ? formatPercent(n) : 'Unknown');
  return {
    simulation: plain(run.name),
    ranAt: run.completedAt,
    technology: `${plain(run.config.technology.name)}, ${run.config.technology.mode.replace('_', ' ')}`,
    recommendation: VERDICT[results.recommendation.verdict],
    reasons: results.recommendation.reasons,
    medianResolutionTime: `${hours(b.medianResolutionHours.mean)} without, ${hours(t.medianResolutionHours.mean)} with the technology`,
    resolvedWithinTarget: `${share(b.targetCompliance.mean)} without, ${share(t.targetCompliance.mean)} with`,
    handsOnHoursPerMonth: `${Math.round(b.humanHoursPerMonth.mean)} without, ${Math.round(t.humanHoursPerMonth.mean)} with`,
    annualNetBenefit: `${usd(f.annualNetBenefit.mean)} on average, ${usd(f.annualNetBenefit.p5)} to ${usd(f.annualNetBenefit.p95)} in 90% of runs`,
    breakEven:
      f.breakEvenRealization === null
        ? 'Never: it releases no human time'
        : `${share(f.breakEvenRealization)} of released time must become savings to pay back within a year`,
    meetsSuccessCriteria: results.probabilityOfSuccess === null ? 'No criteria were chosen' : `${share(results.probabilityOfSuccess)} of runs, for: ${results.criteriaUsed.join('; ')}`,
    baselineMatchesHistory:
      results.validation.medianError === null
        ? 'Could not be compared'
        : `Simulated median differs from observed by ${share(Math.abs(results.validation.medianError))}`,
    reproducesLaterHistory: holdoutText(results),
    whatTheResultDependsOn: results.sensitivity ? results.sensitivity.parameters.map((p) => p.summary) : 'Not calculated for this run',
    assumptions: results.assumptions.map((a) => `${a.source}: ${a.label}: ${plain(a.value)}`),
  };
}

/** The held-out check, one sentence per measure, with its own units. */
function holdoutText(results: SimulationResults): string | string[] {
  const h = results.validation.holdout;
  if (!h) return results.validation.holdoutUnavailable ?? 'Not checked';
  const value = (unit: HoldoutMeasure['unit'], n: number | null) =>
    n === null || !Number.isFinite(n) ? 'Unknown' : unit === 'hours' ? formatDuration(n * 3600) : unit === 'share' ? formatPercent(n) : String(Math.round(n * 10) / 10);
  const error = (m: HoldoutMeasure) =>
    m.error === null ? '' : m.unit === 'share' ? ` (${Math.round(m.error * 100)} points apart)` : ` (${formatPercent(Math.abs(m.error))} ${m.error > 0 ? 'higher' : 'lower'} than observed)`;
  return [
    `Built from the first ${h.trainingDays} days, then asked to reproduce the next ${h.holdoutDays} days, which it had not seen.`,
    ...h.measures.map((m) => `${m.label}: observed ${value(m.unit, m.observed)}, simulated ${value(m.unit, m.simulated)}${error(m)}`),
  ];
}
