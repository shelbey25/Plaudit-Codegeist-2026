import type { ImportJob } from './importJob';
import type { ObservedCase } from './observations';
import { completionTime } from './caseTimeline';
import { quantile } from './statistics';

/**
 * How work depends on other work, and which people share which steps, as
 * history shows. Counts and shares only: no case is named and no person is
 * identified, though people are told apart by their anonymous IDs while counting.
 */
export interface DependencyStats {
  /** Cases waiting on another case: "is blocked by", "depends on". */
  blocked: Relation;
  /** Cases that are part of a larger case, which closes after them. */
  children: Relation;
  /** Who moves work out of each open status, and the roles that form. */
  people: PeopleStats;
}

export interface Relation {
  /** Cases created in the period with this relation to another imported case. */
  cases: number;
  /** Of cases created in the period. */
  share: number;
  /** Distinct cases at the other end. */
  others: number;
  /** Relations to cases Plaudit did not import, so they cannot be followed. */
  outside: number;
  /** Hours from the earlier case's creation to the later one's, as 11 quantiles. Null when none. */
  lagHours: number[] | null;
  /**
   * For blocked cases, hours from their creation until their blocker was done.
   * For children, hours from the parent's creation until its last child was done. Median, null when unknown.
   */
  heldHours: number | null;
  /**
   * Of relations where both ends closed, the share where the waiting case closed
   * last, as a hold would require. Low values mean the link does not really hold work up.
   */
  respected: number | null;
}

/** Holds are simulated by default only where history shows them being respected this often. */
export const RESPECTED_ENOUGH = 0.8;

export interface PeopleStats {
  /** Open statuses, in model order of first appearance. */
  stateIds: string[];
  /** Distinct people who moved work out of each status. */
  handlers: number[];
  /** Moves out of each status by people. */
  moves: number[];
  /** shared[a][b]: moves out of status b by people who also moved work out of status a. */
  shared: number[][];
  roles: Role[];
}

export interface Role {
  id: string;
  /** The statuses these people handle, by ID. */
  stateIds: string[];
  /** Distinct people with this pattern of work. */
  people: number;
  /** Their moves out of open statuses. */
  moves: number;
  /** Their share of all moves out of open statuses. */
  share: number;
  /** Their moves out of each status, aligned with PeopleStats.stateIds. */
  movesByState: number[];
  /** People who handle statuses in more than one role. They can do all of those statuses. */
  shared: boolean;
}

/** Someone handles a status when they make at least this share of the moves out of it. */
const HANDLER_SHARE = 0.05;
/** Statuses whose handlers overlap at least this much, by Jaccard index, are one role. */
const SAME_ROLE = 0.5;
const MAX_ROLES = 5;

const BLOCKED_BY = /\bblocked by\b|\bdepends on\b|\brequires\b|\bis waiting (for|on)\b/i;
const BLOCKS = /^blocks\b|\bdepended on by\b|\bis required (by|for)\b|\bis (a )?(dependency|prerequisite)\b/i;

/** Which side of a link label waits. */
export function linkDirection(label: string): 'waits' | 'holds_up' | null {
  if (BLOCKED_BY.test(label)) return 'waits';
  if (BLOCKS.test(label)) return 'holds_up';
  return null;
}

export function buildDependencyStats(observed: readonly ObservedCase[], job: ImportJob): DependencyStats {
  const from = Date.parse(job.window.from);
  const to = Date.parse(job.window.to);
  const inWindow = (at: number) => at >= from && at <= to;
  const byId = new Map(observed.map((o) => [o.bundle.case.caseId, o]));
  const created = (o: ObservedCase) => o.timeline.createdAt;
  const done = (o: ObservedCase) => completionTime(o.timeline);
  const cohort = observed.filter((o) => inWindow(created(o))).length;

  // Blocked: each pair once, whichever side recorded it.
  const pairs = new Map<string, { waiting: string; holding: string }>();
  const outsideBlocked = new Set<string>();
  for (const o of observed) {
    for (const link of o.bundle.case.links ?? []) {
      const direction = linkDirection(link.label);
      if (!direction || !link.targetCaseId || link.targetCaseId === o.bundle.case.caseId) continue;
      const pair = direction === 'waits' ? { waiting: o.bundle.case.caseId, holding: link.targetCaseId } : { waiting: link.targetCaseId, holding: o.bundle.case.caseId };
      if (!byId.has(pair.waiting) || !byId.has(pair.holding)) {
        if (byId.has(pair.waiting)) outsideBlocked.add(pair.waiting);
        continue;
      }
      pairs.set(`${pair.waiting}|${pair.holding}`, pair);
    }
  }
  const blocked = relation(
    [...pairs.values()].map(({ waiting, holding }) => ({ later: byId.get(waiting)!, earlier: byId.get(holding)!, waiting: byId.get(waiting)!, holding: [byId.get(holding)!] })),
    'later',
    outsideBlocked.size,
  );

  // Children: the parent closes after them.
  const childPairs: { child: ObservedCase; parent: ObservedCase }[] = [];
  let outsideChildren = 0;
  for (const o of observed) {
    const parentId = o.bundle.case.parentCaseId;
    if (!parentId || parentId === o.bundle.case.caseId) continue;
    const parent = byId.get(parentId);
    if (parent) childPairs.push({ child: o, parent });
    else if (inWindow(created(o))) outsideChildren += 1;
  }
  const childrenOf = new Map<string, ObservedCase[]>();
  for (const { child, parent } of childPairs) childrenOf.set(parent.bundle.case.caseId, [...(childrenOf.get(parent.bundle.case.caseId) ?? []), child]);
  const children = relation(
    childPairs.map(({ child, parent }) => ({ later: child, earlier: parent, waiting: parent, holding: childrenOf.get(parent.bundle.case.caseId)! })),
    'later',
    outsideChildren,
  );

  function relation(items: { later: ObservedCase; earlier: ObservedCase; waiting: ObservedCase; holding: ObservedCase[] }[], counted: 'later', outside: number): Relation {
    const inCohort = items.filter((item) => inWindow(created(item[counted])));
    const cases = new Set(inCohort.map((item) => item[counted].bundle.case.caseId));
    const others = new Set(inCohort.map((item) => item.earlier.bundle.case.caseId));
    const lags = inCohort.map((item) => Math.max(0, created(item.later) - created(item.earlier)) / 3_600_000).sort((a, b) => a - b);
    const held: number[] = [];
    const seen = new Set<string>();
    let closedBoth = 0;
    let closedLast = 0;
    for (const item of inCohort) {
      const key = item.waiting.bundle.case.caseId;
      if (seen.has(key)) continue;
      seen.add(key);
      const finishes = item.holding.map(done);
      if (finishes.some((f) => f === null)) continue;
      const last = Math.max(...(finishes as number[]));
      held.push(Math.max(0, last - created(item.waiting)) / 3_600_000);
      const waitingDone = done(item.waiting);
      if (waitingDone !== null) {
        closedBoth += 1;
        if (waitingDone >= last) closedLast += 1;
      }
    }
    held.sort((a, b) => a - b);
    return {
      cases: cases.size,
      share: cohort > 0 ? cases.size / cohort : 0,
      others: others.size,
      outside,
      lagHours: lags.length > 0 ? Array.from({ length: 11 }, (_, i) => quantile(lags, i / 10)) : null,
      heldHours: held.length > 0 ? quantile(held, 0.5) : null,
      respected: closedBoth > 0 ? closedLast / closedBoth : null,
    };
  }

  return { blocked, children, people: peopleStats(observed, inWindow) };
}

function peopleStats(observed: readonly ObservedCase[], inWindow: (at: number) => boolean): PeopleStats {
  const stateIds: string[] = [];
  const index = new Map<string, number>();
  const byPerson = new Map<string, number[]>();
  for (const { timeline } of observed) {
    for (const t of timeline.transitions) {
      if (!inWindow(t.at) || t.from.category === 'done' || t.event.actorType !== 'human' || !t.event.actorId) continue;
      let i = index.get(t.from.id);
      if (i === undefined) {
        i = stateIds.length;
        index.set(t.from.id, i);
        stateIds.push(t.from.id);
      }
      const counts = byPerson.get(t.event.actorId) ?? [];
      counts[i] = (counts[i] ?? 0) + 1;
      byPerson.set(t.event.actorId, counts);
    }
  }
  const n = stateIds.length;
  const people = [...byPerson.values()].map((counts) => Array.from({ length: n }, (_, i) => counts[i] ?? 0));
  const handlers = Array.from({ length: n }, (_, s) => people.filter((p) => p[s]! > 0).length);
  const moves = Array.from({ length: n }, (_, s) => people.reduce((sum, p) => sum + p[s]!, 0));
  const sharedMatrix = Array.from({ length: n }, (_, a) => Array.from({ length: n }, (_, b) => people.filter((p) => p[a]! > 0).reduce((sum, p) => sum + p[b]!, 0)));

  // Statuses handled by mostly the same people form a role. People who handle
  // statuses in more than one role are shared between them.
  const handlerSets = Array.from({ length: n }, (_, s) => new Set(people.flatMap((p, k) => (moves[s]! > 0 && p[s]! / moves[s]! >= HANDLER_SHARE ? [k] : []))));
  const jaccard = (a: Set<number>, b: Set<number>) => {
    const union = new Set([...a, ...b]).size;
    return union === 0 ? 0 : [...a].filter((x) => b.has(x)).length / union;
  };
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  for (let a = 0; a < n; a += 1) for (let b = a + 1; b < n; b += 1) if (jaccard(handlerSets[a]!, handlerSets[b]!) >= SAME_ROLE) parent[find(b)] = find(a);
  let clusters = [...new Set(Array.from({ length: n }, (_, i) => find(i)))].map((root) => Array.from({ length: n }, (_, i) => i).filter((i) => find(i) === root));
  const clusterMoves = (c: number[]) => c.reduce((sum, i) => sum + moves[i]!, 0);
  // Too many small roles cannot be staffed: fold the smallest into the one sharing most people.
  while (clusters.length > MAX_ROLES) {
    clusters.sort((a, b) => clusterMoves(b) - clusterMoves(a));
    const smallest = clusters.pop()!;
    const people = (c: number[]) => new Set(c.flatMap((i) => [...handlerSets[i]!]));
    const into = clusters.reduce((best, c) => (jaccard(people(c), people(smallest)) > jaccard(people(best), people(smallest)) ? c : best), clusters[0]!);
    into.push(...smallest);
  }

  // Each person belongs to the roles whose statuses they handle, or else to the one with most of their moves.
  const exclusive = clusters.map(() => ({ people: 0, byState: Array.from({ length: n }, () => 0) }));
  const shared = { people: 0, byState: Array.from({ length: n }, () => 0), states: new Set<number>() };
  people.forEach((p, k) => {
    let member = clusters.flatMap((c, ci) => (c.some((s) => handlerSets[s]!.has(k)) ? [ci] : []));
    if (member.length === 0) {
      const own = clusters.map((c) => c.reduce((sum, st) => sum + p[st]!, 0));
      member = [own.indexOf(Math.max(...own))];
    }
    const group = member.length === 1 ? exclusive[member[0]!]! : shared;
    group.people += 1;
    p.forEach((m, s) => (group.byState[s]! += m));
    if (member.length > 1) for (const ci of member) for (const s of clusters[ci]!) shared.states.add(s);
  });
  const raw = [
    ...clusters.map((c, ci) => ({ states: c, people: exclusive[ci]!.people, byState: exclusive[ci]!.byState, shared: false })),
    ...(shared.people > 0 ? [{ states: [...shared.states], people: shared.people, byState: shared.byState, shared: true }] : []),
  ].filter((r) => r.people > 0);
  const allMoves = moves.reduce((sum, m) => sum + m, 0);
  const roles: Role[] = raw
    .map((r) => ({ ...r, moves: r.byState.reduce((sum, m) => sum + m, 0) }))
    .sort((a, b) => Number(a.shared) - Number(b.shared) || b.moves - a.moves)
    .map((r, i) => ({
      id: `role-${i + 1}`,
      stateIds: [...r.states].sort((a, b) => a - b).map((s) => stateIds[s]!),
      people: r.people,
      moves: r.moves,
      share: allMoves > 0 ? r.moves / allMoves : 0,
      movesByState: r.byState,
      shared: r.shared,
    }));
  return {
    stateIds,
    handlers,
    moves,
    shared: sharedMatrix,
    roles,
  };
}
