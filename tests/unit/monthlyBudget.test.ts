import { beforeEach, describe, expect, it, vi } from 'vitest';
import { monthlyShare, reserveRequest } from '../../src/integrations/llm/monthlyBudget';
import { approvedLlm } from '../../src/integrations/llm/forgeLlm';
import { ForgeKv } from '../../src/storage/forgeKv';
import { MemoryKv } from '../support/memoryKv';

const mocks = vi.hoisted(() => ({ chat: vi.fn(), context: vi.fn(), set: vi.fn(), get: vi.fn() }));
vi.mock('@forge/api', () => ({ getAppContext: mocks.context }));
vi.mock('@forge/llm', () => ({ chat: mocks.chat }));
vi.mock('@forge/kvs', () => ({ kvs: { set: mocks.set, get: mocks.get }, ForgeKvsAPIError: class extends Error {} }));

const first = '11111111-1111-4111-8111-111111111111';
const second = '22222222-2222-4222-8222-222222222222';
const plan = first + '=60,' + second + '=40';
const december = () => Date.parse('2026-12-31T23:59:59.999Z');
const january = () => december() + 1;

class Slots extends MemoryKv {
  async claimMonthlySlot(key: string) {
    if (this.data.has(key)) return false;
    await this.set(key, true);
    return true;
  }
}

describe('Claude monthly budget', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.unstubAllEnvs();
  });

  it('rejects invalid plans in full and grants no access by default', () => {
    for (const value of [undefined, '', first + '=0', first + '=1.5', first + '=101', plan + ',bad', first + '=10,' + first + '=5', first + '=60,' + second + '=41']) {
      expect(monthlyShare(value, 'PRODUCTION', first)).toBe(0);
    }
    expect(monthlyShare(plan, 'DEVELOPMENT', first)).toBe(0);
    expect(monthlyShare(plan, 'STAGING', first)).toBe(0);
    expect(monthlyShare(first + '=100', 'PRODUCTION', second)).toBe(0);
  });

  it('partitions 100 across isolated stores and renews at UTC midnight', async () => {
    for (const [id, expected] of [[first, 60], [second, 40]] as const) {
      const store = new Slots();
      const share = monthlyShare(plan, 'PRODUCTION', id);
      expect(share).toBe(expected);
      for (let i = 0; i < expected; i++) await reserveRequest(store, share, december);
      await expect(reserveRequest(store, share, december)).rejects.toThrow(/next month/);
      await reserveRequest(store, share, january);
      expect(store.data.size).toBe(expected + 1);
    }
  });

  it('permits only one concurrent request for slot 100 even with stale reads', async () => {
    const store = new Slots();
    for (let i = 0; i < 99; i++) await reserveRequest(store, 100, december);
    const claims = await Promise.allSettled(Array.from({ length: 20 }, () => reserveRequest(store, 100, december)));
    expect(claims.filter((c) => c.status === 'fulfilled')).toHaveLength(1);
    expect(store.data.size).toBe(100);
    vi.spyOn(store, 'query').mockResolvedValue({ results: [] });
    await expect(reserveRequest(store, 100, december)).rejects.toThrow();
    await expect(reserveRequest(store, 100, january)).resolves.toBeUndefined();
  });

  it('uses atomic conditional writes that outlive the month', async () => {
    await expect(new ForgeKv().claimMonthlySlot('claude:2026-12:1')).resolves.toBe(true);
    expect(mocks.set).toHaveBeenCalledWith('claude:2026-12:1', true, { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: 35, unit: 'DAYS' } });
  });

  it('blocks the real adapter on missing approval, storage failure and retries after a failed model call', async () => {
    const store = new Slots();
    const request = { system: '', user: '', tool: { name: 'test', description: '', parameters: {} }, maxTokens: 10 };
    mocks.context.mockReturnValue({ environmentType: 'PRODUCTION', installationAri: { installationId: first } });
    vi.stubEnv('PLAUDIT_CLAUDE_ALLOCATIONS', second + '=100');
    expect(approvedLlm(store)).toBeUndefined();
    vi.stubEnv('PLAUDIT_CLAUDE_ALLOCATIONS', first + '=1');
    const llm = approvedLlm(store)!;
    vi.spyOn(store, 'claimMonthlySlot').mockRejectedValueOnce(new Error('unavailable'));
    await expect(llm.callTool(request)).rejects.toThrow(/reserve/);
    expect(mocks.chat).not.toHaveBeenCalled();
    mocks.chat.mockRejectedValueOnce(new Error('timeout'));
    await expect(llm.callTool(request)).rejects.toThrow('timeout');
    await expect(approvedLlm(store)!.callTool(request)).rejects.toThrow(/next month/);
    expect(mocks.chat).toHaveBeenCalledTimes(1);
    vi.unstubAllEnvs();
  });
});
