import type { Schedule, SensitivityParameter, SideEffect, SimulationConfig } from '../../../../../shared/schemas/simulation';

/** Same as the backend default. Copied so the page does not bundle the schema library. */
export const DEFAULT_SCHEDULE: Schedule = { enabled: false, workingDays: [true, true, true, true, true, false, false], startHour: 9, endHour: 17, utcOffsetHours: 0 };
export const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/** Runs saved before working hours existed have no schedule. */
export const scheduleOf = (config: SimulationConfig): Schedule => config.operations.schedule ?? DEFAULT_SCHEDULE;

/** Busiest acceptable team, matching the backend's calibration ceiling. */
export const MAX_UTILIZATION = 0.85;

/** Minutes of the week when people are working. */
export function openMinutesPerWeek(schedule: Schedule): number {
  if (!schedule.enabled) return 7 * 1440;
  return schedule.workingDays.filter(Boolean).length * Math.max(0, schedule.endHour - schedule.startHour) * 60;
}

/** Fewest people who can do the workload without being more than 85% busy while working. */
export function neededPeople(workMinutesPerDay: number, schedule: Schedule): number {
  const open = openMinutesPerWeek(schedule);
  if (open <= 0) return Number.POSITIVE_INFINITY;
  return Math.max(1, Math.ceil((workMinutesPerDay * 7) / (open * MAX_UTILIZATION)));
}

const hour = (h: number) => `${String(h).padStart(2, '0')}:00`;
const offset = (h: number) => (h === 0 ? 'UTC' : `UTC${h > 0 ? '+' : '-'}${Math.abs(h)}`);

export function describeSchedule(schedule: Schedule): string {
  if (!schedule.enabled) return 'around the clock';
  const days = schedule.workingDays.map((on, i) => (on ? DAY_NAMES[i] : null)).filter(Boolean);
  const weekdays = schedule.workingDays.slice(0, 5).every(Boolean) && !schedule.workingDays[5] && !schedule.workingDays[6];
  return `${weekdays ? 'Mon to Fri' : days.join(', ')}, ${hour(schedule.startHour)} to ${hour(schedule.endHour)} ${offset(schedule.utcOffsetHours)}`;
}

/** Shows a sensitivity value in the unit people think in. */
export function formatSensitivityValue(unit: SensitivityParameter['unit'], value: number, key?: string): string {
  if (unit === 'share') {
    const pct = Math.round(value * 100);
    return key === 'workloadChange' && pct > 0 ? `+${pct}%` : `${pct}%`;
  }
  if (unit === 'minutes') return `${Math.round(value * 10) / 10} min`;
  if (unit === 'multiplier') return `${Math.round(value * 100)}%`;
  return String(Math.round(value * 10) / 10);
}

/** One new time cost in words, matching the server's assumptions list. */
export function describeEffect(effect: SideEffect, stateName: (id: string | null) => string, people: number): string {
  const pct = (share: number) => `${Math.round(share * 100)}%`;
  switch (effect.kind) {
    case 'slower_work':
      return effect.learningDays > 0
        ? `Hands-on work at ${stateName(effect.stateId)} takes ${pct(effect.extraShare)} longer at first, falling to ${pct(effect.lastingShare)} over ${effect.learningDays} days`
        : `Hands-on work at ${stateName(effect.stateId)} takes ${pct(effect.lastingShare)} longer`;
    case 'new_step': {
      const which = effect.appliesTo === 'all' ? 'cases' : effect.appliesTo === 'handled' ? 'cases it handles' : 'cases where it fails';
      return `After ${stateName(effect.afterStateId)}, ${pct(effect.chance)} of ${which} need ${effect.workMinutes} min of extra work, after waiting ${effect.waitHours} h on average`;
    }
    case 'training':
      return `${effect.hoursPerPerson} hours per person, ${Math.round(effect.hoursPerPerson * people)} hours for ${people} people, once`;
  }
}
