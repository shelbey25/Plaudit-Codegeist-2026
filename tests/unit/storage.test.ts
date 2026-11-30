import { describe, expect, it } from 'vitest';
import type { CaseBundle, WorkflowEvent } from '../../shared/schemas/workflow';
import { WorkflowStore } from '../../src/storage/workflowStore';
import { MemoryKv } from '../support/memoryKv';

const OPEN = { id: '1', name: 'Open', category: 'todo' as const };

function bundle(projectId: string, caseId: string, eventCount = 1, padding = 0): CaseBundle {
  const events: WorkflowEvent[] = Array.from({ length: eventCount }, (_, i) => ({
    schemaVersion: 1, id: `${caseId}:${String(i).padStart(6, '0')}`, installationId: 'i', projectId, caseId,
    eventType: i === 0 ? 'case.created' : 'priority.changed', activity: 'Open',
    timestamp: new Date(1_790_000_000_000 + i * 1000).toISOString(), sequence: i, actorId: null, actorType: 'unknown',
    previousState: null, newState: i === 0 ? OPEN : null, metadata: { pad: 'x'.repeat(padding) }, sourceSystem: 'test',
  }));
  return {
    case: {
      schemaVersion: 1, installationId: 'i', projectId, caseId, caseKey: `T-${caseId}`, caseType: null, priority: null, tags: [],
      createdAt: events[0]!.timestamp, updatedAt: null, resolvedAt: null, currentState: OPEN, assigneeId: null,
      recordedEffortSeconds: null, qualityFlags: [], sourceSystem: 'test', syncedAt: '2026-11-25T00:00:00.000Z', importJobId: 'job',
    },
    events,
  };
}
const setup = () => {
  const kv = new MemoryKv();
  return { kv, store: new WorkflowStore(kv) };
};

describe('WorkflowStore', () => {
  it('round-trips more cases than fit in one batch or one query page', async () => {
    const { store } = setup();
    const bundles = Array.from({ length: 260 }, (_, i) => bundle('100', String(i + 1), 3));
    await store.putBundles('100', bundles);
    const loaded = await store.loadBundles('100');
    expect(loaded).toHaveLength(260);
    expect(loaded.find((b) => b.case.caseId === '42')).toEqual(bundles[41]);
  });

  it('stores events without what they share with their case, and reads them back whole', async () => {
    const { kv, store } = setup();
    const full = bundle('100', '1', 6);
    await store.putBundles('100', [full]);
    const stored = JSON.parse(kv.data.get('case:100:1')!) as { events: Record<string, unknown>[] };
    for (const event of stored.events) for (const key of ['schemaVersion', 'installationId', 'projectId', 'caseId', 'sourceSystem']) expect(event).not.toHaveProperty(key);
    expect(Buffer.byteLength(kv.data.get('case:100:1')!)).toBeLessThan(Buffer.byteLength(JSON.stringify({ case: full.case, events: full.events, parts: 1 })) * 0.85);
    expect(await store.loadBundles('100')).toEqual([full]);
    expect(await store.getCases('100', ['1'])).toEqual([full]);
  });

  it('keeps any shared field an event does not share, and reads records written with every field', async () => {
    const { kv, store } = setup();
    const moved = bundle('100', '1', 3);
    moved.events[0] = { ...moved.events[0]!, projectId: '99', sourceSystem: 'other' };
    await store.putBundles('100', [moved]);
    expect(await store.loadBundles('100')).toEqual([moved]);

    const older = bundle('100', '2', 3);
    kv.data.set('case:100:2', JSON.stringify({ case: older.case, events: older.events, parts: 1 }));
    expect((await store.loadBundles('100')).find((b) => b.case.caseId === '2')).toEqual(older);
    expect(await store.getCases('100', ['2'])).toEqual([older]);
  });

  it('writing the same bundles twice changes nothing', async () => {
    const { kv, store } = setup();
    const bundles = [bundle('100', '1', 4), bundle('100', '2', 4)];
    await store.putBundles('100', bundles);
    const before = new Map(kv.data);
    await store.putBundles('100', bundles);
    expect(kv.data).toEqual(before);
  });

  it('splits a very long history and reassembles it', async () => {
    const { kv, store } = setup();
    const long = bundle('100', '1', 900, 500);
    await store.putBundles('100', [long]);
    expect([...kv.data.keys()].length).toBeGreaterThan(1);
    expect(await store.loadBundles('100')).toEqual([long]);
  });

  it('ignores leftover parts when a history becomes shorter', async () => {
    const { store } = setup();
    await store.putBundles('100', [bundle('100', '1', 900, 500)]);
    const short = bundle('100', '1', 2);
    await store.putBundles('100', [short]);
    expect(await store.loadBundles('100')).toEqual([short]);
  });

  it('stays under the batch payload limit with large cases', async () => {
    const { store } = setup();
    const bundles = Array.from({ length: 30 }, (_, i) => bundle('100', String(i + 1), 300, 500));
    await store.putBundles('100', bundles);
    expect(await store.loadBundles('100')).toHaveLength(30);
  });

  it('keeps projects apart even when one ID starts with the other', async () => {
    const { store } = setup();
    await store.putBundles('100', [bundle('100', '1')]);
    await store.putBundles('1000', [bundle('1000', '2')]);
    expect((await store.loadBundles('100')).map((b) => b.case.caseId)).toEqual(['1']);
    await store.deleteProject('100');
    expect(await store.loadBundles('100')).toEqual([]);
    expect(await store.loadBundles('1000')).toHaveLength(1);
  });

  it('deletes every key belonging to a project, including parts', async () => {
    const { kv, store } = setup();
    await store.putBundles('100', [bundle('100', '1', 900, 500), bundle('100', '2')]);
    await store.requestCancel('100', 'job');
    await store.deleteProject('100');
    expect([...kv.data.keys()]).toEqual([]);
  });

  it('surfaces a failed batch instead of reporting success', async () => {
    const { kv, store } = setup();
    kv.failNextBatchSet = true;
    await expect(store.putBundles('100', [bundle('100', '1')])).rejects.toThrow('injected failure');
  });

  it('scopes a cancel request to one job', async () => {
    const { store } = setup();
    await store.requestCancel('100', 'job-1');
    expect(await store.isCancelRequested('100', 'job-1')).toBe(true);
    expect(await store.isCancelRequested('100', 'job-2')).toBe(false);
  });
});
