import SectionMessage from '@atlaskit/section-message';
import type { HoldoutMeasure, HoldoutValidation, ScenarioResult, SimulationResults as Results, SimulationRunView, Spread } from '../../../../../shared/schemas/simulation';
import { Card } from '../../components/Card';
import { DetailPages, type Detail } from '../../components/DetailPages';
import { DataTable } from '../../components/DataTable';
import { SourceTag } from '../../components/SourceTag';
import { formatHours, formatMoney, formatPercent } from '../../utils/format';
import { SensitivityCard } from './Sensitivity';
import { ConfidenceCard } from './Confidence';
import { Answer } from './Answer';
import { DependenciesCard } from './Dependencies';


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

/** Rows marked onlyIfChanged move only when the team is overloaded, so they are listed only when they do. */
const ROWS: { key: keyof ScenarioResult; label: string; format: Format; diff?: Format; lowerIsBetter: boolean; onlyIfChanged?: boolean }[] = [
  { key: 'medianResolutionHours', label: 'Median resolution time', format: formatHours, lowerIsBetter: true },
  { key: 'meanResolutionHours', label: 'Mean resolution time', format: formatHours, lowerIsBetter: true },
  { key: 'p90ResolutionHours', label: '90th percentile resolution time', format: formatHours, lowerIsBetter: true },
  { key: 'targetCompliance', label: 'Resolved within target', format: share, diff: points, lowerIsBetter: false },
  { key: 'completedPerDay', label: 'Resolved per day', format: count, lowerIsBetter: false, onlyIfChanged: true },
  { key: 'backlogAtEnd', label: 'Open at the end', format: count, lowerIsBetter: true },
  { key: 'averageQueue', label: 'Average cases waiting for a person', format: count, lowerIsBetter: true, onlyIfChanged: true },
  { key: 'humanUtilization', label: 'Team busy', format: share, diff: points, lowerIsBetter: true },
  { key: 'humanHoursPerMonth', label: 'Hands-on hours a month', format: count, lowerIsBetter: true },
  { key: 'reworkRate', label: 'Reopened per resolved case', format: share, diff: points, lowerIsBetter: true, onlyIfChanged: true },
  // Technology failures restate the input for cases it gets right, and operating cost prices every freed hour
  // as saved whatever share was counted, which contradicts the net benefit. Neither is shown.
];
/** A change that rounds to nothing. */
const unchanged = (row: (typeof ROWS)[number], d: number) => {
  const format = row.diff ?? signed(row.format);
  return !Number.isFinite(d) || format(d) === format(0);
};

export function SimulationResults({ run }: { run: SimulationRunView }) {
  const r = run.results!;
  const f = r.financial;

  const aiFields = run.aiEstimatedFields ?? [];
  // Runs saved before these checks existed have neither field.
  const holdout = r.validation.holdout ?? null;
  const holdoutUnavailable = r.validation.holdoutUnavailable ?? 'This run was saved before the check against later history existed. Run it again to see it.';

  const present = ROWS.filter((row) => Number.isFinite(r.baseline[row.key].mean) || Number.isFinite(r.technology[row.key].mean));
  const shownRows = present.filter((row) => !row.onlyIfChanged || !unchanged(row, r.difference[row.key].mean));
  const leftOut = present.filter((row) => !shownRows.includes(row)).map((row) => row.label.toLowerCase());
  const details: Detail[] = [];
  if (r.dependencies) {
    details.push({ id: 'touches', title: 'What else it touches', summary: dependenciesSummary(r), page: <DependenciesCard report={r.dependencies} /> });
  }
  if (r.sensitivity && r.sensitivity.parameters.length > 0) {
    const realization = run.config.operations.savingsRealization;
    details.push({ id: 'depends', title: 'What the result depends on', summary: sensitivitySummary(r, realization), page: <SensitivityCard sensitivity={r.sensitivity} savingsRealization={realization} /> });
  }
  if (r.confidence) {
    details.push({ id: 'sure', title: 'How sure these results are', summary: confidenceSummary(r), page: <ConfidenceCard confidence={r.confidence} probabilityOfSuccess={r.probabilityOfSuccess} /> });
  }
  details.push({
    id: 'compare',
    title: 'Baseline and with technology',
    summary: 'Every measure, with and without the technology, and how much it varies across runs.',
    page: (
      <Card
        title="Baseline and with technology"
        subtitle={`Means across ${run.config.run.replications} runs of ${run.config.run.days} days. Ranges hold the middle 90% of runs. Each change compares a run with its own baseline, which had the same random arrivals.`}
      >
        <DataTable
          label="Baseline and with technology"
          rows={shownRows}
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
        {leftOut.length > 0 && <p className="muted">{`Unchanged with the technology, so not listed: ${leftOut.join(', ')}.`}</p>}
      </Card>
    ),
  });
  details.push({
    id: 'money',
    title: 'Money, per month',
    summary: moneySummary(r),
    page: (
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
          {/* With no savings counted the return is -100% by construction, so it says nothing. */}
          {run.config.operations.savingsRealization > 0 && <Row term="First-year return" value={f.firstYearRoi ? formatPercent(f.firstYearRoi.mean) : 'Not defined, no technology cost'} />}
          <Row term="Payback" value={f.paybackMonths === null ? 'Does not pay back' : `${Math.round(f.paybackMonths * 10) / 10} months`} />
          <Row term="Runs with a positive first year" value={formatPercent(f.probabilityPositive)} />
        </dl>
      </Card>
    ),
  });
  details.push({
    id: 'history',
    title: 'Does the baseline match history?',
    summary: baselineSummary(r),
    page: (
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
    ),
  });
  if (r.sideEffects && r.sideEffects.length > 0) {
    details.push({
      id: 'new-time',
      title: 'New time it adds',
      summary: newTimeSummary(r),
      page: (
        <Card title="New time it adds" subtitle="Already included in every figure in this result. Hours a month are hands-on time in the technology scenario; ranges hold the middle 90% of runs.">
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
      ),
    });
  }
  if (r.criteriaUsed.length > 0) {
    details.push({
      id: 'criteria',
      title: 'Success criteria',
      summary: r.criteriaUsed.join('; '),
      page: (
        <Card title="Success criteria">
          <ul className="reasons">
            {r.criteriaUsed.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </Card>
      ),
    });
  }
  details.push({
    id: 'assumptions',
    title: 'Assumptions',
    summary: assumptionsSummary(r),
    page: (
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
    ),
  });

  return (
    <DetailPages details={details} title="The detail behind it" hint="Open any part to see how the answer was reached." backLabel="Back to the answer" context={run.name}>
      {aiFields.length > 0 && (
        <SectionMessage appearance="discovery" title="Some inputs are AI estimates">
          <p>
            {aiFields.length === 1 ? 'One input' : `${aiFields.length} inputs`} drafted by Plaudit Analyst {aiFields.length === 1 ? 'was' : 'were'} run without being changed. They are tagged AI estimate under
            Assumptions. Treat this result as a first look until someone with evidence has checked them.
          </p>
        </SectionMessage>
      )}
      <Answer run={run} />
    </DetailPages>
  );
}

/** One line each, so the detail reads as a list of answers before anyone opens it. */
function dependenciesSummary(r: Results): string {
  const d = r.dependencies!;
  const role = [...d.roles].sort((a, b) => Math.abs(b.handsOnHoursPerMonth.change.mean) - Math.abs(a.handsOnHoursPerMonth.change.mean))[0];
  const parts: string[] = [];
  if (role && Math.abs(role.handsOnHoursPerMonth.change.mean) >= 0.5) {
    const n = role.handsOnHoursPerMonth.change.mean;
    parts.push(`${role.label === 'Shared' ? 'People across groups' : role.label} ${n < 0 ? 'get' : 'take on'} ${Math.abs(Math.round(n * 10) / 10)} ${n < 0 ? 'hands-on hours a month back' : 'more hands-on hours a month'}`);
  }
  const blocked = d.relations.find((x) => x.kind === 'blocked' && x.resolutionHours);
  if (blocked) parts.push(`blocked work closes ${formatHours(Math.abs(blocked.resolutionHours!.change.mean))} ${blocked.resolutionHours!.change.mean <= 0 ? 'sooner' : 'later'}`);
  return parts.length > 0 ? `${parts.join('; ')}.` : 'No role or waiting work changes much.';
}

function sensitivitySummary(r: Results, savingsRealization: number): string {
  if (savingsRealization === 0) return 'No freed time is counted as savings, so this shows how each input changes resolution time instead of money.';
  const decisive = r.sensitivity!.parameters.find((p) => p.breakEven !== null);
  return decisive ? decisive.summary : 'No single input turns the first year positive within the values tried.';
}

function confidenceSummary(r: Results): string {
  const c = r.confidence!;
  // Time, not money: with few savings counted the money barely varies, and a tiny interval would read as certainty.
  const time = c.precision.find((p) => p.unit === 'hours')?.change;
  const LEVEL = { high: 'High', medium: 'Medium', low: 'Low' } as const;
  const hours = signed(formatHours);
  return `${LEVEL[c.data.level]} data confidence, a heuristic.${time?.ci95 ? ` Median resolution changes by ${hours(time.mean)} (95% interval ${hours(time.ci95[0])} to ${hours(time.ci95[1])}).` : ''}`;
}

function baselineSummary(r: Results): string {
  const v = r.validation;
  const holdout = v.holdout?.measures[0]?.error;
  if (v.medianError === null) return 'The simulated baseline could not be compared with history.';
  return `Within ${formatPercent(Math.abs(v.medianError))} of the history it was built from${holdout !== undefined && holdout !== null ? `, and ${formatPercent(Math.abs(holdout))} of a later period it never saw` : ''}.`;
}

function moneySummary(r: Results): string {
  const f = r.financial;
  return `${formatMoney(f.monthlyNetBenefit.mean)} a month after costs; ${f.paybackMonths === null ? 'does not pay back' : `pays back in ${Math.round(f.paybackMonths * 10) / 10} months`}.`;
}

function newTimeSummary(r: Results): string {
  const hours = (r.sideEffects ?? []).reduce((sum, e) => sum + (e.hoursPerMonth?.mean ?? 0), 0);
  return `${r.sideEffects!.map((e) => e.label).join(', ')}: about ${count(hours)} hands-on hours a month, already in every figure.`;
}

function assumptionsSummary(r: Results): string {
  const n = (source: string) => r.assumptions.filter((a) => a.source === source).length;
  const ai = n('ai_estimate');
  return `${r.assumptions.length} inputs: ${n('measured')} measured from history, ${n('assumed')} assumed${ai > 0 ? `, ${ai} AI estimates` : ''}${n('atlassian') > 0 ? `, ${n('atlassian')} from Atlassian` : ''}.`;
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

