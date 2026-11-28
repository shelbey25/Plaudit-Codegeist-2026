import type { DistributionSummary, ObservationSnapshot, StateObservation, WeeklyFlow } from '../../../../shared/schemas/api';
import { formatCount, formatDuration, formatPercent } from './format';

/**
 * Plain-language findings for the top of the Overview. Each one restates
 * figures shown in full further down, so nothing here is new arithmetic beyond
 * shares and averages of the snapshot's own counts.
 */

export type Tone = 'neutral' | 'warning';

export interface Finding {
  key: 'time' | 'backlog' | 'rework' | 'data';
  label: string;
  text: string;
  tone: Tone;
}

export interface TimeShare {
  state: StateObservation['state'];
  /** Share of all measured time in open statuses: visits times their mean. */
  share: number;
  elapsed: DistributionSummary;
}

/** Open statuses by their share of all measured open time, largest first. The same measure the agent uses. */
export function timeShares(states: readonly StateObservation[]): TimeShare[] {
  const measured = states.flatMap((s) => (s.elapsedSeconds && s.state.category !== 'done' ? [{ state: s.state, elapsed: s.elapsedSeconds, total: s.elapsedSeconds.n * s.elapsedSeconds.mean }] : []));
  const all = measured.reduce((sum, s) => sum + s.total, 0);
  return measured
    .map((s) => ({ state: s.state, elapsed: s.elapsed, share: all > 0 ? s.total / all : 0 }))
    .sort((a, b) => b.share - a.share || a.state.name.localeCompare(b.state.name));
}

/** Average created and completed per full week. Partial weeks would understate both. */
export function weeklyRates(weekly: readonly WeeklyFlow[]): { created: number; completed: number; weeks: number } | null {
  const whole = weekly.filter((w) => !w.partial);
  if (whole.length === 0) return null;
  return {
    created: whole.reduce((sum, w) => sum + w.arrivals, 0) / whole.length,
    completed: whole.reduce((sum, w) => sum + w.completions, 0) / whole.length,
    weeks: whole.length,
  };
}

export interface FlowTrend {
  /** Full weeks averaged at each end. */
  weeks: number;
  created: { first: number; last: number };
  finished: { first: number; last: number };
}

/** Created and finished a week, over the first and the last few full weeks, so a rise or fall shows. */
export function flowTrend(weekly: readonly WeeklyFlow[]): FlowTrend | null {
  const whole = weekly.filter((w) => !w.partial);
  const weeks = Math.min(4, Math.floor(whole.length / 2));
  if (weeks < 1) return null;
  const average = (part: readonly WeeklyFlow[], key: 'arrivals' | 'completions') => part.reduce((sum, w) => sum + w[key], 0) / part.length;
  const first = whole.slice(0, weeks);
  const last = whole.slice(-weeks);
  return {
    weeks,
    created: { first: average(first, 'arrivals'), last: average(last, 'arrivals') },
    finished: { first: average(first, 'completions'), last: average(last, 'completions') },
  };
}

/**
 * Whether two breakdowns split the work the same way, judged by their counts:
 * request types that map one to one onto work types add nothing to show twice.
 */
export function sameSplit(a: readonly { count: number }[], b: readonly { count: number }[]): boolean {
  if (a.length === 0 || a.length !== b.length) return false;
  const counts = (list: readonly { count: number }[]) => list.map((item) => item.count).sort((x, y) => x - y);
  const [x, y] = [counts(a), counts(b)];
  return x.every((count, i) => count === y[i]);
}

/** Whether request types or components split the work exactly as work types do, so offering both repeats the same groups. */
export function repeatsWorkTypes(index: { groups: readonly { kind: string; cases: number }[] }, kind: string): boolean {
  if (kind !== 'request_type' && kind !== 'component') return false;
  const of = (k: string) => index.groups.filter((g) => g.kind === k).map((g) => ({ count: g.cases }));
  return sameSplit(of(kind), of('type'));
}

export interface BacklogTrend {
  direction: 'growing' | 'shrinking' | 'steady';
  from: number;
  to: number;
  weeks: number;
}

/** Open at the end of the last full week against up to four full weeks before. */
export function backlogTrend(weekly: readonly WeeklyFlow[]): BacklogTrend | null {
  const whole = weekly.filter((w) => !w.partial);
  if (whole.length < 2) return null;
  const last = whole[whole.length - 1]!;
  const weeks = Math.min(4, whole.length - 1);
  const earlier = whole[whole.length - 1 - weeks]!;
  const change = last.openAtEnd - earlier.openAtEnd;
  // Small moves are noise: at least 3 issues and a tenth of the earlier backlog.
  const meaningful = Math.abs(change) >= Math.max(3, earlier.openAtEnd * 0.1);
  return { direction: !meaningful ? 'steady' : change > 0 ? 'growing' : 'shrinking', from: earlier.openAtEnd, to: last.openAtEnd, weeks };
}

const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four'];
const weeksText = (n: number) => (n === 1 ? 'a week earlier' : `${NUMBER_WORDS[n] ?? formatCount(n)} weeks earlier`);

/** A duration for a sentence: "22.2 hours" rather than the "22.2 h" used in tables and tiles. */
export function spokenDuration(seconds: number): string {
  const short = formatDuration(seconds);
  const [value, unit] = short.split(' ') as [string, string];
  const word = ({ s: 'second', min: 'minute', h: 'hour', d: 'day' } as Record<string, string>)[unit] ?? unit;
  return `${value} ${word}${value === '1' ? '' : 's'}`;
}

/** One sentence on how long work takes. */
export function headline(snapshot: ObservationSnapshot): string {
  const c = snapshot.cycleTimeSeconds;
  if (!c) return 'No issue was finished in this period, so how long work takes is still unknown.';
  return `Half of the issues finished in this period took ${spokenDuration(c.median)} or less from creation to done. One in ten took longer than ${spokenDuration(c.p90)}.`;
}

export function findings(snapshot: ObservationSnapshot): Finding[] {
  const out: Finding[] = [];

  const shares = timeShares(snapshot.states);
  const top = shares[0];
  const slowest = [...shares].sort((a, b) => b.elapsed.median - a.elapsed.median)[0];
  out.push({
    key: 'time',
    label: 'Where time goes',
    tone: 'neutral',
    text: !top
      ? 'No issue left an open status in this period, so where time goes is unknown.'
      : `${top.state.name} holds the most open time, ${formatPercent(top.share)} of it${shares[1] ? `, then ${shares[1].state.name} with ${formatPercent(shares[1].share)}` : ''}.${
          slowest && slowest.state.id !== top.state.id ? ` The longest single wait is ${slowest.state.name}, a median of ${spokenDuration(slowest.elapsed.median)} a visit.` : ` A visit there lasts a median of ${spokenDuration(top.elapsed.median)}.`
        }`,
  });

  const trend = backlogTrend(snapshot.weekly);
  out.push({
    key: 'backlog',
    label: 'Backlog',
    tone: trend?.direction === 'growing' ? 'warning' : 'neutral',
    text: !trend
      ? `${formatCount(snapshot.totals.openAtWindowEnd)} open at the end of the period. Fewer than two full weeks were observed, so there is no trend yet.`
      : trend.direction === 'steady'
        ? `Steady: ${formatCount(trend.to)} open at the end of the last full week, against ${formatCount(trend.from)} ${weeksText(trend.weeks)}.`
        : `${trend.direction === 'growing' ? 'Growing' : 'Shrinking'}: ${formatCount(trend.to)} open at the end of the last full week, ${trend.direction === 'growing' ? 'up' : 'down'} from ${formatCount(trend.from)} ${weeksText(trend.weeks)}.`,
  });

  const { casesReopened: reopened, casesCompleted: completed } = snapshot.totals;
  out.push({
    key: 'rework',
    label: 'Rework',
    tone: 'neutral',
    text:
      reopened === 0
        ? 'No issue was reopened after being done.'
        : `${formatCount(reopened)} ${reopened === 1 ? 'issue was' : 'issues were'} reopened after being done${completed > 0 ? `, ${formatPercent(reopened / completed)} of the ${formatCount(completed)} finished` : ''}.`,
  });

  const serious = snapshot.quality.warnings.filter((w) => w.severity !== 'info').length;
  const notes = snapshot.quality.warnings.length - serious;
  out.push({
    key: 'data',
    label: 'Data',
    tone: serious > 0 ? 'warning' : 'neutral',
    text:
      serious > 0
        ? `${formatCount(serious)} ${serious === 1 ? 'problem limits' : 'problems limit'} what this history can show. See About this data below.`
        : notes > 0
          ? `No problems found. ${formatCount(notes)} ${notes === 1 ? 'note' : 'notes'} in About this data below.`
          : 'No problems found.',
  });
  return out;
}

/** Whether data problems are serious enough to show the details without being asked. */
export function hasSeriousWarnings(snapshot: ObservationSnapshot): boolean {
  return snapshot.quality.warnings.some((w) => w.severity !== 'info');
}
