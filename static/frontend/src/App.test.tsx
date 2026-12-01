import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GroupIndex, ImportProgress, LifecyclePage, ObservationSnapshot, OverviewResponse } from '../../../shared/schemas/api';

const invoke = vi.hoisted(() => vi.fn());
const rovo = vi.hoisted(() => ({ isEnabled: vi.fn(), open: vi.fn() }));
vi.mock('@forge/bridge', () => ({ invoke, rovo, router: { open: vi.fn() }, view: { theme: { enable: vi.fn() } } }));
vi.stubGlobal('__PLAUDIT_PREVIEW__', false);

const { App } = await import('./App');

const summary = { n: 40, mean: 7200, median: 5400, p90: 14400, min: 60, max: 20000 };
const OPEN = { id: '1', name: 'Open', category: 'todo' as const };
const DONE = { id: '5', name: 'Resolved', category: 'done' as const };

const snapshot: ObservationSnapshot = {
  schemaVersion: 1, projectId: '10042', projectKey: 'SUP', projectName: 'Support', sourceSystem: 'jira', importJobId: 'job-1',
  generatedAt: '2026-11-25T12:00:00.000Z', window: { from: '2026-08-27T12:00:00.000Z', to: '2026-11-25T12:00:00.000Z' },
  totals: { cases: 1234, casesCreated: 1200, casesCompleted: 1100, casesReopened: 12, openAtWindowEnd: 134, events: 5000, transitions: 3456, assignmentChanges: 700, distinctActors: 9 },
  coverage: { earliestEvent: null, latestEvent: null, windowDays: 91, activeDays: 88 },
  cycleTimeSeconds: summary,
  states: [
    { state: OPEN, caseVolume: 1234, visits: 1300, completedVisits: 1200, ongoingVisits: 34, reentries: 12, elapsedSeconds: summary },
    { state: DONE, caseVolume: 1100, visits: 1112, completedVisits: 12, ongoingVisits: 1100, reentries: 12, elapsedSeconds: summary },
  ],
  transitions: [{ from: OPEN, to: DONE, count: 1100, cases: 1099, shareOfOutgoing: 1, elapsedSeconds: summary }],
  weekly: [{ weekStart: '2026-11-23T00:00:00.000Z', arrivals: 5, completions: 4, openAtEnd: 134, partial: true }],
  caseTypes: [{ name: 'Request', count: 1234 }], priorities: [{ name: 'Not set', count: 1234 }],
  quality: {
    warnings: [{ code: 'APP_VISIBILITY_GAP', severity: 'critical', message: 'Plaudit imported fewer issues than you can see.', affected: 60, total: 1294 }],
    missing: [{ field: 'Priority', missing: 1234, total: 1234 }],
  },
};
const job = (extra: Partial<ImportProgress> = {}): ImportProgress => ({
  jobId: 'job-1', projectId: '10042', status: 'completed', phase: 'done', window: snapshot.window, expectedCases: 1234, importedCases: 1234,
  importedEvents: 5000, skippedCases: 0, truncated: false, startedAt: '2026-11-25T11:59:00.000Z', heartbeatAt: '2026-11-25T12:00:00.000Z',
  completedAt: '2026-11-25T12:00:00.000Z', waitingUntil: null, error: null, stalled: false, ...extra,
});
const BOOKING = { id: '0123456789abcdef', kind: 'tag' as const, name: 'booking-client', cases: 124 };
const groups: GroupIndex = { importJobId: 'job-1', groups: [BOOKING, { id: 'fedcba9876543210', kind: 'type', name: 'Request', cases: 900 }], omitted: 0 };
const bookingSnapshot: ObservationSnapshot = { ...snapshot, totals: { ...snapshot.totals, cases: 124, transitions: 777 } };
const lifecycles = (extra: Partial<LifecyclePage> = {}): LifecyclePage => ({
  items: [{
    caseKey: 'SUP-9', caseType: 'Request', tags: ['booking-client'], createdAt: '2026-11-01T10:00:00.000Z', completedAt: '2026-11-02T10:00:00.000Z',
    totalSeconds: 86_400, reopened: false, reliable: true,
    steps: [{ state: OPEN, seconds: 86_400, ongoing: false }, { state: DONE, seconds: null, ongoing: false }],
  }],
  nextOffset: null, total: 1,
  paths: {
    completedCases: 80, distinctPaths: 12, variants: [{ path: [OPEN, DONE], cases: 60, share: 0.75, cycleTimeSeconds: summary }],
    detours: [
      { kind: 'extra', state: { name: 'Waiting for customer', category: 'todo' }, cases: 16, share: 0.2, cycleTimeSeconds: { ...summary, median: 32_400 }, timesUsual: 6 },
      { kind: 'again', state: { name: 'Resolved', category: 'done' }, cases: 6, share: 0.075, cycleTimeSeconds: { ...summary, median: 6_480 }, timesUsual: 1.2 },
    ],
    rareDetours: 3,
  },
  ...extra,
});
const noGroups = { kind: 'tag', groups: [], total: 0, omitted: 0, ungrouped: 0, paths: null };
const pickTag = async () => {
  await userEvent.click(await screen.findByLabelText('Filter'));
  await userEvent.click(await screen.findByText('booking-client'));
};

const overview = (extra: Partial<OverviewResponse> = {}): OverviewResponse => ({
  project: { id: '10042', key: 'SUP', name: 'Support', typeKey: 'service_desk' },
  permissions: { canView: true, canAdminister: true },
  importJob: job(), snapshot, groups,
  monitoring: { status: 'historical_only', message: 'Live monitoring is not enabled in this version.' },
  ...extra,
});

type Responder = unknown | ((payload: Record<string, unknown>) => unknown);
function respond(responders: Record<string, Responder>) {
  invoke.mockImplementation(async (name: string, payload: Record<string, unknown>) => {
    const responder = responders[name] ?? [];
    const data = typeof responder === 'function' ? (responder as (p: unknown) => unknown)(payload) : responder;
    return data && typeof data === 'object' && 'ok' in data ? data : { ok: true, data };
  });
}
const calls = (name: string) => invoke.mock.calls.filter(([n]) => n === name).map(([, payload]) => payload);

beforeEach(() => {
  invoke.mockReset();
  rovo.isEnabled.mockReset().mockResolvedValue(false);
  rovo.open.mockReset().mockResolvedValue(undefined);
});

describe('before any import', () => {
  it('explains what will be read and lets an administrator import the last 90 days', async () => {
    respond({ getOverview: overview({ importJob: null, snapshot: null }), beginImport: job({ status: 'queued', phase: 'queued' }) });
    render(<App />);
    expect(await screen.findByText(/No history imported for Support/)).toBeTruthy();
    expect(screen.getByText(/never changes Jira/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Import history' }));
    expect(calls('beginImport')).toEqual([{ projectId: '10042', days: 90 }]);
    expect(await screen.findByText('Waiting to start')).toBeTruthy();
  });

  it('does not let a non-administrator import or delete', async () => {
    respond({ getOverview: overview({ importJob: null, snapshot: null, permissions: { canView: true, canAdminister: false } }) });
    render(<App />);
    expect(await screen.findByText(/Only a project administrator can import/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Import history' }).hasAttribute('disabled')).toBe(true);
    expect(screen.queryByRole('button', { name: /Delete Plaudit data/ })).toBeNull();
  });
});

describe('observations', () => {
  it('shows the numbers returned by the backend', async () => {
    respond({ getOverview: overview() });
    render(<App />);
    for (const text of ['3,456', '1.5 h', '88 of 91 days', 'Plaudit imported fewer issues than you can see.']) {
      expect((await screen.findAllByText(text, { exact: false })).length).toBeGreaterThan(0);
    }
    expect(screen.getByText(/including nights, weekends, and waiting/)).toBeTruthy();
    // A limit of this version is not a figure, so it is not listed as one.
    expect(screen.queryByText(/Live monitoring is not enabled/)).toBeNull();
  });

  it('says cycle time is unknown instead of showing zero', async () => {
    respond({ getOverview: overview({ snapshot: { ...snapshot, cycleTimeSeconds: null } }) });
    render(<App />);
    expect(await screen.findByText(/^No work item was finished in this period/)).toBeTruthy();
    // The summary says it once; no tile repeats it.
    expect(screen.queryByRole('group', { name: 'Time to finish' })).toBeNull();
  });

  it('shows how demand moved, rather than repeating the summary in tiles', async () => {
    const week = (i: number, arrivals: number, completions: number) => ({ weekStart: new Date(Date.UTC(2026, 7, 31 + 7 * i)).toISOString(), arrivals, completions, openAtEnd: 10, partial: false });
    const weekly = [week(0, 30, 30), week(1, 34, 32), week(2, 38, 36), week(3, 40, 38), week(4, 50, 40), week(5, 60, 44), week(6, 62, 46), week(7, 64, 46)];
    respond({ getOverview: overview({ snapshot: { ...snapshot, weekly } }) });
    render(<App />);
    const created = await screen.findByRole('group', { name: 'New requests a week' });
    expect(within(created).getByText('36 → 59')).toBeTruthy();
    expect(within(created).getByText('Up 66% from the first 4 full weeks to the last 4')).toBeTruthy();
    const finished = screen.getByRole('group', { name: 'Finished a week' });
    expect(within(finished).getByText('34 → 44')).toBeTruthy();
    expect(within(finished).getByText('Falling behind: 15 more created than finished a week lately')).toBeTruthy();
    for (const repeated of ['Time to finish', 'Open at the end', 'Reopened']) expect(screen.queryByRole('group', { name: repeated })).toBeNull();
  });

  it('leaves done statuses out of time spent, since work does not wait there', async () => {
    respond({ getOverview: overview() });
    render(<App />);
    const card = await screen.findByRole('region', { name: 'Time spent in each status' });
    // In the bars, and again in the table kept for screen readers.
    expect(within(card).getAllByText('Open')).toHaveLength(2);
    expect(within(card).queryByText('Resolved')).toBeNull();
  });

  it('keeps the chart numbers in a table for screen readers, with no switch on screen', async () => {
    respond({ getOverview: overview() });
    render(<App />);
    const card = await screen.findByRole('region', { name: 'Created and completed' });
    expect(within(card).queryByRole('button', { name: 'View as table' })).toBeNull();
    const table = within(card).getByRole('table', { name: 'Created and completed, as a table' });
    expect(table.closest('.visually-hidden')).toBeTruthy();
    expect(within(table).getByText('Partial')).toBeTruthy();
  });

  it('keeps how work moves between statuses at the foot of Lifecycles, closed until asked for', async () => {
    respond({
      getOverview: overview(), getLifecycles: lifecycles(), getLifecycleGroups: noGroups,
      getRecentTransitions: [{ eventId: 'e', caseKey: 'SUP-77', from: OPEN, to: DONE, timestamp: '2026-11-25T10:00:00.000Z', actorType: 'human' }],
    });
    render(<App />);
    expect((await screen.findAllByRole('tab')).map((t) => t.textContent)).toEqual(['Overview', 'Lifecycles', 'Organization', 'Simulate']);
    await userEvent.click(screen.getByRole('tab', { name: 'Lifecycles' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Moves between statuses' }));
    const transitions = screen.getByRole('table', { name: 'Observed transitions' });
    expect(within(transitions).getAllByText('1,100').length).toBeGreaterThan(0);
    expect(within(transitions).queryByRole('columnheader', { name: /Issues|P90/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Latest changes' }));
    const latest = await screen.findByRole('table', { name: 'Latest transitions' });
    expect(within(latest).getByText('SUP-77')).toBeTruthy();
    // Every change came from a person, so a column saying so on each row is left out.
    expect(within(latest).queryByRole('columnheader', { name: 'Changed by' })).toBeNull();
  });
});

describe('import status', () => {
  it('follows a running import and refreshes when it finishes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let finished = false;
      respond({
        getOverview: () => (finished ? overview() : overview({ snapshot: null, importJob: job({ status: 'running', phase: 'fetching', importedCases: 300 }) })),
        getImportProgress: () => {
          finished = true;
          return job();
        },
      });
      render(<App />);
      expect(await screen.findByText(/300 of about 1,234 work items/)).toBeTruthy();
      await act(() => vi.advanceTimersByTimeAsync(2500));
      expect(await screen.findByText('3,456')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['failed', job({ status: 'failed', error: { code: 'PROJECT_ACCESS_DENIED', message: 'Jira denied access.' } }), /Jira denied access/],
    ['cancelled', job({ status: 'cancelled', importedCases: 100 }), /100 work items had been read/],
    ['stalled', job({ status: 'running', stalled: true }), /stopped making progress/],
    ['rate limited', job({ status: 'running', phase: 'fetching', waitingUntil: '2026-11-25T12:10:00.000Z' }), /Jira is limiting requests/],
  ])('explains a %s import', async (_name, importJob, text) => {
    respond({ getOverview: overview({ importJob }), getImportProgress: importJob });
    render(<App />);
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it('allows a restart when an import has stalled', async () => {
    respond({ getOverview: overview({ importJob: job({ status: 'running', stalled: true }) }) });
    render(<App />);
    expect((await screen.findByRole('button', { name: 'Import again' })).hasAttribute('disabled')).toBe(false);
  });
});

describe('errors and deletion', () => {
  it('shows a backend error and can retry', async () => {
    let fail = true;
    respond({ getOverview: () => (fail ? { ok: false, error: { code: 'PROJECT_ACCESS_DENIED', message: 'You do not have access.' } } : overview()) });
    render(<App />);
    expect(await screen.findByText('You do not have access.')).toBeTruthy();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('3,456')).toBeTruthy();
  });

  it('survives an unreachable backend', async () => {
    invoke.mockRejectedValue(new Error('network'));
    render(<App />);
    expect(await screen.findByText(/could not reach its backend/)).toBeTruthy();
  });

  it('reports a rejected import without losing the page', async () => {
    respond({ getOverview: overview(), beginImport: { ok: false, error: { code: 'IMPORT_ALREADY_RUNNING', message: 'An import is already running.' } } });
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Import again' }));
    expect(await screen.findByText('An import is already running.')).toBeTruthy();
    expect(screen.getByText('3,456')).toBeTruthy();
  });

  it('deletes only after confirmation', async () => {
    let deleted = false;
    respond({
      getOverview: () => (deleted ? overview({ snapshot: null, importJob: null }) : overview()),
      deleteProjectData: () => {
        deleted = true;
        return { deletedKeys: 3 };
      },
    });
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'More actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete Plaudit data' }));
    expect(calls('deleteProjectData')).toHaveLength(0);
    await userEvent.click(await screen.findByRole('button', { name: 'Delete data' }));
    await waitFor(() => expect(calls('deleteProjectData')).toEqual([{ projectId: '10042' }]));
    expect(await screen.findByText(/No history imported/)).toBeTruthy();
  });
});

describe('Rovo', () => {
  it('opens the Plaudit agent about this project', async () => {
    rovo.isEnabled.mockResolvedValue(true);
    respond({ getOverview: overview() });
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Ask Plaudit Analyst' }));
    expect(rovo.open).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'forge', agentKey: 'plaudit-analyst', agentName: 'Plaudit Analyst', prompt: expect.stringContaining('SUP') }),
    );
  });

  it.each([
    ['is turned off', () => rovo.isEnabled.mockResolvedValue(false)],
    ['cannot be checked', () => rovo.isEnabled.mockRejectedValue(new Error('unsupported'))],
    ['throws', () => rovo.isEnabled.mockImplementation(() => { throw new Error('no bridge'); })],
  ])('leaves the dashboard working when Rovo %s', async (_name, arrange) => {
    arrange();
    respond({ getOverview: overview() });
    render(<App />);
    expect(await screen.findByText('3,456')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ask Plaudit Analyst' })).toBeNull();
  });

  it('explains where to find the agent if chat will not open', async () => {
    rovo.isEnabled.mockResolvedValue(true);
    rovo.open.mockRejectedValue(new Error('x'));
    respond({ getOverview: overview() });
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Ask Plaudit Analyst' }));
    expect(await screen.findByText(/find Plaudit Analyst in the Rovo chat panel/)).toBeTruthy();
  });
});

describe('tags', () => {
  const tagged = { getOverview: overview(), getGroup: { group: BOOKING, snapshot: bookingSnapshot }, getLifecycles: lifecycles(), getRecentTransitions: [], getLifecycleGroups: noGroups };

  it('shows only work items with the chosen tag, and says so', async () => {
    respond(tagged);
    render(<App />);
    await pickTag();
    expect(await screen.findByText('777')).toBeTruthy();
    expect(screen.queryByText('3,456')).toBeNull();
    expect(screen.getByText('Work items tagged "booking-client"')).toBeTruthy();
    expect(calls('getGroup')).toEqual([{ projectId: '10042', groupId: BOOKING.id }]);
  });

  it('returns to all work items', async () => {
    respond(tagged);
    render(<App />);
    await pickTag();
    await userEvent.click(await screen.findByRole('button', { name: 'Clear filter' }));
    expect(await screen.findByText('3,456')).toBeTruthy();
  });

  it('never shows project figures while a tag is loading', async () => {
    let finish: (value: unknown) => void = () => {};
    respond({ ...tagged, getGroup: () => new Promise((resolve) => { finish = resolve; }) });
    render(<App />);
    await pickTag();
    expect(screen.queryByText('3,456')).toBeNull();
    await act(async () => finish({ group: BOOKING, snapshot: bookingSnapshot }));
    expect(await screen.findByText('777')).toBeTruthy();
  });

  it('shows what slows the chosen tag down, without reading a single task', async () => {
    respond(tagged);
    render(<App />);
    await pickTag();
    await userEvent.click(await screen.findByRole('tab', { name: 'Lifecycles' }));
    await userEvent.click(await screen.findByRole('button', { name: 'What slows work down' }));
    const card = screen.getByRole('region', { name: 'What slows work down' });
    expect(await within(card).findByText(/^80 finished work items/)).toBeTruthy();
    // The answer first, from the costliest detour.
    expect(within(card).getByText('75% of finished work takes the usual route, a median of 1.5 h. The costliest detour is Waiting for customer: 20% go through it and take 6 times as long.')).toBeTruthy();
    const table = within(card).getByRole('table', { name: 'Detours from the usual route' });
    const reopened = within(table).getByText('Reopened after Resolved').closest('tr')!;
    expect(within(reopened).getByText('8% (6)')).toBeTruthy();
    expect(within(reopened).getByText('20% longer')).toBeTruthy();
    expect(within(card).getByText('3 rarer detours (under 5 work items each) not shown.')).toBeTruthy();
    expect(calls('getLifecycles').at(-1)).toEqual({ projectId: '10042', offset: 0, limit: 0, groupId: BOOKING.id });
    // The list of each task's lifecycle is gone: the figures above say what it showed.
    expect(screen.queryByText('SUP-9')).toBeNull();
  });

  it('shows what slows all work down too', async () => {
    respond(tagged);
    render(<App />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Lifecycles' }));
    // It leads the tab, closed, and fetches nothing until it opens; then it is for all work items.
    const toggle = await screen.findByRole('button', { name: 'What slows work down' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByText('Where work leaves the usual route, and what it costs.')).toBeTruthy();
    expect(calls('getLifecycles')).toEqual([]);
    await userEvent.click(toggle);
    await waitFor(() => expect(calls('getLifecycles')).toEqual([{ projectId: '10042', offset: 0, limit: 0 }]));
  });

  it('asks for a new import when the stored routes predate what slows work down', async () => {
    const older = lifecycles();
    const { detours: _d, rareDetours: _r, ...paths } = older.paths!;
    respond({ ...tagged, getLifecycles: { ...older, paths } });
    render(<App />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Lifecycles' }));
    await userEvent.click(await screen.findByRole('button', { name: 'What slows work down' }));
    expect(await screen.findByText(/Import again to see what slows work down/)).toBeTruthy();
  });

  it('hides the project-wide activity list while filtered', async () => {
    respond(tagged);
    render(<App />);
    await pickTag();
    await userEvent.click(await screen.findByRole('tab', { name: 'Lifecycles' }));
    await screen.findByRole('button', { name: 'Moves between statuses' });
    expect(screen.queryByRole('button', { name: 'Latest changes' })).toBeNull();
  });

  it('asks for a new import when the stored one predates tags', async () => {
    respond({ getOverview: overview({ groups: null }) });
    render(<App />);
    expect(await screen.findByText('Import again to filter by tag.')).toBeTruthy();
  });

  it('explains a tag that has gone, with a way back', async () => {
    respond({ ...tagged, getGroup: { ok: false, error: { code: 'NOT_FOUND', message: 'That tag is not in the latest import.' } } });
    render(<App />);
    await pickTag();
    expect(await screen.findByText('That tag is not in the latest import.')).toBeTruthy();
    await userEvent.click(screen.getAllByRole('button', { name: 'Show all work items' })[0]!);
    expect(await screen.findByText('3,456')).toBeTruthy();
  });

  it('asks Rovo about the chosen tag', async () => {
    rovo.isEnabled.mockResolvedValue(true);
    respond(tagged);
    render(<App />);
    await pickTag();
    await userEvent.click(await screen.findByRole('button', { name: 'Ask Plaudit Analyst' }));
    expect(rovo.open.mock.calls[0]![0].prompt).toContain('with the tag "booking-client"');
  });
});

describe('summary and sample history', () => {
  const ready = { ...snapshot, readiness: { ready: true, measuredVisits: 2795, needed: 5, statusChanges: 3456, casesCreated: 1200 } };
  const notReady = { ...snapshot, readiness: { ready: false, measuredVisits: 0, needed: 5, statusChanges: 0, casesCreated: 30 } };

  it('leads with the answer, then offers to create a simulation', async () => {
    respond({ getOverview: overview({ snapshot: ready }), listSimulations: [], getSimulationSetup: { ok: false, error: { code: 'NOT_FOUND', message: 'Import again.' } } });
    render(<App />);
    expect(await screen.findByText(/^Half of finished work items took 1.5 hours or less/)).toBeTruthy();
    const summary = screen.getByRole('region', { name: 'Summary' });
    expect(within(summary).getByText('Where time goes')).toBeTruthy();
    expect(within(summary).getByText('Ready to simulate')).toBeTruthy();
    expect(await screen.findByText(/^No simulations yet/)).toBeTruthy();
    // A first visit is guided, and there is one way on.
    expect(screen.getByRole('region', { name: 'How Plaudit works' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Test a technology' })).toHaveLength(1);
    await userEvent.click(within(summary).getByRole('button', { name: 'Test a technology' }));
    expect(await screen.findByRole('tab', { name: 'Simulate', selected: true })).toBeTruthy();
    await waitFor(() => expect(calls('getSimulationSetup')).toEqual([{ projectId: '10042' }]));
  });

  it('explains why history cannot be simulated, and offers sample history to an administrator', async () => {
    respond({ getOverview: overview({ snapshot: notReady }), loadSampleHistory: job({ jobId: 'job-2', status: 'queued', phase: 'queued', importedCases: 0, sample: true }) });
    render(<App />);
    expect(await screen.findByText(/^No work item changed status in this period/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Test a technology' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'How Plaudit works' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Load sample history' }));
    expect(calls('loadSampleHistory')).toEqual([{ projectId: '10042' }]);
    expect(await screen.findByText('Waiting to start')).toBeTruthy();
  });

  it('explains thin history to someone who cannot import, without offering what they cannot do', async () => {
    respond({ getOverview: overview({ snapshot: notReady, permissions: { canView: true, canAdminister: false } }) });
    render(<App />);
    expect(await screen.findByText(/^No work item changed status in this period/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Load sample history' })).toBeNull();
  });

  it('never links sample issues to Jira, where they do not exist', async () => {
    respond({
      getOverview: overview({ snapshot: { ...ready, sample: true } }), getLifecycles: lifecycles(), getLifecycleGroups: noGroups,
      getRecentTransitions: [{ eventId: 'e', caseKey: 'SAMPLE-7', from: OPEN, to: DONE, timestamp: '2026-11-25T10:00:00.000Z', actorType: 'human' }],
    });
    render(<App />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Lifecycles' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Latest changes' }));
    expect(await screen.findByText('SAMPLE-7')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'SAMPLE-7' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'SAMPLE-7' })).toBeNull();
  });

  it('offers sample history on a project with nothing imported, to administrators only', async () => {
    respond({ getOverview: overview({ snapshot: null, importJob: null }) });
    const { unmount } = render(<App />);
    expect(await screen.findByRole('button', { name: 'Load sample history' })).toBeTruthy();
    unmount();
    respond({ getOverview: overview({ snapshot: null, importJob: null, permissions: { canView: true, canAdminister: false } }) });
    render(<App />);
    expect(await screen.findByText(/Only a project administrator can import/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Load sample history' })).toBeNull();
  });

  it('says plainly when the figures are sample history', async () => {
    respond({ getOverview: overview({ snapshot: { ...ready, sample: true } }) });
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Sample history' })).toBeTruthy();
    expect(screen.getByText("Sample, not this project's Jira")).toBeTruthy();
    // Importing your own history is one click from the notice, for the period chosen above.
    await userEvent.click(screen.getByRole('button', { name: 'Import history' }));
    await waitFor(() => expect(calls('beginImport')).toHaveLength(1));
  });

  it('keeps detail closed until asked, but shows data problems without being asked', async () => {
    respond({ getOverview: overview() });
    render(<App />);
    const breakdowns = await screen.findByRole('button', { name: 'Breakdowns' });
    expect(breakdowns.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('table', { name: 'Work types' })).toBeNull();
    await userEvent.click(breakdowns);
    expect(screen.getByRole('table', { name: 'Work types' })).toBeTruthy();
    // The snapshot has a critical warning, so its detail is already open.
    expect(screen.getByRole('button', { name: 'About this data' }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('region', { name: 'Data quality' })).toBeTruthy();
  });

  it('nests cards under their section headings', async () => {
    respond({ getOverview: overview() });
    render(<App />);
    const section = await screen.findByRole('region', { name: 'Where time goes' });
    expect(within(section).getByRole('heading', { level: 3, name: 'Time spent in each status' })).toBeTruthy();
  });
});

describe('loading', () => {
  it('shows the shape of the overview at once on the first load, under the title and project that need no wait', async () => {
    let finish: (value: unknown) => void = () => {};
    respond({ getOverview: () => new Promise((resolve) => { finish = resolve; }) });
    render(<App />);
    expect(screen.getByText("Loading this project's workflow")).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Plaudit' })).toBeTruthy();
    expect(screen.getByLabelText('Project')).toBeTruthy();
    await act(async () => finish(overview()));
    expect(await screen.findByText('3,456')).toBeTruthy();
    expect(screen.queryByText("Loading this project's workflow")).toBeNull();
  });

  it('keeps the tabs while a tag loads, and fills them with placeholders', async () => {
    let finish: (value: unknown) => void = () => {};
    respond({ getOverview: overview(), getGroup: () => new Promise((resolve) => { finish = resolve; }), getLifecycles: lifecycles(), getRecentTransitions: [] });
    render(<App />);
    await pickTag();
    expect(screen.getByRole('tab', { name: 'Overview' })).toBeTruthy();
    expect(await screen.findByText('Loading work items tagged "booking-client"')).toBeTruthy();
    expect(screen.queryByText('3,456')).toBeNull();
    await act(async () => finish({ group: BOOKING, snapshot: bookingSnapshot }));
    expect(await screen.findByText('777')).toBeTruthy();
  });

  it('keeps deleting in a menu that closes with Escape and returns focus', async () => {
    respond({ getOverview: overview() });
    render(<App />);
    const more = await screen.findByRole('button', { name: 'More actions' });
    await userEvent.click(more);
    const item = screen.getByRole('menuitem', { name: 'Delete Plaudit data' });
    expect(document.activeElement).toBe(item);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(more);
  });

  it('keeps the figures readable while they refresh, with a note instead of dimming', async () => {
    let calls = 0;
    let finish: (value: unknown) => void = () => {};
    respond({
      getOverview: () => {
        calls += 1;
        return calls === 1 ? overview() : new Promise((resolve) => { finish = resolve; });
      },
      deleteProjectData: { deletedKeys: 1 },
    });
    render(<App />);
    expect(await screen.findByText('3,456')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete Plaudit data' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Delete data' }));
    expect(await screen.findByText('Updating figures')).toBeTruthy();
    expect(screen.getByText('3,456')).toBeTruthy();
    await act(async () => finish(overview()));
    await waitFor(() => expect(screen.queryByText('Updating figures')).toBeNull());
  });
});

describe('lifecycles by group', () => {
  const group = (id: string, name: string, cases: number, median: number) => ({
    id, name, cases, completed: cases - 2, reopened: 3, distinctPaths: 3,
    cycleTimeSeconds: { n: cases - 2, mean: median, median, p90: median * 3, min: 60, max: median * 5 },
    timeByStatus: [{ state: OPEN, share: 0.7, medianSeconds: 3600 }, { state: { name: 'Waiting for customer', category: 'in_progress' as const }, share: 0.3, medianSeconds: 7200 }],
    commonPath: { path: [OPEN, DONE], share: 0.8, cases: cases - 4 },
  });
  const ONBOARDING = { id: 'aaaaaaaaaaaaaaaa', kind: 'tag' as const, name: 'onboarding', cases: 40 };
  const grouped = {
    kind: 'tag', total: 1234, omitted: 0, ungrouped: 1070,
    groups: [
      { ...group(BOOKING.id, 'booking-client', 124, 36_000), costliestDetour: { kind: 'extra' as const, state: { name: 'Waiting for customer', category: 'in_progress' as const }, cases: 20, share: 0.164, cycleTimeSeconds: { n: 20, mean: 41_000, median: 41_000, p90: 90_000, min: 600, max: 100_000 }, timesUsual: 4.1 } },
      group(ONBOARDING.id, 'onboarding', 40, 90_000),
    ],
    paths: lifecycles().paths,
  };
  const withGroups = {
    getOverview: overview({ groups: { ...groups, groups: [BOOKING, ONBOARDING, ...groups.groups.slice(1)] } }),
    getLifecycleGroups: grouped,
    getLifecycles: lifecycles(),
    getRecentTransitions: [],
  };

  it('keeps every tag inside one closed Common lifecycles section, with the grouping choice inside it', async () => {
    respond(withGroups);
    render(<App />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Lifecycles' }));
    // Both sections are closed, and nothing is fetched for them until they open.
    expect(await screen.findByRole('button', { name: 'What slows work down' })).toBeTruthy();
    const toggle = screen.getByRole('button', { name: 'Common lifecycles' });
    expect(screen.getByText(/^How each tag, .*moves from start to finish\.$/)).toBeTruthy();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(calls('getLifecycleGroups')).toEqual([]);
    expect(screen.queryByLabelText('Work type')).toBeNull();
    await userEvent.click(toggle);
    const section = screen.getByRole('region', { name: 'Common lifecycles' });
    expect(within(section).getByRole('group', { name: 'Group by' })).toBeTruthy();
    expect(within(section).queryByLabelText('No grouping')).toBeNull();
    expect(await within(section).findByRole('heading', { level: 3, name: 'booking-client' })).toBeTruthy();
    expect(within(section).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Notes on tags', 'Compare tags', 'booking-client', 'onboarding']);
    // The notes sit under the grouping choice and their own heading, above the chart and the groups.
    const note = within(section).getByText(/1,070 of 1,234 work items have no tag/);
    expect(within(section).getByRole('heading', { name: 'Notes on tags' }).compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(note.compareDocumentPosition(within(section).getByRole('heading', { name: 'Compare tags' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The chart compares time to finish first, slowest first; each group's own figures are text only.
    const rows = () => within(within(section).getByRole('table', { name: 'Compare tags, as a table' })).getAllByRole('row').map((row) => row.textContent);
    expect(rows()).toEqual(['TagFinishedMedian1 in 10 over', 'onboarding3825 h3.1 d', 'booking-client12210 h30 h']);
    expect(section.querySelector('.lgroup .bar-fill')).toBeNull();
    await userEvent.click(within(section).getByLabelText('Where time goes'));
    expect(rows()).toEqual(['TagOpenWaiting for customer', 'booking-client70%30%', 'onboarding70%30%']);
    await userEvent.click(within(section).getByLabelText('Costliest detour'));
    expect(rows()).toEqual(['TagCostliest detourShare of finishedExtra time', 'booking-clientWaiting for customer16%+8.6 h', 'onboardingNone commonUnknown']);
    // Each group in full, with no arrow of its own.
    expect(within(section).queryByRole('button', { name: 'booking-client' })).toBeNull();
    expect(within(section).getByText('124 work items, 122 finished, 2% reopened')).toBeTruthy();
    expect(within(section).getByText('median, 1 in 10 over 30 h')).toBeTruthy();
    expect(within(section).getByText(': 16% of finished, 4.1 times as long')).toBeTruthy();
    expect(within(section).getByText(/1,070 of 1,234 work items have no tag/)).toBeTruthy();
    expect(calls('getLifecycleGroups')).toEqual([{ projectId: '10042', kind: 'tag' }]);
  });

  it('switches to work types inside the section, with no filter button on each group', async () => {
    respond(withGroups);
    render(<App />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Lifecycles' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Common lifecycles' }));
    await screen.findByRole('heading', { level: 3, name: 'booking-client' });
    await userEvent.click(screen.getByLabelText('Work type'));
    await waitFor(() => expect(calls('getLifecycleGroups').at(-1)).toEqual({ projectId: '10042', kind: 'type' }));
    expect(screen.getByRole('button', { name: 'Common lifecycles' }).getAttribute('aria-expanded')).toBe('true');
    await userEvent.click(screen.getByLabelText('Tag'));
    await screen.findByRole('heading', { level: 3, name: 'booking-client' });
    expect(screen.queryByRole('button', { name: /^Filter to / })).toBeNull();
  });
});

describe('the header and its choices', () => {
  const projects = [
    { id: '10042', key: 'SUP', name: 'Support', typeKey: 'service_desk' },
    { id: '20001', key: 'BIL', name: 'Billing', typeKey: 'software' },
  ];

  it('keeps the actions beside the title, and the choices on one line below it, each labelled', async () => {
    rovo.isEnabled.mockResolvedValue(true);
    respond({ getOverview: overview() });
    render(<App />);
    const actions = (await screen.findByRole('button', { name: 'Ask Plaudit Analyst' })).closest('.header-actions')!;
    expect(within(actions as HTMLElement).getByRole('button', { name: 'Import again' })).toBeTruthy();
    expect(actions.closest('.app-header')!.querySelector('h1')!.textContent).toBe('Plaudit');
    // Deleting sits last, in a menu of its own, and nothing is pinned to the foot of the page any more.
    expect(within(actions as HTMLElement).getAllByRole('button').map((b) => b.textContent || b.getAttribute('aria-label'))).toEqual(['Ask Plaudit Analyst', 'Import again', 'More actions']);
    expect(document.querySelector('.app-footer')).toBeNull();
    const bar = screen.getByRole('group', { name: 'What Plaudit shows' });
    expect([...bar.querySelectorAll('label.scope-label')].map((l) => l.textContent)).toEqual(['Project', 'Period to import', 'Filter']);
    expect(within(bar).getByLabelText('Project')).toBeTruthy();
  });

  it('lists projects with their key and type, and opens the one chosen', async () => {
    respond({ getOverview: overview(), listProjects: (p: { query: string }) => projects.filter((x) => `${x.name} ${x.key}`.toLowerCase().includes(p.query.toLowerCase())) });
    render(<App />);
    await userEvent.click(await screen.findByLabelText('Project'));
    expect(await screen.findByText('BIL · Software project')).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Project'), 'bil');
    await waitFor(() => expect(calls('listProjects')).toContainEqual({ query: 'bil' }));
    await userEvent.click(await screen.findByText('Billing'));
    await waitFor(() => expect(calls('getOverview')).toContainEqual({ projectId: '20001' }));
  });

  it('imports the period chosen, with each choice showing where it starts', async () => {
    respond({ getOverview: overview(), beginImport: job({ status: 'queued', phase: 'queued' }) });
    render(<App />);
    await userEvent.click(await screen.findByLabelText('Period to import'));
    expect(screen.getAllByText(/^From .* to today$/)).toHaveLength(4);
    await userEvent.click(screen.getByText('Last 365 days'));
    await userEvent.click(screen.getByRole('button', { name: 'Import again' }));
    expect(calls('beginImport')).toEqual([{ projectId: '10042', days: 365 }]);
  });

  it('takes a custom range only when the first day comes first', async () => {
    respond({ getOverview: overview(), beginImport: job({ status: 'queued', phase: 'queued' }) });
    render(<App />);
    await userEvent.click(await screen.findByLabelText('Period to import'));
    await userEvent.click(screen.getByText('Custom range'));
    expect(screen.getByRole('button', { name: 'Import again' }).hasAttribute('disabled')).toBe(true);
    await userEvent.type(screen.getByLabelText('From'), '2026-11-20');
    await userEvent.type(screen.getByLabelText('To'), '2026-11-01');
    expect(screen.getByText('The first day must come before the last.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Import again' }).hasAttribute('disabled')).toBe(true);
    await userEvent.clear(screen.getByLabelText('From'));
    await userEvent.type(screen.getByLabelText('From'), '2026-10-01');
    await userEvent.click(screen.getByRole('button', { name: 'Import again' }));
    expect(calls('beginImport')).toEqual([{ projectId: '10042', from: new Date('2026-10-01T00:00:00').toISOString(), to: new Date('2026-11-01T23:59:59').toISOString() }]);
  });

  it('offers no period to someone who cannot import', async () => {
    respond({ getOverview: overview({ permissions: { canView: true, canAdminister: false } }) });
    render(<App />);
    await screen.findByLabelText('Project');
    expect(screen.queryByLabelText('Period to import')).toBeNull();
  });
});

describe('groupings and priorities that say something', () => {
  it('leaves out a grouping that splits the work exactly as work types do', async () => {
    const requestType = { id: 'bbbbbbbbbbbbbbbb', kind: 'request_type' as const, name: 'Get help', cases: 900 };
    respond({ getOverview: overview({ groups: { ...groups, groups: [...groups.groups, requestType] } }), getLifecycleGroups: noGroups, getLifecycles: lifecycles(), getRecentTransitions: [] });
    render(<App />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Lifecycles' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Common lifecycles' }));
    expect(await screen.findByLabelText('Work type')).toBeTruthy();
    expect(screen.queryByLabelText('Request type')).toBeNull();
  });

  it('answers whether priority changes how long work takes', async () => {
    const times = (median: number) => ({ n: 20, mean: median, median, p90: median * 2, min: 60, max: median * 4 });
    const priorityTimes = [
      { name: 'Medium', finished: 40, cycleTimeSeconds: times(36_000) },
      { name: 'High', finished: 12, cycleTimeSeconds: times(7_200) },
      { name: 'Low', finished: 3, cycleTimeSeconds: times(90_000) },
    ];
    respond({ getOverview: overview({ snapshot: { ...snapshot, priorityTimes } }), getLifecycleGroups: noGroups, getLifecycles: lifecycles(), getRecentTransitions: [] });
    render(<App />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Lifecycles' }));
    // The answer shows before the section is opened; too few finished Low tasks to count.
    expect(await screen.findByText('High finishes fastest, in a median of 2 h; Medium takes 10 h.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Time to finish by priority' }));
    const table = screen.getByRole('table', { name: 'Time to finish by priority' });
    expect(within(table).queryByText('Low')).toBeNull();
  });
});

describe('how work flows, advanced', () => {
  const ONBOARDING = { id: 'aaaaaaaaaaaaaaaa', kind: 'tag' as const, name: 'onboarding', cases: 40 };
  const week = (i: number, arrivals: number, completions: number, openAtEnd = 10) => ({ weekStart: new Date(Date.UTC(2026, 7, 31 + 7 * i)).toISOString(), arrivals, completions, openAtEnd, partial: false });
  const series = (counts: [number, number, number][]) => counts.map(([a, c, o], i) => week(i, a, c, o));
  const total = series(Array.from({ length: 8 }, (_, i) => [i < 4 ? 15 : 26, i < 4 ? 12 : 20, 12] as [number, number, number]));
  const breakdown = {
    kind: 'tag', omitted: 0, rest: null,
    series: [
      { id: BOOKING.id, name: 'booking-client', cases: 124, weekly: series(Array.from({ length: 8 }, (_, i) => [i < 4 ? 10 : 20, 8, i < 7 ? 3 : 7] as [number, number, number])) },
      { id: ONBOARDING.id, name: 'onboarding', cases: 40, weekly: series(Array.from({ length: 8 }, (_, i) => [i < 4 ? 5 : 6, i < 4 ? 4 : 12, 2] as [number, number, number])) },
    ],
  };
  const responders = {
    getOverview: overview({ snapshot: { ...snapshot, weekly: total }, groups: { ...groups, groups: [BOOKING, ONBOARDING, ...groups.groups.slice(1)] } }),
    getWeeklyBreakdown: breakdown,
    getGroup: { group: BOOKING, snapshot: bookingSnapshot },
  };

  it('widens one chart and splits it by tag, with a table for each line', async () => {
    respond(responders);
    render(<App />);
    const created = await screen.findByRole('region', { name: 'Created and completed' });
    expect(calls('getWeeklyBreakdown')).toEqual([]);
    await userEvent.click(within(created).getByRole('button', { name: 'Advanced' }));
    expect(within(created).getByRole('button', { name: 'Hide advanced' }).getAttribute('aria-expanded')).toBe('true');
    expect(within(created).getByLabelText('Break down by')).toBeTruthy();
    const table = await within(created).findByRole('table', { name: 'Created a week, by tag' });
    expect(within(table).getAllByRole('row').map((row) => row.textContent)).toEqual(['TagFirst 4 weeksLast 4 weeksChange', 'booking-client1020+100%', 'onboarding56+20%']);
    expect(within(created).getByText('A work item can have several tags, so the lines can add up to more than the total.')).toBeTruthy();
    expect(calls('getWeeklyBreakdown')).toEqual([{ projectId: '10042', kind: 'tag' }]);

    // The table says what changed; no summary sits above it.
    expect(within(created).queryByText(/changed most/)).toBeNull();
    await userEvent.click(within(created).getByLabelText('Completed'));
    const completed = within(created).getByRole('table', { name: 'Completed a week, by tag' });
    expect(within(completed).getAllByRole('row').map((row) => row.textContent)).toEqual(['TagFirst 4 weeksLast 4 weeksChange', 'booking-client88About the same', 'onboarding412+200%']);

    // The other chart widens instead, from the figures already fetched.
    const backlog = screen.getByRole('region', { name: 'Open backlog' });
    await userEvent.click(within(backlog).getByRole('button', { name: 'Advanced' }));
    expect(within(created).getByRole('button', { name: 'Advanced' })).toBeTruthy();
    expect(within(created).queryByLabelText('Break down by')).toBeNull();
    expect(within(backlog).getByRole('table', { name: 'Open work items, by tag' })).toBeTruthy();
    expect(within(backlog).queryByText(/has the most open work/)).toBeNull();
    expect(calls('getWeeklyBreakdown')).toHaveLength(1);
  });

  it('offers no breakdown while a filter is on, since one group has no groups to compare', async () => {
    respond(responders);
    render(<App />);
    await pickTag();
    const created = await screen.findByRole('region', { name: 'Created and completed' });
    await userEvent.click(within(created).getByRole('button', { name: 'Advanced' }));
    expect(within(created).getByText('Clear the filter to break this down by work type, component, or tag.')).toBeTruthy();
    expect(within(created).queryByLabelText('Break down by')).toBeNull();
    expect(calls('getWeeklyBreakdown')).toEqual([]);
  });
});

describe('organization', () => {
  const structure = {
    people: 9, sample: false,
    roles: [
      { id: 'role-1', states: ['Open', 'Triage'], people: 3, share: 0.42, shared: false },
      { id: 'role-2', states: ['In progress', 'Escalated'], people: 5, share: 0.37, shared: false },
      { id: 'role-3', states: ['Open', 'Triage', 'In progress', 'Escalated'], people: 1, share: 0.21, shared: true },
    ],
    statuses: [
      { name: 'Open', people: 4, moves: 600 }, { name: 'Triage', people: 4, moves: 590 },
      { name: 'In progress', people: 6, moves: 900 }, { name: 'Escalated', people: 1, moves: 50 },
    ],
    reassignments: { total: 701, perWorkItem: 1.08 },
    blocked: { workItems: 17, share: 0.026, heldHours: 3.2, outside: 0 },
    children: { workItems: 102, share: 0.157, heldHours: 29, outside: 3 },
    links: { workItems: 92, share: 0.142, types: [{ name: 'relates to', count: 56 }, { name: 'duplicates', count: 19 }] },
  };
  const organization = {
    context: {
      fetchedAt: '2026-11-25T12:00:00.000Z', reachable: true, people: 12, sampledWorkItems: 20, workItemsWithGoals: 0, goals: [], workItemsWithPullRequests: 0,
      pullRequests: { open: 0, merged: 0, declined: 0, other: 0 }, workItemsWithDeployments: 0, deployments: { total: 0, production: 0, failed: 0 }, notes: [],
      teams: [{ name: 'Service desk', members: 12, membersComplete: true, otherProjects: [{ key: 'BILL', name: 'Billing' }], moreProjects: false }],
    },
    insights: ['Service desk also works in 1 other project (Billing), so only part of its time goes to this one.'],
  };

  it('is its own tab, read from Atlassian only once it opens, with who does the work and how it connects', async () => {
    respond({ getOverview: overview(), getWorkStructure: structure, getOrganizationContext: organization });
    render(<App />);
    await screen.findByRole('tab', { name: 'Organization' });
    expect(screen.queryByRole('heading', { name: 'Teams and goals' })).toBeNull();
    expect(calls('getOrganizationContext')).toEqual([]);
    expect(calls('getWorkStructure')).toEqual([]);
    await userEvent.click(screen.getByRole('tab', { name: 'Organization' }));
    const summary = await screen.findByRole('region', { name: 'Summary' });
    expect(await within(summary).findByText('9 people moved this project\'s work, in 2 groups that pass it between them.')).toBeTruthy();
    expect(within(summary).getByText('One person works across all 4 statuses and makes 21% of all moves.')).toBeTruthy();
    expect(within(summary).getByText('Only one person moves work out of Escalated.')).toBeTruthy();
    expect(within(summary).getByText('Agree who covers Escalated when that person is away.')).toBeTruthy();
    // Loaded without a button, as the person viewing.
    expect(await screen.findByText(/Service desk also works in 1 other project/)).toBeTruthy();
    expect(calls('getOrganizationContext')).toEqual([{ projectId: '10042' }]);
    expect(within(screen.getByRole('table', { name: 'Linked teams' })).getByText('Billing')).toBeTruthy();
    const groupsTable = screen.getByRole('table', { name: 'Groups' });
    expect(within(groupsTable).getByText('Group A')).toBeTruthy();
    expect(within(groupsTable).getByText('Every status')).toBeTruthy();
    expect(within(screen.getByRole('table', { name: 'Cover for each status' })).getByText('One person')).toBeTruthy();
    expect(within(screen.getByRole('group', { name: 'Part of a larger item' })).getByText('The larger item waits a median 29 h for its last part')).toBeTruthy();
    expect(screen.getByText('14% of work items link to another. 19 are duplicates: the same request raised twice.')).toBeTruthy();
    expect(screen.getByText(/^3 work items link to work Plaudit did not import/)).toBeTruthy();

    // Back and forth between tabs reads Atlassian once.
    await userEvent.click(screen.getByRole('tab', { name: 'Overview' }));
    await userEvent.click(screen.getByRole('tab', { name: 'Organization' }));
    await screen.findByText(/Service desk also works in/);
    expect(calls('getOrganizationContext')).toHaveLength(1);
  });
});
