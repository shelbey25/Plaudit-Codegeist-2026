import { describe, expect, it } from 'vitest';
import { generateProject } from '../../fixtures/syntheticJira';
import { dispatch } from '../../src/resolvers/dispatch';
import { beginImport, getSnapshot, getWeeklyBreakdown } from '../../src/resolvers/handlers';
import { MAX_BREAKDOWN_SERIES } from '../../src/services/weeklyBreakdown';
import { createHarness } from '../support/harness';

const RANGE = { from: '2026-08-28T00:00:00.000Z', to: '2026-11-25T00:00:00.000Z' };
const FIELDS = ['arrivals', 'completions', 'openAtEnd'] as const;

async function imported() {
  const project = generateProject({ seed: 12, count: 300, ...RANGE });
  const h = createHarness(project);
  await beginImport(h.deps, RANGE, h.ctx);
  await h.drain();
  return { h, project };
}

describe('weekly flow by group', () => {
  it('shows the largest work types, and everything else, adding up to the total every week', async () => {
    const { h } = await imported();
    const result = await getWeeklyBreakdown(h.deps, { kind: 'type' }, h.ctx);
    const total = (await getSnapshot(h.deps, {}, h.ctx))!.weekly;
    expect(result.series).toHaveLength(MAX_BREAKDOWN_SERIES);
    expect(result.omitted).toBe(1);
    const sizes = result.series.map((s) => s.cases);
    expect([...sizes].sort((a, b) => b - a)).toEqual(sizes);
    expect(result.rest).not.toBeNull();
    total.forEach((week, i) => {
      expect(result.rest![i]!.weekStart).toBe(week.weekStart);
      for (const field of FIELDS) {
        expect(result.series.reduce((sum, s) => sum + s.weekly[i]![field], result.rest![i]![field])).toBe(week[field]);
      }
    });
  });

  it('leaves out a remainder for tags, where a work item can have several', async () => {
    const { h, project } = await imported();
    const result = await getWeeklyBreakdown(h.deps, { kind: 'tag' }, h.ctx);
    expect(result.rest).toBeNull();
    expect(result.series.map((s) => s.name)).toEqual(
      Object.entries(project.truth.labels).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, MAX_BREAKDOWN_SERIES).map(([name]) => name),
    );
    expect(result.omitted).toBe(Math.max(0, Object.keys(project.truth.labels).length - MAX_BREAKDOWN_SERIES));
  });

  it('returns nothing for a kind the project does not use, and refuses an unknown kind', async () => {
    const { h } = await imported();
    expect(await getWeeklyBreakdown(h.deps, { kind: 'request_type' }, h.ctx)).toMatchObject({ series: [], omitted: 0 });
    expect(await dispatch('getWeeklyBreakdown', h.deps, { kind: 'status' }, h.ctx)).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
  });

  it('asks for a new import when groups were never stored', async () => {
    const h = createHarness(generateProject({ seed: 1, count: 5, ...RANGE }));
    expect(await dispatch('getWeeklyBreakdown', h.deps, { kind: 'type' }, h.ctx)).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });
});
