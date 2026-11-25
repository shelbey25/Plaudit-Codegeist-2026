import { KV_BATCH_LIMIT, KV_BATCH_LIMIT_BYTES, KV_QUERY_LIMIT, KV_VALUE_LIMIT_BYTES, StorageError, type KvPort } from '../../src/storage/kvPort';

const KEY_PATTERN = /^(?!\s+$)[a-zA-Z0-9:._\s\-#]+$/;

/** In-memory KVS that enforces the documented Forge limits. For tests and local preview only. */
export class MemoryKv implements KvPort {
  readonly data = new Map<string, string>();
  readonly secrets = new Map<string, string>();
  writes = 0;
  queries = 0;
  failNextBatchSet = false;

  async get<T>(key: string): Promise<T | undefined> {
    const raw = this.data.get(key);
    return raw === undefined ? undefined : (JSON.parse(raw) as T);
  }

  async set<T>(key: string, value: T): Promise<void> {
    this.data.set(this.checkKey(key), this.encode(value));
    this.writes += 1;
  }

  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }

  async batchGet<T>(keys: string[]): Promise<Map<string, T>> {
    this.checkBatch(keys);
    return new Map(keys.flatMap((key) => (this.data.has(key) ? [[key, JSON.parse(this.data.get(key)!) as T] as const] : [])));
  }

  async batchSet(items: { key: string; value: unknown }[]): Promise<void> {
    this.checkBatch(items.map((item) => item.key));
    if (this.failNextBatchSet) {
      this.failNextBatchSet = false;
      throw new StorageError('injected failure');
    }
    const encoded = items.map((item) => [this.checkKey(item.key), this.encode(item.value)] as const);
    const bytes = encoded.reduce((sum, [, value]) => sum + Buffer.byteLength(value), 0);
    if (bytes > KV_BATCH_LIMIT_BYTES) throw new StorageError('batch payload exceeds 4 MB');
    for (const [key, value] of encoded) this.data.set(key, value);
    this.writes += items.length;
  }

  async batchDelete(keys: string[]): Promise<void> {
    this.checkBatch(keys);
    for (const key of keys) this.data.delete(key);
  }

  async query<T>(prefix: string, cursor?: string) {
    this.queries += 1;
    const keys = [...this.data.keys()].filter((key) => key.startsWith(prefix)).sort();
    const start = cursor ? keys.findIndex((key) => key > cursor) : 0;
    const page = start === -1 ? [] : keys.slice(start, start + KV_QUERY_LIMIT);
    const last = page[page.length - 1];
    const more = last !== undefined && keys.indexOf(last) < keys.length - 1;
    return {
      results: page.map((key) => ({ key, value: JSON.parse(this.data.get(key)!) as T })),
      ...(more ? { nextCursor: last } : {}),
    };
  }

  async getSecret(key: string): Promise<string | undefined> {
    return this.secrets.get(key);
  }

  async createSecret(key: string, value: string): Promise<void> {
    if (!this.secrets.has(key)) this.secrets.set(key, value);
  }

  private encode(value: unknown): string {
    const text = JSON.stringify(value);
    if (Buffer.byteLength(text) > KV_VALUE_LIMIT_BYTES) throw new StorageError('value exceeds 240 KiB');
    return text;
  }

  private checkKey(key: string): string {
    if (key.length > 500 || !KEY_PATTERN.test(key)) throw new StorageError(`invalid key ${key}`);
    return key;
  }

  private checkBatch(keys: string[]): void {
    if (keys.length === 0) throw new StorageError('empty batch');
    if (keys.length > KV_BATCH_LIMIT) throw new StorageError('more than 25 keys in a batch');
    if (new Set(keys).size !== keys.length) throw new StorageError('duplicate keys in a batch');
  }
}
