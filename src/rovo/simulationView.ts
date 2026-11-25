import { formatDuration, formatPercent } from '../../shared/format';
import type { SimulationResults } from '../../shared/schemas/simulation';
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
    assumptions: results.assumptions.map((a) => `${a.source}: ${a.label}: ${plain(a.value)}`),
  };
}
