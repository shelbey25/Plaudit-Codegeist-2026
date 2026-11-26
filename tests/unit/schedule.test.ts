import { describe, expect, it } from 'vitest';
import { DEFAULT_SCHEDULE, scheduleSchema } from '../../shared/schemas/simulation';
import { simulateReplication } from '../../src/simulation/engine';
import { ALWAYS_OPEN, calendarFor } from '../../src/simulation/schedule';
import { branchingModel, configFor } from '../support/simulation';

const H = 3600;
const D = 86_400;
const weekdays = calendarFor({ ...DEFAULT_SCHEDULE, enabled: true });

describe('working hours calendar', () => {
  it('is open 9 to 5 on weekdays and closed otherwise (UTC)', () => {
    expect([8.99, 9, 16.99, 17].map((h) => weekdays.isOpen(h * H))).toEqual([false, true, true, false]);
    expect(weekdays.isOpen(5 * D + 10 * H)).toBe(false); // Saturday
    expect(weekdays.isOpen(7 * D + 10 * H)).toBe(true); // next Monday
  });
  it('finds the next opening, including over a weekend', () => {
    expect(weekdays.nextOpen(17 * H)).toBe(D + 9 * H);
    expect(weekdays.nextOpen(4 * D + 18 * H)).toBe(7 * D + 9 * H);
    expect(weekdays.nextOpen(10 * H)).toBe(10 * H);
  });
  it('counts 40 open hours in a week', () => {
    expect(weekdays.openSeconds(0, 7 * D)).toBe(40 * H);
    expect(weekdays.openSeconds(12 * H, 13 * H)).toBe(H);
  });
  it('shifts hours by the UTC offset', () => {
    const newYork = calendarFor({ ...DEFAULT_SCHEDULE, enabled: true, utcOffsetHours: -5 });
    expect(newYork.isOpen(14 * H)).toBe(true); // 9:00 in New York
    expect(newYork.isOpen(9 * H)).toBe(false); // 4:00 in New York
    expect(newYork.openSeconds(0, 14 * D)).toBe(80 * H);
  });
  it('is always open when turned off', () => {
    expect(calendarFor(DEFAULT_SCHEDULE)).toBe(ALWAYS_OPEN);
    expect(calendarFor(undefined)).toBe(ALWAYS_OPEN);
  });
  it('rejects schedules with no working time', () => {
    expect(scheduleSchema.safeParse({ ...DEFAULT_SCHEDULE, workingDays: [false, false, false, false, false, false, false] }).success).toBe(false);
    expect(scheduleSchema.safeParse({ ...DEFAULT_SCHEDULE, startHour: 17, endHour: 9 }).success).toBe(false);
  });
});

describe('simulation with working hours', () => {
  const model = branchingModel();
  const base = configFor(model, { run: { replications: 5 } });
  const run = (schedule: typeof DEFAULT_SCHEDULE, people = base.operations.peopleAvailable) =>
    Array.from({ length: 5 }, (_, rep) => simulateReplication(model, { ...base, operations: { ...base.operations, peopleAvailable: people, schedule } }, 'baseline', rep));

  it('a schedule open all day every day changes nothing', () => {
    const always = { ...DEFAULT_SCHEDULE, enabled: true, workingDays: Array(7).fill(true), startHour: 0, endHour: 24 };
    expect(run(always)).toEqual(run(DEFAULT_SCHEDULE));
  });
  it('office hours make cases wait for the next shift', () => {
    const office = run({ ...DEFAULT_SCHEDULE, enabled: true }, 10);
    const allDay = run(DEFAULT_SCHEDULE, 10);
    const mean = (rows: typeof office) => rows.reduce((s, r) => s + r.meanResolutionHours, 0) / rows.length;
    expect(mean(office)).toBeGreaterThan(mean(allDay) + 8);
  });
  it('does the same amount of work, measured against scheduled time', () => {
    const office = run({ ...DEFAULT_SCHEDULE, enabled: true }, 10);
    const allDay = run(DEFAULT_SCHEDULE, 10);
    const hours = (rows: typeof office) => rows.reduce((s, r) => s + r.humanHours, 0);
    expect(hours(office) / hours(allDay)).toBeGreaterThan(0.95);
    expect(office[0]!.humanUtilization / allDay[0]!.humanUtilization).toBeCloseTo((24 * 7) / 40, 0);
  });
});

describe('working hours in words', () => {
  it('matches the form wording', async () => {
    const { scheduleText } = await import('../../src/simulation/analysis');
    const base = { enabled: true, workingDays: [true, true, true, true, true, false, false], startHour: 9, endHour: 17, utcOffsetHours: -5 };
    expect(scheduleText(base)).toBe('Mon to Fri, 09:00 to 17:00 UTC-5');
    expect(scheduleText({ ...base, workingDays: [true, false, true, false, false, false, true], utcOffsetHours: 5.5 })).toBe('Mon, Wed, Sun, 09:00 to 17:00 UTC+5.5');
    expect(scheduleText({ ...base, utcOffsetHours: 0 })).toBe('Mon to Fri, 09:00 to 17:00 UTC');
  });
});
