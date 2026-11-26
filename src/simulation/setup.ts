import { DEFAULT_SCHEDULE, type SimulationSetup } from '../../shared/schemas/simulation';
import type { WorkflowModel } from './model';
import { readinessOf } from './readiness';

/** Defaults offered on the form. Every one is labelled as measured or assumed. */
export function toSetup(model: WorkflowModel): SimulationSetup {
  const candidates = model.states.filter((s) => s.category !== 'done' && s.exitChance > 0);
  // The busiest open activity is the most likely place to try a technology.
  const busiest = [...candidates].sort((a, b) => b.samples - a.samples)[0] ?? null;
  return {
    importJobId: model.importJobId,
    window: model.window,
    states: model.states.map((s) => ({
      id: s.id,
      name: s.name,
      category: s.category,
      visitsMeasured: s.samples,
      visitsPerDay: s.visitsPerDay,
      medianSojournSeconds: s.quantiles ? s.quantiles[50]! : null,
      defaultWorkMinutes: model.defaults.workMinutes[s.id] ?? 0,
      workSource: model.defaults.workSourceByState?.[s.id] ?? model.defaults.workSource,
    })),
    defaults: {
      technology: {
        name: 'AI triage agent',
        category: 'ai_classification',
        targetStateId: busiest?.id ?? null,
        mode: 'automate',
        adoptionRate: 0.6,
        successRate: 0.8,
        techMinutes: 1,
        humanTimeSaved: 0.5,
        waitingReduction: 0.5,
        reviewRate: 0.2,
        reviewMinutes: 3,
        recoveryMinutes: 5,
        implementationCost: 15_000,
        monthlyCost: 500,
        costPerCase: 0.1,
      },
      operations: {
        peopleAvailable: model.defaults.peopleAvailable,
        workMinutes: model.defaults.workMinutes,
        workloadChange: 0,
        resolutionTargetHours: 24,
        hourlyCost: 45,
        savingsRealization: 0,
        schedule: DEFAULT_SCHEDULE,
      },
      run: { days: 30, replications: 100, seed: 2026 },
      criteria: { medianReduction: 0.2, targetComplianceGain: null, positiveNetBenefit: false, lessWorkNoMoreRework: true },
    },
    sources: { peopleAvailable: 'assumed', workMinutes: model.defaults.workSource, arrivals: 'measured' },
    observed: {
      arrivalsPerDay: model.observed.arrivalsPerDay,
      medianCycleSeconds: model.observed.medianCycleSeconds,
      completionsPerDay: model.observed.completionsPerDay,
      distinctActors: model.observed.humanActors,
    },
    warnings: model.warnings,
    readiness: readinessOf(model),
    ...(model.sample ? { sample: true } : {}),
  };
}
