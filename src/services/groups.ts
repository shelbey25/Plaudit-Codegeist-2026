import { createHash } from 'node:crypto';
import type { Detour, GroupIndex, GroupKind, GroupSummary, ObservationSnapshot, PathSummary } from '../../shared/schemas/api';
import { completionTime } from './caseTimeline';
import type { ImportJob } from './importJob';
import { summarizeObserved, type ObservedCase } from './observations';
import { summarize } from './statistics';

/**
 * Results for each tag, work type, component, and request type, calculated once per import. Filtering on
 * demand would mean rereading every case each time someone picks a tag.
 */
export interface StoredGroup {
  /** Null for the group of all cases. */
  summary: GroupSummary | null;
  /** Null for all cases, whose snapshot is stored separately. */
  snapshot: ObservationSnapshot | null;
  paths: PathSummary;
  /** Newest first. */
  caseIds: string[];
}

export const ALL_CASES = 'all';
export const MAX_TAGS = 100;
export const MAX_TYPES = 20;
export const MAX_COMPONENTS = 20;
export const MAX_REQUEST_TYPES = 20;
const MAX_VARIANTS = 8;
/** Fewer tasks than this make a median too unsteady to compare. */
export const MIN_DETOUR_CASES = 5;

export function buildGroups(
  observed: readonly ObservedCase[],
  job: ImportJob,
  generatedAt: string,
): { index: GroupIndex; records: Map<string, StoredGroup> } {
  const tags = collect(observed, (c) => c.bundle.case.tags ?? []);
  const types = collect(observed, (c) => (c.bundle.case.caseType ? [c.bundle.case.caseType.name] : []));
  const components = collect(observed, (c) => c.bundle.case.components ?? []);
  const requestTypes = collect(observed, (c) => (c.bundle.case.requestType ? [c.bundle.case.requestType] : []));
  const kept = [
    ...rank('tag', tags, MAX_TAGS),
    ...rank('type', types, MAX_TYPES),
    ...rank('component', components, MAX_COMPONENTS),
    ...rank('request_type', requestTypes, MAX_REQUEST_TYPES),
  ];

  const records = new Map<string, StoredGroup>();
  records.set(ALL_CASES, { summary: null, snapshot: null, paths: summarizePaths(observed, job), caseIds: newestFirst(observed) });
  for (const { summary, members } of kept) {
    records.set(summary.id, {
      summary,
      snapshot: summarizeObserved(members, job, generatedAt),
      paths: summarizePaths(members, job),
      caseIds: newestFirst(members),
    });
  }
  return {
    index: { importJobId: job.id, groups: kept.map((group) => group.summary), omitted: tags.size + types.size + components.size + requestTypes.size - kept.length },
    records,
  };
}

/** Stable and safe in a storage key, whatever characters the name contains. */
export function groupIdOf(kind: GroupKind, name: string): string {
  return createHash('sha256').update(`${kind}:${name}`).digest('hex').slice(0, 16);
}

function collect(observed: readonly ObservedCase[], namesOf: (c: ObservedCase) => readonly string[]): Map<string, ObservedCase[]> {
  const groups = new Map<string, ObservedCase[]>();
  for (const item of observed) {
    for (const name of new Set(namesOf(item))) {
      const members = groups.get(name);
      if (members) members.push(item);
      else groups.set(name, [item]);
    }
  }
  return groups;
}

function rank(kind: GroupKind, groups: Map<string, ObservedCase[]>, limit: number) {
  return [...groups]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([name, members]) => ({ summary: { id: groupIdOf(kind, name), kind, name, cases: members.length }, members }));
}

function newestFirst(observed: readonly ObservedCase[]): string[] {
  return [...observed]
    .sort((a, b) => b.timeline.createdAt - a.timeline.createdAt || (a.bundle.case.caseId < b.bundle.case.caseId ? 1 : -1))
    .map((item) => item.bundle.case.caseId);
}

/** The routes completed cases took. Open cases are left out because their route is unfinished. */
export function summarizePaths(observed: readonly ObservedCase[], job: ImportJob): PathSummary {
  const from = Date.parse(job.window.from);
  const to = Date.parse(job.window.to);
  const paths = new Map<string, { path: ObservedCase['timeline']['visits']; seconds: number[]; cases: number }>();
  const finished: { visits: ObservedCase['timeline']['visits']; seconds: number | null }[] = [];
  for (const { timeline } of observed) {
    const finishedAt = completionTime(timeline);
    if (finishedAt === null || finishedAt < from || finishedAt > to) continue;
    const seconds = finishedAt >= timeline.createdAt ? (finishedAt - timeline.createdAt) / 1000 : null;
    finished.push({ visits: timeline.visits, seconds });
    const key = timeline.visits.map((visit) => visit.state.id).join('>');
    const entry = paths.get(key) ?? { path: timeline.visits, seconds: [], cases: 0 };
    entry.cases += 1;
    if (seconds !== null) entry.seconds.push(seconds);
    paths.set(key, entry);
  }
  const completedCases = finished.length;
  const ranked = [...paths.entries()].sort((a, b) => b[1].cases - a[1].cases || (a[0] < b[0] ? -1 : 1));
  const usual = ranked[0]?.[1];
  return {
    completedCases,
    distinctPaths: paths.size,
    variants: ranked.slice(0, MAX_VARIANTS).map(([, { path, seconds, cases }]) => ({
      path: path.map(({ state }) => ({ name: state.name, category: state.category })),
      cases,
      share: cases / completedCases,
      cycleTimeSeconds: summarize(seconds),
    })),
    ...(usual ? findDetours(finished, usual.path, summarize(usual.seconds)?.median ?? null) : { detours: [], rareDetours: 0 }),
  };
}

/**
 * How finished tasks' routes differed from the usual route, and how long the
 * tasks that took each detour took. Costliest first: by tasks times the extra
 * median time, so a common small delay can outrank a rare long one.
 */
function findDetours(
  finished: readonly { visits: ObservedCase['timeline']['visits']; seconds: number | null }[],
  usualRoute: ObservedCase['timeline']['visits'],
  usualMedian: number | null,
): { detours: Detour[]; rareDetours: number } {
  const onRoute = new Map<string, number>();
  for (const { state } of usualRoute) onRoute.set(state.id, (onRoute.get(state.id) ?? 0) + 1);
  const found = new Map<string, { kind: Detour['kind']; state: ObservedCase['timeline']['visits'][number]['state']; seconds: number[]; cases: number }>();
  for (const { visits, seconds } of finished) {
    const taken = new Map<string, { kind: Detour['kind']; state: (typeof visits)[number]['state'] }>();
    visits.forEach(({ state }, index) => {
      if (!onRoute.has(state.id)) taken.set(`extra:${state.id}`, { kind: 'extra', state });
      // A second visit counts only when nothing off the route came between: returning from a detour is not another one.
      // Work reopened after done counts once, as done again, not also as the step it reopened into.
      const before = visits.slice(0, index).map((visit) => visit.state.id).lastIndexOf(state.id);
      const between = visits.slice(before + 1, index);
      const reopenedInto = state.category !== 'done' && between.some((visit) => visit.state.category === 'done');
      if (before >= 0 && (onRoute.get(state.id) ?? 0) < 2 && !reopenedInto && between.every((visit) => onRoute.has(visit.state.id))) {
        taken.set(`again:${state.id}`, { kind: 'again', state });
      }
    });
    for (const [key, { kind, state }] of taken) {
      const entry = found.get(key) ?? { kind, state, seconds: [], cases: 0 };
      entry.cases += 1;
      if (seconds !== null) entry.seconds.push(seconds);
      found.set(key, entry);
    }
  }
  const total = finished.length;
  const all = [...found.values()].map(({ kind, state, seconds, cases }) => {
    const cycleTimeSeconds = summarize(seconds);
    const median = cycleTimeSeconds?.median ?? null;
    return {
      detour: {
        kind,
        state: { name: state.name, category: state.category },
        cases,
        share: cases / total,
        cycleTimeSeconds,
        timesUsual: median !== null && usualMedian !== null && usualMedian > 0 ? median / usualMedian : null,
      } satisfies Detour,
      cost: cases * Math.max(0, (median ?? 0) - (usualMedian ?? 0)),
    };
  });
  const shown = all.filter(({ detour }) => detour.cases >= MIN_DETOUR_CASES);
  return {
    detours: shown.sort((a, b) => b.cost - a.cost || b.detour.cases - a.detour.cases || a.detour.state.name.localeCompare(b.detour.state.name)).map(({ detour }) => detour),
    rareDetours: all.length - shown.length,
  };
}
