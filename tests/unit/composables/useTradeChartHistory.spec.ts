import { flushPromises } from '@vue/test-utils';
import { effectScope, nextTick, reactive, ref } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useTradeChartHistory } from '@/composables/useTradeChartHistory';

import type { Asset } from '@/lib/substrate/sdk/assets/types';

const fetchHistory = vi.hoisted(() => vi.fn());
vi.mock('@/indexer/queries/asset/tradeHistory', () => ({ fetchChartHistory: fetchHistory }));
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => wallet }));

const wallet = reactive({
  isLoggedIn: true,
  shouldBalanceBeHidden: false,
  address: 'alice',
  soraNetwork: 'Prod',
  indexerType: 'polkaswap',
  indexers: { polkaswap: { endpoint: 'first' } },
});
const base = ref({ address: 'A', decimals: 6 } as Asset);
const quote = ref<Asset | null>({ address: 'B', decimals: 18 } as Asset);
const available = ref(true);
let scope: ReturnType<typeof effectScope>;
const trades = { trades: [] };

/** Run the chart watcher with automatic Vue scope disposal. */
function mountHistory() {
  return scope.run(() => useTradeChartHistory(base, quote, available))!;
}

describe('useTradeChartHistory', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    scope = effectScope();
    Object.assign(wallet, { isLoggedIn: true, shouldBalanceBeHidden: false, address: 'alice', soraNetwork: 'Prod' });
    wallet.indexers.polkaswap.endpoint = 'first';
    quote.value = { address: 'B', decimals: 18 } as Asset;
    available.value = true;
    fetchHistory.mockReset().mockResolvedValue(trades);
  });
  afterEach(() => {
    scope.stop();
    vi.useRealTimers();
  });

  it('never queries a disconnected, private, single-token or unavailable chart', async () => {
    wallet.isLoggedIn = false;
    const result = mountHistory();
    wallet.shouldBalanceBeHidden = true;
    wallet.isLoggedIn = true;
    await nextTick();
    wallet.shouldBalanceBeHidden = false;
    available.value = false;
    await nextTick();
    quote.value = null;
    available.value = true;
    await nextTick();
    expect(fetchHistory).not.toHaveBeenCalled();
    expect(result.value).toBeNull();
  });

  it('ignores stale responses after a wallet change and withdraws history on disconnect', async () => {
    const pending = Promise.withResolvers<unknown>();
    fetchHistory.mockReturnValueOnce(pending.promise);
    const result = mountHistory();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchHistory).toHaveBeenCalledTimes(1);
    wallet.address = 'bob';
    await flushPromises();
    expect(fetchHistory).toHaveBeenLastCalledWith('bob', { address: 'A', decimals: 6 }, { address: 'B', decimals: 18 });
    expect(result.value).toBe(trades);
    pending.resolve(null);
    await flushPromises();
    expect(result.value).toBe(trades);
    wallet.isLoggedIn = false;
    await nextTick();
    expect(result.value).toBeNull();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchHistory).toHaveBeenCalledTimes(2);
  });

  it('invalidates each pair, network or endpoint change and respects wallet privacy after loading', async () => {
    const result = mountHistory();
    await flushPromises();
    for (const change of [
      () => (quote.value!.address = 'C'),
      () => (wallet.soraNetwork = 'Test'),
      () => (wallet.indexers.polkaswap.endpoint = 'second'),
    ]) {
      expect(result.value).toBe(trades);
      change();
      await nextTick();
      expect(result.value).toBeNull();
      await flushPromises();
    }
    expect(fetchHistory).toHaveBeenCalledTimes(4);
    wallet.shouldBalanceBeHidden = true;
    await nextTick();
    expect(result.value).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clears failed reads, retries independently of market data and stops polling on unmount', async () => {
    const result = mountHistory();
    await flushPromises();
    expect(result.value).toBe(trades);
    fetchHistory.mockRejectedValueOnce(new Error('offline'));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(result.value).toBeNull();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(result.value).toBe(trades);
    scope.stop();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchHistory).toHaveBeenCalledTimes(3);
  });
});
