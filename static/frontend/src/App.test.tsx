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
  paths: { completedCases: 80, distinctPaths: 12, variants: [{ path: [OPEN, DONE], cases: 60, share: 0.75, cycleTimeSeconds: summary }] },
  ...extra,
});
const noGroups = { kind: 'tag', groups: [], total: 0, omitted: 0, ungrouped: 0, paths: null };
const pickTag = async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'Show tasks with All tasks' }));
  await userEvent.click(await screen.findByRole('button', { name: 'booking-client 124 tasks' }));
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
    expect(screen.getByText(/does not read descriptions, and never changes issues/)).toBeTruthy();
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
    expect(screen.getByText(/This is not labor time/)).toBeTruthy();
    expect(screen.getByText(/Live monitoring is not enabled/)).toBeTruthy();
  });

  it('says cycle time is unknown instead of showing zero', async () => {
    respond({ getOverview: overview({ snapshot: { ...snapshot, cycleTimeSeconds: null } }) });
    render(<App />);
    const tile = await screen.findByRole('group', { name: 'Time to finish' });
    expect(within(tile).getByText('Unknown')).toBeTruthy();
    expect(within(tile).getByText('No issue was completed')).toBeTruthy();
    expect(screen.getByText(/^No issue was finished in this period/)).toBeTruthy();
  });

  it('leaves done statuses out of time spent, since work does not wait there', async () => {
    respond({ getOverview: overview() });
    render(<App />);
    const card = await screen.findByRole('region', { name: 'Time spent in each status' });
    expect(within(card).getByText('Open')).toBeTruthy();
    expect(within(card).queryByText('Resolved')).toBeNull();
  });

  it('offers the chart numbers as a table', async () => {
    respond({ getOverview: overview() });
    render(<App />);
    const card = await screen.findByRole('region', { name: 'Created and completed' });
    await userEvent.click(within(card).getByRole('button', { name: 'View as table' }));
    expect(within(card).getByText('Partial')).toBeTruthy();
  });

  it('lists observed transitions on the second tab', async () => {
    respond({ getOverview: overview(), getRecentTransitions: [{ eventId: 'e', caseKey: 'SUP-9', from: OPEN, to: DONE, timestamp: '2026-11-25T10:00:00.000Z', actorType: 'human' }] });
    render(<App />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Workflow' }));
    expect(await screen.findByText('SUP-9')).toBeTruthy();
    expect(screen.getAllByText('1,100').length).toBeGreaterThan(0);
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
      expect(await screen.findByText(/300 of about 1,234 issues/)).toBeTruthy();
      await act(() => vi.advanceTimersByTimeAsync(2500));
      expect(await screen.findByText('3,456')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['failed', job({ status: 'failed', error: { code: 'PROJECT_ACCESS_DENIED', message: 'Jira denied access.' } }), /Jira denied access/],
    ['cancelled', job({ status: 'cancelled', importedCases: 100 }), /100 issues had been read/],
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
    await userEvent.click(await screen.findByRole('button', { name: /Delete Plaudit data/ }));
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

  it('shows only tasks with the chosen tag, and says so', async () => {
    respond(tagged);
    render(<App />);
    await pickTag();
    expect(await screen.findByText('777')).toBeTruthy();
    expect(screen.queryByText('3,456')).toBeNull();
    expect(screen.getByText('Tasks tagged "booking-client"')).toBeTruthy();
    expect(calls('getGroup')).toEqual([{ projectId: '10042', groupId: BOOKING.id }]);
  });

  it('returns to all tasks', async () => {
    respond(tagged);
    render(<App />);
    await pickTag();
    await userEvent.click(await screen.findByRole('button', { name: 'Show all tasks' }));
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

  it('shows each task step by step, and the common routes', async () => {
    respond(tagged);
    render(<App />);
    await pickTag();
    await userEvent.click(await screen.findByRole('tab', { name: 'Lifecycles' }));
    expect(await screen.findByText('SUP-9')).toBeTruthy();
    expect(screen.getByText('75%')).toBeTruthy();
    expect(screen.getByText(/11 less common routes/)).toBeTruthy();
    expect(calls('getLifecycles').at(-1)).toEqual({ projectId: '10042', offset: 0, groupId: BOOKING.id });
  });

  it('shows lifecycles for all tasks too', async () => {
    respond(tagged);
    render(<App />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Lifecycles' }));
    await userEvent.click(await screen.findByLabelText('No grouping'));
    expect(await screen.findByText('SUP-9')).toBeTruthy();
    expect(calls('getLifecycles')).toEqual([{ projectId: '10042', offset: 0 }]);
  });

  it('loads more tasks without repeating any', async () => {
    const second = { ...lifecycles().items[0]!, caseKey: 'SUP-10' };
    respond({ ...tagged, getLifecycles: ({ offset }: { offset: number }) => (offset === 0 ? lifecycles({ nextOffset: 25, total: 30 }) : lifecycles({ items: [second], paths: null })) });
    render(<App />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Lifecycles' }));
    await userEvent.click(await screen.findByLabelText('No grouping'));
    await userEvent.click(await screen.findByRole('button', { name: /Load more/ }));
    expect(await screen.findByText('SUP-10')).toBeTruthy();
    expect(screen.getAllByText('SUP-9')).toHaveLength(1);
    expect(screen.getByText('75%')).toBeTruthy();
  });

  it('says when a time is unknown or a task is still open', async () => {
    const item = { ...lifecycles().items[0]!, completedAt: null, reliable: false, totalSeconds: 3600, steps: [{ state: OPEN, seconds: null, ongoing: false }, { state: { name: 'Doing', category: 'in_progress' as const }, seconds: 3600, ongoing: true }] };
    respond({ ...tagged, getLifecycles: lifecycles({ items: [item] }) });
    render(<App />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Lifecycles' }));
    await userEvent.click(await screen.findByLabelText('No grouping'));
    expect(await screen.findByText('time unknown')).toBeTruthy();
    expect(screen.getAllByText('1 h so far').length).toBeGreaterThan(0);
    expect(screen.getByText(/contradicts itself/)).toBeTruthy();
  });

  it('hides the project-wide activity list while filtered', async () => {
    respond(tagged);
    render(<App />);
    await pickTag();
    await userEvent.click(await screen.findByRole('tab', { name: 'Workflow' }));
    expect(screen.queryByText('Latest transitions')).toBeNull();
  });

  it('asks for a new import when the stored one predates tags', async () => {
    respond({ getOverview: overview({ groups: null }) });
    render(<App />);
    expect(await screen.findByText(/Import again to look at tasks by tag/)).toBeTruthy();
  });

  it('explains a tag that has gone, with a way back', async () => {
    respond({ ...tagged, getGroup: { ok: false, error: { code: 'NOT_FOUND', message: 'That tag is not in the latest import.' } } });
    render(<App />);
    await pickTag();
    expect(await screen.findByText('That tag is not in the latest import.')).toBeTruthy();
    await userEvent.click(screen.getAllByRole('button', { name: 'Show all tasks' })[0]!);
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
    expect(await screen.findByText(/^Half of the issues finished in this period took 1.5 hours or less/)).toBeTruthy();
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
    const item = { ...lifecycles().items[0]!, caseKey: 'SAMPLE-7' };
    respond({ getOverview: overview({ snapshot: { ...ready, sample: true } }), getLifecycles: lifecycles({ items: [item] }), getRecentTransitions: [], getLifecycleGroups: noGroups });
    render(<App />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Lifecycles' }));
    await userEvent.click(await screen.findByLabelText('No grouping'));
    expect(await screen.findByText('SAMPLE-7')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'SAMPLE-7' })).toBeNull();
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
    expect(await screen.findByText('You are looking at sample history')).toBeTruthy();
    expect(screen.getByText("Sample history Plaudit generated, not this project's Jira")).toBeTruthy();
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
  it('shows the shape of the overview while the first answer is slow, and nothing for a quick one', async () => {
    let finish: (value: unknown) => void = () => {};
    respond({ getOverview: () => new Promise((resolve) => { finish = resolve; }) });
    render(<App />);
    expect(screen.queryByText("Loading this project's workflow")).toBeNull();
    expect(await screen.findByText("Loading this project's workflow")).toBeTruthy();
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
    expect(await screen.findByText('Loading tasks tagged "booking-client"')).toBeTruthy();
    expect(screen.queryByText('3,456')).toBeNull();
    await act(async () => finish({ group: BOOKING, snapshot: bookingSnapshot }));
    expect(await screen.findByText('777')).toBeTruthy();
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
    await userEvent.click(screen.getByRole('button', { name: /Delete Plaudit data/ }));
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
    groups: [group(BOOKING.id, 'booking-client', 124, 36_000), group(ONBOARDING.id, 'onboarding', 40, 90_000)],
    paths: lifecycles().paths,
  };
  const withGroups = {
    getOverview: overview({ groups: { ...groups, groups: [BOOKING, ONBOARDING, ...groups.groups.slice(1)] } }),
    getLifecycleGroups: grouped,
    getLifecycles: lifecycles(),
    getRecentTransitions: [],
  };

  it('groups tasks by tag, with how each group moves, and opens a group to its tasks', async () => {
    respond(withGroups);
    render(<App />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Lifecycles' }));
    expect(await screen.findByRole('region', { name: 'Lifecycles by tag' })).toBeTruthy();
    expect(calls('getLifecycleGroups')).toEqual([{ projectId: '10042', kind: 'tag' }]);
    expect(await screen.findByText('124 tasks, 122 finished, 2% reopened')).toBeTruthy();
    expect(screen.getByText('10 h')).toBeTruthy();
    expect(screen.getByText('median, 1 in 10 over 30 h')).toBeTruthy();
    expect(screen.getAllByText('70%').length).toBe(2);
    expect(screen.getByText(/1,070 of 1,234 tasks have no tag/)).toBeTruthy();
    // No task is fetched until a group is opened.
    expect(calls('getLifecycles')).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'booking-client' }));
    expect(screen.getByRole('button', { name: 'booking-client' }).getAttribute('aria-expanded')).toBe('true');
    expect(await screen.findByText('SUP-9')).toBeTruthy();
    expect(calls('getLifecycles')).toEqual([{ projectId: '10042', offset: 0, groupId: BOOKING.id }]);
  });

  it('orders groups by how long they take, on request', async () => {
    respond(withGroups);
    render(<App />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Lifecycles' }));
    await screen.findByText('124 tasks, 122 finished, 2% reopened');
    const names = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent).filter((t) => t === 'booking-client' || t === 'onboarding');
    expect(names()).toEqual(['booking-client', 'onboarding']);
    await userEvent.click(screen.getByLabelText('Slowest to finish'));
    expect(names()).toEqual(['onboarding', 'booking-client']);
  });

  it('switches to work types, and can narrow every tab to one group', async () => {
    respond(withGroups);
    render(<App />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Lifecycles' }));
    await screen.findByText('124 tasks, 122 finished, 2% reopened');
    await userEvent.click(screen.getByLabelText('Work type'));
    await waitFor(() => expect(calls('getLifecycleGroups').at(-1)).toEqual({ projectId: '10042', kind: 'type' }));
    await userEvent.click(screen.getByLabelText('Tag'));
    await userEvent.click(await screen.findByRole('button', { name: 'onboarding' }));
    respond({ ...withGroups, getGroup: { group: ONBOARDING, snapshot: bookingSnapshot } });
    await userEvent.click(screen.getByRole('button', { name: 'Show only these tasks on every tab' }));
    expect(await screen.findByText('Tasks tagged "onboarding"')).toBeTruthy();
  });
});

describe('choosing what Plaudit shows, each on its own page', () => {
  const projects = [
    { id: '10042', key: 'SUP', name: 'Support', typeKey: 'service_desk' },
    { id: '20001', key: 'BIL', name: 'Billing', typeKey: 'software' },
  ];

  it('keeps the actions beside the title, and the choices on one line below it, each with a label', async () => {
    rovo.isEnabled.mockResolvedValue(true);
    respond({ getOverview: overview() });
    render(<App />);
    const actions = (await screen.findByRole('button', { name: 'Ask Plaudit Analyst' })).closest('.header-actions')!;
    expect(within(actions as HTMLElement).getByRole('button', { name: 'Import again' })).toBeTruthy();
    expect(actions.closest('.app-header')!.querySelector('h1')!.textContent).toBe('Plaudit');
    const bar = screen.getByRole('group', { name: 'What Plaudit shows' });
    expect(within(bar).getAllByRole('button').map((b) => b.getAttribute('aria-labelledby') && b.textContent)).toEqual(['Support (SUP)', 'Last 90 days', 'All tasks']);
    expect(within(bar).getByText('Period to import')).toBeTruthy();
  });

  it('finds and opens another project, then returns focus to where it was opened', async () => {
    respond({ getOverview: overview(), listProjects: (p: { query: string }) => projects.filter((x) => `${x.name} ${x.key}`.toLowerCase().includes(p.query.toLowerCase())) });
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Project Support (SUP)' }));
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Project' }));
    expect(screen.queryByRole('tab', { name: 'Overview' })).toBeNull();
    expect((await screen.findByRole('button', { name: 'Support SUP · Service project' })).getAttribute('aria-current')).toBe('true');
    await userEvent.type(screen.getByLabelText('Find a project by name or key'), 'bil');
    await waitFor(() => expect(calls('listProjects')).toContainEqual({ query: 'bil' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Support/ })).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Billing BIL · Software project' }));
    await waitFor(() => expect(calls('getOverview')).toContainEqual({ projectId: '20001' }));
    expect(screen.queryByRole('heading', { name: 'Project' })).toBeNull();
    await waitFor(() => expect(document.activeElement!.id).toBe('scope-project'));
  });

  it('imports the period chosen on its own page, including a custom range', async () => {
    respond({ getOverview: overview(), beginImport: job({ status: 'queued', phase: 'queued' }) });
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Period to import Last 90 days' }));
    expect(screen.getByText(/The history shown now covers/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Last 90 days/ }).getAttribute('aria-current')).toBe('true');
    await userEvent.click(screen.getByRole('button', { name: /^Last 365 days/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Import again' }));
    expect(calls('beginImport')).toEqual([{ projectId: '10042', days: 365 }]);
  });

  it('takes a custom range only when the first day comes first', async () => {
    respond({ getOverview: overview(), beginImport: job({ status: 'queued', phase: 'queued' }) });
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Period to import Last 90 days' }));
    await userEvent.click(screen.getByRole('button', { name: /^Custom range/ }));
    // Until dates are used, the next import still reads the last 90 days.
    expect(screen.getByRole('button', { name: /^Last 90 days/ }).getAttribute('aria-current')).toBe('true');
    expect(screen.getByRole('button', { name: /^Custom range/ }).getAttribute('aria-current')).toBeNull();
    await userEvent.type(screen.getByLabelText('From'), '2026-11-20');
    await userEvent.type(screen.getByLabelText('To'), '2026-11-01');
    expect(screen.getByText('The first day must come before the last.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Use these dates' }).hasAttribute('disabled')).toBe(true);
    await userEvent.clear(screen.getByLabelText('From'));
    await userEvent.type(screen.getByLabelText('From'), '2026-10-01');
    await userEvent.click(screen.getByRole('button', { name: 'Use these dates' }));
    expect(await screen.findByRole('button', { name: 'Period to import Oct 1, 2026 to Nov 1, 2026' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Import again' }));
    expect(calls('beginImport')).toEqual([{ projectId: '10042', from: new Date('2026-10-01T00:00:00').toISOString(), to: new Date('2026-11-01T23:59:59').toISOString() }]);
  });

  it('leaves everything as it was on Back or Escape, where the person had got to', async () => {
    respond({ getOverview: overview(), getLifecycles: lifecycles(), getLifecycleGroups: noGroups });
    render(<App />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Lifecycles' }));
    await userEvent.click(screen.getByRole('button', { name: 'Show tasks with All tasks' }));
    expect(screen.getByRole('heading', { name: 'Show tasks with' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Tags (Jira labels)' })).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    expect(document.activeElement!.id).toBe('scope-tasks');
    await userEvent.click(screen.getByRole('button', { name: 'Show tasks with All tasks' }));
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('tab', { name: 'Lifecycles', selected: true })).toBeTruthy();
    expect(calls('getGroup')).toEqual([]);
  });

  it('offers no period to someone who cannot import', async () => {
    respond({ getOverview: overview({ permissions: { canView: true, canAdminister: false } }) });
    render(<App />);
    await screen.findByRole('button', { name: 'Project Support (SUP)' });
    expect(screen.queryByRole('button', { name: /^Period to import/ })).toBeNull();
  });
});
