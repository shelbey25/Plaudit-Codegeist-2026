import type { GroupIndex, ObservationSnapshot } from '../../shared/schemas/api';
import { canonicalizeEvents, type CaseBundle, type WorkflowCase, type WorkflowEvent } from '../../shared/schemas/workflow';
import type { SaltStore } from '../security/pseudonymize';
import type { StoredGroup } from '../services/groups';
import type { ImportJob } from '../services/importJob';
import type { RecentCandidate } from '../services/recentTransitions';
import type { SimulationSummary, TechnologyDraft } from '../../shared/schemas/simulation';
import type { DraftStore } from '../simulation/drafts';
import type { WorkflowModel } from '../simulation/model';
import type { ReplicationBatch, RunStore, StoredRun } from '../simulation/runService';
import { KV_BATCH_LIMIT, KV_BATCH_LIMIT_BYTES, KV_VALUE_LIMIT_BYTES, type KvPort } from './kvPort';

/**
 * Key layout. The trailing colon after a project ID keeps project 100 from
 * matching project 1000 in prefix queries.
 *
 *   case:{projectId}:{caseId}       case header and first events
 *   case:{projectId}:{caseId}:{n}   further events, only for very long histories
 *   import:{projectId}              latest import job
 *   import-cancel:{projectId}       job ID whose cancellation was requested
 *   obs:{projectId}                 latest observation snapshot
 *   recent:{projectId}              latest transitions, for the activity list
 *   groups:{projectId}              list of tags and work types
 *   group:{projectId}:{groupId}     results and case IDs for one of them, or for "all"
 *   model:{projectId}               simulation model from the latest import
 *   sims:{projectId}                list of simulations
 *   sim:{projectId}:{runId}         one simulation
 *   simmodel:{projectId}:{runId}    the model it used, kept so it can be reproduced
 *   simrep:{projectId}:{runId}:{n}  raw replications from n, while the run is in progress
 *   drafts:{projectId}              technology profiles drafted by the Rovo agent
 */
const SALT_KEY = 'pseudonym-salt';
const PART_BYTES = Math.floor(KV_VALUE_LIMIT_BYTES * 0.8);
const BATCH_BYTES = Math.floor(KV_BATCH_LIMIT_BYTES * 0.8);

/**
 * Stored events leave out the fields they share with their case (see INHERITED), about a quarter of a case's
 * size, and get them back when read. Records written before then hold every field, and read the same way.
 */
interface CaseRecord {
  case?: WorkflowCase;
  events: StoredEvent[];
  parts?: number;
}

/** Fields every event repeats from its case: the same installation, project, case, source, and schema. */
const INHERITED = ['schemaVersion', 'installationId', 'projectId', 'caseId', 'sourceSystem'] as const;
type StoredEvent = Omit<WorkflowEvent, (typeof INHERITED)[number]> & Partial<Pick<WorkflowEvent, (typeof INHERITED)[number]>>;

/** Leaves out what the event shares with its case. A field that differs is kept, so nothing is lost. */
export function compactEvent(c: WorkflowCase, event: WorkflowEvent): StoredEvent {
  const stored: Partial<WorkflowEvent> = { ...event };
  for (const key of INHERITED) if (stored[key] === c[key]) delete stored[key];
  return stored as StoredEvent;
}

/** Fills in what a stored event left out. A full event from an older record is returned as it was. */
export function expandEvent(c: WorkflowCase, stored: StoredEvent): WorkflowEvent {
  return { schemaVersion: c.schemaVersion, installationId: c.installationId, projectId: c.projectId, caseId: c.caseId, sourceSystem: c.sourceSystem, ...stored } as WorkflowEvent;
}

export class WorkflowStore implements SaltStore, RunStore, DraftStore {
  constructor(private readonly kv: KvPort) {}

  /** Replaces each case. Writing the same bundle again leaves storage unchanged. */
  async putBundles(projectId: string, bundles: readonly CaseBundle[]): Promise<void> {
    await this.setMany(bundles.flatMap((bundle) => toRecords(projectId, bundle)));
  }

  private async setMany(items: { key: string; value: unknown }[]): Promise<void> {
    let batch: typeof items = [];
    let bytes = 0;
    for (const item of items) {
      const size = byteLength(item.value);
      if (batch.length >= KV_BATCH_LIMIT || (batch.length > 0 && bytes + size > BATCH_BYTES)) {
        await this.kv.batchSet(batch);
        batch = [];
        bytes = 0;
      }
      batch.push(item);
      bytes += size;
    }
    if (batch.length > 0) await this.kv.batchSet(batch);
  }

  async loadBundles(projectId: string): Promise<CaseBundle[]> {
    const headers = new Map<string, CaseRecord>();
    const parts = new Map<string, Map<number, StoredEvent[]>>();
    for await (const { key, value } of this.scan<CaseRecord>(`case:${projectId}:`)) {
      const [, , caseId, part] = key.split(':');
      if (!caseId) continue;
      if (part === undefined) {
        headers.set(caseId, value);
      } else {
        const existing = parts.get(caseId) ?? new Map<number, StoredEvent[]>();
        existing.set(Number(part), value.events);
        parts.set(caseId, existing);
      }
    }
    const bundles: CaseBundle[] = [];
    for (const [caseId, header] of headers) {
      if (!header.case) continue;
      const events = [...header.events];
      // Reads only the parts this version wrote, so leftovers from a longer history are ignored.
      for (let n = 1; n < (header.parts ?? 1); n += 1) events.push(...(parts.get(caseId)?.get(n) ?? []));
      bundles.push(toBundle(header.case, events));
    }
    return bundles;
  }

  /** The named cases, in the order asked for. Unknown IDs are left out. */
  async getCases(projectId: string, caseIds: readonly string[]): Promise<CaseBundle[]> {
    const headers = await this.getMany<CaseRecord>(caseIds.map((id) => `case:${projectId}:${id}`));
    const bundles: CaseBundle[] = [];
    for (const id of caseIds) {
      const key = `case:${projectId}:${id}`;
      const header = headers.get(key);
      if (!header?.case) continue;
      const partKeys = Array.from({ length: (header.parts ?? 1) - 1 }, (_, n) => `${key}:${n + 1}`);
      const parts = partKeys.length > 0 ? await this.getMany<CaseRecord>(partKeys) : new Map<string, CaseRecord>();
      const events = [...header.events, ...partKeys.flatMap((partKey) => parts.get(partKey)?.events ?? [])];
      bundles.push(toBundle(header.case, events));
    }
    return bundles;
  }

  async deleteCases(projectId: string, caseIds: ReadonlySet<string>): Promise<number> {
    const keys: string[] = [];
    for await (const { key } of this.scan<CaseRecord>(`case:${projectId}:`)) {
      const caseId = key.split(':')[2];
      if (caseId && caseIds.has(caseId)) keys.push(key);
    }
    await this.deleteKeys(keys);
    return keys.length;
  }

  /** Removes everything stored for a project. */
  async deleteProject(projectId: string): Promise<{ deletedKeys: number }> {
    const keys = [`import:${projectId}`, `import-cancel:${projectId}`, `obs:${projectId}`, `recent:${projectId}`, `groups:${projectId}`, `model:${projectId}`, `sims:${projectId}`, `drafts:${projectId}`];
    for (const prefix of [`case:${projectId}:`, `group:${projectId}:`, `sim:${projectId}:`, `simmodel:${projectId}:`, `simrep:${projectId}:`]) {
      for await (const { key } of this.scan<unknown>(prefix)) keys.push(key);
    }
    await this.deleteKeys(keys);
    return { deletedKeys: keys.length };
  }

  getJob(projectId: string): Promise<ImportJob | undefined> {
    return this.kv.get<ImportJob>(`import:${projectId}`);
  }
  async putJob(job: ImportJob): Promise<void> {
    await this.kv.set(`import:${job.projectId}`, job);
  }

  getSnapshot(projectId: string): Promise<ObservationSnapshot | undefined> {
    return this.kv.get<ObservationSnapshot>(`obs:${projectId}`);
  }
  async putSnapshot(snapshot: ObservationSnapshot): Promise<void> {
    await this.kv.set(`obs:${snapshot.projectId}`, snapshot);
  }

  getGroupIndex(projectId: string): Promise<GroupIndex | undefined> {
    return this.kv.get<GroupIndex>(`groups:${projectId}`);
  }
  /** Several groups in one batch read. Missing ones are left out. */
  async getGroups(projectId: string, groupIds: readonly string[]): Promise<Map<string, StoredGroup>> {
    const found = await this.getMany<StoredGroup>(groupIds.map((id) => `group:${projectId}:${id}`));
    return new Map(groupIds.flatMap((id) => {
      const group = found.get(`group:${projectId}:${id}`);
      return group ? [[id, group] as const] : [];
    }));
  }

  getGroup(projectId: string, groupId: string): Promise<StoredGroup | undefined> {
    return this.kv.get<StoredGroup>(`group:${projectId}:${groupId}`);
  }
  /** Replaces every group. The index is written last, so it never names a missing group. */
  async putGroups(projectId: string, index: GroupIndex, groups: ReadonlyMap<string, StoredGroup>): Promise<void> {
    const previous = await this.getGroupIndex(projectId);
    await this.setMany([...groups].map(([id, value]) => ({ key: `group:${projectId}:${id}`, value })));
    await this.kv.set(`groups:${projectId}`, index);
    const stale = (previous?.groups ?? []).filter((group) => !groups.has(group.id));
    await this.deleteKeys(stale.map((group) => `group:${projectId}:${group.id}`));
  }

  getModel(projectId: string): Promise<WorkflowModel | undefined> {
    return this.kv.get<WorkflowModel>(`model:${projectId}`);
  }
  async putModel(model: WorkflowModel): Promise<void> {
    await this.kv.set(`model:${model.projectId}`, model);
  }
  getRunModel(projectId: string, runId: string): Promise<WorkflowModel | undefined> {
    return this.kv.get<WorkflowModel>(`simmodel:${projectId}:${runId}`);
  }
  async putRunModel(projectId: string, runId: string, model: WorkflowModel): Promise<void> {
    await this.kv.set(`simmodel:${projectId}:${runId}`, model);
  }
  getRun(projectId: string, runId: string): Promise<StoredRun | undefined> {
    return this.kv.get<StoredRun>(`sim:${projectId}:${runId}`);
  }
  async putRun(run: StoredRun): Promise<void> {
    await this.kv.set(`sim:${run.projectId}:${run.id}`, run);
  }
  async listRuns(projectId: string): Promise<SimulationSummary[]> {
    return (await this.kv.get<SimulationSummary[]>(`sims:${projectId}`)) ?? [];
  }
  async putRunIndex(projectId: string, runs: SimulationSummary[]): Promise<void> {
    await this.kv.set(`sims:${projectId}`, runs);
  }
  async deleteRun(projectId: string, runId: string): Promise<void> {
    await this.deleteKeys([`sim:${projectId}:${runId}`, `simmodel:${projectId}:${runId}`]);
  }
  async putRunBatch(projectId: string, runId: string, from: number, batch: ReplicationBatch): Promise<void> {
    await this.kv.set(`simrep:${projectId}:${runId}:${from}`, batch);
  }
  async getRunBatches(projectId: string, runId: string, froms: readonly number[]): Promise<Map<number, ReplicationBatch>> {
    const found = await this.getMany<ReplicationBatch>(froms.map((from) => `simrep:${projectId}:${runId}:${from}`));
    return new Map(froms.flatMap((from) => {
      const batch = found.get(`simrep:${projectId}:${runId}:${from}`);
      return batch ? [[from, batch] as const] : [];
    }));
  }
  async deleteRunBatches(projectId: string, runId: string, froms: readonly number[]): Promise<void> {
    await this.deleteKeys(froms.map((from) => `simrep:${projectId}:${runId}:${from}`));
  }

  async listDrafts(projectId: string): Promise<TechnologyDraft[]> {
    return (await this.kv.get<TechnologyDraft[]>(`drafts:${projectId}`)) ?? [];
  }
  async putDrafts(projectId: string, drafts: TechnologyDraft[]): Promise<void> {
    await this.kv.set(`drafts:${projectId}`, drafts);
  }

  async getRecent(projectId: string): Promise<RecentCandidate[]> {
    return (await this.kv.get<RecentCandidate[]>(`recent:${projectId}`)) ?? [];
  }
  async putRecent(projectId: string, recent: readonly RecentCandidate[]): Promise<void> {
    await this.kv.set(`recent:${projectId}`, recent);
  }

  /** Separate key, so a cancel request cannot be overwritten by a progress update. */
  async requestCancel(projectId: string, jobId: string): Promise<void> {
    await this.kv.set(`import-cancel:${projectId}`, jobId);
  }
  async isCancelRequested(projectId: string, jobId: string): Promise<boolean> {
    return (await this.kv.get<string>(`import-cancel:${projectId}`)) === jobId;
  }

  getSalt(): Promise<string | undefined> {
    return this.kv.getSecret(SALT_KEY);
  }
  createSalt(salt: string): Promise<void> {
    return this.kv.createSecret(SALT_KEY, salt);
  }

  private async *scan<T>(prefix: string): AsyncGenerator<{ key: string; value: T }> {
    let cursor: string | undefined;
    do {
      const page = await this.kv.query<T>(prefix, cursor);
      yield* page.results;
      cursor = page.nextCursor;
    } while (cursor);
  }

  private async getMany<T>(keys: readonly string[]): Promise<Map<string, T>> {
    const found = new Map<string, T>();
    for (let i = 0; i < keys.length; i += KV_BATCH_LIMIT) {
      for (const [key, value] of await this.kv.batchGet<T>(keys.slice(i, i + KV_BATCH_LIMIT))) found.set(key, value);
    }
    return found;
  }

  private async deleteKeys(keys: readonly string[]): Promise<void> {
    for (let i = 0; i < keys.length; i += KV_BATCH_LIMIT) {
      await this.kv.batchDelete(keys.slice(i, i + KV_BATCH_LIMIT));
    }
  }
}

function toBundle(c: WorkflowCase, events: readonly StoredEvent[]): CaseBundle {
  return { case: c, events: canonicalizeEvents(events.map((event) => expandEvent(c, event))) };
}

function toRecords(projectId: string, bundle: CaseBundle): { key: string; value: CaseRecord }[] {
  const key = `case:${projectId}:${bundle.case.caseId}`;
  const groups: StoredEvent[][] = [[]];
  let bytes = byteLength(bundle.case) + 64;
  for (const event of bundle.events.map((e) => compactEvent(bundle.case, e))) {
    const size = byteLength(event) + 1;
    if (bytes + size > PART_BYTES && groups[groups.length - 1]!.length > 0) {
      groups.push([]);
      bytes = 64;
    }
    groups[groups.length - 1]!.push(event);
    bytes += size;
  }
  return groups.map((events, index) =>
    index === 0
      ? { key, value: { case: bundle.case, events, parts: groups.length } }
      : { key: `${key}:${index}`, value: { events } },
  );
}

function byteLength(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}
