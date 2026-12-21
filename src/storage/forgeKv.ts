import { ForgeKvsAPIError, kvs, WhereConditions } from '@forge/kvs';
import { KV_QUERY_LIMIT, StorageError, type KvPort } from './kvPort';

export class ForgeKv implements KvPort {
  async claimMonthlySlot(key: string): Promise<boolean> {
    try {
      // Retain beyond the longest UTC month. No project data or user identifiers.
      await kvs.set(key, true, { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: 35, unit: 'DAYS' } });
      return true;
    } catch (error) {
      if (error instanceof ForgeKvsAPIError && (await kvs.get(key)) === true) return false;
      throw error;
    }
  }

  get<T>(key: string): Promise<T | undefined> {
    return kvs.get<T>(key);
  }

  async set<T>(key: string, value: T): Promise<void> {
    await kvs.set(key, value);
  }

  async delete(key: string): Promise<void> {
    await kvs.delete(key);
  }

  async batchGet<T>(keys: string[]): Promise<Map<string, T>> {
    const result = await kvs.batchGet<T>(keys.map((key) => ({ key })));
    // A missing key is an ordinary outcome. Any other failure must not look like one.
    const failures = result.failedKeys.filter((item) => !/NOT_FOUND/i.test(item.error.code));
    if (failures.length > 0) {
      const codes = [...new Set(failures.map((item) => item.error.code))].join(', ');
      throw new StorageError(`${failures.length} of ${keys.length} reads failed: ${codes}`);
    }
    return new Map(result.successfulKeys.filter((item) => item.value != null).map((item) => [item.key, item.value]));
  }

  async batchSet(items: { key: string; value: unknown }[]): Promise<void> {
    const result = await kvs.batchSet(items);
    if (result.failedKeys.length > 0) {
      const codes = [...new Set(result.failedKeys.map((item) => item.error.code))].join(', ');
      throw new StorageError(`${result.failedKeys.length} of ${items.length} writes failed: ${codes}`);
    }
  }

  async batchDelete(keys: string[]): Promise<void> {
    const result = await kvs.batchDelete(keys.map((key) => ({ key })));
    if (result.failedKeys.length > 0) {
      throw new StorageError(`${result.failedKeys.length} of ${keys.length} deletes failed`);
    }
  }

  async query<T>(prefix: string, cursor?: string) {
    let query = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(KV_QUERY_LIMIT);
    if (cursor) query = query.cursor(cursor);
    const page = await query.getMany<T>();
    return {
      results: page.results.map(({ key, value }) => ({ key, value })),
      ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
    };
  }

  getSecret(key: string): Promise<string | undefined> {
    return kvs.getSecret<string>(key);
  }

  async createSecret(key: string, value: string): Promise<void> {
    try {
      await kvs.setSecret(key, value, { keyPolicy: 'FAIL_IF_EXISTS' });
    } catch (error) {
      // Losing the race is fine as long as a secret now exists. Anything else is a real failure.
      if (!(error instanceof ForgeKvsAPIError)) throw error;
      if ((await kvs.getSecret<string>(key)) === undefined) throw error;
    }
  }
}
