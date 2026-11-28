import { describe, expect, it } from 'vitest';
import { generateProject } from '../../fixtures/syntheticJira';
import { dispatch } from '../../src/resolvers/dispatch';
import { beginImport, getLifecycleGroups } from '../../src/resolvers/handlers';
import { createHarness } from '../support/harness';

const RANGE = { from: '2026-08-28T00:00:00.000Z', to: '2026-11-25T00:00:00.000Z' };

async function imported() {
  const project = generateProject({ seed: 12, count: 300, ...RANGE });
  const h = createHarness(project);
  await beginImport(h.deps, RANGE, h.ctx);
  await h.drain();
  return { h, project };
}

describe('lifecycles by group', () => {
  it('sums up each tag, largest first, with the counts the generator made', async () => {
    const { h, project } = await imported();
    const result = await getLifecycleGroups(h.deps, { kind: 'tag' }, h.ctx);
    expect(result.groups.map((g) => [g.name, g.cases])).toEqual(Object.entries(project.truth.labels).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
    const untagged = project.issues.filter(({ issue }) => (issue.fields.labels as string[]).length === 0).length;
    expect(result).toMatchObject({ kind: 'tag', total: 300, omitted: 0, ungrouped: untagged });
  });

  it('says where each group spends its time and how it usually moves', async () => {
    const { h } = await imported();
    const [booking] = (await getLifecycleGroups(h.deps, { kind: 'tag' }, h.ctx)).groups;
    expect(booking!.name).toBe('booking-client');
    expect(booking!.timeByStatus.reduce((sum, s) => sum + s.share, 0)).toBeCloseTo(1, 9);
    expect(booking!.timeByStatus.every((s) => s.state.category !== 'done')).toBe(true);
    const shares = booking!.timeByStatus.map((s) => s.share);
    expect([...shares].sort((a, b) => b - a)).toEqual(shares);
    expect(booking!.commonPath!.path[0]!.name).toBe('Waiting for support');
    expect(booking!.commonPath!.share).toBeGreaterThan(0);
    expect(booking!.completed).toBeLessThanOrEqual(booking!.cases);
    expect(booking!.cycleTimeSeconds!.median).toBeGreaterThan(0);
  });

  it('names the costliest detour of each group, the first of its own detours', async () => {
    const { h } = await imported();
    const { groups } = await getLifecycleGroups(h.deps, { kind: 'type' }, h.ctx);
    const withDetour = groups.filter((g) => g.costliestDetour);
    expect(withDetour.length).toBeGreaterThan(0);
    for (const g of withDetour) {
      expect(g.costliestDetour!.cases).toBeGreaterThanOrEqual(5);
      expect(g.costliestDetour!.share).toBeLessThanOrEqual(1);
    }
  });

  it('groups by work type too, where every task has one', async () => {
    const { h } = await imported();
    const result = await getLifecycleGroups(h.deps, { kind: 'type' }, h.ctx);
    expect(result.groups.length).toBe(6);
    expect(result.ungrouped).toBe(0);
    expect(result.groups.reduce((sum, g) => sum + g.cases, 0)).toBe(300);
  });

  it('returns nothing for a kind the project does not use, and refuses an unknown kind', async () => {
    const { h } = await imported();
    expect(await getLifecycleGroups(h.deps, { kind: 'request_type' }, h.ctx)).toMatchObject({ groups: [], ungrouped: 300 });
    expect(await dispatch('getLifecycleGroups', h.deps, { kind: 'status' }, h.ctx)).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
  });

  it('asks for a new import when groups were never stored', async () => {
    const h = createHarness(generateProject({ seed: 1, count: 5, ...RANGE }));
    expect(await dispatch('getLifecycleGroups', h.deps, { kind: 'tag' }, h.ctx)).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });
});
