import { describe, expect, it } from 'vitest';
import type { ObservationSnapshot, StateObservation, WeeklyFlow } from '../../../../shared/schemas/api';
import { backlogTrend, findings, flowTrend, hasSeriousWarnings, headline, sameSplit, spokenDuration, timeShares, weeklyRates } from './insights';

const d = (median: number, n: number, mean = median) => ({ n, mean, median, p90: median * 3, min: 0, max: median * 5 });
const state = (id: string, name: string, category: StateObservation['state']['category'], elapsed: ReturnType<typeof d> | null): StateObservation => ({
  state: { id, name, category }, caseVolume: 10, visits: 10, completedVisits: 10, ongoingVisits: 0, reentries: 0, elapsedSeconds: elapsed,
});
const week = (openAtEnd: number, partial = false, arrivals = 10, completions = 9): WeeklyFlow => ({ weekStart: '2026-09-07T00:00:00.000Z', arrivals, completions, openAtEnd, partial });

const base: ObservationSnapshot = {
  schemaVersion: 1, projectId: '1', projectKey: 'SUP', projectName: 'Support', sourceSystem: 'jira', importJobId: 'j',
  generatedAt: '2026-11-25T12:00:00.000Z', window: { from: '2026-08-27T12:00:00.000Z', to: '2026-11-25T12:00:00.000Z' },
  totals: { cases: 654, casesCreated: 649, casesCompleted: 638, casesReopened: 50, openAtWindowEnd: 16, events: 4890, transitions: 2795, assignmentChanges: 708, distinctActors: 9 },
  coverage: { earliestEvent: null, latestEvent: null, windowDays: 91, activeDays: 91 },
  cycleTimeSeconds: { n: 638, mean: 111_960, median: 79_920, p90: 259_200, min: 60, max: 900_000 },
  states: [
    // In progress: many short visits. Escalated: few long ones.
    state('3', 'In progress', 'in_progress', d(14_000, 1000, 20_000)),
    state('12', 'Escalated', 'in_progress', d(39_000, 60, 50_000)),
    state('11', 'Waiting for customer', 'in_progress', d(37_000, 240, 45_000)),
    state('5', 'Resolved', 'done', d(1_000_000, 500)),
  ],
  transitions: [], weekly: [week(9), week(11), week(8), week(12), week(16), week(17, true)],
  caseTypes: [], priorities: [], quality: { warnings: [], missing: [] },
};

describe('where time goes', () => {
  it('ranks open statuses by their share of all measured open time, leaving out done', () => {
    const shares = timeShares(base.states);
    expect(shares.map((s) => s.state.name)).toEqual(['In progress', 'Waiting for customer', 'Escalated']);
    // 1000 x 20,000 of 1000 x 20,000 + 240 x 45,000 + 60 x 50,000.
    expect(shares[0]!.share).toBeCloseTo(20_000_000 / 33_800_000, 12);
    expect(shares.reduce((sum, s) => sum + s.share, 0)).toBeCloseTo(1, 12);
  });

  it('names the status with the most time, and the longest single wait when it differs', () => {
    expect(findings(base)[0]!.text).toBe('In progress holds the most open time, 59% of it, then Waiting for customer with 32%. The longest single wait is Escalated, a median of 10.8 hours a visit.');
    const one = { ...base, states: [base.states[0]!] };
    expect(findings(one)[0]!.text).toBe('In progress holds the most open time, 100% of it. A visit there lasts a median of 3.9 hours.');
    expect(findings({ ...base, states: [] })[0]!.text).toMatch(/where time goes is unknown/);
  });
});

describe('backlog', () => {
  it('compares the last full week with four full weeks before, ignoring the partial week', () => {
    expect(backlogTrend(base.weekly)).toEqual({ direction: 'growing', from: 9, to: 16, weeks: 4 });
    expect(findings(base)[1]).toMatchObject({ tone: 'warning', text: 'Growing: 16 open at the end of the last full week, up from 9 four weeks earlier.' });
  });

  it('looks back at most four full weeks, however many there are', () => {
    expect(backlogTrend([week(100), week(50), week(9), week(11), week(8), week(12), week(16)])).toEqual({ direction: 'growing', from: 9, to: 16, weeks: 4 });
  });

  it('calls small moves steady, and says when there is no trend yet', () => {
    expect(backlogTrend([week(40), week(42)])).toEqual({ direction: 'steady', from: 40, to: 42, weeks: 1 });
    expect(backlogTrend([week(40), week(30)])!.direction).toBe('shrinking');
    expect(findings({ ...base, weekly: [week(40), week(42)] })[1]!.text).toBe('Steady: 42 open at the end of the last full week, against 40 a week earlier.');
    expect(backlogTrend([week(5), week(9, true)])).toBeNull();
    expect(findings({ ...base, weekly: [week(5, true)] })[1]!.text).toMatch(/no trend yet/);
  });

  it('averages only full weeks', () => {
    expect(weeklyRates([week(1, false, 10, 8), week(1, false, 20, 12), week(1, true, 1, 1)])).toEqual({ created: 15, completed: 10, weeks: 2 });
    expect(weeklyRates([week(1, true)])).toBeNull();
  });
});

describe('headline, rework, and data', () => {
  it('says how long work takes, or that it is unknown', () => {
    expect(headline(base)).toBe('Half of the issues finished in this period took 22.2 hours or less from creation to done. One in ten took longer than 3 days.');
    expect(headline({ ...base, cycleTimeSeconds: null })).toMatch(/^No issue was finished in this period/);
  });

  it('states rework as a share of finished issues', () => {
    expect(findings(base)[2]!.text).toBe('50 issues were reopened after being done, 8% of the 638 finished.');
    expect(findings({ ...base, totals: { ...base.totals, casesReopened: 1 } })[2]!.text).toMatch(/^1 issue was reopened/);
    expect(findings({ ...base, totals: { ...base.totals, casesReopened: 0 } })[2]!.text).toBe('No issue was reopened after being done.');
  });

  it('points to data problems, and opens the detail only for serious ones', () => {
    const note = { code: 'A', severity: 'info' as const, message: 'm', affected: null, total: null };
    const warning = { ...note, code: 'B', severity: 'warning' as const };
    expect(findings({ ...base, quality: { warnings: [note], missing: [] } })[3]).toMatchObject({ tone: 'neutral', text: 'No problems found. 1 note in About this data below.' });
    expect(findings({ ...base, quality: { warnings: [note, warning], missing: [] } })[3]).toMatchObject({ tone: 'warning', text: '1 problem limits what this history can show. See About this data below.' });
    expect(hasSeriousWarnings({ ...base, quality: { warnings: [note], missing: [] } })).toBe(false);
    expect(hasSeriousWarnings({ ...base, quality: { warnings: [warning], missing: [] } })).toBe(true);
  });
});

describe('durations in sentences', () => {
  it('spells out units, singular only for exactly one', () => {
    expect(spokenDuration(30)).toBe('30 seconds');
    expect(spokenDuration(60)).toBe('1 minute');
    expect(spokenDuration(3600)).toBe('1 hour');
    expect(spokenDuration(5400)).toBe('1.5 hours');
    expect(spokenDuration(86_400 * 3)).toBe('3 days');
  });
});

describe('demand over the period', () => {
  const week = (arrivals: number, completions: number, partial = false) => ({ weekStart: '2026-09-07T00:00:00.000Z', arrivals, completions, openAtEnd: 0, partial });
  it('averages the first and last full weeks, up to four at each end, never overlapping', () => {
    expect(flowTrend([week(10, 9), week(20, 19), week(30, 29), week(5, 5, true)])).toEqual({ weeks: 1, created: { first: 10, last: 30 }, finished: { first: 9, last: 29 } });
    expect(flowTrend(Array.from({ length: 12 }, (_, i) => week(i, i)))!.created).toEqual({ first: 1.5, last: 9.5 });
    expect(flowTrend([week(10, 9)])).toBeNull();
  });
});

describe('breakdowns that repeat one another', () => {
  it('matches on counts, whatever the names', () => {
    expect(sameSplit([{ count: 3 }, { count: 5 }], [{ count: 5 }, { count: 3 }])).toBe(true);
    expect(sameSplit([{ count: 8 }], [{ count: 5 }, { count: 3 }])).toBe(false);
    expect(sameSplit([], [])).toBe(false);
  });
});
