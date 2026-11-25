import type { CaseBundle, StateRef, WorkflowEvent } from '../../shared/schemas/workflow';

/** One continuous stay in a state. Times are epoch milliseconds. */
export interface Visit {
  state: StateRef;
  enteredAt: number;
  exitedAt: number | null;
  exitTo: StateRef | null;
  /** False when the history contradicts itself, so the duration cannot be trusted. */
  durationReliable: boolean;
}

export interface StateTransition {
  event: WorkflowEvent;
  at: number;
  from: StateRef;
  to: StateRef;
  /** Null when the time spent in the origin state is not reliably known. */
  elapsedInOriginMs: number | null;
}

export interface Timeline {
  createdAt: number;
  visits: Visit[];
  transitions: StateTransition[];
}

/** Replays a case up to `until`. Later events are ignored, so nothing leaks from the future. */
export function buildTimeline(bundle: CaseBundle, until: number): Timeline | null {
  const created = bundle.events.find((event) => event.eventType === 'case.created');
  if (!created?.newState) return null;
  const createdAt = Date.parse(created.timestamp);
  if (createdAt > until) return null;

  const visits: Visit[] = [openVisit(created.newState, createdAt)];
  const transitions: StateTransition[] = [];

  for (const event of bundle.events) {
    if (event.eventType !== 'state.changed' || !event.newState) continue;
    const at = Date.parse(event.timestamp);
    if (at > until) continue;

    const current = visits[visits.length - 1]!;
    if (event.newState.id === current.state.id) continue;

    const continuous = !event.previousState || event.previousState.id === current.state.id;
    current.exitedAt = at;
    current.exitTo = event.newState;
    current.durationReliable = continuous && at >= current.enteredAt;

    transitions.push({
      event,
      at,
      from: event.previousState ?? current.state,
      to: event.newState,
      elapsedInOriginMs: current.durationReliable ? at - current.enteredAt : null,
    });
    visits.push(openVisit(event.newState, at));
  }
  return { createdAt, visits, transitions };
}

function openVisit(state: StateRef, enteredAt: number): Visit {
  return { state, enteredAt, exitedAt: null, exitTo: null, durationReliable: true };
}

export function stateAt(timeline: Timeline, at: number): StateRef | null {
  if (at < timeline.createdAt) return null;
  let state: StateRef | null = timeline.visits[0]?.state ?? null;
  for (const visit of timeline.visits) {
    if (visit.enteredAt <= at) state = visit.state;
  }
  return state;
}

export function isOpenAt(timeline: Timeline, at: number): boolean {
  const state = stateAt(timeline, at);
  return state !== null && state.category !== 'done';
}

/** When the case last became done, if it is done at the end of the timeline. */
export function completionTime(timeline: Timeline): number | null {
  const last = timeline.visits[timeline.visits.length - 1];
  if (!last || last.state.category !== 'done') return null;
  // Moving between two done states is not a second completion.
  let index = timeline.visits.length - 1;
  while (index > 0 && timeline.visits[index - 1]!.state.category === 'done') index -= 1;
  return timeline.visits[index]!.enteredAt;
}
