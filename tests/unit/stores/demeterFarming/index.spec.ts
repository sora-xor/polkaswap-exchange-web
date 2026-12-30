import { FPNumber } from '@/lib/substrate/math';
import type { DemeterLiquidityParams } from '@/stores/demeterFarming/types';
import { createPinia, setActivePinia } from 'pinia';
import { EMPTY, Observable, Subject, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const shared = vi.hoisted(() => {
  const walletStore = {
    isLoggedIn: true,
    assetsDataTable: {
      A: { address: 'A' },
      B: { address: 'B' },
      R: { address: 'R' },
    },
  };
  const poolsUnsubscribe = vi.fn();
  const tokensUnsubscribe = vi.fn();
  const accountPoolsUnsubscribe = vi.fn();
  /** Emit an initial SDK snapshot and keep the source live until the store releases it. */
  const snapshot = (rows: unknown[], teardown: () => void) =>
    new Observable<unknown[]>((subscriber) => {
      subscriber.next(rows);
      return teardown;
    });
  type LoadList = () => Promise<Observable<unknown[]> | null>;
  const getPoolsObservable = vi.fn<LoadList>(async () =>
    snapshot([{ baseAsset: 'A', poolAsset: 'B', rewardAsset: 'R', isFarm: true }], poolsUnsubscribe)
  );
  const getTokenInfosObservable = vi.fn<LoadList>(async () => snapshot([{ assetId: 'R' }], tokensUnsubscribe));
  const getAccountPoolsObservable = vi.fn(() =>
    snapshot(
      [{ baseAsset: 'A', poolAsset: 'B', rewardAsset: 'R', isFarm: true, pooledTokens: FPNumber.fromNatural(5) }],
      accountPoolsUnsubscribe
    )
  );
  return {
    walletStore,
    poolsUnsubscribe,
    tokensUnsubscribe,
    accountPoolsUnsubscribe,
    waitForAccountPair: vi.fn<() => Promise<void>>(async () => undefined),
    sdk: {
      getPoolsObservable,
      getTokenInfosObservable,
      getAccountPoolsObservable,
      depositLiquidity: vi.fn(),
      stake: vi.fn(),
      withdrawLiquidity: vi.fn(),
      unstake: vi.fn(),
      getRewards: vi.fn(),
    },
  };
});

vi.mock('@/stores/wallet', () => ({ useWalletStore: () => shared.walletStore }));
vi.mock('@/utils', () => ({ waitForAccountPair: shared.waitForAccountPair }));
vi.mock('@/lib/soraneo-wallet/src/api', async () => {
  const { createWalletMock } = await import('@tests/stubs/createWalletMock');
  return { api: { ...createWalletMock().api, demeterFarming: shared.sdk } };
});

import { useDemeterFarmingStore } from '@/stores/demeterFarming';

/** Keep pool and account assets distinct so SDK argument order is observable. */
function liquidityParams(isFarm: boolean): DemeterLiquidityParams {
  const position = { baseAsset: 'A', poolAsset: 'B', rewardAsset: 'R', isFarm, rewards: FPNumber.fromNatural(2) };
  return {
    accountPool: { ...position, pooledTokens: FPNumber.fromNatural(5) },
    pool: {
      ...position,
      isCore: true,
      isRemoved: false,
      multiplier: 1,
      depositFee: 0,
      totalTokensInPool: FPNumber.fromNatural(10),
      rewardsToBeDistributed: FPNumber.ZERO,
    },
    value: FPNumber.fromNatural('1.123456789012345678'),
  };
}

describe('demeter farming store', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    shared.walletStore.isLoggedIn = true;
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('subscribes demeter state through local pinia state', async () => {
    const store = useDemeterFarmingStore();

    await store.subscribeOnPools();
    await store.subscribeOnTokens();
    await store.subscribeOnAccountPools();

    expect(store.pools).toEqual([{ baseAsset: 'A', poolAsset: 'B', rewardAsset: 'R', isFarm: true }]);
    expect(store.tokens).toEqual([{ assetId: 'R' }]);
    expect(store.accountPools).toEqual([
      { baseAsset: 'A', poolAsset: 'B', rewardAsset: 'R', isFarm: true, pooledTokens: FPNumber.fromNatural(5) },
    ]);
    expect(store.getLockedAmount('A', 'B', true).toNumber()).toBe(5);
    for (const rows of [store.pools, store.tokens, store.accountPools]) expect(Object.isFrozen(rows)).toBe(true);
    expect(shared.waitForAccountPair).toHaveBeenCalledTimes(1);
  });

  it('clears subscriptions and cached values on unsubscribe', async () => {
    const store = useDemeterFarmingStore();

    await store.subscribeOnPools();
    await store.subscribeOnTokens();
    await store.subscribeOnAccountPools();
    await store.unsubscribeUpdates();

    expect(shared.poolsUnsubscribe).toHaveBeenCalledTimes(1);
    expect(shared.tokensUnsubscribe).toHaveBeenCalledTimes(1);
    expect(shared.accountPoolsUnsubscribe).toHaveBeenCalledTimes(1);
    expect(store.pools).toEqual([]);
    expect(store.tokens).toEqual([]);
    expect(store.accountPools).toEqual([]);
  });

  it('settles source errors and empty completion without waiting for the timeout', async () => {
    const store = useDemeterFarmingStore();
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    shared.sdk.getPoolsObservable.mockResolvedValueOnce(throwError(() => new Error('pools failed')));
    shared.sdk.getTokenInfosObservable.mockResolvedValueOnce(EMPTY);

    try {
      await Promise.all([store.subscribeOnPools(), store.subscribeOnTokens()]);

      expect(store.poolsUpdates).toBeNull();
      expect(store.tokensUpdates).toBeNull();
      expect(store.pools).toEqual([]);
      expect(store.tokens).toEqual([]);
      expect(warning).toHaveBeenCalledTimes(2);
    } finally {
      warning.mockRestore();
    }
  });

  it('times out and tears down a source that never emits', async () => {
    vi.useFakeTimers();
    const store = useDemeterFarmingStore();
    const silentUpdates = new Subject<unknown[]>();
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    shared.sdk.getPoolsObservable.mockResolvedValueOnce(silentUpdates);

    try {
      const pending = store.subscribeOnPools();
      await Promise.resolve();
      await Promise.resolve();

      expect(silentUpdates.observed).toBe(true);

      await vi.advanceTimersByTimeAsync(8_000);
      await pending;

      expect(silentUpdates.observed).toBe(false);
      expect(store.poolsUpdates).toBeNull();
      expect(store.pools).toEqual([]);
      expect(warning).toHaveBeenCalledOnce();
    } finally {
      warning.mockRestore();
    }
  });

  it('does not install or apply a late pool subscription from an older request', async () => {
    const store = useDemeterFarmingStore();
    const firstUpdates = new Subject<unknown[]>();
    const secondUpdates = new Subject<unknown[]>();
    shared.sdk.getPoolsObservable.mockResolvedValueOnce(firstUpdates).mockResolvedValueOnce(secondUpdates);

    const firstRequest = store.subscribeOnPools();
    await vi.waitFor(() => expect(firstUpdates.observed).toBe(true));

    const secondRequest = store.subscribeOnPools();
    await vi.waitFor(() => expect(secondUpdates.observed).toBe(true));
    secondUpdates.next([{ id: 'current' }]);
    await secondRequest;
    const currentSubscription = store.poolsUpdates;

    firstUpdates.next([{ id: 'stale' }]);
    await firstRequest;

    expect(store.pools).toEqual([{ id: 'current' }]);
    expect(store.poolsUpdates).toBe(currentSubscription);
    expect(firstUpdates.observed).toBe(false);

    await store.unsubscribeUpdates();
  });

  it('drops a late token snapshot after teardown', async () => {
    const store = useDemeterFarmingStore();
    const updates = new Subject<unknown[]>();
    shared.sdk.getTokenInfosObservable.mockResolvedValueOnce(updates);
    const pending = store.subscribeOnTokens();
    await vi.waitFor(() => expect(updates.observed).toBe(true));

    await store.unsubscribeUpdates();
    updates.next([{ assetId: 'stale' }]);
    await pending;

    expect(updates.observed).toBe(false);
    expect(store.tokensUpdates).toBeNull();
    expect(store.tokens).toEqual([]);
  });

  it('skips account subscriptions when teardown happens while waiting for a pair', async () => {
    const store = useDemeterFarmingStore();
    const pair = Promise.withResolvers<void>();
    shared.waitForAccountPair.mockReturnValueOnce(pair.promise);
    const pending = store.subscribeOnAccountPools();
    expect(shared.waitForAccountPair).toHaveBeenCalledOnce();

    await store.unsubscribeUpdates();
    pair.resolve();
    await pending;

    expect(shared.sdk.getAccountPoolsObservable).not.toHaveBeenCalled();
    expect(store.accountPoolsUpdates).toBeNull();
    expect(store.accountPools).toEqual([]);
  });

  it('clears account pools synchronously on logout without interrupting public subscriptions', async () => {
    const store = useDemeterFarmingStore();
    await Promise.all([store.subscribeOnAccountPools(), store.subscribeOnTokens()]);
    shared.walletStore.isLoggedIn = false;
    const pending = store.subscribeOnAccountPools();
    expect(store.accountPoolsUpdates).toBeNull();
    expect(store.accountPools).toEqual([]);
    expect(shared.accountPoolsUnsubscribe).toHaveBeenCalledOnce();
    expect(shared.waitForAccountPair).toHaveBeenCalledOnce();
    expect(store.tokens).toEqual([{ assetId: 'R' }]);
    expect(shared.tokensUnsubscribe).not.toHaveBeenCalled();
    await pending;

    shared.sdk.getTokenInfosObservable.mockResolvedValueOnce(null);
    await store.subscribeOnTokens();
    expect(shared.tokensUnsubscribe).toHaveBeenCalledOnce();
    expect(store.tokensUpdates).toBeNull();
    expect(store.tokens).toEqual([]);
  });

  it('routes deposit/withdraw/claimRewards through wallet api', async () => {
    const store = useDemeterFarmingStore();
    const params = liquidityParams(true);
    const amount = '1.123456789012345678';
    const { A, B, R } = shared.walletStore.assetsDataTable;

    await store.deposit(params);
    await store.withdraw(params);
    await store.claimRewards(params.accountPool);

    expect(shared.sdk.depositLiquidity).toHaveBeenCalledWith(amount, B, R, A);
    expect(shared.sdk.withdrawLiquidity).toHaveBeenCalledWith(amount, B, R, A);
    expect(shared.sdk.getRewards).toHaveBeenCalledWith(true, B, R, A, '2');
  });

  it('uses stake and unstake for non-farm pools', async () => {
    const store = useDemeterFarmingStore();
    const params = liquidityParams(false);
    const { B, R } = shared.walletStore.assetsDataTable;

    await store.deposit(params);
    await store.withdraw(params);

    expect(shared.sdk.stake).toHaveBeenCalledWith(B, R, '1.123456789012345678');
    expect(shared.sdk.unstake).toHaveBeenCalledWith(B, R, '1.123456789012345678');
  });
});
