import type { Detour } from '../../../../shared/schemas/api';

export const detourName = (d: Detour) => (d.kind === 'extra' ? d.state.name : d.state.category === 'done' ? `Reopened after ${d.state.name}` : `${d.state.name} again`);
export const detourMeaning = (d: Detour) => (d.kind === 'extra' ? 'Extra step' : d.state.category === 'done' ? 'Reopened' : 'Repeated step');

/** How a median compares with the usual route's, in words. */
export function againstUsual(times: number | null): string {
  if (times === null) return 'Unknown';
  if (times >= 1.95) return `${Math.round(times * 10) / 10} times as long`;
  if (times >= 1.05) return `${Math.round((times - 1) * 100)}% longer`;
  if (times > 0.95) return 'About as long';
  return `${Math.round((1 - times) * 100)}% shorter`;
}

/** How much longer, in seconds, a median work item takes on the detour than on the usual route. Null when unknown. */
export function extraSeconds(d: Detour): number | null {
  const median = d.cycleTimeSeconds?.median;
  if (median === undefined || d.timesUsual === null || d.timesUsual <= 0) return null;
  return Math.max(0, median - median / d.timesUsual);
}
