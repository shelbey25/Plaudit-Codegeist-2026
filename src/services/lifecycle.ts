import type { CaseLifecycle } from '../../shared/schemas/api';
import type { CaseBundle } from '../../shared/schemas/workflow';
import { buildTimeline, completionTime } from './caseTimeline';

/** One case from creation to `until`, step by step. Null if it did not exist yet. */
export function toLifecycle(bundle: CaseBundle, until: number): CaseLifecycle | null {
  const timeline = buildTimeline(bundle, until);
  if (!timeline) return null;
  const finishedAt = completionTime(timeline);
  const end = finishedAt ?? until;
  const last = timeline.visits.length - 1;
  return {
    caseKey: bundle.case.caseKey,
    caseType: bundle.case.caseType?.name ?? null,
    tags: bundle.case.tags ?? [],
    createdAt: new Date(timeline.createdAt).toISOString(),
    completedAt: finishedAt === null ? null : new Date(finishedAt).toISOString(),
    totalSeconds: end >= timeline.createdAt ? (end - timeline.createdAt) / 1000 : null,
    reopened: timeline.transitions.some((t) => t.from.category === 'done' && t.to.category !== 'done'),
    reliable: timeline.visits.every((visit) => visit.durationReliable),
    steps: timeline.visits.map((visit, index) => {
      const ongoing = index === last && visit.state.category !== 'done';
      const exit = ongoing ? until : visit.exitedAt;
      return {
        state: { name: visit.state.name, category: visit.state.category },
        seconds: exit === null || !visit.durationReliable ? null : (exit - visit.enteredAt) / 1000,
        ongoing,
      };
    }),
  };
}
