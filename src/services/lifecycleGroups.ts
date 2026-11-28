import type { GroupKind, LifecycleGroup, LifecycleGroups } from '../../shared/schemas/api';
import type { StoredGroup } from './groups';

/** Enough to compare at a glance; the tag filter still reaches every group. */
export const MAX_LIFECYCLE_GROUPS = 20;

/**
 * How tasks in each tag, work type, request type, or component typically
 * move: how many, how long they take, where their time goes, and their usual
 * route. Built from what each import already stored per group.
 */
export function lifecycleGroups(kind: GroupKind, ids: readonly string[], records: ReadonlyMap<string, StoredGroup>, all: StoredGroup | undefined, omitted: number): LifecycleGroups {
  const groups: LifecycleGroup[] = [];
  const grouped = new Set<string>();
  for (const id of ids) {
    const record = records.get(id);
    if (!record?.summary || !record.snapshot) continue;
    for (const caseId of record.caseIds) grouped.add(caseId);
    const s = record.snapshot;
    const open = s.states.flatMap((st) => (st.elapsedSeconds && st.state.category !== 'done' ? [{ st, total: st.elapsedSeconds.n * st.elapsedSeconds.mean }] : []));
    const allOpen = open.reduce((sum, x) => sum + x.total, 0);
    const top = record.paths.variants[0];
    groups.push({
      id,
      name: record.summary.name,
      cases: s.totals.cases,
      completed: s.totals.casesCompleted,
      cycleTimeSeconds: s.cycleTimeSeconds,
      reopened: s.totals.casesReopened,
      timeByStatus: open
        .map(({ st, total }) => ({ state: { name: st.state.name, category: st.state.category }, share: allOpen > 0 ? total / allOpen : 0, medianSeconds: st.elapsedSeconds!.median }))
        .sort((a, b) => b.share - a.share || a.state.name.localeCompare(b.state.name)),
      commonPath: top ? { path: top.path, share: top.share, cases: top.cases } : null,
      distinctPaths: record.paths.distinctPaths,
      ...(record.paths.detours ? { costliestDetour: record.paths.detours[0] ?? null } : {}),
    });
  }
  const total = all?.caseIds.length ?? 0;
  return {
    kind,
    groups,
    omitted,
    ungrouped: all ? all.caseIds.filter((id) => !grouped.has(id)).length : 0,
    total,
    paths: all?.paths ?? null,
  };
}
