import type { RecentTransition } from '../../shared/schemas/api';
import type { CaseBundle } from '../../shared/schemas/workflow';

/** A transition plus the case ID needed to check the viewer's access to it. */
export interface RecentCandidate extends RecentTransition {
  caseId: string;
}

/**
 * More than are ever shown, so that hiding issues a viewer cannot see still
 * leaves a full list. Stored with each import: scanning every case on demand
 * would use much of the per-minute storage read limit on a large project.
 */
export const RECENT_CANDIDATES = 400;

export function latestTransitions(bundles: readonly CaseBundle[], limit = RECENT_CANDIDATES): RecentCandidate[] {
  return bundles
    .flatMap(({ case: c, events }) =>
      events
        .filter((event) => event.eventType === 'state.changed')
        .map((event) => ({
          caseId: c.caseId,
          eventId: event.id,
          caseKey: c.caseKey,
          from: event.previousState && { name: event.previousState.name, category: event.previousState.category },
          to: event.newState && { name: event.newState.name, category: event.newState.category },
          timestamp: event.timestamp,
          actorType: event.actorType,
        })),
    )
    .sort((a, b) => (a.timestamp !== b.timestamp ? (a.timestamp < b.timestamp ? 1 : -1) : a.eventId < b.eventId ? 1 : -1))
    .slice(0, limit);
}
