import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScenarioResult, SimulationRunView, SimulationSetup, Spread } from '../../../../shared/schemas/simulation';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@forge/bridge', () => ({ invoke, router: { open: vi.fn() }, view: { theme: { enable: vi.fn() } }, rovo: { isEnabled: vi.fn(async () => false), open: vi.fn() } }));
const { SimulatePage } = await import('./SimulatePage');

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
    operations: { peopleAvailable: 2, workMinutes: { '1': 5, '3': 20, '5': 0 }, workloadChange: 0, resolutionTargetHours: 24, hourlyCost: 45, savingsRealization: 0 },
    run: { days: 30, replications: 100, seed: 2026 },
    criteria: { medianReduction: 0.2, targetComplianceGain: null, positiveNetBenefit: false, lessWorkNoMoreRework: true },
  },
  sources: { peopleAvailable: 'assumed', workMinutes: 'assumed', arrivals: 'measured' },
  observed: { arrivalsPerDay: 7.2, medianCycleSeconds: 80_000, completionsPerDay: 7.1, distinctActors: 9 },
  warnings: [],
};
const run = (status: SimulationRunView['status'], extra: Partial<SimulationRunView> = {}): SimulationRunView => ({
  id: 'run-1', name: 'Triage pilot', status, progress: status === 'completed' ? 1 : 0.4, createdAt: '2026-11-25T12:00:00.000Z', completedAt: null, headline: null,
  config: { ...setup.defaults, technology: { ...setup.defaults.technology, targetStateId: '3' } }, modelVersion: 1, importJobId: 'job-1', error: null, results: null, ...extra,
});
const results: SimulationRunView['results'] = {
  baseline: scenario(),
  technology: scenario({ medianResolutionHours: s(18), humanHoursPerMonth: s(200), escalationRate: s(0.2), costPerCase: undefined } as never),
  difference: scenario({ medianResolutionHours: s(-2.19, -3.5, -0.9), humanHoursPerMonth: s(-50), averageQueue: s(-0.0001), targetCompliance: s(0.04), escalationRate: s(0.2), operatingCostPerMonth: s(-1700) }),
  financial: { releasedHoursPerMonth: s(50), releasedValuePerMonth: s(2250), techCostPerMonth: s(520), monthlyNetBenefit: s(-520), annualNetBenefit: s(-21_240, -22_000, -20_000), firstYearRoi: s(-0.98), paybackMonths: null, breakEvenRealization: 0.8, probabilityPositive: 0 },
  probabilityOfSuccess: 0.12, criteriaUsed: ['Median resolution time falls by at least 20%'],
  validation: { observedMedianCycleHours: 22.2, simulatedMedianResolutionHours: 20.7, medianError: -0.07, observedCompletionsPerDay: 7.1, simulatedCompletionsPerDay: 7.2, throughputError: 0.01, limitations: ['Compared with the same history the model was built from.'] },
  recommendation: { verdict: 'revise_technology', reasons: ['Median resolution time falls by 10%.', 'Technology performance figures are assumptions until they are measured in a controlled pilot.'] },
  assumptions: [{ label: 'People available at any moment', value: '2', source: 'assumed' }, { label: 'Arrivals per day', value: '7.2', source: 'measured' }],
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

beforeEach(() => invoke.mockReset());

describe('Simulate tab', () => {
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
