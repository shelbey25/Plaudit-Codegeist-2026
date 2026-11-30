import { describe, expect, it } from 'vitest';
import { generateProject } from '../../fixtures/syntheticJira';
import { dispatch } from '../../src/resolvers/dispatch';
import { beginImport, getSnapshot, getWorkStructure } from '../../src/resolvers/handlers';
import { createHarness } from '../support/harness';

const RANGE = { from: '2026-08-28T00:00:00.000Z', to: '2026-11-25T00:00:00.000Z' };

describe('who does the work and how it connects', () => {
  it('counts groups of people, cover for each status, links, and reassignments, naming no one', async () => {
    const h = createHarness(generateProject({ seed: 12, count: 300, ...RANGE }));
    await beginImport(h.deps, RANGE, h.ctx);
    await h.drain();
    const result = await getWorkStructure(h.deps, {}, h.ctx);
    const snapshot = (await getSnapshot(h.deps, {}, h.ctx))!;
    expect(result.people).toBeGreaterThan(0);
    expect(result.roles.length).toBeGreaterThan(0);
    expect(result.roles.reduce((sum, r) => sum + r.share, 0)).toBeCloseTo(1, 6);
    expect(result.roles.reduce((sum, r) => sum + r.people, 0)).toBeLessThanOrEqual(result.people);
    const open = snapshot.states.filter((s) => s.state.category !== 'done').map((s) => s.state.name);
    expect(result.statuses.length).toBeGreaterThan(0);
    for (const status of result.statuses) {
      expect(open).toContain(status.name);
      expect(status.people).toBeLessThanOrEqual(result.people);
    }
    expect(result.reassignments.total).toBe(snapshot.totals.assignmentChanges);
    // Links are reported only where the import read them, never as none.
    if (snapshot.activity?.available.links) expect(result.links).toMatchObject({ workItems: snapshot.activity.casesWithLinks, types: snapshot.activity.links });
    else expect(result.links).toBeNull();
    expect(result.blocked).not.toBeNull();
    expect(result.sample).toBe(false);
    // Anonymous IDs are used to count people, never returned.
    expect(JSON.stringify(result)).not.toMatch(/actor|account/i);
  });

  it('asks for an import when there is no history', async () => {
    const h = createHarness(generateProject({ seed: 1, count: 5, ...RANGE }));
    expect(await dispatch('getWorkStructure', h.deps, {}, h.ctx)).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });
});
