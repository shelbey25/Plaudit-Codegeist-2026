import { createHash } from 'node:crypto';
import type { GroupIndex, GroupKind, GroupSummary, ObservationSnapshot, PathSummary } from '../../shared/schemas/api';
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
  let completedCases = 0;
  for (const { timeline } of observed) {
    const finishedAt = completionTime(timeline);
    if (finishedAt === null || finishedAt < from || finishedAt > to) continue;
    completedCases += 1;
    const key = timeline.visits.map((visit) => visit.state.id).join('>');
    const entry = paths.get(key) ?? { path: timeline.visits, seconds: [], cases: 0 };
    entry.cases += 1;
    if (finishedAt >= timeline.createdAt) entry.seconds.push((finishedAt - timeline.createdAt) / 1000);
    paths.set(key, entry);
  }
  return {
    completedCases,
    distinctPaths: paths.size,
    variants: [...paths.entries()]
      .sort((a, b) => b[1].cases - a[1].cases || (a[0] < b[0] ? -1 : 1))
      .slice(0, MAX_VARIANTS)
      .map(([, { path, seconds, cases }]) => ({
        path: path.map(({ state }) => ({ name: state.name, category: state.category })),
        cases,
        share: cases / completedCases,
        cycleTimeSeconds: summarize(seconds),
      })),
  };
}
