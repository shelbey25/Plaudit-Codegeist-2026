import type { GroupKind, WeeklyBreakdown, WeeklyFlow } from '../../shared/schemas/api';
import type { StoredGroup } from './groups';

/** Five lines plus everything else stay readable on one chart, and within the palette's colour-blind-safe slots. */
export const MAX_BREAKDOWN_SERIES = 5;

/** Kinds where a work item has at most one group, so the groups and the rest add up to the total. */
const ONE_PER_ITEM: ReadonlySet<GroupKind> = new Set(['type', 'request_type']);

/**
 * Weekly created, completed, and open counts for the largest groups of one kind, from what each import
 * already stored per group. Aggregates only, like the snapshot, so no work item is named.
 */
export function weeklyBreakdown(kind: GroupKind, ids: readonly string[], records: ReadonlyMap<string, StoredGroup>, total: readonly WeeklyFlow[], omitted: number): WeeklyBreakdown {
  const series = ids.flatMap((id) => {
    const record = records.get(id);
    return record?.summary && record.snapshot ? [{ id, name: record.summary.name, cases: record.summary.cases, weekly: record.snapshot.weekly }] : [];
  });
  return { kind, series, rest: ONE_PER_ITEM.has(kind) ? remainder(total, series.map((s) => s.weekly)) : null, omitted };
}

/** The total less every series, week by week; null when nothing is left in any week. */
function remainder(total: readonly WeeklyFlow[], parts: readonly (readonly WeeklyFlow[])[]): WeeklyFlow[] | null {
  const byWeek = parts.map((weekly) => new Map(weekly.map((w) => [w.weekStart, w])));
  const less = (week: WeeklyFlow, field: 'arrivals' | 'completions' | 'openAtEnd') =>
    Math.max(0, byWeek.reduce((left, weeks) => left - (weeks.get(week.weekStart)?.[field] ?? 0), week[field]));
  const rest = total.map((week) => ({ ...week, arrivals: less(week, 'arrivals'), completions: less(week, 'completions'), openAtEnd: less(week, 'openAtEnd') }));
  return rest.some((w) => w.arrivals + w.completions + w.openAtEnd > 0) ? rest : null;
}
