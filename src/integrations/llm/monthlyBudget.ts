import { randomInt } from 'node:crypto';
import { AppError } from '../../services/errors';
import type { KvPort } from '../../storage/kvPort';

const MAX_REQUESTS = 100;
const allocation = /^([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})=([1-9]\d{0,2})$/i;

// Forge storage is installation-scoped. Partition the single production budget
// BEFORE looking up this installation. Never give an unknown site a default share.
export function monthlyShare(plan: string | undefined, environment: string, installationId: string): number {
  if (!plan || environment !== 'PRODUCTION' || !installationId) return 0;
  const shares = new Map<string, number>();
  let total = 0;
  for (const item of plan.split(',')) {
    const match = allocation.exec(item.trim());
    if (!match) return 0;
    const id = match[1]!.toLowerCase();
    const count = Number(match[2]);
    total += count;
    if (shares.has(id) || total > MAX_REQUESTS) return 0;
    shares.set(id, count);
  }
  return shares.get(installationId.toLowerCase()) ?? 0;
}

export interface BudgetStore extends Pick<KvPort, 'query'> {
  claimMonthlySlot(key: string): Promise<boolean>;
}

// One immutable key per attempt. The query is only a hint: even if stale,
// only a successful atomic create can authorize a paid request.
export async function reserveRequest(store: BudgetStore, share: number, now = Date.now): Promise<void> {
  if (!Number.isInteger(share) || share < 1 || share > MAX_REQUESTS) {
    throw new AppError('AI_UNAVAILABLE', 'AI form filling is disabled here. Start from a blank form instead.');
  }
  const month = () => new Date(now()).toISOString().slice(0, 7);
  const period = month();
  const prefix = `claude:${period}:`;
  const failure = new AppError('AI_UNAVAILABLE', 'Could not reserve an AI request. Try again later or start from a blank form.');
  try {
    const used = new Set((await store.query(prefix)).results.map(({ key }) => key));
    const free = Array.from({ length: share }, (_, i) => prefix + i).filter((key) => !used.has(key));
    // Bound retries under contention. Never fall through to Claude on storage errors.
    for (let attempt = 0; attempt < 5 && free.length; attempt++) {
      const [key] = free.splice(randomInt(free.length), 1);
      if (await store.claimMonthlySlot(key!)) {
        if (month() !== period) throw failure;
        return;
      }
    }
    if (free.length) throw failure;
  } catch {
    throw failure;
  }
  throw new AppError('AI_UNAVAILABLE', 'This site has used its monthly AI form fills. Start from a blank form or try again next month (UTC).');
}
