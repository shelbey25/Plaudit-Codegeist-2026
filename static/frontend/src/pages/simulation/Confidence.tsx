import Button from '@atlaskit/button/new';
import Lozenge from '@atlaskit/lozenge';
import { useState } from 'react';
import type { ConfidenceReport, FactorLevel, PrecisionRow, PrecisionUnit } from '../../../../../shared/schemas/simulation';
import { MethodNotes } from '../../components/MethodNotes';
import { Takeaway } from '../../components/Takeaway';
import { Card } from '../../components/Card';
import { DataTable } from '../../components/DataTable';
import { formatHours, formatMoney, formatPercent } from '../../utils/format';

/** Sizes in each unit, always positive; signs are added separately. */
const MAGNITUDE: Record<PrecisionUnit, (n: number) => string> = {
  hours: (n) => formatHours(n),
  workHours: (n) => `${(Math.round(n * 10) / 10).toLocaleString('en-US')} h`,
  money: (n) => formatMoney(n),
  points: (n) => `${Math.round(n * 1000) / 10} pts`,
  count: (n) => (Math.round(n * 10) / 10).toLocaleString('en-US'),
};
/** Variance is in squared units, which are shown plainly rather than converted. */
const SQUARED: Record<PrecisionUnit, string> = { hours: 'h²', workHours: 'h²', money: '$²', points: 'pts²', count: '' };

export function signedIn(unit: PrecisionUnit, n: number): string {
  if (!Number.isFinite(n)) return 'Unknown';
  const text = MAGNITUDE[unit](Math.abs(n));
  return text === MAGNITUDE[unit](0) ? text : `${n < 0 ? '-' : '+'}${text}`;
}

function variance(row: PrecisionRow): string {
  const sd = row.change.sd;
  if (sd === undefined || !Number.isFinite(sd)) return 'Unknown';
  const scale = row.unit === 'points' ? 100 : 1;
  const v = (sd * scale) ** 2;
  const text = v >= 1e6 ? new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(v) : (Math.round(v * 100) / 100).toLocaleString('en-US');
  return `${text}${SQUARED[row.unit] ? ` ${SQUARED[row.unit]}` : ''}`;
}

const LEVEL = { high: { text: 'High', appearance: 'success' }, medium: { text: 'Medium', appearance: 'moved' }, low: { text: 'Low', appearance: 'removed' } } as const;
const FACTOR: Record<FactorLevel, { text: string; appearance: 'success' | 'moved' | 'removed' }> = {
  good: { text: 'Good', appearance: 'success' },
  fair: { text: 'Fair', appearance: 'moved' },
  poor: { text: 'Poor', appearance: 'removed' },
};

/** What to do about the weakest part of the rating, in the words the factor uses. */
const REMEDY: Record<string, string> = {
  'Sample size': 'Import a longer period, so more steps are timed.',
  'History covered': 'Import a longer period of history.',
  'Missing or contradictory timestamps': 'Check About this data on the Overview for the work items affected.',
  'Hands-on time measured': 'Log time in Jira for a few weeks, or check hands-on minutes under Team and workload.',
  'Baseline against history': 'Import a longer period, or check hands-on minutes and team size.',
  'Technology figures measured': 'Measure how much it handles and how often it is right in a small pilot. Nothing else raises confidence as much.',
  'Simulation precision': 'Run it again with more runs, under Success, and how it runs.',
};

/** Each factor as the thing that holds the rating back, in a sentence. */
const WEAKNESS: Record<string, string> = {
  'Sample size': 'how few steps were timed',
  'History covered': 'how little history there is',
  'Missing or contradictory timestamps': 'gaps in the timestamps',
  'Hands-on time measured': 'how little hands-on time is logged',
  'Baseline against history': 'how far the baseline is from history',
  'Technology figures measured': "the technology's own figures, which no pilot has measured",
  'Simulation precision': 'the number of runs',
};

/** The answer this page gives: do the runs agree, and what limits trust most. */
export function confidenceTakeaway(c: ConfidenceReport): { answer: string; next?: string; tone: 'good' | 'warning' | 'neutral' } {
  const time = c.precision.find((p) => p.unit === 'hours');
  const ci = time?.change.ci95;
  let runs = '';
  if (time && ci) {
    const range = `${signedIn('hours', ci[0])} to ${signedIn('hours', ci[1])}`;
    runs =
      ci[0] > 0 || ci[1] < 0
        ? `The runs agree: median resolution ${time.change.mean < 0 ? 'falls' : 'rises'} by ${MAGNITUDE.hours(Math.abs(time.change.mean))} (95% interval ${range}).`
        : `The runs do not agree on a change in median resolution: the 95% interval runs from ${range}.`;
  }
  const weakest = c.data.factors.find((f) => f.level === 'poor') ?? c.data.factors.find((f) => f.level === 'fair');
  const rating = `Data confidence is ${LEVEL[c.data.level].text.toLowerCase()}${weakest ? `, held back most by ${WEAKNESS[weakest.label] ?? weakest.label.toLowerCase()}` : ''}.`;
  return {
    answer: [runs, rating].filter(Boolean).join(' '),
    next: weakest ? REMEDY[weakest.label] : undefined,
    tone: c.data.level === 'high' ? 'good' : c.data.level === 'low' ? 'warning' : 'neutral',
  };
}

/** Calibrated statistics on the runs, kept apart from the heuristic rating of the data and inputs. */
export function ConfidenceCard({ confidence: c, probabilityOfSuccess, summary }: { confidence: ConfidenceReport; probabilityOfSuccess: number | null; summary?: string }) {
  const [more, setMore] = useState(false);
  const level = LEVEL[c.data.level];
  const lead = confidenceTakeaway(c);
  // Factors that hold the rating back are explained; the good ones are named in one line unless all are asked for.
  const shown = more ? c.data.factors : c.data.factors.filter((f) => f.level !== 'good');
  const good = more ? [] : c.data.factors.filter((f) => f.level === 'good');
  return (
    <Card
      summary={summary}
      title="How sure these results are"
      subtitle={`Technology minus baseline, paired over ${c.runs} runs.`}
      action={
        <Button appearance="subtle" spacing="compact" aria-pressed={more} onClick={() => setMore(!more)}>
          {more ? 'Key figures only' : 'All statistics'}
        </Button>
      }
    >
      <Takeaway tone={lead.tone} next={lead.next}>
        {lead.answer}
      </Takeaway>
      <DataTable
        label="Precision of each change"
        rows={c.precision}
        rowKey={(p) => p.label}
        // With every statistic shown, the table needs more room before it stacks.
        stack={more ? 'xwide' : 'wide'}
        pageSize={10}
        columns={[
          { key: 'label', label: 'Change in', heading: true, cell: (p) => p.label },
          { key: 'mean', label: 'Average change', numeric: true, cell: (p) => signedIn(p.unit, p.change.mean) },
          { key: 'ci', label: '95% confidence interval', numeric: true, cell: (p) => (p.change.ci95 ? `${signedIn(p.unit, p.change.ci95[0])} to ${signedIn(p.unit, p.change.ci95[1])}` : 'Unknown') },
          {
            key: 'improved',
            label: 'Runs where it improved',
            numeric: true,
            cell: (p) => (Number.isFinite(p.improved.share) ? `${formatPercent(p.improved.share)} (${formatPercent(p.improved.low)} to ${formatPercent(p.improved.high)})` : 'Unknown'),
          },
          ...(more
            ? [
                { key: 'range', label: '90% of runs', numeric: true, cell: (p: PrecisionRow) => `${signedIn(p.unit, p.change.p5)} to ${signedIn(p.unit, p.change.p95)}` },
                { key: 'sd', label: 'Standard deviation', numeric: true, cell: (p: PrecisionRow) => (p.change.sd === undefined ? 'Unknown' : MAGNITUDE[p.unit](p.change.sd)) },
                { key: 'variance', label: 'Variance', numeric: true, cell: (p: PrecisionRow) => variance(p) },
                {
                  key: 'se',
                  label: 'Standard error',
                  numeric: true,
                  cell: (p: PrecisionRow) => (p.change.sd === undefined || !p.change.n ? 'Unknown' : MAGNITUDE[p.unit](p.change.sd / Math.sqrt(p.change.n))),
                },
                { key: 'runs', label: 'Runs for ±5%', numeric: true, cell: (p: PrecisionRow) => (p.runsForFivePercent === null ? 'No change to measure' : p.runsForFivePercent.toLocaleString('en-US')) },
              ]
            : []),
        ]}
      />
      <dl className="review confidence-shares">
        {c.successInterval && probabilityOfSuccess !== null && (
          <div>
            <dt>Runs meeting every success criterion</dt>
            <dd>{`${formatPercent(probabilityOfSuccess)} (95% interval ${formatPercent(c.successInterval[0])} to ${formatPercent(c.successInterval[1])})`}</dd>
          </div>
        )}
        <div>
          <dt>Runs with a positive first year</dt>
          <dd>{`${formatPercent(c.positiveInterval[0])} to ${formatPercent(c.positiveInterval[1])} (95% interval)`}</dd>
        </div>
      </dl>

      <h3 className="section-title confidence-head">
        Data confidence <Lozenge appearance={level.appearance}>{level.text}</Lozenge>
      </h3>
      <p className="muted">A heuristic rating, not a probability.</p>
      <ul className="factors">
        {shown.map((f) => (
          <li key={f.label}>
            <span className="factor-level">
              <Lozenge appearance={FACTOR[f.level].appearance}>{FACTOR[f.level].text}</Lozenge>
            </span>
            <span>
              <strong>{f.label}.</strong> {f.detail}
            </span>
          </li>
        ))}
      </ul>
      {good.length > 0 && (
        <p className="muted factors-good">
          <Lozenge appearance="success">Good</Lozenge>
          <span>{good.map((f) => f.label).join(', ')}</span>
        </p>
      )}
      <MethodNotes notes={[...c.notes, 'Intervals on shares are 95% Wilson intervals.']} />
    </Card>
  );
}
