import { Area, AreaChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { WeeklyFlow } from '../../../../shared/schemas/api';
import { formatAxis, formatCount, formatWeek } from '../utils/format';
import { ChartCard } from './ChartCard';

const axis = { tick: { fill: 'var(--pl-ink-2)', fontSize: 12 }, axisLine: { stroke: 'var(--pl-axis)' }, tickLine: false } as const;

/** Wide enough for the longest label, so large numbers are never cut off. */
const yAxis = (values: number[]) => ({
  ...axis,
  axisLine: false,
  allowDecimals: false,
  tickFormatter: formatAxis,
  width: 16 + 7 * Math.max(...values.map((value) => formatAxis(value).length), 2),
});

interface TooltipEntry {
  name?: string | number;
  value?: unknown;
  color?: string;
}

function FlowTooltip({ active, payload, label }: { active?: boolean; payload?: readonly TooltipEntry[]; label?: string | number }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-title">Week of {label}</div>
      {payload.map((entry) => (
        <div key={String(entry.name)} className="chart-tooltip-row">
          <span className="chart-tooltip-key" style={{ background: entry.color }} />
          <strong>{formatCount(Number(entry.value))}</strong>
          <span>{entry.name}</span>
        </div>
      ))}
    </div>
  );
}

export function WeeklyFlowCard({ weekly }: { weekly: WeeklyFlow[] }) {
  // A partial week reads as a collapse in volume. Short windows have nothing else to show.
  const whole = weekly.filter((week) => !week.partial);
  const shown = whole.length >= 2 ? whole : weekly;
  const data = shown.map((week) => ({ label: formatWeek(week.weekStart), Created: week.arrivals, Completed: week.completions }));
  const hidden = weekly.length - shown.length;
  return (
    <ChartCard
      title="Created and completed"
      subtitle={`Issues per week, weeks start Monday UTC.${hidden > 0 ? ' Partial weeks appear only in the table.' : ''}`}
      table={{
        columns: ['Week of', 'Created', 'Completed', 'Open at end', 'Coverage'],
        rows: weekly.map((w) => [formatWeek(w.weekStart), w.arrivals, w.completions, w.openAtEnd, w.partial ? 'Partial' : 'Full']),
      }}
    >
      <div className="chart">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 20, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--pl-grid)" />
            <XAxis dataKey="label" {...axis} interval="equidistantPreserveStart" minTickGap={16} />
            <YAxis {...yAxis(shown.flatMap((w) => [w.arrivals, w.completions]))} />
            <Tooltip content={<FlowTooltip />} cursor={{ stroke: 'var(--pl-axis)' }} />
            <Legend iconType="plainline" align="left" verticalAlign="top" height={36} itemSorter={(item) => (item.value === 'Created' ? 0 : 1)} formatter={(name) => <span className="legend-text">{name}</span>} />
            <Line dataKey="Created" stroke="var(--pl-series-1)" strokeWidth={2} dot={false} activeDot={{ r: 5, stroke: 'var(--pl-surface)', strokeWidth: 2 }} isAnimationActive={false} />
            <Line dataKey="Completed" stroke="var(--pl-series-2)" strokeWidth={2} dot={false} activeDot={{ r: 5, stroke: 'var(--pl-surface)', strokeWidth: 2 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}

export function BacklogCard({ weekly }: { weekly: WeeklyFlow[] }) {
  const data = weekly.map((week) => ({ label: formatWeek(week.weekStart), 'Open issues': week.openAtEnd }));
  return (
    <ChartCard
      title="Open backlog"
      subtitle="Issues not in a done status at the end of each week."
      table={{ columns: ['Week of', 'Open issues'], rows: weekly.map((w) => [formatWeek(w.weekStart), w.openAtEnd]) }}
    >
      <div className="chart">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 8, right: 20, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--pl-grid)" />
            <XAxis dataKey="label" {...axis} interval="equidistantPreserveStart" minTickGap={16} />
            <YAxis {...yAxis(weekly.map((w) => w.openAtEnd))} />
            <Tooltip content={<FlowTooltip />} cursor={{ stroke: 'var(--pl-axis)' }} />
            <Area dataKey="Open issues" stroke="var(--pl-series-1)" strokeWidth={2} fill="var(--pl-series-1)" fillOpacity={0.1} activeDot={{ r: 5, stroke: 'var(--pl-surface)', strokeWidth: 2 }} isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}
