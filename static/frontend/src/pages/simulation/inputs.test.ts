import { describe, expect, it } from 'vitest';
import { DEFAULT_SCHEDULE, describeSchedule, formatSensitivityValue, neededPeople, openMinutesPerWeek } from './inputs';

const office = { ...DEFAULT_SCHEDULE, enabled: true };

describe('team size for working hours', () => {
  it('counts only the hours people work', () => {
    expect(openMinutesPerWeek(DEFAULT_SCHEDULE)).toBe(7 * 24 * 60);
    expect(openMinutesPerWeek(office)).toBe(5 * 8 * 60);
    expect(openMinutesPerWeek({ ...office, workingDays: [true, false, false, false, false, false, false], startHour: 22, endHour: 24 })).toBe(120);
  });

  it('fits a week of work into the working week at 85% busy', () => {
    // 40 hours of work arrive every day of the week: 280 a week.
    expect(neededPeople(2400, DEFAULT_SCHEDULE)).toBe(2);
    expect(neededPeople(2400, office)).toBe(9);
    expect(neededPeople(0, office)).toBe(1);
    expect(neededPeople(60, { ...office, workingDays: Array(7).fill(false) })).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('wording', () => {
  it('describes a schedule as the backend does', () => {
    expect(describeSchedule(DEFAULT_SCHEDULE)).toBe('around the clock');
    expect(describeSchedule({ ...office, utcOffsetHours: -5 })).toBe('Mon to Fri, 09:00 to 17:00 UTC-5');
    expect(describeSchedule({ ...office, workingDays: [false, false, false, false, false, true, true], utcOffsetHours: 1 })).toBe('Sat, Sun, 09:00 to 17:00 UTC+1');
  });

  it('shows sensitivity values in their own units', () => {
    expect(formatSensitivityValue('share', 0.654)).toBe('65%');
    expect(formatSensitivityValue('share', 0.15, 'workloadChange')).toBe('+15%');
    expect(formatSensitivityValue('share', -0.3, 'workloadChange')).toBe('-30%');
    expect(formatSensitivityValue('minutes', 2.25)).toBe('2.3 min');
    expect(formatSensitivityValue('multiplier', 1.5)).toBe('150%');
    expect(formatSensitivityValue('people', 3)).toBe('3');
  });
});

describe('chart ticks', async () => {
  const { niceTicks, moneyAxis } = await import('./Sensitivity');
  it('uses round steps and includes zero for money', () => {
    expect(niceTicks([-14_754, -14_709], true)).toEqual([-15_000, -10_000, -5_000, 0]);
    expect(niceTicks([-1000, 4200], true)).toEqual([-2000, 0, 2000, 4000, 6000]);
    expect(niceTicks([50, 50], false)).toEqual([45, 47.5, 50, 52.5, 55]);
    expect(niceTicks([0, 0], true)).toEqual([-1, -0.5, 0, 0.5, 1]);
    expect(niceTicks([], false)).toEqual([0]);
  });
  it('labels one axis in one style', () => {
    const big = moneyAxis([-15_000, -5_000, 0]);
    expect([-15_000, -5_000, 0].map(big)).toEqual(['-$15K', '-$5K', '$0']);
    const small = moneyAxis([-2000, 0, 2000]);
    expect([-2000, 2000].map(small)).toEqual(['-$2,000', '$2,000']);
  });
});
