import { useId, useRef, useState, type MouseEvent, type ReactElement } from 'react';
import type { LifecycleGroup } from '../../../../shared/schemas/api';
import { againstUsual, detourName, extraSeconds } from '../utils/detours';
import { formatCount, formatDuration, formatPercent } from '../utils/format';
import { ChartCard, type TableData } from './ChartCard';

export type CompareMeasure = 'time' | 'where' | 'detour';

const MEASURES: { value: CompareMeasure; label: string; subtitle: string }[] = [
  { value: 'time', label: 'Time to finish', subtitle: 'Median time from creation to done. The pale bar reaches the slowest 1 in 10.' },
  { value: 'where', label: 'Where time goes', subtitle: 'Share of open time in each status.' },
  { value: 'detour', label: 'Costliest detour', subtitle: 'Extra time a work item takes on its costliest detour, against the usual route.' },
];

/** The first five categorical slots, in order; a sixth status folds into Other statuses. */
const SLOTS = [1, 2, 3, 4, 5].map((n) => `var(--pl-series-${n})`);
const OTHER = 'var(--pl-series-rest)';

interface Tip {
  x: number;
  y: number;
  flip: boolean;
  title: string;
  lines: string[];
}

/**
 * Every group side by side on one measure, above each group's own figures. Time to finish by default;
 * Where time goes and Costliest detour on request. Colour follows the status, never its rank in a group.
 */
export function GroupCompare({
  groups,
  noun,
  plural,
  measure,
  onMeasure,
}: {
  groups: LifecycleGroup[];
  /** What a group is called, as a column heading: Tag, Work type. */
  noun: string;
  plural: string;
  measure: CompareMeasure;
  onMeasure: (m: CompareMeasure) => void;
}) {
  const name = useId();
  const box = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const show = (e: MouseEvent, title: string, lines: string[]) => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect) return;
    const x = e.clientX - rect.left;
    setTip({ x, y: e.clientY - rect.top, flip: x > rect.width * 0.6, title, lines });
  };
  const hide = () => setTip(null);
  const chart = measure === 'time' ? timeChart(groups, show) : measure === 'where' ? whereChart(groups, show) : detourChart(groups, show);
  chart.table.columns[0] = noun;
  const current = MEASURES.find((m) => m.value === measure)!;

  return (
    <ChartCard title={`Compare ${plural}`} subtitle={current.subtitle} table={chart.table}>
      <div className="cmp" ref={box} onMouseLeave={hide}>
        <fieldset className="segmented cmp-measure">
          <legend className="visually-hidden">Compare by</legend>
          {MEASURES.map((m) => (
            <label key={m.value} className={measure === m.value ? 'segmented-on' : undefined}>
              <input type="radio" name={name} value={m.value} checked={measure === m.value} onChange={() => {
                  hide();
                  onMeasure(m.value);
                }} />
              {m.label}
            </label>
          ))}
        </fieldset>
        {chart.key.length > 0 && (
          <ul className="cmp-key" aria-hidden="true">
            {chart.key.map((k) => (
              <li key={k.label}>
                <span className="cmp-swatch" style={{ background: k.color }} />
                {k.label}
              </li>
            ))}
          </ul>
        )}
        <ul className={`cmp-rows fade-in cmp-rows-${measure}`} key={measure} aria-hidden="true">
          {chart.rows}
        </ul>
        {tip && (
          <div className={`chart-tooltip cmp-tip${tip.flip ? ' cmp-tip-flip' : ''}`} style={{ left: tip.x, top: tip.y }}>
            <div className="chart-tooltip-title">{tip.title}</div>
            {tip.lines.map((line) => (
              <div key={line}>{line}</div>
            ))}
          </div>
        )}
      </div>
    </ChartCard>
  );
}

type Show = (e: MouseEvent, title: string, lines: string[]) => void;
interface Chart {
  key: { label: string; color: string }[];
  rows: ReactElement[];
  table: TableData;
}

/** Median as the bar, the slowest 1 in 10 as a pale bar behind it, slowest first. */
function timeChart(groups: LifecycleGroup[], show: Show): Chart {
  const sorted = [...groups].sort((a, b) => (b.cycleTimeSeconds?.median ?? -1) - (a.cycleTimeSeconds?.median ?? -1));
  const longest = Math.max(1, ...groups.map((g) => g.cycleTimeSeconds?.p90 ?? g.cycleTimeSeconds?.median ?? 0));
  const width = (seconds: number) => `${Math.min(100, (seconds / longest) * 100)}%`;
  return {
    key: [
      { label: 'Median', color: SLOTS[0]! },
      { label: '1 in 10 take longer than this', color: 'var(--pl-series-1-pale)' },
    ],
    rows: sorted.map((g) => {
      const c = g.cycleTimeSeconds;
      const lines = c ? [`Median ${formatDuration(c.median)}`, `1 in 10 over ${formatDuration(c.p90)}`, `${formatCount(g.completed)} finished`] : ['None finished in this period'];
      return (
        <li key={g.id} className="cmp-row" onMouseMove={(e) => show(e, g.name, lines)}>
          <span className="cmp-name">{g.name}</span>
          {c ? (
            <>
              <span className="cmp-track">
                <span className="cmp-range" style={{ width: width(c.p90) }} />
                <span className="cmp-fill" style={{ width: width(c.median) }} />
              </span>
              <span className="cmp-value">{formatDuration(c.median)}</span>
            </>
          ) : (
            <span className="cmp-none">None finished</span>
          )}
        </li>
      );
    }),
    table: {
      columns: ['Group', 'Finished', 'Median', '1 in 10 over'],
      rows: sorted.map((g) => [g.name, g.completed, g.cycleTimeSeconds ? formatDuration(g.cycleTimeSeconds.median) : 'None finished', g.cycleTimeSeconds ? formatDuration(g.cycleTimeSeconds.p90) : 'None finished']),
    },
  };
}

/** One full bar a group, split by status. The five statuses holding the most time overall keep one colour each. */
function whereChart(groups: LifecycleGroup[], show: Show): Chart {
  const weight = new Map<string, number>();
  for (const g of groups) for (const s of g.timeByStatus) weight.set(s.state.name, (weight.get(s.state.name) ?? 0) + s.share * g.cases);
  const all = [...weight.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([status]) => status);
  // Past five statuses, the rest share one neutral colour as Other statuses: never a generated sixth hue.
  const named = all.length <= SLOTS.length ? all : all.slice(0, SLOTS.length);
  const color = new Map(named.map((status, i) => [status, SLOTS[i]!]));
  const other = all.length > named.length;
  const parts = (g: LifecycleGroup) => {
    const shares = named.map((status) => ({ label: status, color: color.get(status)!, share: g.timeByStatus.find((s) => s.state.name === status)?.share ?? 0, median: g.timeByStatus.find((s) => s.state.name === status)?.medianSeconds ?? null }));
    const rest = g.timeByStatus.filter((s) => !color.has(s.state.name)).reduce((sum, s) => sum + s.share, 0);
    return [...shares, ...(other ? [{ label: 'Other statuses', color: OTHER, share: rest, median: null }] : [])].filter((p) => p.share > 0);
  };
  return {
    key: [...named.map((status) => ({ label: status, color: color.get(status)! })), ...(other ? [{ label: 'Other statuses', color: OTHER }] : [])],
    rows: groups.map((g) => {
      const segments = parts(g);
      const total = segments.reduce((sum, p) => sum + p.share, 0);
      const hover = (e: MouseEvent<HTMLLIElement>) => {
        const track = e.currentTarget.querySelector('.cmp-track')?.getBoundingClientRect();
        if (!track || segments.length === 0) return;
        const at = Math.min(0.9999, Math.max(0, (e.clientX - track.left) / track.width)) * total;
        let sum = 0;
        const part = segments.find((p) => (sum += p.share) > at) ?? segments[segments.length - 1]!;
        show(e, g.name, [`${part.label}: ${formatPercent(part.share)} of open time`, ...(part.median !== null ? [`Median visit ${formatDuration(part.median)}`] : [])]);
      };
      return (
        <li key={g.id} className="cmp-row" onMouseMove={hover}>
          <span className="cmp-name">{g.name}</span>
          {segments.length > 0 ? (
            <span className="cmp-track cmp-stack">
              {segments.map((p) => (
                <span key={p.label} className="cmp-seg" style={{ flexGrow: p.share, background: p.color }} />
              ))}
            </span>
          ) : (
            <span className="cmp-none">Unknown</span>
          )}
        </li>
      );
    }),
    table: {
      columns: ['Group', ...named, ...(other ? ['Other statuses'] : [])],
      rows: groups.map((g) => {
        const segments = parts(g);
        return [g.name, ...[...named, ...(other ? ['Other statuses'] : [])].map((label) => formatPercent(segments.find((p) => p.label === label)?.share ?? 0))];
      }),
    },
  };
}

/** The extra time each group's costliest detour adds, most first, with the detour named under it. */
function detourChart(groups: LifecycleGroup[], show: Show): Chart {
  const rows = groups.map((g) => ({ g, d: g.costliestDetour ?? null, extra: g.costliestDetour ? extraSeconds(g.costliestDetour) : null }));
  const sorted = [...rows].sort((a, b) => (b.extra ?? -1) - (a.extra ?? -1));
  const most = Math.max(1, ...rows.map((r) => r.extra ?? 0));
  return {
    key: [],
    rows: sorted.map(({ g, d, extra }) => {
      const lines = d ? [detourName(d), `${formatPercent(d.share)} of finished take it`, againstUsual(d.timesUsual), ...(extra !== null ? [`+${formatDuration(extra)} on a median work item`] : [])] : ['No detour taken often enough'];
      return (
        <li key={g.id} className="cmp-row" onMouseMove={(e) => show(e, g.name, lines)}>
          <span className="cmp-name">{g.name}</span>
          {d && extra !== null ? (
            <>
              <span className="cmp-track">
                <span className="cmp-fill" style={{ width: `${(extra / most) * 100}%` }} />
              </span>
              <span className="cmp-value">{extra > 0 ? `+${formatDuration(extra)}` : 'No longer'}</span>
            </>
          ) : (
            <span className="cmp-none">{d ? 'Unknown' : 'None common'}</span>
          )}
          {d && <span className="cmp-detail">{`${detourName(d)}, ${formatPercent(d.share)} of finished`}</span>}
        </li>
      );
    }),
    table: {
      columns: ['Group', 'Costliest detour', 'Share of finished', 'Extra time'],
      rows: sorted.map(({ g, d, extra }) => [g.name, d ? detourName(d) : 'None common', d ? formatPercent(d.share) : '', extra !== null ? `+${formatDuration(extra)}` : 'Unknown']),
    },
  };
}
