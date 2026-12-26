import { flushPromises } from '@vue/test-utils';
import { effectScope, shallowRef } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useBidTiming, bidDuration } from '@/features/bot-trading/latency/activity';
import type { BotOrder, BotDefinition } from '@/features/bot-trading/types';
import { smartExecutionBot } from './smart-execution-fixtures';

const now = 1_800_000_000_000;
const scopes: ReturnType<typeof effectScope>[] = [];
afterEach(() => {
  for (const scope of scopes.splice(0)) scope.stop();
  vi.useRealTimers();
});
/** Local reader double. Proof, ledger and fork checks have separate adapter tests. */
function fixture(n = 2) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  const bot = smartExecutionBot(now - 120000);
  bot.strategy.quotePolicy = 'smart-v22';
  bot.account = 'selected-account';
  bot.activity = Array.from({ length: n }, (_, i) => ({
    id: String(i),
    kind: i % 2 ? 'error' : 'trade',
    message: '',
    timestamp: now - i,
    txHash: 'tx-' + i,
  }));
  const selected = shallowRef<BotDefinition | null>(bot);
  const address = shallowRef<string | undefined>(bot.account);
  const identity = shallowRef('one');
  const current = vi.fn(() => identity.value);
  const orders = vi.fn(async () =>
    bot.activity.map((e, i) => ({ id: e.id, status: i % 2 ? 'failed' : 'confirmed' }) as BotOrder)
  );
  const blocks = vi
    .fn<() => Promise<{ headAt: number; includedAt: number } | undefined>>()
    .mockResolvedValue({ headAt: now - 9654, includedAt: now - 2400 });
  const load = vi.fn(async () => ({ orders, blocks, eligible: (_: BotDefinition, rows: BotOrder[]) => rows }));
  const scope = effectScope();
  scopes.push(scope);
  const start = () =>
    scope.run(() =>
      useBidTiming(
        () => selected.value,
        () => address.value,
        () => identity.value,
        current,
        load
      )
    )!;
  return { start, scope, selected, identity, address, current, orders, load, blocks, bot };
}

describe('Smart bid timing in activity', () => {
  it('distinguishes settled failures and fills while reporting only chain time', async () => {
    const f = fixture(8);
    const values = f.start();
    await flushPromises();
    expect(f.orders).toHaveBeenCalledWith(f.bot.id);
    expect(f.blocks).toHaveBeenCalledTimes(4);
    expect([...values.value.keys()]).toEqual(['0', '1', '2', '3']);
    expect(values.value.get('0')?.failed).toBe(false);
    const failed = values.value.get('1')!;
    expect(failed).toEqual({ headAt: now - 9654, includedAt: now - 2400, knownAt: now, failed: true });
    expect(bidDuration(failed, 'en-US')).toContain('7.254');
    f.selected.value = { ...f.bot, activity: [...f.bot.activity] };
    await flushPromises();
    expect(f.load).toHaveBeenCalledTimes(1);
    expect(f.orders).toHaveBeenCalledTimes(1);
    f.address.value = undefined;
    expect(values.value.size).toBe(0);
  });
  it('never reads an inactive workspace, a different account, paper or empty activity', async () => {
    const f = fixture();
    f.selected.value = null;
    const values = f.start();
    f.address.value = 'another';
    f.selected.value = f.bot;
    f.selected.value = { ...f.bot, mode: 'paper' };
    f.address.value = f.bot.account;
    f.selected.value = { ...f.bot, activity: [] };
    await flushPromises();
    expect(values.value.size).toBe(0);
    expect(f.load).not.toHaveBeenCalled();
  });
  it('withdraws the result when the connection changes and fences an old reply', async () => {
    const f = fixture();
    let finish!: (v: { headAt: number; includedAt: number }) => void;
    f.blocks.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const values = f.start();
    await flushPromises();
    f.identity.value = 'two';
    await flushPromises();
    expect(values.value.size).toEqual(2);
    finish({ headAt: now - 44000, includedAt: now - 30 });
    await flushPromises();
    expect(values.value.get('0')?.headAt).toBe(now - 9654);
    f.selected.value = null;
    expect(values.value.size).toEqual(0);
  });
  it('rejects future, incomplete or stale evidence without publishing a zero delay', async () => {
    const f = fixture(3);
    f.blocks.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ headAt: now - 10, includedAt: now + 2 });
    const result = f.start();
    await flushPromises();
    expect([...result.value.keys()]).toEqual(['2']);
    f.current.mockReturnValue('new endpoint');
    f.identity.value = 'other';
    await flushPromises();
    expect(result.value.size).toBe(0);
  });
  it('leaves activity usable with unavailable local storage', async () => {
    const f = fixture();
    f.orders.mockRejectedValueOnce(new Error('offline'));
    const result = f.start();
    await flushPromises();
    expect(result.value.size).toBe(0);
    expect(f.blocks).not.toHaveBeenCalled();
  });
});
