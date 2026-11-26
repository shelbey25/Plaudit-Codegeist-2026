import type { SimulationReadiness } from '../../shared/schemas/api';
import { MIN_SAMPLES, type WorkflowModel } from './model';

/** Simulation needs pooled step times, which exist once enough visits to open statuses were measured. */
export function readinessOf(model: WorkflowModel): SimulationReadiness {
  return {
    ready: model.fallbackQuantiles !== null,
    measuredVisits: model.states.filter((s) => s.category !== 'done').reduce((sum, s) => sum + s.samples, 0),
    needed: MIN_SAMPLES,
    statusChanges: model.evidence?.statusChanges ?? null,
    casesCreated: model.evidence?.casesCreated ?? null,
  };
}
