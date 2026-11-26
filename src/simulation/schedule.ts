import type { Schedule } from '../../shared/schemas/simulation';

const DAY = 86_400;
const HOUR = 3600;

/**
 * Working hours in simulation time, where second 0 is midnight UTC on a Monday.
 * Hours and days are local to the given UTC offset.
 */
export interface Calendar {
  isOpen(t: number): boolean;
  /** First open moment at or after t. Infinity if there is none. */
  nextOpen(t: number): number;
  /** Open seconds between two moments. */
  openSeconds(from: number, to: number): number;
}

export const ALWAYS_OPEN: Calendar = {
  isOpen: () => true,
  nextOpen: (t) => t,
  openSeconds: (from, to) => Math.max(0, to - from),
};

export function calendarFor(schedule: Schedule | undefined): Calendar {
  if (!schedule?.enabled) return ALWAYS_OPEN;
  const offset = schedule.utcOffsetHours * HOUR;
  const start = schedule.startHour * HOUR;
  const end = schedule.endHour * HOUR;
  const works = (localDay: number) => schedule.workingDays[((localDay % 7) + 7) % 7] === true;
  /** Open interval of a local day, in simulation time. */
  const shift = (localDay: number): [number, number] => [localDay * DAY + start - offset, localDay * DAY + end - offset];

  return {
    isOpen(t) {
      const local = t + offset;
      const day = Math.floor(local / DAY);
      const inDay = local - day * DAY;
      return works(day) && inDay >= start && inDay < end;
    },
    nextOpen(t) {
      if (this.isOpen(t)) return t;
      const first = Math.floor((t + offset) / DAY);
      for (let day = first; day <= first + 7; day += 1) {
        if (!works(day)) continue;
        const [open] = shift(day);
        if (open >= t) return open;
      }
      return Number.POSITIVE_INFINITY;
    },
    openSeconds(from, to) {
      if (to <= from) return 0;
      let total = 0;
      const last = Math.floor((to + offset) / DAY);
      for (let day = Math.floor((from + offset) / DAY) - 1; day <= last; day += 1) {
        if (!works(day)) continue;
        const [open, close] = shift(day);
        total += Math.max(0, Math.min(close, to) - Math.max(open, from));
      }
      return total;
    },
  };
}
