import { describe, expect, it } from 'vitest';
import { canonicalizeEvents, type CaseBundle, type StateRef, type WorkflowEvent } from '../../shared/schemas/workflow';
import { buildTimeline, completionTime, isOpenAt, stateAt } from '../../src/services/caseTimeline';
import type { ImportJob } from '../../src/services/importJob';
import { computeObservations, mondayOf } from '../../src/services/observations';
import { quantile, summarize } from '../../src/services/statistics';

const OPEN: StateRef = { id: '1', name: 'Open', category: 'todo' };
const WORK: StateRef = { id: '3', name: 'In progress', category: 'in_progress' };
const DONE: StateRef = { id: '5', name: 'Resolved', category: 'done' };
const CLOSED: StateRef = { id: '6', name: 'Closed', category: 'done' };
const HOUR = 3600;

const at = (day: number, hour = 0) => new Date(Date.UTC(2026, 9, day, hour)).toISOString();

/** Builds a case by hand: created in a state, then moved through the steps. */
function makeCase(id: string, created: string, initial: StateRef, steps: [string, StateRef, StateRef?][] = [], extra: Partial<CaseBundle['case']> = {}): CaseBundle {
  const base = { schemaVersion: 1 as const, installationId: 'i', projectId: '10042', caseId: id, sourceSystem: 'test', metadata: {} };
  const events: WorkflowEvent[] = [
    { ...base, id: `${id}:c`, eventType: 'case.created', activity: initial.name, timestamp: created, sequence: 0, actorId: null, actorType: 'unknown', previousState: null, newState: initial },
  ];
  let state = initial;
  steps.forEach(([timestamp, to, claimedFrom], i) => {
    events.push({ ...base, id: `${id}:${i}`, eventType: 'state.changed', activity: to.name, timestamp, sequence: i + 1, actorId: `act_${'0'.repeat(23)}${i % 2}`, actorType: 'human', previousState: claimedFrom ?? state, newState: to });
    state = to;
  });
  return {
    case: {
      schemaVersion: 1, installationId: 'i', projectId: '10042', caseId: id, caseKey: `T-${id}`, caseType: { id: '1', name: 'Request' }, priority: null, tags: [],
      createdAt: created, updatedAt: null, resolvedAt: null, currentState: state, assigneeId: null, recordedEffortSeconds: null, qualityFlags: [],
      sourceSystem: 'test', syncedAt: at(31), importJobId: 'job', ...extra,
    },
    events: canonicalizeEvents(events),
  };
}

function job(from: string, to: string, extra: Partial<ImportJob> = {}): ImportJob {
  return {
    id: 'job', projectId: '10042', projectKey: 'T', projectName: 'Test', status: 'running', phase: 'analyzing', window: { from, to },
    expectedCases: null, importedCases: 0, importedEvents: 0, skippedCases: 0, droppedChanges: 0, truncated: false, lastCompletedStep: 0,
    nextStep: null, states: [], startedAt: to, heartbeatAt: to, completedAt: null, waitingUntil: null, error: null, ...extra,
  };
}
const observe = (bundles: CaseBundle[], from = at(1), to = at(31), extra: Partial<ImportJob> = {}) =>
  computeObservations(bundles, job(from, to, { importedCases: bundles.length, ...extra }), at(31));

describe('statistics', () => {
  it('matches published type 7 quantiles', () => {
    // R: quantile(c(1,2,3,4,10), c(.5,.9), type = 7) gives 3.0 and 7.6
    expect(quantile([1, 2, 3, 4, 10], 0.5)).toBe(3);
    expect(quantile([1, 2, 3, 4, 10], 0.9)).toBeCloseTo(7.6, 10);
  });
  it('reports no summary for no data, never zeros', () => {
    expect(summarize([])).toBeNull();
    expect(summarize([7])).toEqual({ n: 1, mean: 7, median: 7, p90: 7, min: 7, max: 7 });
  });
  it('does not reorder its input', () => {
    const values = [3, 1, 2];
    summarize(values);
    expect(values).toEqual([3, 1, 2]);
  });
});

describe('case timeline', () => {
  const reopened = makeCase('1', at(2), OPEN, [[at(3), WORK], [at(4), DONE], [at(5), WORK], [at(6), DONE], [at(7), CLOSED]]);

  it('ignores everything after the cutoff', () => {
    const timeline = buildTimeline(reopened, Date.parse(at(4, 12)))!;
    expect(timeline.transitions).toHaveLength(2);
    expect(stateAt(timeline, Date.parse(at(30)))!.id).toBe(DONE.id);
  });
  it('returns nothing for a case created after the cutoff', () => {
    expect(buildTimeline(reopened, Date.parse(at(1)))).toBeNull();
  });
  it('uses the last completion, and does not count moving between done states', () => {
    expect(completionTime(buildTimeline(reopened, Date.parse(at(31)))!)).toBe(Date.parse(at(6)));
  });
  it('knows whether a case was open at a moment', () => {
    const timeline = buildTimeline(reopened, Date.parse(at(31)))!;
    expect([1, 2, 4, 5, 6].map((day) => isOpenAt(timeline, Date.parse(at(day, 12))))).toEqual([false, true, false, true, false]);
  });
  it('ignores a change to the same state', () => {
    expect(buildTimeline(makeCase('2', at(2), OPEN, [[at(3), OPEN], [at(4), WORK]]), Date.parse(at(31)))!.visits).toHaveLength(2);
  });
  it('excludes durations that contradict the record', () => {
    const broken = buildTimeline(makeCase('3', at(2), OPEN, [[at(3), WORK], [at(4), DONE, OPEN]]), Date.parse(at(31)))!;
    expect(broken.visits.map((v) => v.durationReliable)).toEqual([true, false, true]);
    expect(broken.transitions[1]!.elapsedInOriginMs).toBeNull();
  });
  it('never produces a negative duration', () => {
    const backwards = buildTimeline(makeCase('4', at(10), OPEN, [[at(5), WORK], [at(12), DONE]]), Date.parse(at(31)))!;
    expect(backwards.transitions[0]!.elapsedInOriginMs).toBeNull();
    expect(backwards.transitions.every((t) => (t.elapsedInOriginMs ?? 0) >= 0)).toBe(true);
  });
});

describe('computeObservations', () => {
  const bundles = [
    makeCase('a', at(2), OPEN, [[at(2, 4), WORK], [at(2, 10), DONE]]),
    makeCase('b', at(3), OPEN, [[at(3, 2), WORK], [at(3, 12), DONE], [at(4), WORK], [at(4, 6), DONE]]),
    makeCase('c', at(5), OPEN, [[at(5, 6), WORK]]),
    makeCase('d', at(6), OPEN, []),
  ];

  it('matches totals computed by hand', () => {
    expect(observe(bundles).totals).toEqual({
      cases: 4, casesCreated: 4, casesCompleted: 2, casesReopened: 1, openAtWindowEnd: 2,
      events: 11, transitions: 7, assignmentChanges: 0, distinctActors: 2,
    });
  });

  it('matches cycle time computed by hand', () => {
    // a: 10 h. b: created day 3 00:00, finally done day 4 06:00, 30 h.
    expect(observe(bundles).cycleTimeSeconds).toEqual({ n: 2, mean: 20 * HOUR, median: 20 * HOUR, p90: 28 * HOUR, min: 10 * HOUR, max: 30 * HOUR });
  });

  it('matches state observations computed by hand', () => {
    const work = observe(bundles).states.find((s) => s.state.id === WORK.id)!;
    expect(work).toMatchObject({ caseVolume: 3, visits: 4, completedVisits: 3, ongoingVisits: 1, reentries: 1 });
    // Completed visits last 6 h, 10 h, and 6 h.
    expect(work.elapsedSeconds).toMatchObject({ n: 3, median: 6 * HOUR, max: 10 * HOUR });
  });

  it('gives no duration to a state no case has left', () => {
    const only = observe([makeCase('x', at(2), OPEN, [])]).states[0]!;
    expect(only).toMatchObject({ ongoingVisits: 1, elapsedSeconds: null });
  });

  it('normalizes outgoing shares to one for every origin', () => {
    const totals = new Map<string, number>();
    for (const t of observe(bundles).transitions) totals.set(t.from.id, (totals.get(t.from.id) ?? 0) + t.shareOfOutgoing);
    for (const total of totals.values()) expect(total).toBeCloseTo(1, 12);
  });

  it('reports weekly flow that reconciles with totals', () => {
    const snapshot = observe(bundles);
    expect(snapshot.weekly.reduce((sum, w) => sum + w.arrivals, 0)).toBe(snapshot.totals.casesCreated);
    expect(snapshot.weekly.reduce((sum, w) => sum + w.completions, 0)).toBe(snapshot.totals.casesCompleted);
    expect(snapshot.weekly.at(-1)!.openAtEnd).toBe(snapshot.totals.openAtWindowEnd);
    expect(snapshot.weekly[0]!.partial).toBe(true);
  });

  it('includes older cases worked on in the window, with their full durations', () => {
    const older = makeCase('old', '2026-08-01T00:00:00.000Z', OPEN, [[at(2), DONE]]);
    const snapshot = observe([older]);
    expect(snapshot.totals).toMatchObject({ cases: 1, casesCreated: 0, casesCompleted: 1 });
    expect(snapshot.cycleTimeSeconds!.median).toBe(62 * 24 * HOUR);
  });

  it('leaves out cases finished before the window and untouched in it', () => {
    const before = makeCase('past', '2026-08-01T00:00:00.000Z', OPEN, [['2026-08-02T00:00:00.000Z', DONE]]);
    expect(observe([before, bundles[0]!]).totals.cases).toBe(1);
  });

  it('counts untouched open cases as backlog', () => {
    const backlog = makeCase('stuck', '2026-08-01T00:00:00.000Z', OPEN, []);
    expect(observe([backlog]).totals).toMatchObject({ cases: 1, openAtWindowEnd: 1, events: 0 });
  });

  it('does not use events after the window', () => {
    const late = makeCase('late', at(2), OPEN, [[at(20), DONE]]);
    expect(observe([late], at(1), at(10)).totals).toMatchObject({ casesCompleted: 0, openAtWindowEnd: 1, transitions: 0 });
  });

  it('does not depend on input order', () => {
    expect(observe([...bundles].reverse())).toEqual(observe(bundles));
  });

  it('handles an empty project', () => {
    const snapshot = observe([]);
    expect(snapshot).toMatchObject({ cycleTimeSeconds: null, states: [], transitions: [], coverage: { earliestEvent: null } });
    expect(snapshot.quality.warnings[0]).toMatchObject({ code: 'NO_CASES', severity: 'critical' });
  });

  it('never reports more active days than the window has', () => {
    const daily = Array.from({ length: 10 }, (_, i) => makeCase(String(i), at(2 + i, 1), OPEN, []));
    const { coverage } = observe(daily, at(2, 0), at(11, 12));
    expect(coverage).toMatchObject({ activeDays: 10, windowDays: 10 });
  });

  it('starts weeks on Monday UTC', () => {
    for (const [input, monday] of [['2026-11-25T15:00:00Z', '2026-11-23'], ['2026-11-23T00:00:00Z', '2026-11-23'], ['2026-11-22T23:59:59Z', '2026-11-16']] as const) {
      expect(new Date(mondayOf(Date.parse(input))).toISOString().slice(0, 10)).toBe(monday);
    }
  });
});

describe('data quality', () => {
  const codes = (bundles: CaseBundle[], extra: Partial<ImportJob> = {}) => observe(bundles, at(1), at(31), extra).quality.warnings.map((w) => w.code);
  const finished = (n: number, hours = 5) => Array.from({ length: n }, (_, i) => makeCase(String(i), at(2), OPEN, [[at(2, hours), DONE]]));

  it('raises no warnings beyond missing labor for a healthy import', () => {
    expect(codes(finished(40), { expectedCases: 40, importedCases: 40 })).toEqual(['NO_LABOR_MEASUREMENTS']);
  });
  it('warns when the app sees fewer issues than the user', () => {
    const warning = observe(finished(40), at(1), at(31), { expectedCases: 100, importedCases: 40 }).quality.warnings[0]!;
    expect(warning).toMatchObject({ code: 'APP_VISIBILITY_GAP', severity: 'critical', affected: 60, total: 100 });
  });
  it('does not blame visibility when the import was truncated', () => {
    const found = codes(finished(40), { expectedCases: 9000, importedCases: 5000, truncated: true });
    expect(found).toContain('TRUNCATED');
    expect(found).not.toContain('APP_VISIBILITY_GAP');
  });
  it('flags small samples, instant visits, open cases, and late starts', () => {
    expect(codes(finished(5))).toContain('SMALL_SAMPLE');
    expect(codes(finished(40, 0))).toContain('INSTANT_VISITS');
    expect(codes(Array.from({ length: 10 }, (_, i) => makeCase(String(i), at(2), OPEN, [])))).toContain('RIGHT_CENSORED');
    expect(codes([makeCase('z', at(25), OPEN, [[at(26), DONE]])])).toContain('LATE_START');
  });
  it('reports measured effort as present', () => {
    const bundle = makeCase('e', at(2), OPEN, [[at(3), DONE]], { recordedEffortSeconds: 3600 });
    expect(codes([bundle])).not.toContain('NO_LABOR_MEASUREMENTS');
  });
  it('counts missing fields against the cases they apply to', () => {
    const missing = observe([...finished(3), makeCase('open', at(2), OPEN, [])]).quality.missing;
    expect(missing.find((m) => m.field.startsWith('Resolution date'))).toMatchObject({ missing: 3, total: 3 });
    expect(missing.find((m) => m.field === 'Priority')).toMatchObject({ missing: 4, total: 4 });
  });
});

describe('work and conversations', () => {
  const work = (when: string, seconds: number) => ({ at: when, seconds });
  const message = (when: string, actorType: 'human' | 'automation', byRequester = false) => ({ at: when, actorType, byRequester, visibleToRequester: null });

  it('covers only cases created in the period', () => {
    const old = makeCase('old', at(1, -48), OPEN, [[at(2), WORK]], { work: [work(at(2, 2), 3600)], interactions: [message(at(2, 1), 'human')] });
    const recent = makeCase('new', at(3), OPEN, [[at(4), WORK]], { work: [work(at(4, 1), 1800)] });
    const a = observe([old, recent]).activity!;
    expect(a.cases).toBe(1);
    expect(a.work.hours).toBe(0.5);
    expect(a.conversation.messages).toBe(0);
  });

  it('counts work in the status entered at that very moment', () => {
    const c = makeCase('a', at(3), OPEN, [[at(4), WORK]], { work: [work(at(4), 600)] });
    expect(observe([c]).activity!.work.byState).toEqual([{ state: { name: 'In progress', category: 'in_progress' }, hours: 600 / 3600, visitsWithWork: 1, visits: 1, minutesPerVisit: 10 }]);
  });

  it('leaves work logged before the period out of the per-status figures', () => {
    // Worklogs can be backdated to before the case existed.
    const c = makeCase('a', at(3), WORK, [], { work: [work(at(1, -24), 7200), work(at(3, 1), 600)] });
    const a = observe([c]).activity!;
    expect(a.work.hours).toBeCloseTo(7800 / 3600, 12);
    expect(a.work.byState[0]!.hours).toBeCloseTo(600 / 3600, 12);
  });

  it('times the first response from the first person who is not the requester, never an automation', () => {
    const c = makeCase('a', at(3), OPEN, [], { interactions: [message(at(3, 0.5), 'automation'), message(at(3, 1), 'human', true), message(at(3, 2), 'human')] });
    const quiet = makeCase('b', at(3), OPEN, [], { interactions: [message(at(3, 1), 'automation')] });
    const a = observe([c, quiet]).activity!;
    expect(a.conversation.firstResponseSeconds).toMatchObject({ n: 1, median: 2 * HOUR });
    expect(a.conversation.casesWithRequesterReply).toBe(1);
    expect(a.conversation.requesterMessages).toBe(1);
    expect(a.conversation.messagesPerCase).toMatchObject({ n: 2, mean: 2 });
  });
});

describe('hands-on minutes from logged work in the model', () => {
  it('uses only work logged inside the period', async () => {
    const { buildModel } = await import('../../src/simulation/model');
    const { selectObserved } = await import('../../src/services/observations');
    const cases = Array.from({ length: 12 }, (_, i) =>
      makeCase(String(i), at(3 + i), WORK, [[at(3 + i, 1), DONE]], { work: [{ at: at(3 + i, 0.5), seconds: 600 }, { at: at(1, -24), seconds: 6000 }] }),
    );
    const window = job(at(1), at(31));
    const model = buildModel(selectObserved(cases, window), window);
    expect(model.defaults.workMinutes['3']).toBe(10);
    expect(model.defaults.workSourceByState!['3']).toBe('measured');
  });
});

describe('time to finish by priority', () => {
  it('measures each priority from creation to done, most finished first, leaving open work out', () => {
    const high = { priority: { id: '2', name: 'High' } };
    const bundles = [
      makeCase('1', at(2), OPEN, [[at(2, 1), WORK], [at(2, 2), DONE]], high),
      makeCase('2', at(3), OPEN, [[at(3, 1), WORK], [at(3, 4), DONE]], high),
      makeCase('3', at(4), OPEN, [[at(4, 1), WORK], [at(4, 10), DONE]]),
      makeCase('4', at(5), OPEN, [[at(5, 1), WORK]], high),
    ];
    expect(observe(bundles).priorityTimes!.map((p) => [p.name, p.finished, p.cycleTimeSeconds!.median])).toEqual([
      ['High', 2, 3 * HOUR],
      ['Not set', 1, 10 * HOUR],
    ]);
  });
});
