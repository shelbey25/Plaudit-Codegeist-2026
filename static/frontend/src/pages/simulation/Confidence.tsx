import Button from '@atlaskit/button/new';
import Lozenge from '@atlaskit/lozenge';
import { useState } from 'react';
import type { ConfidenceReport, FactorLevel, PrecisionRow, PrecisionUnit } from '../../../../../shared/schemas/simulation';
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

/** Calibrated statistics on the runs, kept apart from the heuristic rating of the data and inputs. */
export function ConfidenceCard({ confidence: c, probabilityOfSuccess, summary }: { confidence: ConfidenceReport; probabilityOfSuccess: number | null; summary?: string }) {
  const [more, setMore] = useState(false);
  const level = LEVEL[c.data.level];
  return (
    <Card
      summary={summary}
      title="How sure these results are"
      subtitle={`Each change is technology minus baseline, paired run by run over ${c.runs} runs that share the same random arrivals.`}
      action={
        <Button appearance="subtle" spacing="compact" onClick={() => setMore(!more)}>
          {more ? 'Fewer statistics' : 'Variance and standard error'}
        </Button>
      }
    >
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
          { key: 'sd', label: 'Standard deviation', numeric: true, cell: (p) => (p.change.sd === undefined ? 'Unknown' : MAGNITUDE[p.unit](p.change.sd)) },
          ...(more
            ? [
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
          { key: 'range', label: '90% of runs', numeric: true, cell: (p) => `${signedIn(p.unit, p.change.p5)} to ${signedIn(p.unit, p.change.p95)}` },
          {
            key: 'improved',
            label: 'Runs where it improved',
            numeric: true,
            cell: (p) => (Number.isFinite(p.improved.share) ? `${formatPercent(p.improved.share)} (${formatPercent(p.improved.low)} to ${formatPercent(p.improved.high)})` : 'Unknown'),
          },
        ]}
      />
      <ul className="limitations">
        {c.successInterval && probabilityOfSuccess !== null && (
          <li>
            {formatPercent(probabilityOfSuccess)} of runs met every success criterion. With {c.runs} runs, the share is between {formatPercent(c.successInterval[0])} and{' '}
            {formatPercent(c.successInterval[1])} (95% Wilson interval).
          </li>
        )}
        <li>
          Runs with a positive annual net benefit: between {formatPercent(c.positiveInterval[0])} and {formatPercent(c.positiveInterval[1])} (95% Wilson interval).
        </li>
      </ul>

      <h3 className="section-title confidence-head">
        Data confidence <Lozenge appearance={level.appearance}>{level.text}</Lozenge>
      </h3>
      <p className="muted">A heuristic rating of the history and inputs behind these results. It is not a probability.</p>
      <ul className="factors">
        {c.data.factors.map((f) => (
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
      <ul className="limitations muted">
        {c.notes.map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>
    </Card>
  );
}
