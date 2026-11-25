import { beforeEach, describe, expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => {
  class ForgeKvsAPIError extends Error {}
  return {
    ForgeKvsAPIError,
    kvs: {
      get: vi.fn(), set: vi.fn(), delete: vi.fn(), batchSet: vi.fn(), batchDelete: vi.fn(),
      query: vi.fn(), getSecret: vi.fn(), setSecret: vi.fn(),
    },
    WhereConditions: { beginsWith: (value: string) => ({ condition: 'BEGINS_WITH', values: [value] }) },
  };
});
vi.mock('@forge/kvs', () => sdk);

const { ForgeKv } = await import('../../src/storage/forgeKv');
const kv = new ForgeKv();

describe('ForgeKv', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('turns a partly failed batch into an error', async () => {
    sdk.kvs.batchSet.mockResolvedValue({ successfulKeys: [{ key: 'a' }], failedKeys: [{ key: 'b', error: { code: 'TOO_MANY_REQUESTS', message: '' } }] });
    await expect(kv.batchSet([{ key: 'a', value: 1 }, { key: 'b', value: 2 }])).rejects.toThrow('1 of 2 writes failed: TOO_MANY_REQUESTS');
  });

  it('turns a partly failed delete into an error', async () => {
    sdk.kvs.batchDelete.mockResolvedValue({ successfulKeys: [], failedKeys: [{ key: 'a' }] });
    await expect(kv.batchDelete(['a'])).rejects.toThrow('1 of 1 deletes failed');
    expect(sdk.kvs.batchDelete).toHaveBeenCalledWith([{ key: 'a' }]);
  });

  it('queries by prefix, at the maximum page size, continuing from a cursor', async () => {
    const query: Record<string, ReturnType<typeof vi.fn>> = {};
    for (const method of ['where', 'limit', 'cursor']) query[method] = vi.fn(() => query);
    query.getMany = vi.fn(async () => ({ results: [{ key: 'case:1:2', value: 3, expireTime: undefined }], nextCursor: 'n' }));
    sdk.kvs.query.mockReturnValue(query);

    expect(await kv.query('case:1:', 'c')).toEqual({ results: [{ key: 'case:1:2', value: 3 }], nextCursor: 'n' });
    expect(query.where).toHaveBeenCalledWith('key', { condition: 'BEGINS_WITH', values: ['case:1:'] });
    expect(query.limit).toHaveBeenCalledWith(100);
    expect(query.cursor).toHaveBeenCalledWith('c');
  });

  it('omits the cursor on the first page', async () => {
    const query: Record<string, ReturnType<typeof vi.fn>> = {};
    for (const method of ['where', 'limit', 'cursor']) query[method] = vi.fn(() => query);
    query.getMany = vi.fn(async () => ({ results: [] }));
    sdk.kvs.query.mockReturnValue(query);
    expect(await kv.query('p')).toEqual({ results: [] });
    expect(query.cursor).not.toHaveBeenCalled();
  });

  it('creates a secret without overwriting one', async () => {
    await kv.createSecret('k', 'v');
    expect(sdk.kvs.setSecret).toHaveBeenCalledWith('k', 'v', { keyPolicy: 'FAIL_IF_EXISTS' });
  });

  it('accepts losing the race to create a secret', async () => {
    sdk.kvs.setSecret.mockRejectedValue(new sdk.ForgeKvsAPIError('exists'));
    sdk.kvs.getSecret.mockResolvedValue('winner');
    await expect(kv.createSecret('k', 'v')).resolves.toBeUndefined();
  });

  it('reports a failure that left no secret behind', async () => {
    sdk.kvs.setSecret.mockRejectedValue(new sdk.ForgeKvsAPIError('quota'));
    sdk.kvs.getSecret.mockResolvedValue(undefined);
    await expect(kv.createSecret('k', 'v')).rejects.toThrow('quota');
  });

  it('reports errors that did not come from the storage API', async () => {
    sdk.kvs.setSecret.mockRejectedValue(new Error('network'));
    await expect(kv.createSecret('k', 'v')).rejects.toThrow('network');
  });
});
