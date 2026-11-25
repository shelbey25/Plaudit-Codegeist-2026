/** The subset of Forge KVS that Plaudit uses. Forge scopes every key to one installation. */
export interface KvPort {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  /** Values by key. Missing keys are absent from the result. */
  batchGet<T>(keys: string[]): Promise<Map<string, T>>;
  /** Throws if any item fails, so a partial batch is never mistaken for success. */
  batchSet(items: { key: string; value: unknown }[]): Promise<void>;
  batchDelete(keys: string[]): Promise<void>;
  query<T>(prefix: string, cursor?: string): Promise<{ results: { key: string; value: T }[]; nextCursor?: string }>;
  getSecret(key: string): Promise<string | undefined>;
  /** Leaves an existing secret untouched. */
  createSecret(key: string, value: string): Promise<void>;
}

/** Documented KVS limits. */
export const KV_BATCH_LIMIT = 25;
export const KV_QUERY_LIMIT = 100;
export const KV_VALUE_LIMIT_BYTES = 240 * 1024;
export const KV_BATCH_LIMIT_BYTES = 4 * 1024 * 1024;

export class StorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageError';
  }
}
