import type { SimulationConfig } from '../../shared/schemas/simulation';
import type { WorkflowModel } from '../../src/simulation/model';
import { toSetup } from '../../src/simulation/setup';

/** A complete, valid configuration built from a model's own defaults. */
export function configFor(model: WorkflowModel, overrides: { technology?: Partial<SimulationConfig['technology']>; operations?: Partial<SimulationConfig['operations']>; run?: Partial<SimulationConfig['run']>; criteria?: Partial<SimulationConfig['criteria']> } = {}): SimulationConfig {
  const d = toSetup(model).defaults;
  return {
    technology: { ...d.technology, targetStateId: d.technology.targetStateId ?? model.states[0]!.id, ...overrides.technology },
    operations: { ...d.operations, ...overrides.operations },
    run: { ...d.run, replications: 20, ...overrides.run },
    criteria: { ...d.criteria, ...overrides.criteria },
  };
}

/** Linear quantiles between two values, for hand-built models. */
export const flat = (seconds: number) => Array.from({ length: 101 }, () => seconds);
export const ramp = (low: number, high: number) => Array.from({ length: 101 }, (_, i) => low + ((high - low) * i) / 100);

/**
 * Branches, loops, and reopening, so tests notice when random draws are
 * shared or misaligned. Triage -> Work or Escalated; Work -> Review or Done;
 * Review -> Work or Done; Done reopens 5% of the time.
 */
export function branchingModel(arrivalsPerDay = 25): WorkflowModel {
  const state = (id: string, name: string, category: 'todo' | 'in_progress' | 'done', seconds: number, next: { to: number; p: number }[], exitChance = 1) => ({
    id, name, category, quantiles: category === 'done' ? flat(seconds) : ramp(seconds * 0.2, seconds * 3), samples: 400, visitsPerDay: arrivalsPerDay, exitChance, next,
  });
  return {
    version: 1,
    projectId: '1',
    importJobId: 'job',
    window: { from: '2026-08-01T00:00:00.000Z', to: '2026-11-01T00:00:00.000Z' },
    states: [
      state('t', 'Triage', 'todo', 3600, [{ to: 1, p: 0.7 }, { to: 2, p: 0.3 }]),
      state('w', 'Work', 'in_progress', 7200, [{ to: 3, p: 0.4 }, { to: 4, p: 0.6 }]),
      state('e', 'Escalated', 'in_progress', 14_400, [{ to: 1, p: 1 }]),
      state('r', 'Review', 'in_progress', 3600, [{ to: 1, p: 0.25 }, { to: 4, p: 0.75 }]),
      state('d', 'Done', 'done', 86_400, [{ to: 1, p: 1 }], 0.05),
    ],
    entry: [{ state: 0, p: 1 }],
    arrivalsPerDay,
    weekdayWeights: [1.2, 1.1, 1, 1, 1, 0.4, 0.3].map((w) => (w * 7) / 6),
    fallbackQuantiles: ramp(600, 20_000),
    doneState: 4,
    observed: { medianCycleSeconds: null, completionsPerDay: arrivalsPerDay, arrivalsPerDay, humanActors: 6 },
    defaults: { peopleAvailable: 3, workMinutes: { t: 5, w: 25, e: 30, r: 10, d: 0 }, workSource: 'assumed' },
    workMinutesPerDay: arrivalsPerDay * 60,
    warnings: [],
  };
}

/** One activity then done: the smallest model the engine can run. */
export function oneStepModel(options: { arrivalsPerDay: number; workMinutes: number; quantiles: number[]; exitChance?: number; people?: number }): WorkflowModel {
  return {
    version: 1,
    projectId: '1',
    importJobId: 'job',
    window: { from: '2026-08-01T00:00:00.000Z', to: '2026-11-01T00:00:00.000Z' },
    states: [
      { id: 'w', name: 'Work', category: 'in_progress', quantiles: options.quantiles, samples: 500, visitsPerDay: options.arrivalsPerDay, exitChance: options.exitChance ?? 1, next: [{ to: 1, p: 1 }] },
      { id: 'd', name: 'Done', category: 'done', quantiles: null, samples: 0, visitsPerDay: options.arrivalsPerDay, exitChance: 0, next: [] },
    ],
    entry: [{ state: 0, p: 1 }],
    arrivalsPerDay: options.arrivalsPerDay,
    weekdayWeights: [1, 1, 1, 1, 1, 1, 1],
    fallbackQuantiles: options.quantiles,
    doneState: 1,
    observed: { medianCycleSeconds: null, completionsPerDay: options.arrivalsPerDay, arrivalsPerDay: options.arrivalsPerDay, humanActors: 1 },
    defaults: { peopleAvailable: options.people ?? 1, workMinutes: { w: options.workMinutes, d: 0 }, workSource: 'assumed' },
    workMinutesPerDay: options.arrivalsPerDay * options.workMinutes,
    warnings: [],
  };
}
