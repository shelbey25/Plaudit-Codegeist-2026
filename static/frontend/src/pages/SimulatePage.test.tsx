import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScenarioResult, SensitivityResult, SimulationConfig, SimulationRunView, SimulationSetup, Spread, TechnologyDraft } from '../../../../shared/schemas/simulation';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@forge/bridge', () => ({ invoke, router: { open: vi.fn() }, view: { theme: { enable: vi.fn() } }, rovo: { isEnabled: vi.fn(async () => false), open: vi.fn() } }));
const { SimulatePage } = await import('./SimulatePage');
const { clearOrganizationCache } = await import('../services/organization');

const s = (mean: number, p5 = mean, p95 = mean): Spread => ({ mean, p5, p50: mean, p95 });
const scenario = (over: Partial<Record<keyof ScenarioResult, Spread>> = {}): ScenarioResult => ({
  meanResolutionHours: s(30), medianResolutionHours: s(20), p90ResolutionHours: s(60), completedPerDay: s(7), backlogAtEnd: s(8), averageQueue: s(0),
  humanUtilization: s(0.2), humanHoursPerMonth: s(250), targetCompliance: s(0.55), reworkRate: s(0.08), escalationRate: s(0), techCasesPerMonth: s(0), operatingCostPerMonth: s(11_250), ...over,
});
const setup: SimulationSetup = {
  importJobId: 'job-1', window: { from: '2026-08-27T00:00:00.000Z', to: '2026-11-25T00:00:00.000Z' },
  states: [
    { id: '1', name: 'Waiting for support', category: 'todo', visitsMeasured: 600, visitsPerDay: 7, medianSojournSeconds: 7200, defaultWorkMinutes: 5 },
    { id: '3', name: 'In progress', category: 'in_progress', visitsMeasured: 900, visitsPerDay: 11, medianSojournSeconds: 14_000, defaultWorkMinutes: 20 },
    { id: '5', name: 'Resolved', category: 'done', visitsMeasured: 40, visitsPerDay: 7, medianSojournSeconds: null, defaultWorkMinutes: 0 },
  ],
  defaults: {
    technology: { name: 'AI triage agent', category: 'ai_classification', targetStateId: '3', mode: 'automate', adoptionRate: 0.6, successRate: 0.8, techMinutes: 1, humanTimeSaved: 0.5, waitingReduction: 0.5, reviewRate: 0.2, reviewMinutes: 3, recoveryMinutes: 5, implementationCost: 15_000, monthlyCost: 500, costPerCase: 0.1 },
    operations: { peopleAvailable: 2, workMinutes: { '1': 5, '3': 20, '5': 0 }, workloadChange: 0, resolutionTargetHours: 24, hourlyCost: 45, savingsRealization: 0, schedule: { enabled: false, workingDays: [true, true, true, true, true, false, false], startHour: 9, endHour: 17, utcOffsetHours: 0 } },
    run: { days: 30, replications: 100, seed: 2026 },
    criteria: { medianReduction: 0.2, targetComplianceGain: null, positiveNetBenefit: false, lessWorkNoMoreRework: true },
  },
  sources: { peopleAvailable: 'assumed', workMinutes: 'assumed', arrivals: 'measured' },
  observed: { arrivalsPerDay: 7.2, medianCycleSeconds: 80_000, completionsPerDay: 7.1, distinctActors: 9 },
  warnings: [],
  readiness: { ready: true, measuredVisits: 1500, needed: 5, statusChanges: 1600, casesCreated: 640 },
};
const run = (status: SimulationRunView['status'], extra: Partial<SimulationRunView> = {}): SimulationRunView => ({
  id: 'run-1', name: 'Triage pilot', status, progress: status === 'completed' ? 1 : 0.4, createdAt: '2026-11-25T12:00:00.000Z', completedAt: null, headline: null,
  config: { ...setup.defaults, technology: { ...setup.defaults.technology, targetStateId: '3' } }, modelVersion: 1, importJobId: 'job-1', error: null, results: null, aiEstimatedFields: [], ...extra,
});
const results: SimulationRunView['results'] = {
  baseline: scenario(),
  technology: scenario({ medianResolutionHours: s(18), humanHoursPerMonth: s(200), escalationRate: s(0.2), costPerCase: undefined } as never),
  difference: scenario({ medianResolutionHours: s(-2.19, -3.5, -0.9), humanHoursPerMonth: s(-50), averageQueue: s(-0.0001), targetCompliance: s(0.04), escalationRate: s(0.2), operatingCostPerMonth: s(-1700) }),
  financial: { releasedHoursPerMonth: s(50), releasedValuePerMonth: s(2250), techCostPerMonth: s(520), monthlyNetBenefit: s(-520), annualNetBenefit: s(-21_240, -22_000, -20_000), firstYearRoi: s(-0.98), paybackMonths: null, breakEvenRealization: 0.8, probabilityPositive: 0 },
  probabilityOfSuccess: 0.12, criteriaUsed: ['Median resolution time falls by at least 20%'],
  validation: {
    observedMedianCycleHours: 22.2, simulatedMedianResolutionHours: 20.7, medianError: -0.07, observedCompletionsPerDay: 7.1, simulatedCompletionsPerDay: 7.2, throughputError: 0.01, limitations: ['Compared with the same history the model was built from.'],
    holdout: {
      trainingDays: 60, holdoutDays: 30,
      measures: [
        { label: 'Median resolution time', unit: 'hours', observed: 20, simulated: 23, error: 0.15 },
        { label: 'Resolved within target', unit: 'share', observed: 0.6, simulated: 0.52, error: -0.08 },
      ],
      limitations: ['Built from the first 60 days.', 'Simulated runs start empty.', 'One split of the history.'],
    },
    holdoutUnavailable: null,
  },
  sensitivity: null,
  recommendation: { verdict: 'revise_technology', reasons: ['Median resolution time falls by 10%.', 'Technology performance figures are assumptions until they are measured in a controlled pilot.'] },
  assumptions: [{ label: 'People available at any moment', value: '2', source: 'assumed' }, { label: 'Arrivals per day', value: '7.2', source: 'measured' }],
};

const sensitivity: SensitivityResult = {
  replicationsPerPoint: 20,
  parameters: [
    {
      key: 'successRate', label: 'Cases it gets right', unit: 'share', current: 0.8, breakEven: { value: 0.65, direction: 'above' }, summary: 'Has a positive first year when cases it gets right is above 65%, given the other assumptions.',
      points: [0.5, 0.8, 1].map((value) => ({ value, annualNetBenefit: (value - 0.65) * 100_000, medianResolutionHours: 20 - value * 4, probabilityOfSuccess: value / 2 })),
    },
    {
      key: 'costMultiplier', label: 'Technology costs', unit: 'multiplier', current: 1, breakEven: null, summary: 'Has no positive first year at any value tried, from 0% to 300%.',
      points: [0, 1, 3].map((value) => ({ value, annualNetBenefit: -1000 - value * 5000, medianResolutionHours: 18, probabilityOfSuccess: 0.1 })),
    },
  ],
};
const draft: TechnologyDraft = {
  id: 'draft-1', createdAt: '2026-11-25T13:00:00.000Z', source: 'rovo', description: 'Sorts new requests by topic. Cautious figures from public vendor claims.',
  technology: { ...setup.defaults.technology, name: 'Topic sorter', targetStateId: '1', adoptionRate: 0.5, successRate: 0.7 },
  aiFields: ['targetStateId', 'adoptionRate', 'successRate'],
};

type Responder = unknown | ((payload: Record<string, unknown>) => unknown);
function respond(responders: Record<string, Responder>) {
  invoke.mockImplementation(async (name: string, payload: Record<string, unknown>) => {
    const r = responders[name] ?? [];
    const data = typeof r === 'function' ? (r as (p: unknown) => unknown)(payload) : r;
    return data && typeof data === 'object' && 'ok' in data ? data : { ok: true, data };
  });
}
const calls = (name: string) => invoke.mock.calls.filter(([n]) => n === name).map(([, p]) => p);
const draw = () => render(<SimulatePage projectId="10042" importJobId="job-1" canAdminister filtered={false} />);
/** Opens a collapsed part of the page, as a person would. */
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A collapsible card's toggle, or a row that opens a part of the result as its own page, which also carries its one-line answer. */
const part = (name: string) => new RegExp(`^${escape(name)}( |$)`);
/** Opens a part of the page, as a person would. */
const open = async (name: string) => userEvent.click(await screen.findByRole('button', { name: part(name) }));
const back = async () => userEvent.click(screen.getByRole('button', { name: 'Back to the answer' }));

beforeEach(() => {
  invoke.mockReset();
  clearOrganizationCache();
});

describe('Simulate tab', () => {
  it('keeps manual entry and Rovo drafts available without paid form filling', async () => {
    respond({ getSimulationSetup: { ...setup, aiFillEnabled: false }, listDrafts: [draft] });
    draw();
    await screen.findByRole('button', { name: 'Start from a blank form' });
    expect(screen.queryByRole('button', { name: 'Fill in with AI' })).toBeNull();
    expect(await screen.findByRole('button', { name: 'Edit draft Topic sorter' })).toBeTruthy();
    await open('Start from a blank form');
    expect(await screen.findByRole('button', { name: 'Review inputs' })).toBeTruthy();
  });

  it('returns to the start when the Overview asks to test a technology, wherever the person had got to', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [run('completed')], getSimulation: run('completed', { results }) });
    const page = (startRequests: number) => <SimulatePage projectId="10042" importJobId="job-1" canAdminister filtered={false} startRequests={startRequests} />;
    const { rerender } = render(page(0));
    await userEvent.click(await screen.findByRole('button', { name: 'Triage pilot' }));
    await screen.findByText(/^Recommendation:/);
    rerender(page(1));
    expect(await screen.findByLabelText('What it does')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Start from a blank form' })).toBeTruthy();
    expect(screen.queryByText(/^Recommendation:/)).toBeNull();
  });

  it('explains why there is too little history, offers sample history, and never shows a form that would fail', async () => {
    const onLoadSample = vi.fn();
    respond({ getSimulationSetup: { ...setup, readiness: { ready: false, measuredVisits: 3, needed: 5, statusChanges: 3, casesCreated: 30 } }, listSimulations: [] });
    render(<SimulatePage projectId="10042" importJobId="job-1" canAdminister filtered={false} startRequests={1} onLoadSample={onLoadSample} />);
    expect(await screen.findByText(/^Only 3 steps were timed from start to finish in this period/)).toBeTruthy();
    expect(screen.getByText(/Jira cannot backdate status changes/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start from a blank form' })).toBeNull();
    expect(screen.queryByLabelText('Cases it handles')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Load sample history' }));
    expect(onLoadSample).toHaveBeenCalledOnce();
  });

  it('says when a simulation ran on sample history', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [{ ...run('completed'), config: undefined, sampleHistory: true }], getSimulation: run('completed', { sampleHistory: true, results }) });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Triage pilot' }));
    expect(await screen.findByText('Run on sample history')).toBeTruthy();
    await open('All simulations');
    expect(await screen.findByText('Sample history ·')).toBeTruthy();
  });

  it('fills the form with labelled defaults and runs exactly what was reviewed', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [], startSimulation: run('queued'), getSimulation: run('running') });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Start from a blank form' }));
    expect(screen.getAllByText('Assumed').length).toBeGreaterThan(0);
    expect(screen.queryByLabelText('Resolved')).toBeNull();
    const handles = screen.getByLabelText('Cases it handles');
    await userEvent.clear(handles);
    await userEvent.type(handles, '75');
    await userEvent.click(screen.getByRole('button', { name: 'Review inputs' }));
    expect(screen.getByText(/75% of cases, 80% correct/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Run simulation' }));
    const [sent] = calls('startSimulation') as { config: { technology: { adoptionRate: number; targetStateId: string } } }[];
    expect(sent!.config.technology).toMatchObject({ adoptionRate: 0.75, targetStateId: '3' });
    // 40% of 14 steps: the five batches of runs are done, and the second input is being varied.
    expect(await screen.findByText('Testing what the result depends on')).toBeTruthy();
    expect(screen.getByText(/^40% done/)).toBeTruthy();
    expect(screen.getByText('Now varying how much it handles, 2 of 7')).toBeTruthy();
    expect(screen.getByText('Vary inputs').getAttribute('aria-current')).toBe('step');
  });

  it('chooses how many runs just before running, and runs that many', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [], startSimulation: run('queued'), getSimulation: run('running') });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Start from a blank form' }));
    await userEvent.click(screen.getByRole('button', { name: 'Review inputs' }));
    // The choices are the control: one per value, with Custom for anything else.
    const picks = screen.getByRole('group', { name: 'How many runs' });
    expect(within(picks).getAllByRole('button').map((b) => b.textContent)).toEqual(['Quick', 'Standard', 'Thorough', 'Custom']);
    expect(within(picks).getByRole('button', { name: 'Standard' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByLabelText('Number of runs')).toBeNull();
    await userEvent.click(within(picks).getByRole('button', { name: 'Thorough' }));
    expect(within(picks).getByRole('button', { name: 'Thorough' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText(/^500 runs of 30 days, each with different random variation\. Pins the averages down/)).toBeTruthy();
    expect(screen.getByText(/30 days, 500 runs, seed/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Run simulation' }));
    expect(calls('startSimulation')[0]).toMatchObject({ config: { run: { replications: 500 } } });
  });

  it('keeps the essentials open and the rest summarised, and counts savings in one click', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [], startSimulation: run('queued'), getSimulation: run('running') });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Start from a blank form' }));
    expect(screen.getByRole('heading', { name: 'Fine-tune (optional)' })).toBeTruthy();
    const closed = ['How it performs', 'New time it adds', 'Team and workload', 'More about costs', 'Success, and how it runs'];
    for (const name of closed) expect(screen.getByRole('button', { name }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByText(/^2 people at once \(9 in history\), around the clock, about \d+ hours of hands-on work a day, assumed/)).toBeTruthy();
    const picks = screen.getByRole('group', { name: 'Released time that becomes savings' });
    expect(within(picks).getAllByRole('button').map((b) => b.textContent)).toEqual(['None', 'Half', 'All', 'Custom']);
    expect(within(picks).getByRole('button', { name: 'None' }).getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(within(picks).getByRole('button', { name: 'Half' }));
    expect(within(picks).getByRole('button', { name: 'Half' }).getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(screen.getByRole('button', { name: 'Review inputs' }));
    await userEvent.click(screen.getByRole('button', { name: 'Run simulation' }));
    expect(calls('startSimulation')[0]).toMatchObject({ config: { operations: { savingsRealization: 0.5 } } });
  });

  it('opens a number box for any other share, and keeps it open for a value that matches a choice', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [], startSimulation: run('queued'), getSimulation: run('running') });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Start from a blank form' }));
    const picks = screen.getByRole('group', { name: 'Released time that becomes savings' });
    await userEvent.click(within(picks).getByRole('button', { name: 'Custom' }));
    const box = screen.getByLabelText('Share of released time that becomes savings') as HTMLInputElement;
    expect(document.activeElement).toBe(box);
    await userEvent.clear(box);
    await userEvent.type(box, '30');
    expect(within(picks).getByRole('button', { name: 'Custom' }).getAttribute('aria-pressed')).toBe('true');
    await userEvent.clear(box);
    await userEvent.type(box, '50');
    expect(screen.getByLabelText('Share of released time that becomes savings')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Review inputs' }));
    await userEvent.click(screen.getByRole('button', { name: 'Run simulation' }));
    expect(calls('startSimulation')[0]).toMatchObject({ config: { operations: { savingsRealization: 0.5 } } });
  });

  it('puts each figure in its sentence, and waits for its criterion to be ticked', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [], startSimulation: run('queued'), getSimulation: run('running') });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Start from a blank form' }));
    await userEvent.click(screen.getByRole('button', { name: 'Success, and how it runs' }));
    const rise = screen.getByLabelText('Least rise in cases resolved within target') as HTMLInputElement;
    const tick = screen.getByLabelText('Cases resolved within target rise by at least') as HTMLInputElement;
    // Same line as its words, and off until ticked.
    expect(rise.closest('.criterion')).toBe(tick.closest('.criterion'));
    expect(tick.checked).toBe(false);
    expect(rise.disabled).toBe(true);
    await userEvent.click(tick);
    expect(rise.disabled).toBe(false);
    await userEvent.clear(rise);
    await userEvent.type(rise, '15');
    await userEvent.click(screen.getByRole('button', { name: 'Review inputs' }));
    await userEvent.click(screen.getByRole('button', { name: 'Run simulation' }));
    expect(calls('startSimulation')[0]).toMatchObject({ config: { criteria: { targetComplianceGain: 0.15 } } });
  });

  it('will not continue without a technology name', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [] });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Start from a blank form' }));
    await userEvent.clear(screen.getByLabelText('Technology name'));
    expect(screen.getByText('Name the technology.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Review inputs' }).hasAttribute('disabled')).toBe(true);
  });

  it('shows results with signed changes in the right units', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [{ ...run('completed'), headline: 'Median resolution 20 h to 18 h' }], getSimulation: run('completed', { results }) });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Triage pilot' }));
    expect(await screen.findByText('Recommendation: revise the proposed technology')).toBeTruthy();
    expect(screen.queryByRole('table', { name: 'Baseline and with technology' })).toBeNull();
    await open('Baseline and with technology');
    const table = screen.getByRole('table', { name: 'Baseline and with technology' });
    const median = within(table).getByText('Median resolution time').closest('tr')!;
    expect(within(median).getByText('-2.2 h')).toBeTruthy();
    expect(within(table).queryByText(/-0\b|-\$0|\d s$/)).toBeNull();
    // Rounds to nothing, and it only moves when the team is overloaded, so it is left out and said to be.
    expect(within(table).queryByText('Average cases waiting for a person')).toBeNull();
    expect(screen.getByText('Unchanged, so not listed: average cases waiting for a person.')).toBeTruthy();
    // Restated inputs and a money figure that ignores the savings counted are not shown at all.
    expect(within(table).queryByText('Technology failures')).toBeNull();
    expect(within(table).queryByText('Operating cost a month')).toBeNull();
    expect(screen.getByText(/break-even requires about 80% of released time to reduce spending\. You counted 0%/)).toBeTruthy();
    expect(screen.getByText('simulated')).toBeTruthy();
    await back();
    await open('Money, per month');
    // The answer, then the same next step the answer gives.
    expect(screen.getByText(/^It costs \$[\d,]+ a month more than it saves, because no freed time is counted as savings\.$/)).toBeTruthy();
    expect(screen.getAllByText(/break-even requires about 80% of released time to reduce spending/).length).toBeGreaterThan(0);
    expect(screen.getByText('Does not pay back')).toBeTruthy();
    // With no savings counted, the return is -100% by construction.
    expect(screen.queryByText('First-year return')).toBeNull();
  });

  it('reopens a run with its own inputs, for changing', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [run('completed')], getSimulation: run('completed', { results }) });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Triage pilot' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Change inputs and run again' }));
    expect((screen.getByLabelText('Simulation name') as HTMLInputElement).value).toBe(`${setup.defaults.technology.name} · 80% accuracy`);
  });

  it('explains a failed run', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [run('failed')], getSimulation: run('failed', { error: 'The simulation could not finish.' }) });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Triage pilot' }));
    expect(await screen.findByText('The simulation could not finish.')).toBeTruthy();
  });

  it('asks for a new import when there is no model yet', async () => {
    respond({ getSimulationSetup: { ok: false, error: { code: 'NOT_FOUND', message: 'Import history again to enable simulation.' } }, listSimulations: [] });
    draw();
    expect(await screen.findByText('Import history again to enable simulation.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start from a blank form' })).toBeNull();
  });
});

describe('working hours', () => {
  it('relabels the team, checks the hours, and runs with the schedule', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [], startSimulation: run('queued'), getSimulation: run('running') });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Start from a blank form' }));
    await open('Team and workload');
    expect(screen.getByLabelText('People available at any moment')).toBeTruthy();
    await userEvent.click(screen.getByLabelText('People work only during working hours'));
    expect(screen.getByLabelText('People working during working hours')).toBeTruthy();
    expect(screen.getByText(/needs at least 1 in these hours/)).toBeTruthy();
    expect(screen.getByText(/40 working hours a week/)).toBeTruthy();

    const end = screen.getByLabelText('End');
    await userEvent.clear(end);
    await userEvent.type(end, '8');
    expect(screen.getByText('Working hours must end after they start.')).toBeTruthy();
    await userEvent.clear(end);
    await userEvent.type(end, '25');
    expect(screen.getByText('Working hours must end between 1 and 24.')).toBeTruthy();
    await userEvent.clear(end);
    await userEvent.type(end, '18');
    await userEvent.click(screen.getByLabelText('Fri'));
    expect(screen.getByText(/36 working hours a week/)).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Review inputs' }));
    expect(screen.getByText('2 people working Mon, Tue, Wed, Thu, 09:00 to 18:00 UTC')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Run simulation' }));
    const [sent] = calls('startSimulation') as { config: { operations: { schedule: unknown } } }[];
    expect(sent!.config.operations.schedule).toEqual({ enabled: true, workingDays: [true, true, true, true, false, false, false], startHour: 9, endHour: 18, utcOffsetHours: 0 });
  });

  it('needs a working day', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [] });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Start from a blank form' }));
    await open('Team and workload');
    await userEvent.click(screen.getByLabelText('People work only during working hours'));
    for (const day of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']) await userEvent.click(screen.getByLabelText(day));
    expect(screen.getByText('Choose at least one working day.')).toBeTruthy();
    expect(screen.getByText('Choose working hours first.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Review inputs' }).hasAttribute('disabled')).toBe(true);
  });
});

describe('checks on a result', () => {
  it('compares the baseline with history it was not built from', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [run('completed')], getSimulation: run('completed', { results }) });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Triage pilot' }));
    await open('Does the baseline match history?');
    const table = screen.getByRole('table', { name: 'Against history it was not built from' });
    const median = within(table).getByText('Median resolution time').closest('tr')!;
    expect(within(median).getByText('+15%')).toBeTruthy();
    const target = within(table).getByText('Resolved within target').closest('tr')!;
    expect(within(target).getByText('-8 pts')).toBeTruthy();
    expect(screen.getByText('Built from the first 60 days, then compared with the next 30.')).toBeTruthy();
    // Rated as the confidence rating rates it, with what to do about it.
    expect(screen.getByText(/^(Fair|Good|Poor) match: built from the first 60 days, it predicted the next 30 within 15%\.$/)).toBeTruthy();
  });

  it('says why the check is missing', async () => {
    const short = { ...results!, validation: { ...results!.validation, holdout: null, holdoutUnavailable: 'The history is too short to split: 30 days, and 42 are needed.' } };
    respond({ getSimulationSetup: setup, listSimulations: [run('completed')], getSimulation: run('completed', { results: short }) });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Triage pilot' }));
    await open('Does the baseline match history?');
    expect(await screen.findByText(/too short to split/)).toBeTruthy();
  });

  it('leads with the input that decides it, then shows each input as a chart with a table for screen readers', async () => {
    const counted = run('completed', { results: { ...results!, sensitivity } });
    counted.config = { ...counted.config, operations: { ...counted.config.operations, savingsRealization: 0.5 } };
    respond({ getSimulationSetup: setup, listSimulations: [run('completed')], getSimulation: counted });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Triage pilot' }));
    expect(await screen.findByRole('button', { name: /^What the result depends on Has a positive first year when cases it gets right is above 65%/ })).toBeTruthy();
    await open('What the result depends on');
    const card = screen.getByRole('region', { name: 'What the result depends on' });
    expect(within(card).queryByText(/counts as \$0 of savings/)).toBeNull();
    expect(within(card).getByText('The model estimates a positive first year with accuracy above 65%, holding other inputs fixed.')).toBeTruthy();
    expect(within(card).getByText('Review independent cases and compare the accuracy interval with the estimated 65% break-even point.')).toBeTruthy();
    expect(within(card).getAllByText(/above 65%/).length).toBeGreaterThan(0);
    expect(within(card).getByText(/no positive first year at any value tried/)).toBeTruthy();
    expect(within(card).getByRole('heading', { name: 'Annual net benefit by cases it gets right' })).toBeTruthy();
    await userEvent.click(within(card).getByLabelText(/Technology costs/));
    expect(within(card).getByRole('heading', { name: 'Annual net benefit by technology costs' })).toBeTruthy();
    await userEvent.click(within(card).getByLabelText('Median resolution time'));
    expect(within(card).getByRole('heading', { name: 'Median resolution time by technology costs' })).toBeTruthy();
    expect(within(card).queryByRole('button', { name: 'View as table' })).toBeNull();
    const table = within(card).getByRole('table', { name: 'Results by technology costs' });
    expect(table.closest('.visually-hidden')).toBeTruthy();
    expect(within(table).getByText('100% (your input)')).toBeTruthy();
    expect(within(table).getByText('-$16,000')).toBeTruthy();
  });

  it('still opens runs saved before these checks and working hours existed', async () => {
    const { sensitivity: _s, ...older } = results!;
    const legacy = { ...older, validation: { ...results!.validation, holdout: undefined, holdoutUnavailable: undefined } };
    const config = { ...setup.defaults, operations: { ...setup.defaults.operations, schedule: undefined } };
    respond({ getSimulationSetup: setup, listSimulations: [run('completed')], getSimulation: run('completed', { results: legacy, config, aiEstimatedFields: undefined } as never) });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Triage pilot' }));
    expect(screen.queryByRole('button', { name: part('What the result depends on') })).toBeNull();
    await open('Does the baseline match history?');
    expect(await screen.findByText(/saved before the check against later history existed/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Change inputs and run again' }));
    expect((screen.getByLabelText('People work only during working hours') as HTMLInputElement).checked).toBe(false);
  });
});

describe('drafts from the agent', () => {
  it('opens a draft with its AI estimates tagged until changed, and runs it as a draft', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [], listDrafts: [draft], startSimulation: run('queued'), getSimulation: run('running') });
    draw();
    const card = await screen.findByRole('region', { name: 'AI drafts' });
    expect(within(card).getByText('Topic sorter')).toBeTruthy();
    expect(within(card).getByText('Waiting for support')).toBeTruthy();
    // Only what tells drafts apart, and one way in.
    expect(within(card).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Technology', 'Acts on', 'Drafted', 'Actions']);
    expect(within(card).getAllByRole('button').map((b) => b.textContent)).toEqual(['Edit']);
    await userEvent.click(within(card).getByRole('button', { name: 'Edit draft Topic sorter' }));
    expect(screen.getByText('Drafted by Plaudit Analyst')).toBeTruthy();
    expect(screen.getByText(/Sorts new requests by topic/)).toBeTruthy();
    expect(screen.getByText(/3 figures are AI estimates/)).toBeTruthy();
    expect(screen.getAllByText('AI estimate')).toHaveLength(3);
    // Each tag is on its field's label line; the help text below holds only words.
    for (const tag of screen.getAllByText('AI estimate')) expect(tag.closest('.field-head, legend')).not.toBeNull();
    expect(screen.getByText('Of the cases it handles').textContent).toBe('Of the cases it handles');

    const right = screen.getByLabelText('Cases it gets right');
    await userEvent.clear(right);
    await userEvent.type(right, '85');
    expect(screen.getByText(/2 figures are AI estimates/)).toBeTruthy();
    expect(screen.getAllByText('AI estimate')).toHaveLength(2);

    await userEvent.click(screen.getByRole('button', { name: 'Review inputs' }));
    expect(screen.getAllByText('AI estimate').length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole('button', { name: 'Run simulation' }));
    const [sent] = calls('startSimulation') as { draftId?: string; config: { technology: { successRate: number; adoptionRate: number } } }[];
    expect(sent).toMatchObject({ draftId: 'draft-1', config: { technology: { successRate: 0.85, adoptionRate: 0.5 } } });
  });

  it('deletes a draft from its editor, and offers no delete on a blank form', async () => {
    let drafts = [draft];
    respond({ getSimulationSetup: setup, listSimulations: [], listDrafts: () => drafts, deleteDraft: () => ((drafts = []), { deleted: true }) });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit draft Topic sorter' }));
    expect(screen.getByText('Drafted by Plaudit Analyst')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Delete draft' }));
    expect(calls('deleteDraft')).toEqual([{ projectId: '10042', draftId: 'draft-1' }]);
    // Back on the list, with the draft gone.
    expect(await screen.findByRole('button', { name: 'Start from a blank form' })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('region', { name: 'AI drafts' })).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Start from a blank form' }));
    expect(screen.queryByRole('button', { name: 'Delete draft' })).toBeNull();
  });

  it('warns when a result rests on unchanged AI estimates, and keeps them labelled when run again', async () => {
    const estimated = run('completed', { results, aiEstimatedFields: ['adoptionRate'] });
    respond({ getSimulationSetup: setup, listSimulations: [run('completed')], getSimulation: estimated, startSimulation: run('queued') });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Triage pilot' }));
    expect(await screen.findByText(/unchanged AI estimates?$/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Change inputs and run again' }));
    expect(screen.getAllByText('AI estimate')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Review inputs' }));
    await userEvent.click(screen.getByRole('button', { name: 'Run simulation' }));
    expect(calls('startSimulation')[0]).toMatchObject({ fromRunId: 'run-1' });
  });
});

describe('comparing simulations', () => {
  it('sets two finished runs side by side and marks what changed', async () => {
    const first = run('completed', { id: 'run-a', name: 'Cautious', results });
    const second = run('completed', {
      id: 'run-b', name: 'Bold', results: { ...results!, financial: { ...results!.financial, annualNetBenefit: s(4_000, 1_000, 7_000) } },
      config: { ...first.config, technology: { ...first.config.technology, adoptionRate: 0.9 } },
    });
    respond({
      getSimulationSetup: setup,
      listSimulations: [{ ...second, results: undefined }, { ...first, results: undefined }],
      getSimulation: (p: Record<string, unknown>) => (p.runId === 'run-a' ? first : second),
    });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Compare' }));
    const inputs = await screen.findByRole('table', { name: 'Inputs of Cautious and Bold' });
    const handles = within(inputs).getByText('Cases it handles').closest('tr')!;
    expect(within(handles).getByText('60%')).toBeTruthy();
    expect(within(handles).getByText('90%')).toBeTruthy();
    expect(within(handles).getByText('Changed')).toBeTruthy();
    // Only what differs, until asked for the rest.
    expect(within(inputs).queryByText('Technology')).toBeNull();
    expect(screen.getByText('1 input differs.')).toBeTruthy();
    expect(screen.getByText('The only input change was coverage, from 60% to 90%.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Show all inputs' }));
    expect(within(within(screen.getByRole('table', { name: 'Inputs of Cautious and Bold' })).getByText('Technology').closest('tr')!).getByText('Same')).toBeTruthy();
    const outcomes = screen.getByRole('table', { name: 'Outcomes of Cautious and Bold' });
    const net = within(outcomes).getByText('Annual net benefit').closest('tr')!;
    expect(within(net).getByText('+$25,240')).toBeTruthy();
    // Each run is fetched once.
    expect(calls('getSimulation').map((p) => (p as { runId: string }).runId).sort()).toEqual(['run-a', 'run-b']);
  });

  it('is offered only with two finished runs', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [run('completed'), { ...run('failed'), id: 'run-2' }] });
    draw();
    await screen.findByRole('button', { name: 'Start from a blank form' });
    expect(screen.queryByRole('button', { name: 'Compare' })).toBeNull();
  });
});

describe('sensitivity with no savings counted', () => {
  it('explains why net benefit cannot turn positive, and starts with time', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [run('completed')], getSimulation: run('completed', { results: { ...results!, sensitivity } }) });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Triage pilot' }));
    expect(await screen.findByRole('button', { name: /^What the result depends on How each input changes resolution time\. No savings were counted\./ })).toBeTruthy();
    await open('What the result depends on');
    const card = screen.getByRole('region', { name: 'What the result depends on' });
    expect(within(card).getByText(/^Cases it gets right matters most to resolution time\./)).toBeTruthy();
    expect(within(card).getByText('Count savings only if the team can verify avoided hiring or overtime.')).toBeTruthy();
    // Each input says how time moves, never that money cannot turn positive.
    // Beside the input, and again under its chart.
    expect(within(card).getAllByText('Median resolution goes from 18 h to 16 h as it goes from 50% to 100%.')).toHaveLength(2);
    expect(within(card).getByText('Barely moves median resolution, about 18 h at every value from 0% to 300%.')).toBeTruthy();
    expect(within(card).queryByText(/no positive first year/)).toBeNull();
    expect(within(card).queryByRole('radio', { name: 'Annual net benefit' })).toBeNull();
    expect(within(card).getByRole('heading', { name: 'Median resolution time by cases it gets right' })).toBeTruthy();
    // In the table, money is gone, and so is a column that is the same at every value.
    await userEvent.click(within(card).getByLabelText(/Technology costs/));
    const table = within(card).getByRole('table', { name: 'Results by technology costs' });
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Technology costs', 'Median resolution with technology']);
  });
});

describe('new time it adds', () => {
  it('adds, edits, and removes new time costs, and runs with them', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [], startSimulation: run('queued'), getSimulation: run('running') });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Start from a blank form' }));
    const card = screen.getByRole('region', { name: 'New time it adds' });
    expect(within(card).getByText(/^None yet\. Add learning time/)).toBeTruthy();
    await open('New time it adds');
    await userEvent.click(within(card).getByRole('button', { name: 'Add a new step' }));
    await userEvent.click(within(card).getByRole('button', { name: 'Add training' }));
    await userEvent.click(within(card).getByRole('button', { name: 'Add slower work' }));
    const chance = within(card).getByLabelText('Cases that need it');
    await userEvent.clear(chance);
    await userEvent.type(chance, '35');
    await userEvent.click(within(card).getByRole('button', { name: 'Remove Learning the new tool' }));
    expect(within(card).getByText('8 hours for 2 people, paid once in the first year')).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Review inputs' }));
    expect(screen.getByText('New time: Handling complaints')).toBeTruthy();
    expect(screen.getByText(/After "Waiting for support", 35% of cases where it fails need 15 min/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Run simulation' }));
    const [sent] = calls('startSimulation') as { config: { technology: { sideEffects: unknown[] } } }[];
    expect(sent!.config.technology.sideEffects).toEqual([
      { kind: 'new_step', label: 'Handling complaints', afterStateId: '1', appliesTo: 'failed', chance: 0.35, workMinutes: 15, waitHours: 4 },
      { kind: 'training', label: 'Training', hoursPerPerson: 4 },
    ]);
  });

  it('tags costs the agent drafted until their figures change', async () => {
    const drafted: TechnologyDraft = {
      ...draft,
      technology: { ...draft.technology, sideEffects: [{ kind: 'new_step', label: 'Complaints', reason: 'Wrong answers annoy customers.', afterStateId: '3', appliesTo: 'failed', chance: 0.4, workMinutes: 20, waitHours: 4 }] },
      aiFields: ['sideEffects.0'],
    };
    respond({ getSimulationSetup: setup, listSimulations: [], listDrafts: [drafted] });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit draft Topic sorter' }));
    // Closed like every Fine-tune card, but its summary says the AI drafted what is in it.
    const card = screen.getByRole('region', { name: 'New time it adds' });
    const toggle = within(card).getByRole('button', { name: 'New time it adds' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(within(card).getByText('1 added: Complaints. 1 AI estimate inside.')).toBeTruthy();
    await userEvent.click(toggle);
    expect(within(card).getByText('Wrong answers annoy customers.')).toBeTruthy();
    expect(within(card).getAllByText('AI estimate')).toHaveLength(1);
    const label = within(card).getByLabelText('Label');
    await userEvent.type(label, ' about the bot');
    expect(within(card).getAllByText('AI estimate')).toHaveLength(1);
    const minutes = within(card).getByLabelText('Hands-on time');
    await userEvent.clear(minutes);
    await userEvent.type(minutes, '25');
    expect(within(card).queryByText('AI estimate')).toBeNull();
  });

  it('shows what each cost added, and training in the money', async () => {
    const withEffects = {
      ...results!,
      sideEffects: [
        { label: 'Complaints', kind: 'new_step' as const, hoursPerMonth: s(12.4, 10, 15), casesPerMonth: s(37) },
        { label: 'Onboarding course', kind: 'training' as const, hoursPerMonth: null, casesPerMonth: null },
      ],
      financial: { ...results!.financial, trainingHours: 8, trainingCost: 360 },
    };
    respond({ getSimulationSetup: setup, listSimulations: [run('completed')], getSimulation: run('completed', { results: withEffects }) });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Triage pilot' }));
    expect(await screen.findByText(/8 hours of training once, plus 12.4 extra hands-on hours a month/)).toBeTruthy();
    await open('New time it adds');
    const table = screen.getByRole('table', { name: 'New time it adds' });
    expect(within(within(table).getByText('Complaints').closest('tr')!).getByText('12.4 (10 to 15)')).toBeTruthy();
    expect(within(within(table).getByText('Onboarding course').closest('tr')!).getByText('One-off')).toBeTruthy();
    await back();
    await open('Money, per month');
    expect(screen.getByText('8 hours, $360')).toBeTruthy();
  });
});

const organization = {
  context: {
    fetchedAt: '2026-11-25T12:00:00.000Z', reachable: true, teams: [{ name: 'Service desk', members: 8, membersComplete: true }], people: 8, sampledWorkItems: 20,
    workItemsWithGoals: 6, goals: [{ name: 'Halve resolution time', due: '2027-03-31', workItems: 6 }], workItemsWithPullRequests: 0,
    pullRequests: { open: 0, merged: 0, declined: 0, other: 0 }, workItemsWithDeployments: 0, deployments: { total: 0, production: 0, failed: 0 }, notes: [],
  },
  insights: ['The team Service desk is linked to this project, with 8 members.'],
};

describe('team size and goals from Atlassian', () => {
  it('offers the linked team size, labels it, and says where it came from in the run', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [], getOrganizationContext: organization, startSimulation: run('queued'), getSimulation: run('running') });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Start from a blank form' }));
    await open('Team and workload');
    await userEvent.click(screen.getByRole('button', { name: 'Check the team size in Atlassian' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Use 8' }));
    expect((screen.getByLabelText('People available at any moment') as HTMLInputElement).value).toBe('8');
    expect(screen.getByText(/Using the 8 members of the linked teams/)).toBeTruthy();
    expect(screen.getAllByText('From Atlassian').length).toBeGreaterThan(0);
    expect(screen.getByText(/contributes to Halve resolution time \(due 2027-03-31\)/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Review inputs' }));
    await userEvent.click(screen.getByRole('button', { name: 'Run simulation' }));
    expect(calls('startSimulation')[0]).toMatchObject({ config: { operations: { peopleAvailable: 8, peopleFrom: 'teams' } } });
  });

  it('stops calling it the team size once the person changes the number', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [], getOrganizationContext: organization });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Start from a blank form' }));
    await open('Team and workload');
    await userEvent.click(screen.getByRole('button', { name: 'Check the team size in Atlassian' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Use 8' }));
    const people = screen.getByLabelText('People available at any moment');
    await userEvent.clear(people);
    await userEvent.type(people, '5');
    expect(screen.getByRole('button', { name: 'Use 8' })).toBeTruthy();
    expect(screen.queryByText(/Using the 8 members/)).toBeNull();
  });
});

describe('roles and work that waits', () => {
  const withRoles: SimulationSetup = {
    ...setup,
    defaults: { ...setup.defaults, operations: { ...setup.defaults.operations, peopleAvailable: 3, roles: { enabled: true, people: { 'role-1': 2, 'role-2': 1 } }, dependencies: { blocked: true, children: false } } },
    dependencies: {
      blocked: { share: 0.05, cases: 30, heldHours: 4.2, respected: 0.95 },
      children: { share: 0.08, cases: 40, heldHours: 30, respected: 0.5 },
      roles: [
        { id: 'role-1', states: ['Waiting for support'], people: 3, share: 0.6, suggested: 2, shared: false },
        { id: 'role-2', states: ['Waiting for support', 'In progress'], people: 1, share: 0.4, suggested: 1, shared: true },
      ],
    },
  };

  it('splits the team into roles, keeps the total in step, and holds what history supports', async () => {
    respond({ getSimulationSetup: withRoles, listSimulations: [], startSimulation: run('queued'), getSimulation: run('running') });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Start from a blank form' }));
    await open('Team and workload');
    expect(screen.getByText('3, split into roles below')).toBeTruthy();
    // A short label; what the group does is in the help text under the box.
    const groupA = screen.getByLabelText('Group A');
    expect(groupA.closest('.field')!.querySelector('.field-hint')!.textContent).toMatch(/^Waiting for support\. /);
    await userEvent.clear(groupA);
    await userEvent.type(groupA, '4');
    expect(screen.getByText('5 people in all.')).toBeTruthy();
    expect(screen.getByText(/5% of work items were blocked by another, typically 4.2 h.*95% of them closed after/)).toBeTruthy();
    expect((screen.getByLabelText(/Hold blocked work/) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText(/Hold larger items/) as HTMLInputElement).checked).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Review inputs' }));
    expect(screen.getByText(/5 people available at any moment, in roles: Group A 4, Shared 1/)).toBeTruthy();
    expect(screen.getByText(/Blocked work waits for what it waits on; larger items do not wait/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Run simulation' }));
    const [sent] = calls('startSimulation') as { config: SimulationConfig }[];
    expect(sent!.config.operations).toMatchObject({ peopleAvailable: 5, roles: { enabled: true, people: { 'role-1': 4, 'role-2': 1 } }, dependencies: { blocked: true, children: false } });
  });

  it('scales a split team only after explicitly adopting the linked roster', async () => {
    respond({ getSimulationSetup: withRoles, listSimulations: [], getOrganizationContext: organization, startSimulation: run('queued'), getSimulation: run('running') });
    draw();
    await open('Start from a blank form');
    await open('Team and workload');
    await open('Check the team size in Atlassian');
    await screen.findByText(/8 linked members/);
    expect(screen.getByText('3, split into roles below')).toBeTruthy();
    await open('Use 8');
    expect(screen.getByText(/role split remains an assumption/)).toBeTruthy();
    await open('Review inputs');
    await open('Run simulation');
    expect(calls('startSimulation')[0]).toMatchObject({
      config: { operations: { peopleAvailable: 8, peopleFrom: 'teams', roles: { enabled: true, people: { 'role-1': 5, 'role-2': 3 } } } },
    });
  });

  it('goes back to one shared team when roles are switched off', async () => {
    respond({ getSimulationSetup: withRoles, listSimulations: [] });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Start from a blank form' }));
    await open('Team and workload');
    await userEvent.click(screen.getByLabelText('Split the team into the roles found in history'));
    expect(screen.getByLabelText('People available at any moment')).toBeTruthy();
    expect(screen.queryByLabelText('Group A')).toBeNull();
  });

  it('asks for a new import when the setup predates roles', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [] });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Start from a blank form' }));
    await open('Team and workload');
    expect(screen.getByText(/Import again to find roles and work that waits on other work/)).toBeTruthy();
  });
});

describe('how sure the results are, and what else they touch', () => {
  const sp = (mean: number, low: number, high: number, sd = 1): Spread => ({ mean, p5: low * 2, p50: mean, p95: high * 2, sd, n: 100, ci95: [low, high] });
  const withReports: SimulationRunView['results'] = {
    ...results!,
    confidence: {
      runs: 100,
      precision: [
        { label: 'Median resolution time', unit: 'hours', change: sp(-2.4, -2.5, -2.2, 0.9), improved: { share: 1, low: 0.96, high: 1 }, relativeHalfWidth: 0.08, runsForFivePercent: 231 },
        { label: 'Hands-on hours a month', unit: 'workHours', change: sp(-93.1, -95, -91, 9.8), improved: { share: 1, low: 0.96, high: 1 }, relativeHalfWidth: 0.02, runsForFivePercent: 100 },
      ],
      successInterval: [0.6, 0.78],
      positiveInterval: [0, 0.04],
      data: { level: 'medium', factors: [{ label: 'Sample size', level: 'good', detail: '2,745 steps timed.' }, { label: 'Technology figures measured', level: 'fair', detail: 'None yet.' }] },
      notes: ['The data confidence rating is a heuristic summary of the factors listed. It is not a probability.'],
    },
    dependencies: {
      rolesSimulated: true,
      roles: [
        { id: 'role-1', label: 'Group A', states: ['Triage'], peopleInHistory: 3, peopleSimulated: 1, shareOfTarget: 0.9, handsOnHoursPerMonth: { baseline: sp(27, 26, 28), technology: sp(12, 11, 13), change: sp(-15, -15.5, -14.5) }, utilization: { baseline: sp(0.25, 0.2, 0.3), technology: sp(0.1, 0.08, 0.12) } },
        { id: 'role-2', label: 'Group B', states: ['In progress'], peopleInHistory: 2, peopleSimulated: 1, shareOfTarget: 0, handsOnHoursPerMonth: { baseline: sp(40, 39, 41), technology: sp(40, 39, 41), change: sp(0, -0.01, 0.01) }, utilization: { baseline: sp(0.3, 0.29, 0.31), technology: sp(0.3, 0.29, 0.31) } },
      ],
      sharedWith: [{ state: 'Waiting for support', share: 1 }],
      relations: [{ kind: 'blocked', share: 0.05, cases: 30, outside: 0, heldHours: 4, respected: 1, simulated: true, casesPerMonth: sp(10, 9, 11), resolutionHours: { baseline: sp(60, 58, 62), technology: sp(40, 38, 42), change: sp(-20, -21, -19) } }],
      heldHoursPerMonth: { baseline: sp(437, 400, 470), technology: sp(414, 380, 450) },
      findings: ['The people who move work out of Triage also make 100% of the moves out of Waiting for support.'],
      notes: ['Each role was simulated as its own group of people.'],
    },
  };

  it('gives intervals, spread, and the share of runs that improved, with variance on request', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [{ ...run('completed'), config: undefined }], getSimulation: run('completed', { results: withReports, probabilityOfSuccess: undefined } as never) });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Triage pilot' }));
    // Its one line is about time: a money interval can be tiny without the decision being certain.
    expect(await screen.findByRole('button', { name: 'How sure these results are Medium data confidence. Median resolution -2.4 h (95% interval -2.5 h to -2.2 h).' })).toBeTruthy();
    await open('How sure these results are');
    const card = screen.getByRole('region', { name: 'How sure these results are' });
    const table = within(card).getByRole('table', { name: 'Precision of each change' });
    expect(within(table).getByText('-2.5 h to -2.2 h')).toBeTruthy();
    // Work stays in hours, never days.
    expect(within(table).getByText('-93.1 h')).toBeTruthy();
    expect(within(table).queryByText('Variance')).toBeNull();
    await userEvent.click(within(card).getByRole('button', { name: 'All statistics' }));
    expect(within(table).getByText('96.04 h²')).toBeTruthy();
    expect(within(table).getByText('231')).toBeTruthy();
    expect(within(card).getByText('0% to 4% (95% interval)')).toBeTruthy();
    expect(within(card).getByText('Medium')).toBeTruthy();
    expect(within(card).getByText('A heuristic rating, not a probability.')).toBeTruthy();
    // The method is there for anyone who checks.
    expect(within(card).queryByText(/Wilson/)).toBeNull();
    await userEvent.click(within(card).getByRole('button', { name: 'How this was calculated' }));
    expect(within(card).getByText(/Wilson intervals/)).toBeTruthy();
  });

  it('lists what it might interfere with, by role and by waiting work', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [{ ...run('completed'), config: undefined }], getSimulation: run('completed', { results: withReports }) });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Triage pilot' }));
    expect(await screen.findByRole('button', { name: 'What else it touches Group A get 15 hands-on hours a month back; blocked work closes 20 h sooner.' })).toBeTruthy();
    await open('What else it touches');
    const card = screen.getByRole('region', { name: 'What else it touches' });
    // The answer and what to do about it come first.
    expect(within(card).getByText(/^Group A \(.+\) get 15 hands-on hours a month back, busy 10% of the time instead of 25%\. Group B is not affected\. Blocked work closes 20 h sooner\.$/)).toBeTruthy();
    expect(within(card).getByText('Decide what Group A will do with 15 freed hours a month. Unless it avoids hiring or overtime, it saves no money.')).toBeTruthy();
    const roles = within(card).getByRole('table', { name: 'Roles' });
    expect(within(roles).getByText('25% → 10%')).toBeTruthy();
    // A group the technology does not touch says so, instead of a row of zeros.
    const untouched = within(roles).getByText('Group B').closest('tr')!;
    expect(within(untouched).getByText(/not affected$/)).toBeTruthy();
    expect(within(untouched).getByText('30%')).toBeTruthy();
    const waiting = within(card).getByRole('table', { name: 'Work that waits on other work' });
    expect(within(waiting).getByText('2.5 d → 1.7 d')).toBeTruthy();
    // Intervals and the rest are there when asked for.
    expect(within(roles).queryByText('-15.5 to -14.5')).toBeNull();
    await userEvent.click(within(card).getByRole('button', { name: 'All figures' }));
    expect(within(within(card).getByRole('table', { name: 'Roles' })).getByText('-15.5 to -14.5')).toBeTruthy();
    expect(within(card).getByText('Waiting on other work: 437 hours a month before, 414 after.')).toBeTruthy();
    await userEvent.click(within(card).getByRole('button', { name: 'How this was calculated' }));
    expect(within(card).getByText(/also make 100% of the moves out of Waiting for support/)).toBeTruthy();
  });

  it('leaves both out for runs saved before them', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [{ ...run('completed'), config: undefined }], getSimulation: run('completed', { results }) });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Triage pilot' }));
    await screen.findByText(/^Recommendation:/);
    expect(screen.queryByRole('button', { name: part('How sure these results are') })).toBeNull();
    expect(screen.queryByRole('button', { name: part('What else it touches') })).toBeNull();
  });

  it('opens each part of the detail as a page of its own, and returns to the answer as it was left', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [{ ...run('completed'), config: undefined }], getSimulation: run('completed', { results: withReports }) });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Triage pilot' }));
    const list = await screen.findByRole('list', { name: 'The detail behind it' });
    expect(within(list).getAllByRole('button').map((b) => b.querySelector('.detail-row-title')!.textContent)).toEqual([
      'Decision brief', 'What else it touches', 'How sure these results are', 'Baseline and with technology', 'Money, per month', 'Does the baseline match history?', 'Success criteria', 'Assumptions',
    ]);
    // Nothing behind a row is on the page until it is opened.
    expect(screen.queryByRole('table', { name: 'Roles' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Show the reasoning' }));
    await open('What else it touches');
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'What else it touches' }));
    expect(screen.queryByRole('heading', { name: /^Recommendation:/ })).toBeNull();
    expect(screen.getByRole('table', { name: 'Roles' })).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: part('What else it touches') }));
    // The answer is as it was left, reasoning still shown.
    expect(screen.getByRole('button', { name: 'Hide the reasoning' })).toBeTruthy();
    await open('Assumptions');
    await back();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: part('Assumptions') }));
    // The run's own actions stay at the top throughout.
    expect(screen.getByRole('button', { name: 'Change inputs and run again' })).toBeTruthy();
  });
});

describe('describe it', () => {
  it('fills the form from a description, tags what the AI chose, and says what it read', async () => {
    respond({
      getSimulationSetup: setup,
      listSimulations: [],
      describeTechnology: { draft, notes: ['Left out a new time cost the AI suggested ("Lost"): no such activity.'], pagesUsed: ['How we triage'] },
    });
    draw();
    const box = await screen.findByLabelText('What it does');
    expect(screen.getByRole('button', { name: 'Fill in with AI' }).hasAttribute('disabled')).toBe(true);
    await userEvent.type(box, 'Sorts new requests by topic before anyone reads them.');
    await userEvent.click(screen.getByRole('button', { name: 'Fill in with AI' }));
    // Linked Confluence pages are always read, by the server's default, with no option to tick.
    expect(calls('describeTechnology')).toEqual([{ projectId: '10042', description: 'Sorts new requests by topic before anyone reads them.' }]);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(await screen.findByText('Filled in by AI from your description')).toBeTruthy();
    // One banner, which says where the figures came from: not Plaudit Analyst, though the draft it returned says so.
    expect(screen.queryByText('Drafted by Plaudit Analyst')).toBeNull();
    expect(screen.getAllByText(/AI estimates?, tagged below/)).toHaveLength(1);
    expect(screen.getByText(/It also read: How we triage/)).toBeTruthy();
    expect(screen.getByText(/Left out a new time cost/)).toBeTruthy();
    expect(screen.getAllByText('AI estimate').length).toBeGreaterThan(0);
    expect((screen.getByLabelText('Technology name') as HTMLInputElement).value).toBe('Topic sorter');
  });

  it('says nothing more under the button', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [] });
    draw();
    await screen.findByLabelText('What it does');
    expect(screen.queryByText(/Runs on Forge LLMs/)).toBeNull();
    expect(screen.queryByText(/You can also ask Plaudit Analyst/)).toBeNull();
  });

  it('labels each draft by where it was made', async () => {
    const filledDraft: TechnologyDraft = { ...draft, id: 'draft-2', source: 'fill', technology: { ...draft.technology, name: 'Reply writer' } };
    respond({ getSimulationSetup: setup, listSimulations: [], listDrafts: [draft, filledDraft] });
    draw();
    const card = await screen.findByRole('region', { name: 'AI drafts' });
    expect(within(card).getByText(/Drafted by Plaudit Analyst in Rovo, or saved by Fill in with AI/)).toBeTruthy();
    const rows = within(card).getAllByRole('row').slice(1).map((row) => row.textContent);
    expect(rows[0]).toMatch(/Topic sorter.*· Rovo/);
    expect(rows[1]).toMatch(/Reply writer.*· Fill in with AI/);
    await userEvent.click(within(card).getByRole('button', { name: 'Edit draft Reply writer' }));
    expect(screen.getByText('Filled in by AI from your description')).toBeTruthy();
    expect(screen.queryByText('Drafted by Plaudit Analyst')).toBeNull();
  });

  it('says why it could not fill it in, and keeps the text', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [], describeTechnology: { ok: false, error: { code: 'AI_UNAVAILABLE', message: 'The AI took too long. Try a shorter description.' } } });
    draw();
    const box = await screen.findByLabelText('What it does');
    await userEvent.type(box, 'A long description of a bot.');
    await userEvent.click(screen.getByRole('button', { name: 'Fill in with AI' }));
    expect(await screen.findByText('The AI took too long. Try a shorter description.')).toBeTruthy();
    expect((box as HTMLTextAreaElement).value).toBe('A long description of a bot.');
  });

  it('is not offered when the history cannot be simulated', async () => {
    respond({ getSimulationSetup: { ...setup, readiness: { ready: false, measuredVisits: 0, needed: 5, statusChanges: 0, casesCreated: 3 } }, listSimulations: [] });
    draw();
    await screen.findByText(/No work item changed status/);
    expect(screen.queryByLabelText('What it does')).toBeNull();
  });
});


describe('waiting, in words', () => {
  it('names each stage of a run from its progress', async () => {
    const { runStage } = await import('./simulation/RunProgress');
    const at = (progress: number, status: SimulationRunView['status'] = 'running') => runStage({ status, progress, config: run('running').config });
    expect(at(0, 'queued').label).toBe('Waiting to start');
    expect(at(0)).toMatchObject({ index: 0, label: 'Simulating 100 runs of 30 days, with and without the technology', detail: '0 of 100 runs done' });
    expect(at(3 / 14).detail).toBe('60 of 100 runs done');
    expect(at(5 / 14)).toMatchObject({ index: 1, detail: 'Now varying how often it is right, 1 of 7' });
    expect(at(12 / 14)).toMatchObject({ index: 2, label: 'Checking the baseline against later history' });
    expect(at(13 / 14)).toMatchObject({ index: 3, label: 'Writing up the results' });
  });

  it('tells the person what the AI is doing as the wait goes on', async () => {
    const { waitMessage } = await import('./simulation/DescribeCard');
    expect(waitMessage(0)).toMatch(/^Reading the Confluence pages/);
    expect(waitMessage(3)).toMatch(/^Asking the AI/);
    expect(waitMessage(8)).toMatch(/^Choosing cautious figures/);
    expect(waitMessage(14)).toBe('Still working, 14 seconds so far. A long description can take up to 20 seconds.');
  });

  it('shows the shape of the list while simulations load, but not for a quick answer', async () => {
    let finish: (value: unknown) => void = () => {};
    respond({ getSimulationSetup: setup, listSimulations: () => new Promise((resolve) => { finish = resolve; }) });
    draw();
    expect(screen.queryByText('Loading saved simulations')).toBeNull();
    expect(await screen.findByText('Loading saved simulations')).toBeTruthy();
    finish([]);
    // With nothing saved, the list goes and only the way to start remains.
    await waitFor(() => expect(screen.queryByText('Loading saved simulations')).toBeNull());
    expect(screen.queryByRole('region', { name: 'Your simulations' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Start from a blank form' })).toBeTruthy();
  });
});

describe('decision examples and pilot evidence', () => {
  const sample = { ...setup, sample: true, states: setup.states.map((s) => s.id === '1' ? { ...s, name: 'Triage' } : s) };

  it('reviews sample inputs, names repeats, and sends only the edited proposal to the queue', async () => {
    const earlier = run('completed', { name: 'AI drafting assistant · 85% accuracy' });
    respond({ getSimulationSetup: sample, listSimulations: [earlier], startSimulation: run('queued'), getSimulation: run('running') });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: /85% accuracy.*400/ }));
    expect(screen.getByText('AI drafting assistant · 85% accuracy (2)')).toBeTruthy();
    expect(screen.getByText('Positive first-year net benefit')).toBeTruthy();
    expect(screen.getByText(/50% of released time, assuming avoided hiring/)).toBeTruthy();
    expect(calls('startSimulation')).toHaveLength(0);
    await open('Change inputs');
    const accuracy = screen.getByLabelText('Cases it gets right');
    await userEvent.clear(accuracy);
    await userEvent.type(accuracy, '78');
    await open('Review inputs');
    await open('Run simulation');
    expect(calls('startSimulation')[0]).toMatchObject({
      importJobId: 'job-1', name: 'AI drafting assistant · 78% accuracy',
      config: { technology: { targetStateId: '3', successRate: 0.78 }, operations: { savingsRealization: 0.5 }, run: { replications: 100 } },
    });
  });

  it('blocks invalid percentages and an out-of-range custom depth before queuing', async () => {
    respond({ getSimulationSetup: sample, listSimulations: [] });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: /85% accuracy.*400/ }));
    await open('Change inputs');
    const accuracy = screen.getByLabelText('Cases it gets right');
    await userEvent.clear(accuracy);
    await userEvent.type(accuracy, '110');
    expect(screen.getByText(/Choose between 0% and 100% for Cases it gets right/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Review inputs' }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.clear(accuracy);
    await userEvent.type(accuracy, '90');
    await open('Review inputs');
    await open('Custom');
    await userEvent.clear(screen.getByLabelText('Number of runs'));
    expect(screen.getByText(/Choose between 10 and 500 runs/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Run simulation' }) as HTMLButtonElement).disabled).toBe(true);
    expect(calls('startSimulation')).toHaveLength(0);
  });

  it('keeps a sample warning and AI provenance in a local brief with manual copy fallback', async () => {
    const saved = run('completed', { results, sampleHistory: true, aiEstimatedFields: ['successRate'] });
    respond({ getSimulationSetup: sample, listSimulations: [saved], getSimulation: saved });
    draw();
    await open('Triage pilot');
    await open('Decision brief');
    const field = screen.getByLabelText('Decision brief text') as HTMLTextAreaElement;
    expect(field.value).toMatch(/^SAMPLE HISTORY/);
    expect(field.value).toContain('Verify 1 unchanged AI estimate');
    expect(field.value).toContain('-$21,240');
    expect(field.value).toContain('0% of released time counts as savings');
    const before = invoke.mock.calls.length;
    const user = userEvent.setup();
    const mock = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('unavailable'));
    try {
      const copy = screen.getByRole('button', { name: 'Copy brief' });
      await user.click(copy);
      expect(mock).toHaveBeenCalledWith(field.value);
      expect(await screen.findByText('Brief copied.')).toBeTruthy();
      await user.click(copy);
      expect(await screen.findByText(/brief is selected/)).toBeTruthy();
      expect(field.selectionEnd - field.selectionStart).toBe(field.value.length);
      expect(invoke.mock.calls).toHaveLength(before);
    } finally {
      mock.mockRestore();
    }
  });

  it('keeps sample offers off real projects with matching status names', async () => {
    respond({ getSimulationSetup: { ...sample, sample: false }, listSimulations: [] });
    draw();
    await screen.findByRole('button', { name: 'Start from a blank form' });
    expect(screen.queryByText('Which tool earns a pilot?')).toBeNull();
  });

  it('offers a direct comparison and flags a different import before interpreting the change', async () => {
    const current = run('completed', { results });
    const prior = run('completed', { id: 'prior', name: 'Old proposal', importJobId: 'old', results });
    respond({ getSimulationSetup: setup, listSimulations: [current, prior], getSimulation: (p: Record<string, unknown>) => p.runId === 'prior' ? prior : current });
    draw();
    await open('Old proposal');
    await screen.findByText('Earlier project history');
    expect(screen.queryByRole('button', { name: 'Change inputs and run again' })).toBeNull();
    await open('Compare runs');
    expect(await screen.findByText('Different history or model versions')).toBeTruthy();
    expect(screen.getByRole('table', { name: 'Outcomes of Triage pilot and Old proposal' })).toBeTruthy();
  });

  it('checks independent reviewed counts against break-even locally and clears them on leaving', async () => {
    const config = run('completed').config;
    const current = run('completed', { results: { ...results!, sensitivity }, config: { ...config, operations: { ...config.operations, savingsRealization: 0.5 } } });
    respond({ getSimulationSetup: setup, listSimulations: [current], getSimulation: current });
    draw();
    await open('Triage pilot');
    await open('Check pilot accuracy');
    const before = invoke.mock.calls.length;
    await userEvent.type(screen.getByLabelText('Cases reviewed'), '100');
    const correct = screen.getByLabelText('Correct on first attempt');
    for (const [value, expected] of [['90', /Accuracy clears/], ['65', /interval includes/], ['30', /Accuracy falls short/], ['101', /Enter whole counts/]] as const) {
      await userEvent.clear(correct);
      await userEvent.type(correct, value);
      expect(screen.getByText(expected)).toBeTruthy();
    }
    expect(invoke.mock.calls).toHaveLength(before);
    await back();
    await open('Check pilot accuracy');
    expect((screen.getByLabelText('Cases reviewed') as HTMLInputElement).value).toBe('');
  });
});
