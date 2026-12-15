import Button from '@atlaskit/button/new';
import Lozenge from '@atlaskit/lozenge';
import { useState } from 'react';
import type { SimulationResults, SimulationRunView } from '../../../../../shared/schemas/simulation';
import { formatHours, formatMoney, formatPercent } from '../../utils/format';

const VERDICT = {
  proceed_to_pilot: { title: 'Recommendation: proceed to a controlled pilot', short: 'Pilot it', appearance: 'success' },
  revise_technology: { title: 'Recommendation: revise the proposed technology', short: 'Revise it', appearance: 'moved' },
  gather_evidence: { title: 'Recommendation: gather more evidence before proceeding', short: 'Not yet', appearance: 'default' },
} as const;

/** The one sentence that says why, from the same figures as the rest of the page. */
export function why(r: SimulationResults): string {
  const net = r.financial.annualNetBenefit;
  const success = r.probabilityOfSuccess;
  const error = r.validation.holdout?.measures[0]?.error ?? r.validation.medianError;
  if (success == null && r.recommendation.verdict === 'gather_evidence') {
    return 'Choose a success criterion before deciding whether to pilot. You can still compare cost and resolution time below.';
  }
  switch (r.recommendation.verdict) {
    case 'proceed_to_pilot':
      return `The model estimates ${formatMoney(net.mean)} in first-year net benefit. It meets your success criteria in ${formatPercent(success ?? 0)} of runs. Test those assumptions on real work.`;
    case 'revise_technology':
      return net.mean < 0 && r.financial.probabilityPositive <= 0.05
        ? `It costs more than it saves in ${r.financial.probabilityPositive === 0 ? 'every run' : `${formatPercent(1 - r.financial.probabilityPositive)} of runs`}. The average first-year loss is about ${formatMoney(Math.abs(net.mean))}. Review the scope or price before piloting it.`
        : `It meets your success criteria in only ${formatPercent(success ?? 0)} of runs. Change what it does or what it costs before piloting it.`;
    case 'gather_evidence':
      return error === null || error === undefined || Math.abs(error) > 0.35
        ? 'The simulated baseline does not match history closely enough to decide on. Import a longer period, or check hands-on minutes and team size.'
        : `The evidence is mixed. It meets your success criteria in ${formatPercent(success ?? 0)} of runs. Firm up the inputs that matter most, shown under What the result depends on.`;
  }
}

/** What would change the answer, from the break-even points already calculated. At most two, plainest first. */
export function whatWouldChange(run: SimulationRunView): string[] {
  const r = run.results!;
  const out: string[] = [];
  const realization = r.financial.breakEvenRealization;
  const counted = run.config.operations.savingsRealization;
  if (realization !== null && realization <= 1 && counted < realization) {
    out.push(`First-year break-even requires about ${formatPercent(realization)} of released time to reduce spending. You counted ${formatPercent(counted)}.`);
  }
  const point = (key: string) => r.sensitivity?.parameters.find((p) => p.key === key)?.breakEven ?? null;
  const cost = point('costMultiplier');
  if (cost && cost.direction === 'below' && cost.value < 1) out.push(`Estimated break-even is about ${formatPercent(cost.value)} of the price you entered. Check what the vendor can offer.`);
  const accuracy = point('successRate');
  if (accuracy && accuracy.direction === 'above') out.unshift(`Estimated break-even accuracy is about ${formatPercent(accuracy.value)}. Check that threshold against reviewed pilot cases.`);
  return out.slice(0, 2);
}

const LEVEL = { high: 'High', medium: 'Medium', low: 'Low' } as const;

/** How far to trust the answer, in one line: the data rating, then the check against history. */
export function trust(r: SimulationResults): string {
  const holdout = r.validation.holdout?.measures[0]?.error;
  const check =
    holdout !== undefined && holdout !== null
      ? `Baseline within ${formatPercent(Math.abs(holdout))} of a later period it never saw.`
      : r.validation.medianError !== null
        ? `Baseline within ${formatPercent(Math.abs(r.validation.medianError))} of the history it was built from.`
        : 'The baseline could not be checked against history.';
  return r.confidence ? `${LEVEL[r.confidence.data.level]} data confidence. ${check}` : check;
}

export function Answer({ run }: { run: SimulationRunView }) {
  const r = run.results!;
  const [all, setAll] = useState(false);
  const verdict = VERDICT[r.recommendation.verdict];
  const before = r.baseline.medianResolutionHours.mean;
  const after = r.technology.medianResolutionHours.mean;
  const change = (after - before) / before;
  const net = r.financial.annualNetBenefit;
  const freed = r.financial.releasedHoursPerMonth.mean;
  const hours = Math.round(Math.abs(freed));
  const yearCost = run.config.technology.implementationCost + (r.financial.trainingCost ?? 0) + 12 * r.financial.techCostPerMonth.mean;
  const savings = net.mean + yearCost;
  const spread = net.ci95 ? (net.ci95[1] - net.ci95[0]) / 2 : (net.p95 - net.p5) / 2;
  // An interval of a few dollars says only that the runs agree, not that the decision is certain: say so instead.
  const fixed = spread <= Math.max(0.001 * Math.abs(net.mean), 10);
  const noSavings = run.config.operations.savingsRealization === 0;
  // Whose time it is, where roles were found.
  const role = [...(r.dependencies?.roles ?? [])].sort((a, b) => a.handsOnHoursPerMonth.change.mean - b.handsOnHoursPerMonth.change.mean)[0];
  const changes = whatWouldChange(run);
  const success = r.probabilityOfSuccess;

  return (
    <section className={`card answer answer-${r.recommendation.verdict}`} aria-labelledby="answer-title">
      <div className="answer-head">
        <Lozenge appearance={verdict.appearance} isBold>
          {verdict.short}
        </Lozenge>
        <h2 id="answer-title" className="answer-title">
          {verdict.title}
        </h2>
      </div>
      <p className="answer-why">
        {noSavings && yearCost > 0 && r.recommendation.verdict === 'revise_technology' && freed > 0
          ? 'The team gets time back. With no cash savings assumed, setup and usage still cost money. Check whether the time saved would reduce overtime or hiring.'
          : why(r)}
      </p>
      <dl className="answer-facts">
        <div>
          <dt>Time to resolve</dt>
          <dd>
            <strong>
              {formatHours(before)} → {formatHours(after)}
            </strong>{' '}
            <span className="muted">median{Number.isFinite(change) ? `, ${change <= 0 ? '' : '+'}${Math.round(change * 100)}%` : ''}</span>
          </dd>
        </div>
        <div>
          <dt>Hands-on time</dt>
          <dd>
            <strong>{hours ? `${hours} ${hours === 1 ? 'hour' : 'hours'} a month ${freed > 0 ? 'freed' : 'added'}` : 'No time freed'}</strong>
            {freed >= 0.5 && role && role.handsOnHoursPerMonth.change.mean < -0.5 && <span className="muted"> mostly for {role.label === 'Shared' ? 'people who work across groups' : `${role.label} (${role.states.slice(0, 2).join(', ')})`}</span>}
          </dd>
        </div>
        <div>
          <dt>Money, first year</dt>
          <dd>
            <strong>{formatMoney(net.mean)}</strong>{' '}
            <span className="muted">
              {fixed
                ? noSavings
                  ? 'the technology\'s cost, with no savings counted'
                  : 'about the same in every run'
                : net.ci95
                  ? `95% interval ${formatMoney(net.ci95[0])} to ${formatMoney(net.ci95[1])}`
                  : `90% of runs ${formatMoney(net.p5)} to ${formatMoney(net.p95)}`}
            </span>
          </dd>
        </div>
        {typeof success === 'number' && (
          <div>
            <dt>Meets your success criteria</dt>
            <dd>
              <strong>In {formatPercent(success)} of runs</strong> <span className="muted">simulated</span>
            </dd>
          </div>
        )}
      </dl>
      <p className="answer-economics">
        <strong>First-year estimate</strong>{' '}
        About {formatMoney(Math.abs(savings))} in {savings < -0.005 ? 'extra labor costs' : 'labor savings'}, counting {formatPercent(run.config.operations.savingsRealization)} of the change in hours.
        {' '}Setup, training and fees total about {formatMoney(yearCost)}.
        {r.financial.paybackMonths != null && ` Estimated payback in ${Math.round(r.financial.paybackMonths * 10) / 10} months.`}
      </p>
      <p className="answer-trust">{trust(r)} {run.sampleHistory && 'Based on sample history. '}Results depend on the assumptions you entered.</p>
      {changes.length > 0 && (
        <div className="answer-change">
          <h3 className="section-title">What would change the answer</h3>
          <ul className="reasons">
            {changes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <Button aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Hide the reasoning' : 'Show the reasoning'}
        </Button>
        {all && (
          <ul className="reasons answer-reasons">
            {r.recommendation.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
