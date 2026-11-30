import type { ObservationSnapshot, RelationSummary, WorkStructure } from '../../shared/schemas/api';
import type { WorkflowModel } from '../simulation/model';
import type { Relation } from './dependencies';

/**
 * Who does the work and how it connects, from what each import already stored: the roles and relations the
 * simulation uses, and the snapshot's counts. Nothing is read from Jira, and no person or work item is named.
 */
export function workStructure(model: WorkflowModel, snapshot: ObservationSnapshot): WorkStructure {
  const stats = model.dependencies;
  const name = (id: string) => model.states.find((s) => s.id === id)?.name ?? id;
  const people = stats?.people;
  const activity = snapshot.activity;
  return {
    people: model.observed.humanActors,
    // In the model's order, so Group A here is Group A on the simulation form.
    roles: (people?.roles ?? []).map((role) => ({ id: role.id, states: role.stateIds.map(name), people: role.people, share: role.share, shared: role.shared })),
    statuses: people ? people.stateIds.map((id, i) => ({ name: name(id), people: people.handlers[i] ?? 0, moves: people.moves[i] ?? 0 })) : [],
    reassignments: { total: snapshot.totals.assignmentChanges, perWorkItem: snapshot.totals.cases > 0 ? snapshot.totals.assignmentChanges / snapshot.totals.cases : 0 },
    blocked: stats ? summary(stats.blocked) : null,
    children: stats ? summary(stats.children) : null,
    links: activity?.available.links ? { workItems: activity.casesWithLinks, share: activity.cases > 0 ? activity.casesWithLinks / activity.cases : 0, types: activity.links } : null,
    sample: model.sample === true,
  };
}

const summary = (r: Relation): RelationSummary => ({ workItems: r.cases, share: r.share, heldHours: r.heldHours, outside: r.outside });
