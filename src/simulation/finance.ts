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
}

export function monthlyFinance(input: MonthlyInputs): MonthlyFinance {
  const releasedHours = input.baselineHumanHours - input.technologyHumanHours;
  const releasedValue = releasedHours * input.hourlyCost;
  const realizedBenefit = releasedValue * input.savingsRealization;
  const techCost = input.monthlyCost + input.techCases * input.costPerCase;
  const monthlyNetBenefit = realizedBenefit - techCost;
  const annualNetBenefit = 12 * monthlyNetBenefit - input.implementationCost;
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
    paybackMonths: monthlyNetBenefit > 0 ? input.implementationCost / monthlyNetBenefit : null,
  };
}

/** Share of released time that must become savings for the first year to break even. */
export function breakEvenRealization(releasedValue: number, techCost: number, implementationCost: number): number | null {
  if (releasedValue <= 0) return null;
  return (12 * techCost + implementationCost) / (12 * releasedValue);
}
