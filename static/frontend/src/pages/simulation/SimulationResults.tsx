import SectionMessage from '@atlaskit/section-message';
import type { HoldoutMeasure, HoldoutValidation, ScenarioResult, SimulationRunView, Spread } from '../../../../../shared/schemas/simulation';
import { Card } from '../../components/Card';
import { DataTable } from '../../components/DataTable';
import { SourceTag } from '../../components/SourceTag';
import { formatHours, formatMoney, formatPercent } from '../../utils/format';
import { SensitivityCard } from './Sensitivity';
import { ConfidenceCard } from './Confidence';
import { DependenciesCard } from './Dependencies';

const VERDICT = {
  proceed_to_pilot: { title: 'Recommendation: proceed to a controlled pilot', appearance: 'success' },
  revise_technology: { title: 'Recommendation: revise the proposed technology', appearance: 'warning' },
  gather_evidence: { title: 'Recommendation: gather more evidence before proceeding', appearance: 'information' },
} as const;

const KIND = { slower_work: 'Slower work', new_step: 'New step', training: 'Training' } as const;

type Format = (n: number) => string;
/** One decimal, and never "-0". */
const count: Format = (n) => (Number.isFinite(n) ? (Math.round(n * 10) / 10 || 0).toLocaleString('en-US') : 'Unknown');
const share: Format = (n) => (Number.isFinite(n) ? formatPercent(n) : 'Unknown');
const points: Format = (n) => {
  if (!Number.isFinite(n)) return 'Unknown';
  const rounded = Math.round(n * 100) || 0;
  return `${rounded > 0 ? '+' : ''}${rounded} pts`;
};
const range = (s: Spread, f: Format) => `${f(s.p5)} to ${f(s.p95)}`;
/** Formats the size, then adds the sign, so formatters that expect positive values work. */
const signed =
  (f: Format): Format =>
  (n) => {
    if (!Number.isFinite(n)) return 'Unknown';
    const text = f(Math.abs(n));
    const zero = f(0);
    return text === zero ? zero : `${n < 0 ? '-' : '+'}${text}`;
  };

const ROWS: { key: keyof ScenarioResult; label: string; format: Format; diff?: Format; lowerIsBetter: boolean }[] = [
  { key: 'medianResolutionHours', label: 'Median resolution time', format: formatHours, lowerIsBetter: true },
  { key: 'meanResolutionHours', label: 'Mean resolution time', format: formatHours, lowerIsBetter: true },
  { key: 'p90ResolutionHours', label: '90th percentile resolution time', format: formatHours, lowerIsBetter: true },
  { key: 'targetCompliance', label: 'Resolved within target', format: share, diff: points, lowerIsBetter: false },
  { key: 'completedPerDay', label: 'Resolved per day', format: count, lowerIsBetter: false },
  { key: 'backlogAtEnd', label: 'Open at the end', format: count, lowerIsBetter: true },
  { key: 'averageQueue', label: 'Average cases waiting for a person', format: count, lowerIsBetter: true },
  { key: 'humanUtilization', label: 'Team busy', format: share, diff: points, lowerIsBetter: true },
  { key: 'humanHoursPerMonth', label: 'Hands-on hours a month', format: count, lowerIsBetter: true },
  { key: 'reworkRate', label: 'Reopened per resolved case', format: share, diff: points, lowerIsBetter: true },
  { key: 'escalationRate', label: 'Technology failures', format: share, diff: points, lowerIsBetter: true },
  { key: 'operatingCostPerMonth', label: 'Operating cost a month', format: formatMoney, lowerIsBetter: true },
];

export function SimulationResults({ run }: { run: SimulationRunView }) {
  const r = run.results!;
  const verdict = VERDICT[r.recommendation.verdict];
  const f = r.financial;
  const before = r.baseline.medianResolutionHours.mean;
  const medianChange = (r.technology.medianResolutionHours.mean - before) / before;

  const aiFields = run.aiEstimatedFields ?? [];
  // Runs saved before these checks existed have neither field.
  const holdout = r.validation.holdout ?? null;
  const holdoutUnavailable = r.validation.holdoutUnavailable ?? 'This run was saved before the check against later history existed. Run it again to see it.';

  return (
    <div className="stack">
      {aiFields.length > 0 && (
        <SectionMessage appearance="discovery" title="Some inputs are AI estimates">
          <p>
            {aiFields.length === 1 ? 'One input' : `${aiFields.length} inputs`} drafted by Plaudit Analyst {aiFields.length === 1 ? 'was' : 'were'} run without being changed. They are tagged AI estimate under
            Assumptions. Treat this result as a first look until someone with evidence has checked them.
          </p>
        </SectionMessage>
      )}
      <SectionMessage appearance={verdict.appearance} title={verdict.title}>
        <ul className="reasons">
          {r.recommendation.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      </SectionMessage>

      <div className="tiles">
        <Compare
          label="Median resolution time"
          before={formatHours(before)}
          after={formatHours(r.technology.medianResolutionHours.mean)}
          note={Number.isFinite(medianChange) ? `${medianChange <= 0 ? '' : '+'}${Math.round(medianChange * 100)}%` : ''}
        />
        <Compare label="Hands-on hours a month" before={count(r.baseline.humanHoursPerMonth.mean)} after={count(r.technology.humanHoursPerMonth.mean)} note={`${count(f.releasedHoursPerMonth.mean)} released`} />
        <Compare label="Resolved within target" before={share(r.baseline.targetCompliance.mean)} after={share(r.technology.targetCompliance.mean)} note={points(r.difference.targetCompliance.mean)} />
        <Stat label="Annual net benefit" value={formatMoney(f.annualNetBenefit.mean)} note={`90% of runs: ${range(f.annualNetBenefit, formatMoney)}`} />
        <Stat
          label="Meets every success criterion"
          value={r.probabilityOfSuccess === null ? 'No criteria' : formatPercent(r.probabilityOfSuccess)}
          note="Share of runs. Conditional on the assumptions, not a calibrated probability."
        />
        <Stat
          label="Break-even"
          value={f.breakEvenRealization === null ? 'Never' : f.breakEvenRealization > 1 ? 'Not reachable' : formatPercent(f.breakEvenRealization)}
          note={f.breakEvenRealization === null ? 'It releases no human time.' : 'Of released time must become savings to pay back within a year.'}
        />
      </div>

      <Card
        title="Baseline and with technology"
        subtitle={`Means across ${run.config.run.replications} runs of ${run.config.run.days} days. Ranges hold the middle 90% of runs. Each change compares a run with its own baseline, which had the same random arrivals.`}
      >
        <DataTable
          label="Baseline and with technology"
          rows={ROWS.filter((row) => Number.isFinite(r.baseline[row.key].mean) || Number.isFinite(r.technology[row.key].mean))}
          rowKey={(row) => row.key}
          stack="wide"
          pageSize={20}
          columns={[
            { key: 'metric', label: 'Measure', heading: true, cell: (row) => row.label },
            { key: 'baseline', label: 'Baseline', numeric: true, cell: (row) => row.format(r.baseline[row.key].mean) },
            { key: 'technology', label: 'With technology', numeric: true, cell: (row) => row.format(r.technology[row.key].mean) },
            {
              key: 'change',
              label: 'Change',
              numeric: true,
              cell: (row) => {
                const d = r.difference[row.key];
                const better = row.lowerIsBetter ? d.mean < 0 : d.mean > 0;
                const format = row.diff ?? signed(row.format);
                const text = format(d.mean);
                // A change that rounds to nothing is shown without colour.
                const none = !Number.isFinite(d.mean) || text === format(0);
                return <span className={none ? undefined : better ? 'better' : 'worse'}>{text}</span>;
              },
            },
            { key: 'range', label: 'Change, 90% of runs', numeric: true, cell: (row) => range(r.difference[row.key], row.diff ?? signed(row.format)) },
          ]}
        />
      </Card>

      <div className="grid-2">
        <Card title="Money, per month" subtitle="Released time is shown separately from cash. Only the share you said becomes savings counts as benefit.">
          <dl className="review">
            <Row term="Hands-on hours released" value={count(f.releasedHoursPerMonth.mean)} />
            <Row term="Value of that time" value={formatMoney(f.releasedValuePerMonth.mean)} />
            <Row term="Counted as savings" value={`${formatMoney(f.releasedValuePerMonth.mean * run.config.operations.savingsRealization)} (${formatPercent(run.config.operations.savingsRealization)})`} />
            <Row term="Technology cost" value={formatMoney(f.techCostPerMonth.mean)} />
            {(f.trainingHours ?? 0) > 0 && <Row term="Training, once" value={`${count(f.trainingHours!)} hours, ${formatMoney(f.trainingCost ?? 0)}`} />}
            <Row term="Net benefit a month" value={formatMoney(f.monthlyNetBenefit.mean)} />
            <Row
              term={`First year, after ${formatMoney(run.config.technology.implementationCost)} to implement${(f.trainingCost ?? 0) > 0 ? ' and training' : ''}`}
              value={formatMoney(f.annualNetBenefit.mean)}
            />
            <Row term="First-year return" value={f.firstYearRoi ? formatPercent(f.firstYearRoi.mean) : 'Not defined, no technology cost'} />
            <Row term="Payback" value={f.paybackMonths === null ? 'Does not pay back' : `${Math.round(f.paybackMonths * 10) / 10} months`} />
            <Row term="Runs with a positive first year" value={formatPercent(f.probabilityPositive)} />
          </dl>
        </Card>

        <Card title="Does the baseline match history?" subtitle="The baseline should reproduce what was observed before its predictions are trusted.">
          <dl className="review">
            <Row term="Median cycle time, observed" value={r.validation.observedMedianCycleHours === null ? 'Unknown' : formatHours(r.validation.observedMedianCycleHours)} />
            <Row term="Median resolution time, simulated" value={`${formatHours(r.validation.simulatedMedianResolutionHours)}${relative(r.validation.medianError)}`} />
            <Row term="Resolved per day, observed" value={count(r.validation.observedCompletionsPerDay)} />
            <Row term="Resolved per day, simulated" value={`${count(r.validation.simulatedCompletionsPerDay)}${relative(r.validation.throughputError)}`} />
          </dl>
          <ul className="limitations">
            {r.validation.limitations.map((l) => (
              <li key={l} className="muted">
                {l}
              </li>
            ))}
          </ul>
          <h3 className="section-title">Against history it was not built from</h3>
          {holdout ? <Holdout holdout={holdout} /> : <p className="muted">{holdoutUnavailable}</p>}
        </Card>
      </div>

      {r.sideEffects && r.sideEffects.length > 0 && (
        <Card title="New time it adds" subtitle="Already included in every figure above. Hours a month are hands-on time in the technology scenario; ranges hold the middle 90% of runs.">
          <DataTable
            label="New time it adds"
            rows={r.sideEffects}
            rowKey={(e) => e.label}
            stack="medium"
            pageSize={10}
            columns={[
              { key: 'label', label: 'New time', heading: true, cell: (e) => e.label },
              { key: 'kind', label: 'Kind', cell: (e) => KIND[e.kind] },
              { key: 'hours', label: 'Hands-on hours a month', numeric: true, cell: (e) => (e.hoursPerMonth ? `${count(e.hoursPerMonth.mean)} (${range(e.hoursPerMonth, count)})` : 'One-off') },
              { key: 'cases', label: 'Cases a month', numeric: true, cell: (e) => (e.casesPerMonth ? count(e.casesPerMonth.mean) : '') },
            ]}
          />
        </Card>
      )}

      {r.dependencies && <DependenciesCard report={r.dependencies} />}

      {r.confidence && <ConfidenceCard confidence={r.confidence} probabilityOfSuccess={r.probabilityOfSuccess} />}

      {r.sensitivity && r.sensitivity.parameters.length > 0 && <SensitivityCard sensitivity={r.sensitivity} savingsRealization={run.config.operations.savingsRealization} />}

      {r.criteriaUsed.length > 0 && (
        <Card title="Success criteria">
          <ul className="reasons">
            {r.criteriaUsed.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="Assumptions" subtitle="Change any of these and run again to see how much the result depends on it.">
        <ul className="assumptions">
          {r.assumptions.map((a) => (
            <li key={a.label}>
              <SourceTag source={a.source} />
              <span>
                <strong>{a.label}:</strong> {a.value}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function Holdout({ holdout }: { holdout: HoldoutValidation }) {
  const value = (m: HoldoutMeasure, n: number | null) => (n === null ? 'Unknown' : m.unit === 'hours' ? formatHours(n) : m.unit === 'share' ? share(n) : count(n));
  const difference = (m: HoldoutMeasure) => (m.error === null ? 'Unknown' : m.unit === 'share' ? points(m.error) : `${m.error > 0 ? '+' : ''}${Math.round(m.error * 100)}%`);
  return (
    <>
      <p className="muted">
        Built again from the first {holdout.trainingDays} days only, then run over the following {holdout.holdoutDays} days and compared with what happened.
      </p>
      <DataTable
        label="Against history it was not built from"
        rows={holdout.measures}
        rowKey={(m) => m.label}
        stack="medium"
        pageSize={10}
        columns={[
          { key: 'measure', label: 'Measure', heading: true, cell: (m) => m.label },
          { key: 'observed', label: 'Observed', numeric: true, cell: (m) => value(m, m.observed) },
          { key: 'simulated', label: 'Simulated', numeric: true, cell: (m) => value(m, m.simulated) },
          { key: 'difference', label: 'Difference', numeric: true, cell: (m) => difference(m) },
        ]}
      />
      <ul className="limitations">
        {holdout.limitations.slice(1).map((l) => (
          <li key={l} className="muted">
            {l}
          </li>
        ))}
      </ul>
    </>
  );
}

const relative = (error: number | null) => (error === null ? '' : ` (${error > 0 ? '+' : ''}${Math.round(error * 100)}%)`);

function Row({ term, value }: { term: string; value: string }) {
  return (
    <div>
      <dt>{term}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function Compare({ label, before, after, note }: { label: string; before: string; after: string; note: string }) {
  return (
    <div className="tile">
      <div className="tile-label">{label}</div>
      <div className="tile-value compare-value">
        <span className="muted compare-before">{before}</span> <span aria-label="to">→</span> {after}
      </div>
      <div className="tile-note">{note}</div>
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="tile">
      <div className="tile-label">{label}</div>
      <div className="tile-value">{value}</div>
      <div className="tile-note">{note}</div>
    </div>
  );
}
