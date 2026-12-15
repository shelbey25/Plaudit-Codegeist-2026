import type { SideEffect } from '../../shared/schemas/simulation';

/**
 * Financial formulas from the specification (FR-019, FR-020). Pure, so they
 * can be checked against figures worked out by hand.
 *
 * Released human time is reported separately from cash. Only the share the
 * person says will become savings counts as benefit.
 */
export interface MonthlyInputs {
  baselineHumanHours: number;
  technologyHumanHours: number;
  techCases: number;
  hourlyCost: number;
  savingsRealization: number;
  monthlyCost: number;
  costPerCase: number;
  implementationCost: number;
  learning?: LearningAdjustment;
}

export interface MonthlyFinance {
  releasedHours: number;
  releasedValue: number;
  realizedBenefit: number;
  techCost: number;
  monthlyNetBenefit: number;
  annualNetBenefit: number;
  firstYearTechCost: number;
  /** Null when there is no technology cost to divide by. */
  firstYearRoi: number | null;
  /** Null when the technology never pays back. */
  paybackMonths: number | null;
  projected?: { monthlyNet: number[]; settledNet: number; annualReleasedValue: number };
}

export type LearningAdjustment = { monthlyHours: number[]; settledHours: number };

/**
 * Approximate the same volume and mix of work each 30-day month. Integrate
 * the engine's linear learning curve, including the plateau after learning.
 * Anchor each effect to its own measured extra hours, at the run's actual
 * length. Waiting, fees and unrelated work stay unchanged. Month 13 covers
 * learning periods of 361–365 days for payback beyond year one.
 */
export function learningAdjustment(effects: readonly SideEffect[], hours: readonly number[], days: number): LearningAdjustment | undefined {
  let adjustment: LearningAdjustment | undefined;
  effects.forEach((effect, index) => {
    if (effect.kind !== 'slower_work' || effect.learningDays <= 0 || effect.extraShare === effect.lastingShare) return;
    const { learningDays, extraShare, lastingShare } = effect;
    const area = (end: number) => {
      const d = Math.min(end, learningDays);
      return lastingShare * end + (extraShare - lastingShare) * d * (1 - d / (2 * learningDays));
    };
    const measured = hours[index] ?? 0;
    const monthly = measured * 30 / days;
    const weight = area(days);
    if (!(weight > 0)) return;
    const perDay = measured / weight;
    adjustment ??= { monthlyHours: Array(13).fill(0), settledHours: 0 };
    for (let m = 0; m < 13; m++) {
      adjustment.monthlyHours[m]! += monthly - perDay * (area((m + 1) * 30) - area(m * 30));
    }
    adjustment.settledHours += monthly - perDay * 30 * lastingShare;
  });
  return adjustment;
}

/** First recovery of the initial cost, interpolating cash flow within a month. */
export function projectedPayback(cost: number, monthly: readonly number[], settled: number): number | null {
  let remaining = cost;
  for (const [i, net] of monthly.entries()) {
    if (net > 0 && net >= remaining) return i + remaining / net;
    remaining -= net;
  }
  return settled > 0 ? monthly.length + remaining / settled : null;
}

export function monthlyFinance(input: MonthlyInputs): MonthlyFinance {
  const releasedHours = input.baselineHumanHours - input.technologyHumanHours;
  const releasedValue = releasedHours * input.hourlyCost;
  const realizedBenefit = releasedValue * input.savingsRealization;
  const techCost = input.monthlyCost + input.techCases * input.costPerCase;
  const monthlyNetBenefit = realizedBenefit - techCost;
  const value = (extraHours: number) => extraHours * input.hourlyCost;
  const net = (extraHours: number) => monthlyNetBenefit + value(extraHours) * input.savingsRealization;
  const projected = input.learning && {
    monthlyNet: input.learning.monthlyHours.map(net),
    settledNet: net(input.learning.settledHours),
    annualReleasedValue: 12 * releasedValue + value(input.learning.monthlyHours.slice(0, 12).reduce((a, b) => a + b, 0)),
  };
  const annualNetBenefit = (projected ? projected.monthlyNet.slice(0, 12).reduce((a, b) => a + b, 0) : 12 * monthlyNetBenefit) - input.implementationCost;
  const firstYearTechCost = input.implementationCost + 12 * techCost;
  return {
    releasedHours,
    releasedValue,
    realizedBenefit,
    techCost,
    monthlyNetBenefit,
    annualNetBenefit,
    firstYearTechCost,
    firstYearRoi: firstYearTechCost > 0 ? annualNetBenefit / firstYearTechCost : null,
    paybackMonths: projectedPayback(input.implementationCost, projected?.monthlyNet ?? [], projected?.settledNet ?? monthlyNetBenefit),
    ...(projected ? { projected } : {}),
  };
}

/** Share of released time that must become savings for the first year to break even. */
export function breakEvenRealization(releasedValue: number, techCost: number, implementationCost: number): number | null {
  if (releasedValue <= 0) return null;
  return (12 * techCost + implementationCost) / (12 * releasedValue);
}
