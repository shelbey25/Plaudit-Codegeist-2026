import { formatDuration, formatPercent } from '../../shared/format';
import { roleLabels } from '../../shared/roles';
import type { DependencyReport, RelationResult, RoleResult, SimulationConfig, Spread } from '../../shared/schemas/simulation';
import type { ReplicationMetrics } from './engine';
import type { WorkflowModel } from './model';

type SpreadOf = (values: readonly number[]) => Spread;

/**
 * What else the technology touches: the people who share the step it changes,
 * and work that cannot close until other work does. Built from the same runs
 * as every other result, paired run by run.
 */
export function dependencyReport(
  model: WorkflowModel,
  config: SimulationConfig,
  baseline: readonly ReplicationMetrics[],
  technology: readonly ReplicationMetrics[],
  spread: SpreadOf,
): DependencyReport | null {
  const stats = model.dependencies;
  if (!stats) return null;
  // Runs saved before the engine kept these figures cannot be broken down.
  if (!baseline[0]?.stateHandsOnHours) return null;
  const perMonth = 30 / config.run.days;
  const name = (id: string) => model.states.find((s) => s.id === id)?.name ?? 'Unknown';
  const indexOf = new Map(model.states.map((s, i) => [s.id, i]));
  const people = stats.people;
  const targetId = config.technology.targetStateId;
  const t = people.stateIds.indexOf(targetId);
  const roles = people.roles;
  const rolesSimulated = config.operations.roles?.enabled === true && roles.length > 0 && (baseline[0]?.groupBusyHours.length ?? 0) === roles.length;

  // Each status's hands-on hours, split between roles by their share of the moves out of it.
  const roleHours = (r: ReplicationMetrics, role: (typeof roles)[number]) =>
    people.stateIds.reduce((sum, id, s) => {
      const i = indexOf.get(id);
      const share = people.moves[s]! > 0 ? role.movesByState[s]! / people.moves[s]! : 0;
      return i === undefined ? sum : sum + share * (r.stateHandsOnHours[i] ?? 0) * perMonth;
    }, 0);
  const labels = roleLabels(roles);
  const roleResults: RoleResult[] = roles.map((role, g) => {
    const b = baseline.map((r) => roleHours(r, role));
    const tech = technology.map((r) => roleHours(r, role));
    return {
      id: role.id,
      label: labels[role.id]!,
      states: role.stateIds.map(name),
      peopleInHistory: role.people,
      peopleSimulated: rolesSimulated ? (config.operations.roles!.people[role.id] ?? 0) : null,
      shareOfTarget: t >= 0 && people.moves[t]! > 0 ? role.movesByState[t]! / people.moves[t]! : 0,
      handsOnHoursPerMonth: { baseline: spread(b), technology: spread(tech), change: spread(tech.map((v, i) => v - b[i]!)) },
      utilization: rolesSimulated
        ? {
            baseline: spread(baseline.map((r) => r.groupBusyHours[g]! / Math.max(r.groupOpenHours[g]!, 1e-9))),
            technology: spread(technology.map((r) => r.groupBusyHours[g]! / Math.max(r.groupOpenHours[g]!, 1e-9))),
          }
        : null,
    };
  });

  const sharedWith =
    t >= 0
      ? people.stateIds
          .map((id, s) => ({ state: name(id), share: s !== t && people.moves[s]! > 0 ? people.shared[t]![s]! / people.moves[s]! : 0 }))
          .filter((x) => x.share >= 0.1)
          .sort((a, b) => b.share - a.share)
      : [];

  const holds = config.operations.dependencies;
  const relation = (kind: 'blocked' | 'children'): RelationResult => {
    const history = kind === 'blocked' ? stats.blocked : stats.children;
    const simulated = Boolean(kind === 'blocked' ? holds?.blocked : holds?.children) && history.lagHours !== null && history.share > 0;
    const hours = (r: ReplicationMetrics) => (kind === 'blocked' ? r.blockedResolutionHours : r.parentResolutionHours);
    const count = (r: ReplicationMetrics) => (kind === 'blocked' ? r.blockedCases : r.parentCases);
    const pairs = baseline.map((b, i) => ({ b: hours(b), t: hours(technology[i]!) })).filter((p) => Number.isFinite(p.b) && Number.isFinite(p.t));
    return {
      kind,
      share: history.share,
      cases: history.cases,
      outside: history.outside,
      heldHours: history.heldHours,
      respected: history.respected ?? null,
      simulated,
      casesPerMonth: simulated ? spread(baseline.map((r) => count(r) * perMonth)) : null,
      resolutionHours:
        simulated && pairs.length > 0
          ? { baseline: spread(pairs.map((p) => p.b)), technology: spread(pairs.map((p) => p.t)), change: spread(pairs.map((p) => p.t - p.b)) }
          : null,
    };
  };
  const relations = [relation('blocked'), relation('children')].filter((r) => r.cases > 0 || r.outside > 0);
  const held = baseline.some((r) => r.heldHours > 0) || technology.some((r) => r.heldHours > 0);

  return {
    rolesSimulated,
    roles: roleResults,
    sharedWith,
    relations,
    heldHoursPerMonth: held ? { baseline: spread(baseline.map((r) => r.heldHours * perMonth)), technology: spread(technology.map((r) => r.heldHours * perMonth)) } : null,
    findings: findings(name(targetId), roleResults, sharedWith, relations, rolesSimulated),
    notes: [
      'Roles come from who moved work out of each status in history, told apart by anonymous IDs. People are counted, never named.',
      rolesSimulated
        ? 'Each role was simulated as its own group of people, doing only its own statuses. People found in more than one role can do any of them.'
        : 'One shared team was simulated, so time freed in one status could go to any other. The split by role applies history to the simulated hours. Switch roles on to simulate each separately.',
      ...(relations.some((r) => r.simulated)
        ? ['History already includes some time spent waiting on other work, so holding cases adds a little time to the baseline. The check against history shows how much.']
        : []),
    ],
  };
}

/** The sentences a person reads first: what could be interfered with, and by how much. */
function findings(target: string, roles: RoleResult[], sharedWith: DependencyReport['sharedWith'], relations: RelationResult[], rolesSimulated: boolean): string[] {
  const out: string[] = [];
  const clear = (s: Spread) => s.ci95 !== undefined && (s.ci95[0] > 0 || s.ci95[1] < 0);
  const range = (s: Spread, unit: (n: number) => string) => (s.ci95 ? ` (95% confidence interval ${unit(s.ci95[0])} to ${unit(s.ci95[1])})` : '');
  const hours = (n: number) => (Math.abs(n) >= 100 ? `${Math.round(n)}` : `${Math.round(n * 10) / 10}`);

  if (sharedWith.length > 0) {
    out.push(
      `The people who move work out of ${target} also make ${sharedWith
        .slice(0, 3)
        .map((x) => `${formatPercent(x.share)} of the moves out of ${x.state}`)
        .join(', ')}. Time the technology frees or adds at ${target} lands on them.`,
    );
  }
  for (const role of roles) {
    const change = role.handsOnHoursPerMonth.change;
    if (!Number.isFinite(change.mean) || Math.abs(change.mean) < 0.5) continue;
    const who = role.label === 'Shared' ? `People who work across groups (${role.states.join(', ')})` : `${role.label} (${role.states.join(', ')})`;
    const util = role.utilization && Number.isFinite(role.utilization.baseline.mean) ? `, busy ${formatPercent(role.utilization.baseline.mean)} of their time before and ${formatPercent(role.utilization.technology.mean)} after` : '';
    out.push(
      `${who}: about ${hours(Math.abs(change.mean))} ${change.mean < 0 ? 'fewer' : 'more'} hands-on hours a month${range(change, hours)}${util}.${clear(change) ? '' : ' The runs do not show a clear change.'}`,
    );
  }
  for (const r of relations) {
    const what = r.kind === 'blocked' ? 'Work that waits on other work before it can close' : 'Larger items that wait for their parts to close';
    if (!r.simulated || !r.resolutionHours) {
      const why = r.respected !== null && r.respected !== undefined && r.respected < 0.8 ? `, because only ${formatPercent(r.respected)} of them closed after what they waited on` : '';
      out.push(`${what}: ${formatPercent(r.share)} of items in history${r.simulated ? '' : `, not held in this simulation${why}`}.`);
      continue;
    }
    const c = r.resolutionHours.change;
    out.push(
      `${what} (${formatPercent(r.share)} of items): resolves ${formatDuration(Math.abs(c.mean) * 3600)} ${c.mean <= 0 ? 'sooner' : 'later'} on average${range(c, signedDuration)}${clear(c) ? '' : ', not a clear change across runs'}.`,
    );
  }
  if (!rolesSimulated && roles.length > 1 && out.length > 0) out.push('These role figures assume freed time stays with the same people. Simulate roles separately to test that.');
  return out;
}

/** A change in hours, signed: "-3.2 h", "+40 min". */
export function signedDuration(hours: number): string {
  const text = formatDuration(Math.abs(hours) * 3600);
  return text === formatDuration(0) ? text : `${hours < 0 ? '-' : '+'}${text}`;
}

