import Button from '@atlaskit/button/new';
import { useId, useState } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { SensitivityParameter, SensitivityPoint, SensitivityResult } from '../../../../../shared/schemas/simulation';
import { Card } from '../../components/Card';
import { DataTable } from '../../components/DataTable';
import { formatHours, formatMoney, formatPercent } from '../../utils/format';
import { formatSensitivityValue } from './inputs';

const axis = { tick: { fill: 'var(--pl-ink-2)', fontSize: 12 }, axisLine: { stroke: 'var(--pl-axis)' }, tickLine: false } as const;
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
/** Short money labels for the axis, with the sign before the dollar. */
export const moneyAxis = (value: number) => `${value < 0 ? '-' : ''}$${Math.abs(value) < 10_000 ? Math.round(Math.abs(value)).toLocaleString('en-US') : compact.format(Math.abs(value))}`;

/** One input varied at a time, with where the first year turns positive (FR-022). */
export function SensitivityCard({ sensitivity }: { sensitivity: SensitivityResult }) {
  const [selected, setSelected] = useState(sensitivity.parameters[0]?.key);
  const [asTable, setAsTable] = useState(false);
  const group = useId();
  const parameter = sensitivity.parameters.find((p) => p.key === selected) ?? sensitivity.parameters[0];
  if (!parameter) return null;

  return (
    <Card
      title="What the result depends on"
      subtitle={`Each input is changed on its own while the others stay as entered, over ${sensitivity.replicationsPerPoint} runs per value with the same random arrivals. Annual net benefit is the first year, after implementation.`}
      action={
        <Button appearance="subtle" spacing="compact" onClick={() => setAsTable(!asTable)}>
          {asTable ? 'View as chart' : 'View as table'}
        </Button>
      }
    >
      <div className="sensitivity">
        <fieldset className="sensitivity-list">
          <legend className="visually-hidden">Input to show</legend>
          {sensitivity.parameters.map((p) => (
            <label key={p.key} className={`sensitivity-option${p.key === parameter.key ? ' sensitivity-selected' : ''}`}>
              <input type="radio" name={group} value={p.key} checked={p.key === parameter.key} onChange={() => setSelected(p.key)} />
              <span>
                <strong>{p.label}</strong>
                <span className="muted">{p.summary}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="sensitivity-detail">
          <h3 className="section-title sensitivity-title">
            Annual net benefit by {parameter.label.toLowerCase()}
          </h3>
          {asTable ? <PointsTable parameter={parameter} /> : <PointsChart parameter={parameter} />}
        </div>
      </div>
    </Card>
  );
}

function PointsChart({ parameter }: { parameter: SensitivityParameter }) {
  const show = (v: number) => formatSensitivityValue(parameter.unit, v, parameter.key);
  const data = parameter.points;
  const values = data.map((p) => p.annualNetBenefit);
  const width = 16 + 7 * Math.max(...[...values, 0].map((v) => moneyAxis(v).length));
  return (
    <>
      <div className="chart" role="img" aria-label={`Line chart. ${parameter.summary} The table view lists every value.`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 20, right: 24, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--pl-grid)" />
            <XAxis dataKey="value" type="number" domain={['dataMin', 'dataMax']} ticks={data.map((p) => p.value)} tickFormatter={show} {...axis} interval="preserveStartEnd" minTickGap={8} />
            <YAxis {...axis} axisLine={false} tickFormatter={moneyAxis} width={width} domain={[(min: number) => Math.min(0, min), (max: number) => Math.max(0, max)]} />
            <ReferenceLine y={0} stroke="var(--pl-axis)" strokeDasharray="4 3" label={{ value: 'Break-even', position: 'insideTopLeft', fill: 'var(--pl-ink-2)', fontSize: 12 }} />
            <ReferenceLine x={parameter.current} stroke="var(--pl-axis)" label={{ value: 'Your input', position: 'top', fill: 'var(--pl-ink-2)', fontSize: 12 }} />
            <Tooltip content={<PointTooltip parameter={parameter} />} cursor={{ stroke: 'var(--pl-axis)' }} />
            <Line
              dataKey="annualNetBenefit"
              name="Annual net benefit"
              stroke="var(--pl-series-1)"
              strokeWidth={2}
              dot={{ r: 4, fill: 'var(--pl-series-1)', stroke: 'var(--pl-surface)', strokeWidth: 2 }}
              activeDot={{ r: 6, stroke: 'var(--pl-surface)', strokeWidth: 2 }}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="muted">{parameter.summary}</p>
    </>
  );
}

function PointTooltip({ active, payload, parameter }: { active?: boolean; payload?: readonly { payload?: SensitivityPoint }[]; parameter: SensitivityParameter }) {
  const point = active ? payload?.[0]?.payload : undefined;
  if (!point) return null;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-title">
        {parameter.label}: {formatSensitivityValue(parameter.unit, point.value, parameter.key)}
        {Math.abs(point.value - parameter.current) < 1e-9 ? ' (your input)' : ''}
      </div>
      <div className="chart-tooltip-row">
        <span className="chart-tooltip-key" style={{ background: 'var(--pl-series-1)' }} />
        <strong>{formatMoney(point.annualNetBenefit)}</strong> <span>annual net benefit</span>
      </div>
      <div>{formatHours(point.medianResolutionHours)} median resolution with the technology</div>
      {point.probabilityOfSuccess !== null && <div>{formatPercent(point.probabilityOfSuccess)} of runs meet every criterion</div>}
    </div>
  );
}

function PointsTable({ parameter }: { parameter: SensitivityParameter }) {
  return (
    <DataTable
      label={`Annual net benefit by ${parameter.label.toLowerCase()}`}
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
        { key: 'net', label: 'Annual net benefit', numeric: true, cell: (p) => formatMoney(p.annualNetBenefit) },
        { key: 'median', label: 'Median resolution with technology', numeric: true, cell: (p) => formatHours(p.medianResolutionHours) },
        { key: 'success', label: 'Runs meeting every criterion', numeric: true, cell: (p) => (p.probabilityOfSuccess === null ? 'No criteria' : formatPercent(p.probabilityOfSuccess)) },
      ]}
    />
  );
}
