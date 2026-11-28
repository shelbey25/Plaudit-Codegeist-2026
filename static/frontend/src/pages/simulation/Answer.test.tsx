import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { SimulationResults, SimulationRunView, Spread } from '../../../../../shared/schemas/simulation';
import { Answer, trust, whatWouldChange, why } from './Answer';

const s = (mean: number, p5 = mean, p95 = mean, ci95?: [number, number]): Spread => ({ mean, p5, p50: mean, p95, ...(ci95 ? { ci95 } : {}) });
const point = (key: string, value: number, direction: 'above' | 'below') => ({ key, label: key, unit: 'share', current: 1, breakEven: { value, direction }, summary: '', points: [] });

function results(over: Partial<SimulationResults> = {}, financial: Partial<SimulationResults['financial']> = {}): SimulationResults {
  return {
    baseline: { medianResolutionHours: s(13.8) },
    technology: { medianResolutionHours: s(11.7) },
    financial: { annualNetBenefit: s(-13_346, -14_000, -12_700, [-13_458, -13_233]), releasedHoursPerMonth: s(15.6), probabilityPositive: 0, breakEvenRealization: null, ...financial },
    probabilityOfSuccess: 0,
    validation: { medianError: -0.03, holdout: { measures: [{ error: 0.19 }] } },
    recommendation: { verdict: 'revise_technology', reasons: ['First reason.', 'Second reason.'] },
    sensitivity: null,
    ...over,
  } as unknown as SimulationResults;
}
const run = (r: SimulationResults, savingsRealization = 0.5) => ({ results: r, config: { operations: { savingsRealization } } }) as unknown as SimulationRunView;

describe('why', () => {
  it('says plainly why, in the terms of each verdict', () => {
    expect(why(results())).toBe('It costs more than it saves in every run: about $13,346 a year. Change what it does or what it costs before piloting it.');
    expect(why(results({}, { probabilityPositive: 0.03 }))).toMatch(/^It costs more than it saves in 97% of runs/);
    expect(why(results({ probabilityOfSuccess: 0.4 }, { probabilityPositive: 0.6 }))).toMatch(/^It meets your success criteria in only 40% of runs/);
    const pilot = results({ probabilityOfSuccess: 1, recommendation: { verdict: 'proceed_to_pilot', reasons: [] } }, { annualNetBenefit: s(2243), probabilityPositive: 1 });
    expect(why(pilot)).toBe('It pays for itself in the first year, about $2,243, and meets your success criteria in 100% of runs. A pilot can now test it on real work.');
    const unsure = { recommendation: { verdict: 'gather_evidence' as const, reasons: [] } };
    expect(why(results({ ...unsure, validation: { medianError: 0.5, holdout: null } as never }))).toMatch(/does not match history closely enough/);
    expect(why(results({ ...unsure, probabilityOfSuccess: 0.5 }))).toMatch(/^The evidence is mixed: it meets your success criteria in 50% of runs/);
  });
});

describe('what would change the answer', () => {
  it('names the savings share, the price, and the accuracy it needs, at most two', () => {
    const all = results({ sensitivity: { replicationsPerPoint: 20, parameters: [point('costMultiplier', 0.3, 'below'), point('successRate', 0.76, 'above')] } as never }, { breakEvenRealization: 0.8 });
    expect(whatWouldChange(run(all))).toEqual([
      'It pays back within a year if at least 80% of the freed time becomes savings, for example by not hiring. You counted 50%.',
      'It pays only if it costs less than 30% of the price you entered.',
    ]);
    const accuracy = results({ sensitivity: { replicationsPerPoint: 20, parameters: [point('successRate', 0.76, 'above')] } as never });
    expect(whatWouldChange(run(accuracy))).toEqual(["It needs to be right at least 76% of the time. Make that the pilot's measure of success."]);
  });

  it('leaves out what would not change it', () => {
    // Already counting more than it needs, or more than all of it: neither would change the answer.
    expect(whatWouldChange(run(results({}, { breakEvenRealization: 0.4 })))).toEqual([]);
    expect(whatWouldChange(run(results({}, { breakEvenRealization: 1.4 })))).toEqual([]);
    // A price break-even above what was entered is no news.
    expect(whatWouldChange(run(results({ sensitivity: { replicationsPerPoint: 20, parameters: [point('costMultiplier', 1.5, 'below')] } as never })))).toEqual([]);
  });
});

describe('trust', () => {
  it('gives the data rating, then the strongest check against history there is', () => {
    expect(trust(results({ confidence: { data: { level: 'medium' } } as never }))).toBe('Medium data confidence, a heuristic rating. The simulated baseline came within 19% of a later period it was not built from.');
    expect(trust(results({ validation: { medianError: -0.03, holdout: null } as never }))).toBe('The simulated baseline is within 3% of the history it was built from.');
    expect(trust(results({ validation: { medianError: null, holdout: null } as never }))).toBe('The simulated baseline could not be checked against history.');
  });
});

describe('the answer', () => {
  it('leads with the verdict, then four facts, what would change it, and the reasoning on request', async () => {
    const roles = [
      { label: 'Group A', states: ['New request', 'Triage', 'Waiting for client'], handsOnHoursPerMonth: { change: s(-15.6) } },
      { label: 'Group B', states: ['In progress'], handsOnHoursPerMonth: { change: s(1) } },
    ];
    render(<Answer run={run(results({ dependencies: { roles } as never }, { breakEvenRealization: 0.8 }))} />);
    expect(screen.getByRole('heading', { level: 2, name: 'Recommendation: revise the proposed technology' })).toBeTruthy();
    expect(screen.getByText('Revise it')).toBeTruthy();
    const facts = document.querySelector<HTMLElement>('dl.answer-facts')!;
    expect(within(facts).getByText('13.8 h → 11.7 h')).toBeTruthy();
    expect(within(facts).getByText('16 hours a month freed')).toBeTruthy();
    expect(within(facts).getByText(/mostly for Group A \(New request, Triage\)/)).toBeTruthy();
    expect(within(facts).getByText('95% interval -$13,458 to -$13,233')).toBeTruthy();
    expect(within(facts).getByText('In 0% of runs')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'What would change the answer' })).toBeTruthy();
    expect(screen.queryByText('First reason.')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Show the reasoning' }));
    expect(screen.getByText('First reason.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Hide the reasoning' }).getAttribute('aria-expanded')).toBe('true');
  });

  it('says money is the same in every run instead of quoting an interval of a few dollars', () => {
    const narrow = { annualNetBenefit: s(-13_346, -13_352, -13_340, [-13_350, -13_342]) };
    const { unmount } = render(<Answer run={run(results({}, narrow), 0)} />);
    expect(screen.getByText('the same in every run: with no savings counted, it is the cost of the technology')).toBeTruthy();
    expect(screen.queryByText(/95% interval/)).toBeNull();
    unmount();
    render(<Answer run={run(results({}, narrow), 0.5)} />);
    expect(screen.getByText('about the same in every run')).toBeTruthy();
  });

  it('leaves out what a run does not have', () => {
    render(<Answer run={run(results({ probabilityOfSuccess: null }, { releasedHoursPerMonth: s(0.2) }))} />);
    expect(screen.getByText('No time freed')).toBeTruthy();
    expect(screen.queryByText('Meets your success criteria')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'What would change the answer' })).toBeNull();
  });
});
