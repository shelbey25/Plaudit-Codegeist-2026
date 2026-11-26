import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScenarioResult, SensitivityResult, SimulationRunView, SimulationSetup, Spread, TechnologyDraft } from '../../../../shared/schemas/simulation';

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
  id: 'draft-1', createdAt: '2026-11-25T13:00:00.000Z', description: 'Sorts new requests by topic. Cautious figures from public vendor claims.',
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

beforeEach(() => {
  invoke.mockReset();
  clearOrganizationCache();
});

describe('Simulate tab', () => {
  it('opens the form straight away when the Overview asks for a new simulation', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [] });
    render(<SimulatePage projectId="10042" importJobId="job-1" canAdminister filtered={false} formRequests={1} />);
    expect(await screen.findByLabelText('Cases it handles')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Review inputs' })).toBeTruthy();
  });

  it('explains why there is too little history, offers sample history, and never shows a form that would fail', async () => {
    const onLoadSample = vi.fn();
    respond({ getSimulationSetup: { ...setup, readiness: { ready: false, measuredVisits: 3, needed: 5, statusChanges: 3, casesCreated: 30 } }, listSimulations: [] });
    render(<SimulatePage projectId="10042" importJobId="job-1" canAdminister filtered={false} formRequests={1} onLoadSample={onLoadSample} />);
    expect(await screen.findByText(/^Only 3 steps were timed from start to finish in this period/)).toBeTruthy();
    expect(screen.getByText(/Jira cannot backdate status changes/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'New simulation' })).toBeNull();
    expect(screen.queryByLabelText('Cases it handles')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Load sample history' }));
    expect(onLoadSample).toHaveBeenCalledOnce();
  });

  it('says when a simulation ran on sample history', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [{ ...run('completed'), config: undefined }], getSimulation: run('completed', { sampleHistory: true, results }) });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Triage pilot' }));
    expect(await screen.findByText('Run on sample history')).toBeTruthy();
  });

  it('fills the form with labelled defaults and runs exactly what was reviewed', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [], startSimulation: run('queued'), getSimulation: run('running') });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'New simulation' }));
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
    expect(await screen.findByText(/Running 100 simulated months, 40% done/)).toBeTruthy();
  });

  it('will not continue without a technology name', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [] });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'New simulation' }));
    await userEvent.clear(screen.getByLabelText('Technology name'));
    expect(screen.getByText('Name the technology.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Review inputs' }).hasAttribute('disabled')).toBe(true);
  });

  it('shows results with signed changes in the right units', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [{ ...run('completed'), headline: 'Median resolution 20 h to 18 h' }], getSimulation: run('completed', { results }) });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Triage pilot' }));
    expect(await screen.findByText('Recommendation: revise the proposed technology')).toBeTruthy();
    const table = screen.getByRole('table', { name: 'Baseline and with technology' });
    const median = within(table).getByText('Median resolution time').closest('tr')!;
    expect(within(median).getByText('-2.2 h')).toBeTruthy();
    expect(within(table).queryByText(/-0\b|-\$0|\d s$/)).toBeNull();
    // Rounds to nothing, so it is not coloured as worse.
    const queue = within(table).getByText('Average cases waiting for a person').closest('tr')!;
    const change = within(queue).getAllByRole('cell')[3]!;
    expect(change.textContent).toBe('0');
    expect(change.querySelector('.better, .worse')).toBeNull();
    expect(screen.getByText('80%')).toBeTruthy();
    expect(screen.getByText(/not a calibrated probability/)).toBeTruthy();
    expect(screen.getByText('Does not pay back')).toBeTruthy();
  });

  it('reopens a run with its own inputs, for changing', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [run('completed')], getSimulation: run('completed', { results }) });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Triage pilot' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Change inputs and run again' }));
    expect((screen.getByLabelText('Simulation name') as HTMLInputElement).value).toBe('Triage pilot (changed)');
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
    expect(screen.queryByRole('button', { name: 'New simulation' })).toBeNull();
  });
});

describe('working hours', () => {
  it('relabels the team, checks the hours, and runs with the schedule', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [], startSimulation: run('queued'), getSimulation: run('running') });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'New simulation' }));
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
    await userEvent.click(await screen.findByRole('button', { name: 'New simulation' }));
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
    const table = await screen.findByRole('table', { name: 'Against history it was not built from' });
    const median = within(table).getByText('Median resolution time').closest('tr')!;
    expect(within(median).getByText('+15%')).toBeTruthy();
    const target = within(table).getByText('Resolved within target').closest('tr')!;
    expect(within(target).getByText('-8 pts')).toBeTruthy();
    expect(screen.getByText(/first 60 days only, then run over the following 30 days/)).toBeTruthy();
  });

  it('says why the check is missing', async () => {
    const short = { ...results!, validation: { ...results!.validation, holdout: null, holdoutUnavailable: 'The history is too short to split: 30 days, and 42 are needed.' } };
    respond({ getSimulationSetup: setup, listSimulations: [run('completed')], getSimulation: run('completed', { results: short }) });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Triage pilot' }));
    expect(await screen.findByText(/too short to split/)).toBeTruthy();
  });

  it('shows where the first year turns positive for each input, as a chart or a table', async () => {
    const counted = run('completed', { results: { ...results!, sensitivity } });
    counted.config = { ...counted.config, operations: { ...counted.config.operations, savingsRealization: 0.5 } };
    respond({ getSimulationSetup: setup, listSimulations: [run('completed')], getSimulation: counted });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Triage pilot' }));
    const card = await screen.findByRole('region', { name: 'What the result depends on' });
    expect(within(card).queryByText(/counts as \$0 of savings/)).toBeNull();
    expect(within(card).getAllByText(/above 65%/).length).toBeGreaterThan(0);
    expect(within(card).getByText(/no positive first year at any value tried/)).toBeTruthy();
    expect(within(card).getByRole('heading', { name: 'Annual net benefit by cases it gets right' })).toBeTruthy();
    await userEvent.click(within(card).getByLabelText(/Technology costs/));
    expect(within(card).getByRole('heading', { name: 'Annual net benefit by technology costs' })).toBeTruthy();
    await userEvent.click(within(card).getByLabelText('Median resolution time'));
    expect(within(card).getByRole('heading', { name: 'Median resolution time by technology costs' })).toBeTruthy();
    await userEvent.click(within(card).getByRole('button', { name: 'View as table' }));
    const table = within(card).getByRole('table');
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
    expect(await screen.findByText(/saved before the check against later history existed/)).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'What the result depends on' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Change inputs and run again' }));
    expect((screen.getByLabelText('People work only during working hours') as HTMLInputElement).checked).toBe(false);
  });
});

describe('drafts from the agent', () => {
  it('opens a draft with its AI estimates tagged until changed, and runs it as a draft', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [], listDrafts: [draft], startSimulation: run('queued'), getSimulation: run('running') });
    draw();
    const card = await screen.findByRole('region', { name: 'Drafts from Plaudit Analyst' });
    expect(within(card).getByText('Topic sorter')).toBeTruthy();
    expect(within(card).getByText('Waiting for support')).toBeTruthy();
    await userEvent.click(within(card).getByRole('button', { name: 'Review and run' }));
    expect(screen.getByText('Drafted by Plaudit Analyst')).toBeTruthy();
    expect(screen.getByText(/Sorts new requests by topic/)).toBeTruthy();
    expect(screen.getByText(/3 figures are AI estimates/)).toBeTruthy();
    expect(screen.getAllByText('AI estimate')).toHaveLength(3);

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

  it('deletes a draft', async () => {
    let drafts = [draft];
    respond({ getSimulationSetup: setup, listSimulations: [], listDrafts: () => drafts, deleteDraft: () => ((drafts = []), { deleted: true }) });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Delete draft Topic sorter' }));
    expect(calls('deleteDraft')).toEqual([{ projectId: '10042', draftId: 'draft-1' }]);
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Drafts from Plaudit Analyst' })).toBeNull());
  });

  it('warns when a result rests on unchanged AI estimates, and keeps them labelled when run again', async () => {
    const estimated = run('completed', { results, aiEstimatedFields: ['adoptionRate'] });
    respond({ getSimulationSetup: setup, listSimulations: [run('completed')], getSimulation: estimated, startSimulation: run('queued') });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Triage pilot' }));
    expect(await screen.findByText('Some inputs are AI estimates')).toBeTruthy();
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
    expect(within(within(inputs).getByText('Technology').closest('tr')!).getByText('Same')).toBeTruthy();
    expect(screen.getByText('1 input differs, marked Changed.')).toBeTruthy();
    const outcomes = screen.getByRole('table', { name: 'Outcomes of Cautious and Bold' });
    const net = within(outcomes).getByText('Annual net benefit').closest('tr')!;
    expect(within(net).getByText('+$25,240')).toBeTruthy();
    // Each run is fetched once.
    expect(calls('getSimulation').map((p) => (p as { runId: string }).runId).sort()).toEqual(['run-a', 'run-b']);
  });

  it('is offered only with two finished runs', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [run('completed'), { ...run('failed'), id: 'run-2' }] });
    draw();
    await screen.findByRole('button', { name: 'New simulation' });
    expect(screen.queryByRole('button', { name: 'Compare' })).toBeNull();
  });
});

describe('sensitivity with no savings counted', () => {
  it('explains why net benefit cannot turn positive, and starts with time', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [run('completed')], getSimulation: run('completed', { results: { ...results!, sensitivity } }) });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Triage pilot' }));
    const card = await screen.findByRole('region', { name: 'What the result depends on' });
    expect(within(card).getByText(/counts as \$0 of savings/)).toBeTruthy();
    expect(within(card).getByRole('heading', { name: 'Median resolution time by cases it gets right' })).toBeTruthy();
  });
});

describe('new time it adds', () => {
  it('adds, edits, and removes new time costs, and runs with them', async () => {
    respond({ getSimulationSetup: setup, listSimulations: [], startSimulation: run('queued'), getSimulation: run('running') });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'New simulation' }));
    const card = screen.getByRole('region', { name: '2. New time it adds' });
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
    await userEvent.click(await screen.findByRole('button', { name: 'Review and run' }));
    const card = screen.getByRole('region', { name: '2. New time it adds' });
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
    const table = await screen.findByRole('table', { name: 'New time it adds' });
    expect(within(within(table).getByText('Complaints').closest('tr')!).getByText('12.4 (10 to 15)')).toBeTruthy();
    expect(within(within(table).getByText('Onboarding course').closest('tr')!).getByText('One-off')).toBeTruthy();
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
    await userEvent.click(await screen.findByRole('button', { name: 'New simulation' }));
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
    await userEvent.click(await screen.findByRole('button', { name: 'New simulation' }));
    await userEvent.click(screen.getByRole('button', { name: 'Check the team size in Atlassian' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Use 8' }));
    const people = screen.getByLabelText('People available at any moment');
    await userEvent.clear(people);
    await userEvent.type(people, '5');
    expect(screen.getByRole('button', { name: 'Use 8' })).toBeTruthy();
    expect(screen.queryByText(/Using the 8 members/)).toBeNull();
  });
});
