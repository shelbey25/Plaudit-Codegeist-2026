import Button from '@atlaskit/button/new';
import Select from '@atlaskit/select';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { Area, AreaChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { GroupIndex, GroupKind, WeeklyBreakdown, WeeklyFlow } from '../../../../shared/schemas/api';
import { api, type ApiRequestError } from '../services/api';
import { formatAxis, formatCount, formatPercent, formatWeek } from '../utils/format';
import { flowTrend, repeatsWorkTypes } from '../utils/insights';
import { ChartCard, type TableData } from './ChartCard';
import { DataTable } from './DataTable';
import { UpdatingNote } from './Loading';
import { wrapStyles } from './SelectOption';
import { Takeaway } from './Takeaway';

const axis = { tick: { fill: 'var(--pl-ink-2)', fontSize: 12 }, axisLine: { stroke: 'var(--pl-axis)' }, tickLine: false } as const;

/** Wide enough for the longest label, so large numbers are never cut off. */
const yAxis = (values: number[]) => ({
  ...axis,
  axisLine: false,
  allowDecimals: false,
  tickFormatter: formatAxis,
  width: 16 + 7 * Math.max(...values.map((value) => formatAxis(value).length), 2),
});

type Chart = 'created' | 'backlog';
type By = GroupKind | 'none';
type Measure = 'arrivals' | 'completions';

const KIND: Record<GroupKind, { option: string; noun: string; plural: string }> = {
  type: { option: 'Work type', noun: 'work type', plural: 'work types' },
  request_type: { option: 'Request type', noun: 'request type', plural: 'request types' },
  component: { option: 'Component', noun: 'component', plural: 'components' },
  tag: { option: 'Tag', noun: 'tag', plural: 'tags' },
};
const KIND_ORDER: GroupKind[] = ['type', 'request_type', 'component', 'tag'];
const MEASURE: Record<Measure, { option: string; verb: string }> = {
  arrivals: { option: 'Created', verb: 'created' },
  completions: { option: 'Completed', verb: 'completed' },
};
/** The palette's first five slots, in order, then a neutral dashed line for everything else. */
const COLORS = ['var(--pl-series-1)', 'var(--pl-series-2)', 'var(--pl-series-3)', 'var(--pl-series-4)', 'var(--pl-series-5)'];
const REST = 'Everything else';

interface Series {
  /** The group to filter to; null for everything else. */
  id: string | null;
  name: string;
  color: string;
  dashed?: boolean;
  weekly: WeeklyFlow[];
}

interface Drawn {
  name: string;
  color: string;
  dashed?: boolean;
  values: number[];
}

interface TooltipEntry {
  name?: string | number;
  value?: unknown;
  color?: string;
}

function FlowTooltip({ active, payload, label }: { active?: boolean; payload?: readonly TooltipEntry[]; label?: string | number }) {
  if (!active || !payload?.length) return null;
  const rows = [...payload].sort((a, b) => Number(b.value) - Number(a.value));
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-title">Week of {label}</div>
      {rows.map((entry) => (
        <div key={String(entry.name)} className="chart-tooltip-row">
          <span className="chart-tooltip-key" style={{ background: entry.color }} />
          <strong>{formatCount(Number(entry.value))}</strong>
          <span>{entry.name}</span>
        </div>
      ))}
    </div>
  );
}

/** A partial week reads as a collapse in volume, so counts of work leave them out. Short windows have nothing else to show. */
const wholeWeeks = (weekly: readonly WeeklyFlow[]) => {
  const whole = weekly.filter((week) => !week.partial);
  return whole.length >= 2 ? whole : [...weekly];
};

/** One series' figure for each week shown, matched by week rather than position. */
const valuesAt = (series: readonly WeeklyFlow[], weeks: readonly WeeklyFlow[], field: keyof Pick<WeeklyFlow, 'arrivals' | 'completions' | 'openAtEnd'>) => {
  const byWeek = new Map(series.map((week) => [week.weekStart, week[field]]));
  return weeks.map((week) => byWeek.get(week.weekStart) ?? 0);
};

/** A count a week: whole numbers from ten up, one decimal below, where rounding would hide a change. */
const perWeek = (value: number) => (value >= 10 || Number.isInteger(value) ? formatCount(Math.round(value)) : value.toFixed(1));

/** Changes size smoothly where the browser can, and at once where it cannot or motion is reduced. */
function smoothly(update: () => void) {
  const doc = document as Document & { startViewTransition?: (callback: () => void) => unknown };
  const still = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (typeof doc.startViewTransition !== 'function' || still) {
    update();
    return;
  }
  doc.startViewTransition(() => flushSync(update));
}

/** Each kind's weekly breakdown, fetched the first time it is chosen and kept while the page is open. */
function useBreakdown(projectId: string, kind: GroupKind | null) {
  const [found, setFound] = useState<Partial<Record<GroupKind, WeeklyBreakdown>>>({});
  const [failed, setFailed] = useState<Partial<Record<GroupKind, string>>>({});
  const data = kind ? found[kind] : undefined;
  const error = kind ? failed[kind] : undefined;
  useEffect(() => {
    if (!kind || data || error) return;
    let stopped = false;
    api.weeklyBreakdown(projectId, kind).then(
      (next) => !stopped && setFound((all) => ({ ...all, [kind]: next })),
      (cause: ApiRequestError) => !stopped && setFailed((all) => ({ ...all, [kind]: cause.message })),
    );
    return () => {
      stopped = true;
    };
  }, [projectId, kind, data, error]);
  return { data: data ?? null, error: error ?? null };
}

const seriesOf = (breakdown: WeeklyBreakdown): Series[] => [
  ...breakdown.series.map((s, i) => ({ id: s.id, name: s.name, color: COLORS[i % COLORS.length]!, weekly: s.weekly })),
  ...(breakdown.rest ? [{ id: null, name: REST, color: 'var(--pl-series-rest)', dashed: true, weekly: breakdown.rest }] : []),
];

/**
 * How work flows: created against completed, and the open backlog. Advanced widens one chart and
 * splits it by work type, request type, component, or tag; the other chart and the weekly figures
 * move beside each other underneath.
 */
export function FlowSection({
  projectId,
  weekly,
  groups,
  filtered,
  tiles,
  onPick,
}: {
  projectId: string;
  weekly: WeeklyFlow[];
  /** Which groups exist. Null for imports made before groups. */
  groups: GroupIndex | null;
  /** A filter narrows every figure to one group, which has no groups of its own to compare. */
  filtered: boolean;
  tiles?: ReactNode;
  onPick?: (groupId: string) => void;
}) {
  // A grouping that splits the work exactly as work types do would show the same lines under other names.
  const kinds = !filtered && groups ? KIND_ORDER.filter((kind) => groups.groups.filter((g) => g.kind === kind).length > 1 && !repeatsWorkTypes(groups, kind)) : [];
  const [wide, setWide] = useState<Chart | null>(null);
  const [by, setBy] = useState<By>(kinds[0] ?? 'none');
  const [measure, setMeasure] = useState<Measure>('arrivals');
  const kind = wide && by !== 'none' ? by : null;
  const { data, error } = useBreakdown(projectId, kind);
  const split = kind && data ? seriesOf(data) : null;
  const toggle = (chart: Chart) => smoothly(() => setWide((current) => (current === chart ? null : chart)));

  const controls = (chart: Chart) => (
    <FlowControls
      chart={chart}
      kinds={kinds}
      by={by}
      onBy={setBy}
      measure={measure}
      onMeasure={setMeasure}
      filtered={filtered}
      status={error ? <span className="muted">{error}</span> : kind && !data ? <UpdatingNote label={`Loading ${KIND[kind].plural}`} /> : null}
    />
  );
  const shared = { kind, split, omitted: data?.omitted ?? 0, onPick };

  return (
    <div className={`flow-grid${wide ? ` flow-wide-${wide}` : ''}`}>
      <div className="flow-item flow-created">
        <CreatedCard weekly={weekly} wide={wide === 'created'} onToggle={() => toggle('created')} controls={controls('created')} measure={measure} {...shared} />
      </div>
      <div className="flow-item flow-backlog">
        <BacklogCard weekly={weekly} wide={wide === 'backlog'} onToggle={() => toggle('backlog')} controls={controls('backlog')} {...shared} />
      </div>
      {tiles && <div className="flow-item flow-tiles">{tiles}</div>}
    </div>
  );
}

function FlowControls({
  chart,
  kinds,
  by,
  onBy,
  measure,
  onMeasure,
  filtered,
  status,
}: {
  chart: Chart;
  kinds: GroupKind[];
  by: By;
  onBy: (by: By) => void;
  measure: Measure;
  onMeasure: (measure: Measure) => void;
  filtered: boolean;
  status: ReactNode;
}) {
  const id = useId();
  if (kinds.length === 0) {
    return (
      <p className="muted flow-controls">
        {filtered ? 'Clear the filter to break this down by work type, component, or tag.' : 'There are no work types, request types, components, or tags to compare.'}
      </p>
    );
  }
  type Option = { label: string; value: By };
  const options: Option[] = [{ label: 'None', value: 'none' }, ...kinds.map((kind) => ({ label: KIND[kind].option, value: kind }))];
  return (
    <div className="flow-controls">
      <div className="flow-field">
        <label className="field-label" htmlFor={`${id}-by`}>
          Break down by
        </label>
        <Select<Option>
          inputId={`${id}-by`}
          options={options}
          value={options.find((option) => option.value === by)}
          onChange={(option) => option && onBy(option.value)}
          styles={wrapStyles<Option>()}
          isSearchable={false}
        />
      </div>
      {chart === 'created' && by !== 'none' && (
        <div className="flow-field flow-measure">
          <span className="field-label" id={`${id}-show`}>
            Show
          </span>
          <div className="segmented" role="radiogroup" aria-labelledby={`${id}-show`}>
            {(['arrivals', 'completions'] as const).map((value) => (
              <label key={value} className={measure === value ? 'segmented-on' : undefined}>
                <input type="radio" name={`${id}-measure`} value={value} checked={measure === value} onChange={() => onMeasure(value)} />
                {MEASURE[value].option}
              </label>
            ))}
          </div>
        </div>
      )}
      {status}
    </div>
  );
}

interface CardProps {
  weekly: WeeklyFlow[];
  wide: boolean;
  onToggle: () => void;
  controls: ReactNode;
  kind: GroupKind | null;
  split: Series[] | null;
  omitted: number;
  onPick?: (groupId: string) => void;
}

const advancedButton = (wide: boolean, onToggle: () => void) => (
  <Button appearance="subtle" spacing="compact" aria-expanded={wide} onClick={onToggle}>
    {wide ? 'Hide advanced' : 'Advanced'}
  </Button>
);

const weekTable = (weeks: readonly WeeklyFlow[], lines: readonly Drawn[]): TableData => ({
  columns: ['Week of', ...lines.map((line) => line.name)],
  rows: weeks.map((week, i) => [formatWeek(week.weekStart), ...lines.map((line) => line.values[i] ?? 0)]),
});

function CreatedCard({ weekly, wide, onToggle, controls, kind, split, omitted, onPick, measure }: CardProps & { measure: Measure }) {
  const weeks = wholeWeeks(weekly);
  const hidden = weekly.length - weeks.length;
  const field = measure;
  const lines: Drawn[] =
    wide && kind && split
      ? split.map((s) => ({ name: s.name, color: s.color, dashed: s.dashed, values: valuesAt(s.weekly, weeks, field) }))
      : [
          { name: 'Created', color: 'var(--pl-series-1)', values: weeks.map((w) => w.arrivals) },
          { name: 'Completed', color: 'var(--pl-series-2)', values: weeks.map((w) => w.completions) },
        ];
  const broken = wide && kind && split;
  return (
    <ChartCard
      title="Created and completed"
      subtitle={
        broken
          ? `Work items ${MEASURE[measure].verb} each week, by ${KIND[kind].noun}, from Monday UTC.`
          : `Work items per week, from Monday UTC.${hidden > 0 ? ' Partial weeks are left out.' : ''}`
      }
      action={advancedButton(wide, onToggle)}
      table={
        broken
          ? weekTable(weeks, lines)
          : { columns: ['Week of', 'Created', 'Completed', 'Open at end', 'Coverage'], rows: weekly.map((w) => [formatWeek(w.weekStart), w.arrivals, w.completions, w.openAtEnd, w.partial ? 'Partial' : 'Full']) }
      }
    >
      {wide && controls}
      <LinesChart labels={weeks.map((w) => formatWeek(w.weekStart))} lines={lines} />
      {broken && <CreatedSplit split={split} kind={kind} measure={measure} omitted={omitted} onPick={onPick} />}
    </ChartCard>
  );
}

function BacklogCard({ weekly, wide, onToggle, controls, kind, split, omitted, onPick }: CardProps) {
  const broken = wide && kind && split;
  const lines: Drawn[] = broken ? split.map((s) => ({ name: s.name, color: s.color, dashed: s.dashed, values: valuesAt(s.weekly, weekly, 'openAtEnd') })) : [];
  const labels = weekly.map((w) => formatWeek(w.weekStart));
  return (
    <ChartCard
      title="Open backlog"
      subtitle={broken ? `Work items not done at the end of each week, by ${KIND[kind].noun}.` : 'Work items not done at the end of each week.'}
      action={advancedButton(wide, onToggle)}
      table={broken ? weekTable(weekly, lines) : { columns: ['Week of', 'Open work items'], rows: weekly.map((w) => [formatWeek(w.weekStart), w.openAtEnd]) }}
    >
      {wide && controls}
      {broken ? (
        <LinesChart labels={labels} lines={lines} />
      ) : (
        <div className="chart">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={weekly.map((week, i) => ({ label: labels[i], 'Open work items': week.openAtEnd }))} margin={{ top: 8, right: 20, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--pl-grid)" />
              <XAxis dataKey="label" {...axis} interval="equidistantPreserveStart" minTickGap={16} />
              <YAxis {...yAxis(weekly.map((w) => w.openAtEnd))} />
              <Tooltip content={<FlowTooltip />} cursor={{ stroke: 'var(--pl-axis)' }} />
              <Area dataKey="Open work items" stroke="var(--pl-series-1)" strokeWidth={2} fill="var(--pl-series-1)" fillOpacity={0.1} activeDot={{ r: 5, stroke: 'var(--pl-surface)', strokeWidth: 2 }} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
      {broken && <BacklogSplit weekly={weekly} split={split} kind={kind} omitted={omitted} onPick={onPick} />}
    </ChartCard>
  );
}

function LinesChart({ labels, lines }: { labels: string[]; lines: Drawn[] }) {
  const data = labels.map((label, i) => ({ label, ...Object.fromEntries(lines.map((line, j) => [`s${j}`, line.values[i] ?? 0])) }));
  const order = new Map(lines.map((line, j) => [line.name, j]));
  return (
    <div className="chart">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 20, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--pl-grid)" />
          <XAxis dataKey="label" {...axis} interval="equidistantPreserveStart" minTickGap={16} />
          <YAxis {...yAxis(lines.flatMap((line) => line.values))} />
          <Tooltip content={<FlowTooltip />} cursor={{ stroke: 'var(--pl-axis)' }} />
          <Legend
            iconType="plainline"
            align="left"
            verticalAlign="top"
            wrapperStyle={{ paddingBottom: 12 }}
            itemSorter={(item) => order.get(String(item.value)) ?? 0}
            formatter={(name) => <span className="legend-text">{name}</span>}
          />
          {lines.map((line, j) => (
            <Line
              key={line.name}
              dataKey={`s${j}`}
              name={line.name}
              stroke={line.color}
              strokeWidth={2}
              strokeDasharray={line.dashed ? '5 4' : undefined}
              dot={false}
              activeDot={{ r: 5, stroke: 'var(--pl-surface)', strokeWidth: 2 }}
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

const Key = ({ series }: { series: Series }) => (
  <span className="series-name">
    <span className={`series-key${series.dashed ? ' series-key-dashed' : ''}`} style={{ borderColor: series.color }} aria-hidden="true" />
    {series.name}
  </span>
);

const filterTo = (series: Series | undefined, onPick?: (groupId: string) => void) =>
  series?.id && onPick ? (
    <button type="button" className="link-button" onClick={() => onPick(series.id!)}>
      Filter to {series.name}
    </button>
  ) : undefined;

/** What the lines leave out: smaller groups, and, for tags and components, work items counted twice. */
function SplitNotes({ kind, omitted, rest }: { kind: GroupKind; omitted: number; rest: boolean }) {
  const notes = [
    omitted > 0 ? `${formatCount(omitted)} smaller ${omitted === 1 ? KIND[kind].noun : KIND[kind].plural} ${rest ? `${omitted === 1 ? 'is' : 'are'} in ${REST}` : `${omitted === 1 ? 'is' : 'are'} not shown`}.` : null,
    kind === 'tag' || kind === 'component' ? `A work item can have several ${KIND[kind].plural}, so the lines can add up to more than the total.` : null,
  ].filter(Boolean);
  return notes.length > 0 ? <p className="muted flow-notes">{notes.join(' ')}</p> : null;
}

function CreatedSplit({ split, kind, measure, omitted, onPick }: { split: Series[]; kind: GroupKind; measure: Measure; omitted: number; onPick?: (groupId: string) => void }) {
  const key = measure === 'arrivals' ? 'created' : 'finished';
  const verb = MEASURE[measure].verb;
  const rows = split.flatMap((series) => {
    const trend = flowTrend(series.weekly);
    return trend ? [{ series, first: trend[key].first, last: trend[key].last, weeks: trend.weeks }] : [];
  });
  if (rows.length === 0) return null;
  const weeks = rows[0]!.weeks;
  const lead = [...rows].sort((a, b) => Math.abs(b.last - b.first) - Math.abs(a.last - a.first))[0]!;
  const moved = lead.last - lead.first;
  const answer =
    Math.abs(moved) < 1
      ? `Every ${KIND[kind].noun} stayed within one work item a week of where it started.`
      : `${lead.series.name} changed most: ${perWeek(lead.first)} → ${perWeek(lead.last)} ${verb} a week${lead.first > 0 ? `, ${moved > 0 ? 'up' : 'down'} ${formatPercent(Math.abs(moved) / lead.first)}` : ''}.`;
  const span = weeks === 1 ? 'week' : `${weeks} weeks`;
  return (
    <div className="flow-split fade-in">
      <Takeaway next={Math.abs(moved) >= 1 ? filterTo(lead.series, onPick) : undefined}>{answer}</Takeaway>
      <p className="muted flow-caption">Average {verb} a week</p>
      <DataTable
        label={`${MEASURE[measure].option} a week, by ${KIND[kind].noun}`}
        rows={rows}
        rowKey={(row) => row.series.name}
        stack="medium"
        columns={[
          { key: 'name', label: KIND[kind].option, heading: true, cell: (row) => <Key series={row.series} /> },
          { key: 'first', label: `First ${span}`, numeric: true, cell: (row) => perWeek(row.first) },
          { key: 'last', label: `Last ${span}`, numeric: true, cell: (row) => perWeek(row.last) },
          { key: 'change', label: 'Change', numeric: true, cell: (row) => change(row.first, row.last) },
        ]}
      />
      <SplitNotes kind={kind} omitted={omitted} rest={split.some((s) => s.id === null)} />
    </div>
  );
}

function BacklogSplit({ weekly, split, kind, omitted, onPick }: { weekly: WeeklyFlow[]; split: Series[]; kind: GroupKind; omitted: number; onPick?: (groupId: string) => void }) {
  const weeks = wholeWeeks(weekly);
  const [start, end] = [weeks[0], weeks[weeks.length - 1]];
  if (!start || !end) return null;
  const open = (series: Series, week: WeeklyFlow) => series.weekly.find((w) => w.weekStart === week.weekStart)?.openAtEnd ?? 0;
  const rows = split.map((series) => ({ series, first: open(series, start), last: open(series, end) }));
  const lead = [...rows].sort((a, b) => b.last - a.last)[0]!;
  const total = end.openAtEnd;
  const answer =
    lead.last === 0
      ? `Nothing was open at the end of the week of ${formatWeek(end.weekStart)}.`
      : `${lead.series.name} has the most open work: ${formatCount(lead.last)} of the ${formatCount(total)} open at the end of the week of ${formatWeek(end.weekStart)}.`;
  return (
    <div className="flow-split fade-in">
      <Takeaway next={lead.last > 0 ? filterTo(lead.series, onPick) : undefined}>{answer}</Takeaway>
      <p className="muted flow-caption">Open at the end of the week</p>
      <DataTable
        label={`Open work items, by ${KIND[kind].noun}`}
        rows={rows}
        rowKey={(row) => row.series.name}
        stack="medium"
        columns={[
          { key: 'name', label: KIND[kind].option, heading: true, cell: (row) => <Key series={row.series} /> },
          { key: 'first', label: `Week of ${formatWeek(start.weekStart)}`, numeric: true, cell: (row) => formatCount(row.first) },
          { key: 'last', label: `Week of ${formatWeek(end.weekStart)}`, numeric: true, cell: (row) => formatCount(row.last) },
          { key: 'change', label: 'Change', numeric: true, cell: (row) => signed(row.last - row.first) },
        ]}
      />
      <SplitNotes kind={kind} omitted={omitted} rest={split.some((s) => s.id === null)} />
    </div>
  );
}

function change(first: number, last: number): string {
  if (first <= 0) return last > 0 ? 'New' : 'None';
  const ratio = (last - first) / first;
  return Math.abs(ratio) < 0.05 ? 'About the same' : `${ratio > 0 ? '+' : '−'}${formatPercent(Math.abs(ratio))}`;
}

const signed = (n: number) => (n === 0 ? 'No change' : `${n > 0 ? '+' : '−'}${formatCount(Math.abs(n))}`);
