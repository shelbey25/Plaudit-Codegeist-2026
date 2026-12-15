/** Group A, Group B, and so on in order, and Shared for people who work across groups. The same on the form and in results. */
export function roleLabels(roles: readonly { id: string; shared: boolean }[]): Record<string, string> {
  let letter = 0;
  return Object.fromEntries(roles.map((r) => [r.id, r.shared ? 'Shared' : `Group ${String.fromCharCode(65 + letter++)}`]));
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
