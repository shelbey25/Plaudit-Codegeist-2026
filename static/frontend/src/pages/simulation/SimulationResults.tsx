import Button from '@atlaskit/button/new';
import SectionMessage from '@atlaskit/section-message';
import { useState } from 'react';
import type { HoldoutMeasure, HoldoutValidation, ScenarioResult, SimulationResults as Results, SimulationRunView, Spread } from '../../../../../shared/schemas/simulation';
import { MethodNotes } from '../../components/MethodNotes';
import { Card } from '../../components/Card';
import { DetailPages, type Detail } from '../../components/DetailPages';
import { DataTable } from '../../components/DataTable';
import { SourceTag } from '../../components/SourceTag';
import { Takeaway } from '../../components/Takeaway';
import { formatHours, formatMoney, formatPercent } from '../../utils/format';
import { SensitivityCard } from './Sensitivity';
import { ConfidenceCard } from './Confidence';
import { DecisionBrief } from './DecisionBrief';
import { PilotCheck } from './PilotCheck';
import { Answer, whatWouldChange } from './Answer';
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

  const aiFields = run.aiEstimatedFields ?? [];
  // Runs saved before these checks existed have neither field.
  const holdout = r.validation.holdout ?? null;
  const holdoutUnavailable = r.validation.holdoutUnavailable ?? 'This run was saved before the check against later history existed. Run it again to see it.';

  const present = ROWS.filter((row) => Number.isFinite(r.baseline[row.key].mean) || Number.isFinite(r.technology[row.key].mean));
  const shownRows = present.filter((row) => !row.onlyIfChanged || !unchanged(row, r.difference[row.key].mean));
  const leftOut = present.filter((row) => !shownRows.includes(row)).map((row) => row.label.toLowerCase());
  const details: Detail[] = [{
    id: 'brief',
    title: 'Decision brief',
    summary: 'Review and copy the recommendation, costs and assumptions for your team.',
    page: <DecisionBrief run={run} />,
  }];
  const threshold = r.sensitivity?.parameters.find((p) => p.key === 'successRate')?.breakEven;
  if (threshold?.direction === 'above' && run.config.operations.savingsRealization > 0) {
    details.push({
      id: 'pilot',
      title: 'Check pilot accuracy',
      summary: `Compare reviewed cases with the estimated ${formatPercent(threshold.value)} break-even point.`,
      page: <PilotCheck run={run} threshold={threshold.value} />,
    });
  }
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
    summary: 'Every measure, with and without it.',
    page: <CompareCard run={run} rows={shownRows} leftOut={leftOut} />,
  });
  details.push({
    id: 'money',
    title: 'Money, per month',
    summary: moneySummary(r),
    page: <MoneyCard run={run} />,
  });
  details.push({
    id: 'history',
    title: 'Does the baseline match history?',
    summary: baselineSummary(r),
    page: (
      <Card title="Does the baseline match history?" subtitle="It should reproduce history before its predictions are trusted.">
        <HistoryTakeaway r={r} />
        <dl className="review">
          <Row term="Median resolution time, observed" value={r.validation.observedMedianCycleHours === null ? 'Unknown' : formatHours(r.validation.observedMedianCycleHours)} />
          <Row term="Median resolution time, simulated" value={`${formatHours(r.validation.simulatedMedianResolutionHours)}${relative(r.validation.medianError)}`} />
          <Row term="Resolved per day, observed" value={count(r.validation.observedCompletionsPerDay)} />
          <Row term="Resolved per day, simulated" value={`${count(r.validation.simulatedCompletionsPerDay)}${relative(r.validation.throughputError)}`} />
        </dl>
        <h3 className="section-title">Against history it was not built from</h3>
        {holdout ? <Holdout holdout={holdout} /> : <p className="muted">{holdoutUnavailable}</p>}
        <MethodNotes notes={[...r.validation.limitations, ...(holdout?.limitations.slice(1) ?? [])]} />
      </Card>
    ),
  });
  if (r.sideEffects && r.sideEffects.length > 0) {
    details.push({
      id: 'new-time',
      title: 'New time it adds',
      summary: newTimeSummary(r),
      page: (
        <Card title="New time it adds" subtitle="Already in every figure. Ranges hold the middle 90% of runs.">
          <Takeaway tone="warning" next="Plan for it in the pilot: it lands on the team from the first day.">
            {newTimeSummary(r)}
          </Takeaway>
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
          {typeof r.probabilityOfSuccess === 'number' && (
            <Takeaway
              tone={r.probabilityOfSuccess >= 0.8 ? 'good' : r.probabilityOfSuccess < 0.5 ? 'warning' : 'neutral'}
              next={r.probabilityOfSuccess >= 0.8 ? 'Judge the pilot by the same criteria.' : 'See What would change the answer, above, for what it would take.'}
            >
              {`Every criterion is met in ${formatPercent(r.probabilityOfSuccess)} of runs.`}
            </Takeaway>
          )}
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
      <Card title="Assumptions">
        <Takeaway next="Change any of them with Change inputs and run again.">{assumptionsLead(r)}</Takeaway>
        <ul className="assumptions">
          {[...r.assumptions].sort((a, b) => CHECK_FIRST.indexOf(a.source) - CHECK_FIRST.indexOf(b.source)).map((a, index) => (
            <li key={a.label + index}>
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
    <DetailPages details={details} title="The detail behind it" backLabel="Back to the answer" context={run.name}>
      {aiFields.length > 0 && (
        <SectionMessage appearance="discovery" title={`${aiFields.length === 1 ? 'One figure is an' : `${aiFields.length} figures are`} unchanged AI ${aiFields.length === 1 ? 'estimate' : 'estimates'}`}>
          <p>Treat this as a first look until someone checks them under Assumptions.</p>
        </SectionMessage>
      )}
      {run.modelVersion < 2 && run.config.technology.sideEffects?.some((e) => e.kind === 'slower_work' && e.learningDays > 0) && (
        <SectionMessage appearance="warning" title="Earlier learning cost calculation">
          <p>This saved estimate repeats the simulated slowdown all year. Run it again to apply the learning period once.</p>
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
  if (savingsRealization === 0) return 'How each input changes resolution time. No savings were counted.';
  const decisive = r.sensitivity!.parameters.find((p) => p.breakEven !== null);
  if (decisive) return decisive.summary;
  return r.sensitivity!.parameters.every((p) => p.points.every((point) => point.annualNetBenefit > 0))
    ? 'The first year stays positive at every value tested.'
    : 'No single input turns the first year positive within the values tried.';
}

function confidenceSummary(r: Results): string {
  const c = r.confidence!;
  // Time, not money: with few savings counted the money barely varies, and a tiny interval would read as certainty.
  const time = c.precision.find((p) => p.unit === 'hours')?.change;
  const LEVEL = { high: 'High', medium: 'Medium', low: 'Low' } as const;
  const hours = signed(formatHours);
  return `${LEVEL[c.data.level]} data confidence.${time?.ci95 ? ` Median resolution ${hours(time.mean)} (95% interval ${hours(time.ci95[0])} to ${hours(time.ci95[1])}).` : ''}`;
}

function baselineSummary(r: Results): string {
  const v = r.validation;
  const holdout = v.holdout?.measures[0]?.error;
  if (v.medianError === null) return 'The simulated baseline could not be compared with history.';
  return `Within ${formatPercent(Math.abs(v.medianError))} of the history it was built from${holdout !== undefined && holdout !== null ? `, and ${formatPercent(Math.abs(holdout))} of a later period it never saw` : ''}.`;
}

function moneySummary(r: Results): string {
  const f = r.financial;
  if (f.learning) return `${formatMoney(f.learning.monthOne)} in month one, ${formatMoney(f.learning.afterLearning)} a month after learning.`;
  return `${formatMoney(f.monthlyNetBenefit.mean)} a month after costs; ${f.paybackMonths === null ? 'does not pay back' : `pays back in ${Math.round(f.paybackMonths * 10) / 10} months`}.`;
}

function newTimeSummary(r: Results): string {
  const hours = (r.sideEffects ?? []).reduce((sum, e) => sum + (e.hoursPerMonth?.mean ?? 0), 0);
  if ((r.financial.trainingHours ?? 0) > 0) {
    return `${count(r.financial.trainingHours!)} hours of training once${hours > 0 ? `, plus ${count(hours)} extra hands-on hours a month during the simulation` : ''}.`;
  }
  return `${r.sideEffects!.map((e) => e.label).join(', ')}: about ${count(hours)} hands-on hours a month, already in every figure.`;
}

function assumptionsSummary(r: Results): string {
  const n = (source: string) => r.assumptions.filter((a) => a.source === source).length;
  const ai = n('ai_estimate');
  return `${r.assumptions.length} inputs: ${n('measured')} measured, ${n('assumed')} assumed${ai > 0 ? `, ${ai} with AI estimates` : ''}${n('atlassian') > 0 ? `, ${n('atlassian')} from Atlassian` : ''}.`;
}

/** AI estimates first, then assumptions, then what history and Atlassian measured. */
const CHECK_FIRST = ['ai_estimate', 'assumed', 'atlassian', 'measured'];

function assumptionsLead(r: Results): string {
  const n = (source: string) => r.assumptions.filter((a) => a.source === source).length;
  const check = [n('ai_estimate') > 0 ? `${n('ai_estimate')} with AI estimates` : '', n('assumed') > 0 ? `${n('assumed')} assumed` : ''].filter(Boolean);
  const known = n('measured') + n('atlassian');
  return `${check.length > 0 ? `Check the ${check.join(' and the ')} first.` : 'Every input is measured.'}${known > 0 ? ` ${known} come from your history${n('atlassian') > 0 ? ' and Atlassian' : ''}.` : ''}`;
}

/** How well the baseline reproduced history, rated as the confidence rating rates it. */
function HistoryTakeaway({ r }: { r: Results }) {
  const v = r.validation;
  const holdout = v.holdout;
  const error = holdout?.measures[0]?.error ?? null;
  const level =
    r.confidence?.data.factors.find((f) => f.label === 'Baseline against history')?.level ??
    (error === null && v.medianError === null ? 'poor' : Math.abs(error ?? v.medianError!) <= 0.1 ? 'good' : Math.abs(error ?? v.medianError!) <= 0.35 ? 'fair' : 'poor');
  const word = { good: 'Good match', fair: 'Fair match', poor: 'Poor match' }[level];
  const answer =
    holdout && error !== null
      ? `${word}: built from the first ${holdout.trainingDays} days, it predicted the next ${holdout.holdoutDays} within ${formatPercent(Math.abs(error))}.`
      : v.medianError !== null
        ? `${word}: within ${formatPercent(Math.abs(v.medianError))} of the history it was built from. It could not be checked against later history.`
        : 'The baseline could not be compared with history.';
  const next =
    level === 'good' ? undefined : level === 'fair' ? 'Good enough to compare options. A longer import would tighten it.' : 'Import a longer period, or check hands-on minutes and team size, before relying on it.';
  return (
    <Takeaway tone={level === 'good' ? 'good' : level === 'poor' ? 'warning' : 'neutral'} next={next}>
      {answer}
    </Takeaway>
  );
}

/** Every measure with and without the technology, led by the ones that move most. */
function CompareCard({ run, rows, leftOut }: { run: SimulationRunView; rows: typeof ROWS; leftOut: string[] }) {
  const r = run.results!;
  const [more, setMore] = useState(false);
  const relative = (row: (typeof ROWS)[number]) => {
    const base = r.baseline[row.key].mean;
    return Number.isFinite(base) && base !== 0 ? r.difference[row.key].mean / Math.abs(base) : 0;
  };
  const moving = rows.filter((row) => !row.diff && !unchanged(row, r.difference[row.key].mean)).sort((a, b) => Math.abs(relative(b)) - Math.abs(relative(a)));
  const phrase = (row: (typeof ROWS)[number]) => `${row.label.toLowerCase()} ${signed(row.format)(r.difference[row.key].mean)} (${relative(row) > 0 ? '+' : ''}${Math.round(relative(row) * 100)}%)`;
  const top = moving.slice(0, 2);
  return (
    <Card
      title="Baseline and with technology"
      subtitle={`Means of ${run.config.run.replications} runs of ${run.config.run.days} days.`}
      action={
        <Button aria-pressed={more} onClick={() => setMore(!more)}>
          {more ? 'Key figures only' : 'All statistics'}
        </Button>
      }
    >
      {top.length > 0 ? (
        <Takeaway next={`Use ${top[0]!.label.toLowerCase()} as the pilot's yardstick: it moves the most.`}>{`Biggest changes: ${top.map(phrase).join(', and ')}.`}</Takeaway>
      ) : (
        <Takeaway>Nothing changes enough to measure.</Takeaway>
      )}
      <DataTable
        label="Baseline and with technology"
        rows={rows}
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
          ...(more ? [{ key: 'range', label: 'Change, 90% of runs', numeric: true, cell: (row: (typeof ROWS)[number]) => range(r.difference[row.key], row.diff ?? signed(row.format)) }] : []),
        ]}
      />
      {leftOut.length > 0 && <p className="muted">{`Unchanged, so not listed: ${leftOut.join(', ')}.`}</p>}
    </Card>
  );
}

/** From freed time to cash, one step a line, with the answer and what would change it first. */
function MoneyCard({ run }: { run: SimulationRunView }) {
  const f = run.results!.financial;
  const realization = run.config.operations.savingsRealization;
  const monthly = f.monthlyNetBenefit.mean;
  const payback = f.paybackMonths === null ? null : Math.round(f.paybackMonths * 10) / 10;
  const answer = f.learning
    ? `Projected monthly net changes from ${formatMoney(f.learning.monthOne)} in month one to ${formatMoney(f.learning.monthTwelve)} in month twelve.`
    : monthly >= 0
      ? `It saves ${formatMoney(monthly)} a month after costs${payback !== null ? ` and pays back in ${payback} months` : ''}.`
      : `It costs ${formatMoney(-monthly)} a month more than it saves${realization === 0 ? ', because no freed time is counted as savings' : ''}.`;
  const next = whatWouldChange(run)[0] ?? 'Check whether freed time could actually reduce overtime or avoid hiring.';
  const minus = (n: number) => (formatMoney(n) === '$0' ? '$0' : `-${formatMoney(n)}`);
  return (
    <Card title="Money, per month" subtitle="Only the share of freed time you count as savings is a benefit.">
      <Takeaway tone={f.annualNetBenefit.mean > 0 ? 'good' : 'warning'} next={next}>
        {answer}
      </Takeaway>
      <dl className="review">
        <Row term="Hands-on hours freed" value={count(f.releasedHoursPerMonth.mean)} />
        <Row term="What that time is worth" value={formatMoney(f.releasedValuePerMonth.mean)} />
        <Row term={`Counted as savings (${formatPercent(realization)})`} value={formatMoney(f.releasedValuePerMonth.mean * realization)} />
        <Row term="Technology cost" value={minus(f.techCostPerMonth.mean)} />
        {(f.trainingHours ?? 0) > 0 && <Row term="Training, once" value={`${count(f.trainingHours!)} hours, ${formatMoney(f.trainingCost ?? 0)}`} />}
        <Row term={f.learning ? 'Monthly net during simulated period' : 'Net a month'} value={formatMoney(monthly)} />
        {f.learning && (
          <>
            <Row term="Net per month after learning" value={formatMoney(f.learning.afterLearning)} />
            <Row term="First-year adjustment for learning" value={signed(formatMoney)(f.learning.firstYearAdjustment)} />
          </>
        )}
        <Row
          term={`First year, after ${formatMoney(run.config.technology.implementationCost)} to implement${(f.trainingCost ?? 0) > 0 ? ' and training' : ''}`}
          value={formatMoney(f.annualNetBenefit.mean)}
        />
        {/* With no savings counted the return is -100% by construction, so it says nothing. */}
        {realization > 0 && <Row term="First-year return" value={f.firstYearRoi ? formatPercent(f.firstYearRoi.mean) : 'Not defined, no technology cost'} />}
        <Row term="Payback" value={payback === null ? 'Does not pay back' : `${payback} months`} />
        <Row term="Runs with a positive first year" value={formatPercent(f.probabilityPositive)} />
      </dl>
      {f.learning && <p className="muted">The projection holds the workload and mix of cases constant across twelve 30-day months. Each temporary slowdown changes over its learning period, then stays at its lasting rate. Training and setup are charged once.</p>}
    </Card>
  );
}

function Holdout({ holdout }: { holdout: HoldoutValidation }) {
  const value = (m: HoldoutMeasure, n: number | null) => (n === null ? 'Unknown' : m.unit === 'hours' ? formatHours(n) : m.unit === 'share' ? share(n) : count(n));
  const difference = (m: HoldoutMeasure) => (m.error === null ? 'Unknown' : m.unit === 'share' ? points(m.error) : `${m.error > 0 ? '+' : ''}${Math.round(m.error * 100)}%`);
  return (
    <>
      <p className="muted">
        Built from the first {holdout.trainingDays} days, then compared with the next {holdout.holdoutDays}.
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

