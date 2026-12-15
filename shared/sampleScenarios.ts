import type { SimulationConfig, SimulationSetup, TechnologyConfig } from './schemas/simulation';

export type SampleScenario = {
  id: 'asSold' | 'realistic' | 'drafting' | 'lowerAccuracy';
  title: string;
  config: SimulationConfig;
};

/** Editable input examples only. Results always come from the simulation queue. */
export function sampleScenarios(setup: SimulationSetup): SampleScenario[] {
  if (!setup.sample || !setup.readiness?.ready) return [];
  const state = (name: string) => setup.states.find((s) => s.name === name && s.category !== 'done')?.id;
  const triage = state('Triage');
  const work = state('In progress');
  if (!triage || !work) return [];

  const receptionist: TechnologyConfig = {
    name: 'AI receptionist', category: 'ai_support_agent', targetStateId: triage, mode: 'automate',
    adoptionRate: 0.7, successRate: 0.9, techMinutes: 1, waitingReduction: 0.8, humanTimeSaved: 0.5,
    reviewRate: 0.1, reviewMinutes: 2, recoveryMinutes: 10,
    implementationCost: 8000, monthlyCost: 900, costPerCase: 0.1,
  };
  const stress: TechnologyConfig = {
    ...receptionist, adoptionRate: 0.6, successRate: 0.8, reviewRate: 0.2, reviewMinutes: 3, recoveryMinutes: 15,
    sideEffects: [
      { kind: 'new_step', label: 'Handling complaints', afterStateId: triage, appliesTo: 'failed', chance: 0.5, workMinutes: 20, waitHours: 4 },
      { kind: 'slower_work', label: 'Learning the new console', stateId: triage, extraShare: 0.3, lastingShare: 0.05, learningDays: 30 },
      { kind: 'training', label: 'Training', hoursPerPerson: 3, trainees: 3 },
    ],
  };
  const assistant: TechnologyConfig = {
    name: 'AI drafting assistant', category: 'ai_support_agent', targetStateId: work, mode: 'assist',
    adoptionRate: 0.8, successRate: 0.85, techMinutes: 1, humanTimeSaved: 0.35, waitingReduction: 0.2,
    reviewRate: 0, reviewMinutes: 0, recoveryMinutes: 10,
    implementationCost: 3000, monthlyCost: 400, costPerCase: 0.05,
    sideEffects: [{ kind: 'training', label: 'Training', hoursPerPerson: 2, trainees: 3 }],
  };
  const example = (id: SampleScenario['id'], title: string, technology: TechnologyConfig): SampleScenario => ({
    id, title,
    config: {
      technology,
      operations: { ...setup.defaults.operations, hourlyCost: 45, savingsRealization: 0.5 },
      criteria: { medianReduction: null, targetComplianceGain: null, positiveNetBenefit: true, lessWorkNoMoreRework: false },
      run: { days: 30, replications: 100, seed: 2026 },
    },
  });
  return [
    example('asSold', 'Vendor offer', receptionist),
    example('realistic', 'Stress test', stress),
    example('drafting', 'Vendor offer', assistant),
    example('lowerAccuracy', 'Lower accuracy', { ...assistant, successRate: 0.7 }),
  ];
}
