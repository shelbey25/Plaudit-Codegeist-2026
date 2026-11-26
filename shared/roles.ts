/** Group A, Group B, and so on in order, and Shared for people who work across groups. The same on the form and in results. */
export function roleLabels(roles: readonly { id: string; shared: boolean }[]): Record<string, string> {
  let letter = 0;
  return Object.fromEntries(roles.map((r) => [r.id, r.shared ? 'Shared' : `Group ${String.fromCharCode(65 + letter++)}`]));
}
