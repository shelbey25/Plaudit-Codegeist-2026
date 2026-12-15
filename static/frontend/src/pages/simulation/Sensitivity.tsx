import { useId, useState } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { SensitivityParameter, SensitivityPoint, SensitivityResult } from '../../../../../shared/schemas/simulation';
import { Card } from '../../components/Card';
import { Takeaway } from '../../components/Takeaway';
import { DataTable } from '../../components/DataTable';
import { formatHours, formatMoney, formatPercent } from '../../utils/format';
import { formatSensitivityValue } from './inputs';

const axis = { tick: { fill: 'var(--pl-ink-2)', fontSize: 12 }, axisLine: { stroke: 'var(--pl-axis)' }, tickLine: false } as const;
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

/** Round-number ticks from 1, 2, 2.5, or 5 times a power of ten, always including zero for money. */
export function niceTicks(values: number[], includeZero: boolean, target = 5): number[] {
  const finite = values.filter(Number.isFinite);
  let low = Math.min(...finite, ...(includeZero ? [0] : []));
  let high = Math.max(...finite, ...(includeZero ? [0] : []));
  if (!Number.isFinite(low) || !Number.isFinite(high)) return [0];
  if (low === high) {
    const pad = Math.abs(low) * 0.1 || 1;
    low -= pad;
    high += pad;
  }
  const raw = (high - low) / (target - 1);
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((candidate) => candidate >= raw)!;
  const ticks: number[] = [];
  for (let t = Math.floor(low / step) * step; t <= high + step * 1e-9; t += step) ticks.push(Math.round(t / step) * step);
  if (ticks[ticks.length - 1]! < high) ticks.push(ticks[ticks.length - 1]! + step);
  return ticks.map((t) => (Object.is(t, -0) ? 0 : t));
}

/** Money labels for one axis, all in the same style: compact once any reaches $10,000. */
export function moneyAxis(ticks: number[]): (value: number) => string {
  const short = ticks.some((t) => Math.abs(t) >= 10_000);
  return (value) => `${value < 0 ? '-' : ''}$${short ? compact.format(Math.abs(value)) : Math.round(Math.abs(value)).toLocaleString('en-US')}`;
}

type Measure = 'net' | 'median';
const MEASURES: { value: Measure; label: string }[] = [
  { value: 'net', label: 'Annual net benefit' },
  { value: 'median', label: 'Median resolution time' },
];

/** How resolution time moves across the values tried, for runs where money cannot change. */
export function timeSummary(p: SensitivityParameter): string {
  const first = p.points[0];
  const last = p.points[p.points.length - 1];
  if (!first || !last) return p.summary;
  const show = (v: number) => formatSensitivityValue(p.unit, v, p.key);
  const from = first.medianResolutionHours;
  const to = last.medianResolutionHours;
  const range = `from ${show(first.value)} to ${show(last.value)}`;
  return Math.abs(to - from) < Math.max(0.02 * Math.abs(from), 0.05)
    ? `Barely moves median resolution, about ${formatHours(from)} at every value ${range}.`
    : `Median resolution goes from ${formatHours(from)} to ${formatHours(to)} as it goes ${range}.`;
}

/** The pilot measure that follows from a break-even, in the words of the form. */
function pilotMeasure(p: SensitivityParameter, value: string): string {
  switch (p.key) {
    case 'successRate':
      return `Review independent cases and compare the accuracy interval with the estimated ${value} break-even point.`;
    case 'adoptionRate':
      return `Check the share of eligible cases handled against the estimated ${value} break-even point.`;
    case 'costMultiplier':
      return `Negotiate the price to below ${value} of what you entered before a pilot.`;
    default:
      return `Measure ${p.label.toLowerCase()} in the pilot: the answer turns on it.`;
  }
}

/** The answer this page gives: which input decides the result, and what to do about it. */
export function sensitivityTakeaway(sensitivity: SensitivityResult, savingsRealization: number): { answer: string; next: string; key?: string } | null {
  const params = sensitivity.parameters;
  if (params.length === 0) return null;
  if (savingsRealization === 0) {
    const span = (p: SensitivityParameter) => Math.abs((p.points[p.points.length - 1]?.medianResolutionHours ?? 0) - (p.points[0]?.medianResolutionHours ?? 0));
    const top = [...params].sort((a, b) => span(b) - span(a))[0]!;
    return {
      key: top.key,
      answer: `${top.label} matters most to resolution time. ${timeSummary(top)}`,
      next: 'Count savings only if the team can verify avoided hiring or overtime.',
    };
  }
  const decisive = params.find((p) => p.breakEven !== null);
  if (decisive) {
    const value = formatSensitivityValue(decisive.unit, decisive.breakEven!.value, decisive.key);
    return {
      key: decisive.key,
      answer: `The model estimates a positive first year with ${decisive.key === 'successRate' ? 'accuracy' : decisive.label.toLowerCase()} ${decisive.breakEven!.direction} ${value}, holding other inputs fixed.`,
      next: pilotMeasure(decisive, value),
    };
  }
  const positive = params.every((p) => p.points.every((point) => point.annualNetBenefit > 0));
  return positive
    ? { answer: 'It pays off in the first year at every value tried, so no single input changes the answer.', next: 'Check the baseline and your other success criteria before deciding.' }
    : { answer: 'No single input makes the first year positive within the values tried.', next: 'Change what it does or what it costs, then run it again.' };
}

/** One input varied at a time, with where the first year turns positive (FR-022). */
export function SensitivityCard({ sensitivity, savingsRealization, summary }: { sensitivity: SensitivityResult; savingsRealization: number; summary?: string }) {
  // With no savings counted, net benefit is only the cost and the same at every value, so only time is shown.
  const timeOnly = savingsRealization === 0;
  const lead = sensitivityTakeaway(sensitivity, savingsRealization);
  // The chart opens on the input the answer names.
  const [selected, setSelected] = useState(lead?.key ?? sensitivity.parameters[0]?.key);
  const [measure, setMeasure] = useState<Measure>(timeOnly ? 'median' : 'net');
  const group = useId();
  const parameter = sensitivity.parameters.find((p) => p.key === selected) ?? sensitivity.parameters[0];
  if (!parameter) return null;
  const measureLabel = MEASURES.find((m) => m.value === measure)!.label;
  const describe = (p: SensitivityParameter) => (timeOnly ? timeSummary(p) : p.summary);

  return (
    <Card
      summary={summary}
      title="What the result depends on"
      subtitle={`Each input varied on its own, ${sensitivity.replicationsPerPoint} runs per value.`}
    >
      {lead && <Takeaway next={lead.next}>{lead.answer}</Takeaway>}
      <div className="sensitivity">
        <fieldset className="sensitivity-list">
          <legend className="visually-hidden">Input to show</legend>
          {sensitivity.parameters.map((p) => (
            <label key={p.key} className={`sensitivity-option${p.key === parameter.key ? ' sensitivity-selected' : ''}`}>
              <input type="radio" name={group} value={p.key} checked={p.key === parameter.key} onChange={() => setSelected(p.key)} />
              <span>
                <strong>{p.label}</strong>
                <span className="muted">{describe(p)}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="sensitivity-detail">
          {!timeOnly && (
            <fieldset className="segmented">
              <legend className="visually-hidden">Measure to chart</legend>
              {MEASURES.map((m) => (
                <label key={m.value} className={measure === m.value ? 'segmented-on' : undefined}>
                  <input type="radio" name={`${group}-measure`} value={m.value} checked={measure === m.value} onChange={() => setMeasure(m.value)} />
                  {m.label}
                </label>
              ))}
            </fieldset>
          )}
          <h3 className="section-title sensitivity-title">
            {measureLabel} by {parameter.label.toLowerCase()}
          </h3>
          <PointsChart parameter={parameter} measure={measure} timeOnly={timeOnly} />
          {/* The same values for screen readers, so the chart is never the only way to read them. */}
          <div className="visually-hidden">
            <PointsTable parameter={parameter} timeOnly={timeOnly} />
          </div>
        </div>
      </div>
    </Card>
  );
}

function PointsChart({ parameter, measure, timeOnly }: { parameter: SensitivityParameter; measure: Measure; timeOnly: boolean }) {
  const said = timeOnly ? timeSummary(parameter) : parameter.summary;
  const show = (v: number) => formatSensitivityValue(parameter.unit, v, parameter.key);
  const data = parameter.points;
  const key = measure === 'net' ? 'annualNetBenefit' : 'medianResolutionHours';
  const ticks = niceTicks(data.map((p) => p[key]), measure === 'net');
  const format = measure === 'net' ? moneyAxis(ticks) : formatHours;
  const width = 16 + 7 * Math.max(...ticks.map((t) => format(t).length));
  return (
    <>
      <div className="chart" role="img" aria-label={`Line chart of ${measure === 'net' ? 'annual net benefit' : 'median resolution time'} by ${parameter.label.toLowerCase()}. ${said} The table view lists every value.`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 20, right: 24, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--pl-grid)" />
            <XAxis dataKey="value" type="number" domain={['dataMin', 'dataMax']} ticks={data.map((p) => p.value)} tickFormatter={show} {...axis} interval="preserveStartEnd" minTickGap={8} />
            <YAxis {...axis} axisLine={false} tickFormatter={format} width={width} ticks={ticks} domain={[ticks[0]!, ticks[ticks.length - 1]!]} interval={0} />
            {measure === 'net' && <ReferenceLine y={0} stroke="var(--pl-axis)" strokeDasharray="4 3" label={{ value: 'Break-even', position: 'insideTopLeft', fill: 'var(--pl-ink-2)', fontSize: 12 }} />}
            <ReferenceLine x={parameter.current} stroke="var(--pl-axis)" label={{ value: 'Your input', position: 'top', fill: 'var(--pl-ink-2)', fontSize: 12 }} />
            <Tooltip content={<PointTooltip parameter={parameter} timeOnly={timeOnly} />} cursor={{ stroke: 'var(--pl-axis)' }} />
            <Line
              dataKey={key}
              name={measure === 'net' ? 'Annual net benefit' : 'Median resolution time'}
              stroke="var(--pl-series-1)"
              strokeWidth={2}
              dot={{ r: 4, fill: 'var(--pl-series-1)', stroke: 'var(--pl-surface)', strokeWidth: 2 }}
              activeDot={{ r: 6, stroke: 'var(--pl-surface)', strokeWidth: 2 }}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="muted">{said}</p>
    </>
  );
}

function PointTooltip({ active, payload, parameter, timeOnly }: { active?: boolean; payload?: readonly { payload?: SensitivityPoint }[]; parameter: SensitivityParameter; timeOnly: boolean }) {
  const point = active ? payload?.[0]?.payload : undefined;
  if (!point) return null;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-title">
        {parameter.label}: {formatSensitivityValue(parameter.unit, point.value, parameter.key)}
        {Math.abs(point.value - parameter.current) < 1e-9 ? ' (your input)' : ''}
      </div>
      {timeOnly ? (
        <div className="chart-tooltip-row">
          <span className="chart-tooltip-key" style={{ background: 'var(--pl-series-1)' }} />
          <strong>{formatHours(point.medianResolutionHours)}</strong> <span>median resolution with the technology</span>
        </div>
      ) : (
        <>
          <div className="chart-tooltip-row">
            <span className="chart-tooltip-key" style={{ background: 'var(--pl-series-1)' }} />
            <strong>{formatMoney(point.annualNetBenefit)}</strong> <span>annual net benefit</span>
          </div>
          <div>{formatHours(point.medianResolutionHours)} median resolution with the technology</div>
        </>
      )}
      {point.probabilityOfSuccess !== null && <div>{formatPercent(point.probabilityOfSuccess)} of runs meet every criterion</div>}
    </div>
  );
}

function PointsTable({ parameter, timeOnly }: { parameter: SensitivityParameter; timeOnly: boolean }) {
  // A column that is the same at every value says nothing about this input.
  const varies = new Set(parameter.points.map((p) => p.probabilityOfSuccess)).size > 1;
  return (
    <DataTable
      label={`Results by ${parameter.label.toLowerCase()}`}
      rows={parameter.points}
      rowKey={(p) => String(p.value)}
      stack="medium"
      pageSize={20}
      columns={[
        {
          key: 'value',
          label: parameter.label,
          heading: true,
          cell: (p) => `${formatSensitivityValue(parameter.unit, p.value, parameter.key)}${Math.abs(p.value - parameter.current) < 1e-9 ? ' (your input)' : ''}`,
        },
        ...(timeOnly ? [] : [{ key: 'net', label: 'Annual net benefit', numeric: true, cell: (p: SensitivityPoint) => formatMoney(p.annualNetBenefit) }]),
        { key: 'median', label: 'Median resolution with technology', numeric: true, cell: (p) => formatHours(p.medianResolutionHours) },
        ...(varies ? [{ key: 'success', label: 'Runs meeting every criterion', numeric: true, cell: (p: SensitivityPoint) => (p.probabilityOfSuccess === null ? 'No criteria' : formatPercent(p.probabilityOfSuccess)) }] : []),
      ]}
    />
  );
}
