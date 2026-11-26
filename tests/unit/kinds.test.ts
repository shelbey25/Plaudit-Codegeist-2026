import { describe, expect, it } from 'vitest';
import { generateProject } from '../../fixtures/syntheticJira';
import { beginImport } from '../../src/resolvers/handlers';
import { CLIENT_SERVICES } from '../../src/sample/clientServices';
import { simulateReplication } from '../../src/simulation/engine';
import type { WorkflowModel } from '../../src/simulation/model';
import { createHarness } from '../support/harness';
import { configFor } from '../support/simulation';

const RANGE = { from: '2026-08-27T12:00:00.000Z', to: '2026-11-25T12:00:00.000Z' };

async function modelOf(profile = CLIENT_SERVICES, count = 648): Promise<WorkflowModel> {
  const h = createHarness(generateProject({ seed: 2026, count, activity: true, ...RANGE, profile }));
  await beginImport(h.deps, RANGE, h.ctx);
  await h.drain();
  return (await h.store.getModel('10042'))!;
}

const median = (model: WorkflowModel, operations: Record<string, unknown> = {}) => {
  const config = configFor(model, { operations: operations as never, technology: { adoptionRate: 0 }, run: { replications: 20, days: 30 } });
  const runs = Array.from({ length: 20 }, (_, i) => simulateReplication(model, config, 'baseline', i).medianResolutionHours);
  return runs.reduce((sum, h) => sum + h, 0) / runs.length;
};

describe('kinds of work', () => {
  it('keeps each common kind of work with its own times, routes, and share', async () => {
    const model = await modelOf();
    const kinds = model.kinds!;
    expect(kinds.map((k) => k.name)).toEqual(['Booking request', 'Reschedule or cancel', 'Billing question', 'New client onboarding', 'Records request', 'Complaint']);
    expect(kinds.reduce((sum, k) => sum + k.share, 0)).toBeCloseTo(1, 9);
    const progress = model.states.findIndex((s) => s.name === 'Waiting for client');
    const onboarding = kinds.find((k) => k.name === 'New client onboarding')!;
    const booking = kinds.find((k) => k.name === 'Booking request')!;
    // Onboarding waits on the client far longer than a booking does.
    expect(onboarding.quantiles[progress]![10]!).toBeGreaterThan(2 * (booking.quantiles[progress]?.[10] ?? 0));
    expect(onboarding.quantiles.every((q) => q === null || q.length === 21)).toBe(true);
  });

  it('reproduces history much more closely than pooling every kind of work together', async () => {
    const model = await modelOf();
    const observed = model.observed.medianCycleSeconds! / 3600;
    const pooled = { ...model, kinds: undefined };
    expect(Math.abs(median(model) / observed - 1)).toBeLessThan(0.1);
    expect(Math.abs(median(pooled) / observed - 1)).toBeGreaterThan(Math.abs(median(model) / observed - 1) * 2);
  });

  it('leaves work that is all alike pooled, and ignores rare kinds', async () => {
    const model = await modelOf(CLIENT_SERVICES, 120);
    // Only bookings reach 30 arrivals in 120 items, and one kind alone is no split.
    expect(model.kinds).toBeUndefined();
  });

  it('draws the kind on its own stream, so removing kinds leaves arrivals untouched', async () => {
    const model = await modelOf();
    const config = configFor(model, { technology: { adoptionRate: 0 }, run: { days: 30 } });
    const a = simulateReplication(model, config, 'baseline', 4);
    const b = simulateReplication({ ...model, kinds: undefined }, config, 'baseline', 4);
    // Every case enters at New request, so its visits count the arrivals: identical, while how they move differs.
    const entry = model.entry[0]!.state;
    expect(a.stateVisits[entry]).toBeGreaterThan(100);
    expect(a.stateVisits[entry]).toBe(b.stateVisits[entry]);
    expect(a.stateHours).not.toEqual(b.stateHours);
  });
});

describe('parent items in the simulation', () => {
  it('makes about as many parents per part as history shows', async () => {
    const model = await modelOf();
    const children = model.dependencies!.children;
    const historyRatio = children.others / children.cases;
    const config = configFor(model, { technology: { adoptionRate: 0 }, run: { days: 30 } });
    const runs = Array.from({ length: 10 }, (_, i) => simulateReplication(model, config, 'baseline', i));
    const parents = runs.reduce((sum, r) => sum + r.parentCases, 0);
    const parts = children.share * runs.reduce((sum, r) => sum + r.stateVisits[model.entry[0]!.state]!, 0);
    expect(parents / parts).toBeGreaterThan(historyRatio * 0.6);
    expect(parents / parts).toBeLessThan(historyRatio * 1.6);
  });
});
