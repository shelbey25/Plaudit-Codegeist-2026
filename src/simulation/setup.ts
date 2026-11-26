import { DEFAULT_SCHEDULE, type SimulationSetup } from '../../shared/schemas/simulation';
import { minimumTeam, type WorkflowModel } from './model';
import { RESPECTED_ENOUGH, type Relation } from '../services/dependencies';
import { readinessOf } from './readiness';

/** Defaults offered on the form. Every one is labelled as measured or assumed. */
/**
 * People per role: the shared team divided by each role's share of measured
 * hands-on work, at least one person and at least enough for that work.
 */
export function rolePeople(model: WorkflowModel): Record<string, number> {
  const people = model.dependencies?.people;
  if (!people) return {};
  const load = people.roles.map((role) =>
    people.stateIds.reduce((sum, id, s) => {
      const state = model.states.find((x) => x.id === id);
      const share = people.moves[s]! > 0 ? role.movesByState[s]! / people.moves[s]! : 0;
      return sum + share * (state?.visitsPerDay ?? 0) * (model.defaults.workMinutes[id] ?? 0);
    }, 0),
  );
  const total = load.reduce((sum, l) => sum + l, 0);
  return Object.fromEntries(
    people.roles.map((role, i) => [role.id, Math.max(1, Math.round(model.defaults.peopleAvailable * (total > 0 ? load[i]! / total : role.share)), minimumTeam(load[i]!))]),
  );
}

/**
 * Role sizes changed to a new total in proportion, by largest remainder, so a
 * change to the whole team reaches every role. A role may drop to none, and
 * then anyone may do its statuses.
 */
export function scaleRoles(people: Record<string, number>, total: number): Record<string, number> {
  const ids = Object.keys(people);
  const current = ids.reduce((sum, id) => sum + people[id]!, 0);
  if (ids.length === 0 || current === total) return { ...people };
  const exact = ids.map((id) => (current > 0 ? (people[id]! * total) / current : total / ids.length));
  const result = exact.map(Math.floor);
  let left = total - result.reduce((sum, n) => sum + n, 0);
  const order = exact.map((x, i) => ({ i, rest: x - Math.floor(x) })).sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    result[i]! += 1;
    left -= 1;
  }
  return Object.fromEntries(ids.map((id, i) => [id, result[i]!]));
}

/** Hold cases only where history shows the waiting really happened. */
export function holdsByDefault(r: Relation): boolean {
  return r.lagHours !== null && r.share > 0 && r.respected !== null && r.respected >= RESPECTED_ENOUGH;
}

export function toSetup(model: WorkflowModel): SimulationSetup {
  const candidates = model.states.filter((s) => s.category !== 'done' && s.exitChance > 0);
  // The busiest open activity is the most likely place to try a technology.
  const busiest = [...candidates].sort((a, b) => b.samples - a.samples)[0] ?? null;
  const stats = model.dependencies;
  const roles = stats?.people.roles ?? [];
  const byRole = rolePeople(model);
  const splitRoles = roles.length >= 2;
  const name = (id: string) => model.states.find((s) => s.id === id)?.name ?? 'Unknown';
  return {
    importJobId: model.importJobId,
    window: model.window,
    states: model.states.map((s) => ({
      id: s.id,
      name: s.name,
      category: s.category,
      visitsMeasured: s.samples,
      visitsPerDay: s.visitsPerDay,
      medianSojournSeconds: s.quantiles ? s.quantiles[50]! : null,
      defaultWorkMinutes: model.defaults.workMinutes[s.id] ?? 0,
      workSource: model.defaults.workSourceByState?.[s.id] ?? model.defaults.workSource,
    })),
    defaults: {
      technology: {
        name: 'AI triage agent',
        category: 'ai_classification',
        targetStateId: busiest?.id ?? null,
        mode: 'automate',
        adoptionRate: 0.6,
        successRate: 0.8,
        techMinutes: 1,
        humanTimeSaved: 0.5,
        waitingReduction: 0.5,
        reviewRate: 0.2,
        reviewMinutes: 3,
        recoveryMinutes: 5,
        implementationCost: 15_000,
        monthlyCost: 500,
        costPerCase: 0.1,
      },
      operations: {
        peopleAvailable: splitRoles ? Object.values(byRole).reduce((sum, n) => sum + n, 0) : model.defaults.peopleAvailable,
        workMinutes: model.defaults.workMinutes,
        workloadChange: 0,
        resolutionTargetHours: 24,
        hourlyCost: 45,
        savingsRealization: 0,
        schedule: DEFAULT_SCHEDULE,
        ...(stats
          ? {
              dependencies: { blocked: holdsByDefault(stats.blocked), children: holdsByDefault(stats.children) },
              ...(roles.length > 0 ? { roles: { enabled: splitRoles, people: byRole } } : {}),
            }
          : {}),
      },
      run: { days: 30, replications: 100, seed: 2026 },
      criteria: { medianReduction: 0.2, targetComplianceGain: null, positiveNetBenefit: false, lessWorkNoMoreRework: true },
    },
    sources: { peopleAvailable: 'assumed', workMinutes: model.defaults.workSource, arrivals: 'measured' },
    observed: {
      arrivalsPerDay: model.observed.arrivalsPerDay,
      medianCycleSeconds: model.observed.medianCycleSeconds,
      completionsPerDay: model.observed.completionsPerDay,
      distinctActors: model.observed.humanActors,
    },
    warnings: model.warnings,
    readiness: readinessOf(model),
    ...(stats
      ? {
          dependencies: {
            blocked: { share: stats.blocked.share, cases: stats.blocked.cases, heldHours: stats.blocked.heldHours, respected: stats.blocked.respected ?? null },
            children: { share: stats.children.share, cases: stats.children.cases, heldHours: stats.children.heldHours, respected: stats.children.respected ?? null },
            roles: roles.map((r) => ({ id: r.id, states: r.stateIds.map(name), people: r.people, share: r.share, suggested: byRole[r.id] ?? 1, shared: r.shared })),
          },
        }
      : {}),
    ...(model.sample ? { sample: true } : {}),
  };
}
