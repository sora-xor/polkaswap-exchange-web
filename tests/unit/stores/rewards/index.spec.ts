import { createPinia, setActivePinia } from 'pinia';
import { BehaviorSubject, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const shared = vi.hoisted(() => {
  const walletStore = {
    isLoggedIn: true,
    address: 'sora',
  };
  const web3Store = {
    evmAddress: '0xext',
  };
  const liquidityRewardsUnsubscribe = vi.fn();
  const vestedRewardsUnsubscribe = vi.fn();
  const crowdloanRewardsUnsubscribe = vi.fn();
  const getNetworkFee = vi.fn(async () => '10');
  const checkForExternalAccount = vi.fn(async (): Promise<Array<{ amount: string }>> => []);
  const claim = vi.fn(async () => undefined);
  const getLiquidityProvisionRewardsSubscription = vi.fn(() => ({
    subscribe: (callback: (value: unknown) => void) => {
      callback({ amount: '4' });
      return { unsubscribe: liquidityRewardsUnsubscribe };
    },
  }));
  const getVestedRewardsSubscription = vi.fn(() => ({
    subscribe: (callback: (value: unknown) => void) => {
      callback({ limit: '1', total: '2', rewards: [] });
      return { unsubscribe: vestedRewardsUnsubscribe };
    },
  }));
  const getCrowdloanRewardsSubscription = vi.fn(async () => ({
    subscribe: (callback: (value: unknown) => void) => {
      callback({ crowdloan: [{ amount: '3' }] });
      return { unsubscribe: crowdloanRewardsUnsubscribe };
    },
  }));
  const waitForAccountPair = vi.fn(async (handler?: () => unknown | Promise<unknown>) => {
    await handler?.();
  });
  const groupRewardsByAssetsList = vi.fn((list: unknown[]) => list);
  const accountAddressToHex = vi.fn(() => '0x1234');
  const signMessage = vi.fn(async () => '0xsigned');
  const getSigner = vi.fn(async () => ({
    signMessage,
  }));

  return {
    walletStore,
    web3Store,
    liquidityRewardsUnsubscribe,
    vestedRewardsUnsubscribe,
    crowdloanRewardsUnsubscribe,
    getNetworkFee,
    checkForExternalAccount,
    claim,
    getLiquidityProvisionRewardsSubscription,
    getVestedRewardsSubscription,
    getCrowdloanRewardsSubscription,
    waitForAccountPair,
    groupRewardsByAssetsList,
    accountAddressToHex,
    getSigner,
    signMessage,
  };
});

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => shared.walletStore,
}));

vi.mock('@/stores/web3', () => ({
  useWeb3Store: () => shared.web3Store,
}));

vi.mock('@/utils', async () => {
  const actual = await vi.importActual<typeof import('@/utils')>('@/utils');
  return {
    ...actual,
    waitForAccountPair: shared.waitForAccountPair,
  };
});

vi.mock('@/lib/soraneo-wallet/src/util', async () => {
  const actual = await vi.importActual<typeof import('@/lib/soraneo-wallet/src/util')>('@/lib/soraneo-wallet/src/util');

  return {
    ...actual,
    groupRewardsByAssetsList: shared.groupRewardsByAssetsList,
  };
});

vi.mock('@tests/stubs/walletRuntime', async () => {
  const { createWalletMock } = await import('@tests/stubs/createWalletMock');
  const { mergeDeep } = await import('@tests/stubs/mockWalletRuntime');
  return createWalletMock({
    api: mergeDeep(createWalletMock().api, {
      rewards: {
        getLiquidityProvisionRewardsSubscription: shared.getLiquidityProvisionRewardsSubscription,
        getVestedRewardsSubscription: shared.getVestedRewardsSubscription,
        getCrowdloanRewardsSubscription: shared.getCrowdloanRewardsSubscription,
        getNetworkFee: shared.getNetworkFee,
        checkForExternalAccount: shared.checkForExternalAccount,
        claim: shared.claim,
      },
    }),
  });
});

vi.mock('@/utils/ethers-util', () => ({
  __esModule: true,
  default: {
    accountAddressToHex: shared.accountAddressToHex,
    getSigner: shared.getSigner,
  },
}));

import { useRewardsStore } from '@/stores/rewards';
import { KnownAssets, KnownSymbols } from '@/lib/substrate/sdk/assets/consts';
import { RewardType } from '@/lib/substrate/sdk/rewards/consts';
import type { RewardInfo } from '@/lib/substrate/sdk/rewards/types';

const externalReward: RewardInfo = {
  amount: '5',
  asset: KnownAssets.get(KnownSymbols.PSWAP),
  type: [RewardType.External, 'SoraFarmHarvest'],
};

describe('rewards store', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    shared.walletStore.isLoggedIn = true;
    shared.walletStore.address = 'sora';
    shared.web3Store.evmAddress = '0xext';
    shared.liquidityRewardsUnsubscribe.mockReset();
    shared.vestedRewardsUnsubscribe.mockReset();
    shared.crowdloanRewardsUnsubscribe.mockReset();
    shared.getNetworkFee.mockReset();
    shared.getNetworkFee.mockResolvedValue('10');
    shared.checkForExternalAccount.mockReset();
    shared.checkForExternalAccount.mockResolvedValue([]);
    shared.claim.mockReset();
    shared.claim.mockResolvedValue(undefined);
    shared.getLiquidityProvisionRewardsSubscription.mockClear();
    shared.getVestedRewardsSubscription.mockClear();
    shared.getCrowdloanRewardsSubscription.mockClear();
    shared.waitForAccountPair.mockClear();
    shared.groupRewardsByAssetsList.mockClear();
    shared.accountAddressToHex.mockReset();
    shared.accountAddressToHex.mockReturnValue('0x1234');
    shared.getSigner.mockReset();
    shared.getSigner.mockResolvedValue({ signMessage: shared.signMessage });
    shared.signMessage.mockReset();
    shared.signMessage.mockResolvedValue('0xsigned');
  });

  it('derives rewards getters from local pinia state', () => {
    const store = useRewardsStore();

    Object.assign(store, {
      internalRewards: { amount: '4' },
      vestedRewards: { limit: '1', total: '2', rewards: [] },
      externalRewards: [{ amount: '5' }],
      selectedInternal: { amount: '4' },
      selectedVested: { limit: '1', total: '2', rewards: [] },
      selectedExternal: [{ amount: '5' }],
      selectedCrowdloan: { crowdloan: [{ amount: '3' }] },
      crowdloanRewards: { crowdloan: [{ amount: '3' }] },
    });

    expect(store.rewardsAvailable).toBe(true);
    expect(store.externalRewardsAvailable).toBe(true);
    expect(store.externalRewardsSelected).toBe(true);
    expect(store.internalRewardsAvailable).toBe(true);
    expect(store.vestedRewardsAvailable).toBe(true);
    expect(store.crowdloanRewardsAvailable).toEqual(['crowdloan']);
    expect(store.claimableRewards).toEqual([
      { amount: '5' },
      { amount: '3' },
      { amount: '4' },
      { limit: '1', total: '2', rewards: [] },
    ]);
  });

  it('updates selected rewards and refreshes the fee', async () => {
    const store = useRewardsStore();

    await store.setSelectedRewards({ selectedExternal: [{ amount: '5' }] } as any);

    expect(shared.getNetworkFee).toHaveBeenCalledWith([{ amount: '5' }]);
    expect(store.selectedExternal).toEqual([{ amount: '5' }]);
    expect(store.fee).toBe('10');
  });

  it('keeps the latest fee and loading state when estimates complete out of order', async () => {
    const store = useRewardsStore();
    const oldest = Promise.withResolvers<string>();
    const middle = Promise.withResolvers<string>();
    const latest = Promise.withResolvers<string>();
    shared.getNetworkFee
      .mockReturnValueOnce(oldest.promise)
      .mockReturnValueOnce(middle.promise)
      .mockReturnValueOnce(latest.promise);

    const first = store.setSelectedRewards({ selectedVested: { limit: '1', total: '2', rewards: [] } });
    const second = store.setSelectedRewards({ selectedExternal: [externalReward] });
    const last = store.setSelectedRewards({ selectedVested: null });
    middle.resolve('20');
    await second;
    expect(store.feeFetching).toBe(true);
    expect(store.fee).toBe('');

    latest.resolve('30');
    await last;
    oldest.resolve('10');
    await first;
    expect(store.feeFetching).toBe(false);
    expect(store.fee).toBe('30');
  });

  it('withdraws an old fee when a new selection cannot be quoted', async () => {
    const store = useRewardsStore();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await store.setSelectedRewards({ selectedVested: { limit: '1', total: '2', rewards: [] } });
      shared.getNetworkFee.mockRejectedValueOnce(new Error('quote unavailable'));
      await store.setSelectedRewards({ selectedExternal: [externalReward] });
      expect(store.fee).toBe('');
      expect(store.feeFetching).toBe(false);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('replaces the crowdloan selection so an unticked tag is dropped', async () => {
    const store = useRewardsStore();
    const first = [{ amount: '1' }];
    const second = [{ amount: '2' }];

    await store.setSelectedRewards({ selectedCrowdloan: { first, second } } as any);
    expect(Object.keys(store.selectedCrowdloan)).toEqual(['first', 'second']);

    await store.setSelectedRewards({ selectedCrowdloan: { first } } as any);
    expect(Object.keys(store.selectedCrowdloan)).toEqual(['first']);

    await store.setSelectedRewards({ selectedCrowdloan: {} });
    expect(store.selectedCrowdloan).toEqual({});
  });

  it('resets nested selections completely, not just the keys it knows about', () => {
    const store = useRewardsStore();

    Object.assign(store, {
      crowdloanRewards: { stale: [{ amount: '3' }] },
      selectedCrowdloan: { stale: [{ amount: '3' }] },
      selectedExternal: [{ amount: '5' }],
      fee: '10',
      transactionError: true,
    });

    store.reset();

    expect(store.crowdloanRewards).toEqual({});
    expect(store.selectedCrowdloan).toEqual({});
    expect(store.selectedExternal).toEqual([]);
    expect(store.fee).toBe('');
    expect(store.transactionError).toBe(false);
  });

  it('clears single selections with null and keeps the ones it was not given', async () => {
    const store = useRewardsStore();
    const internal = { amount: '4' };
    const vested = { limit: '1', total: '2', rewards: [] };

    await store.setSelectedRewards({ selectedInternal: internal, selectedVested: vested } as any);
    await store.setSelectedRewards({ selectedInternal: null });

    expect(store.selectedInternal).toBeNull();
    expect(store.selectedVested).toEqual(vested);
  });

  it('loads external rewards into local state', async () => {
    const store = useRewardsStore();
    shared.checkForExternalAccount.mockResolvedValue([{ amount: '7' }]);

    await store.getExternalRewards('0xext');

    expect(shared.checkForExternalAccount).toHaveBeenCalledWith('0xext');
    expect(store.externalRewards).toEqual([{ amount: '7' }]);
    expect(store.selectedExternal).toEqual([{ amount: '7' }]);
  });

  it('ignores external rewards from an account replaced while its lookup was pending', async () => {
    const store = useRewardsStore();
    const old = Promise.withResolvers<Array<{ amount: string }>>();
    shared.checkForExternalAccount.mockReturnValueOnce(old.promise).mockResolvedValueOnce([{ amount: '7' }]);
    const pending = store.getExternalRewards('0xext');
    shared.web3Store.evmAddress = '0xnext';
    await store.getExternalRewards('0xnext');
    old.resolve([{ amount: '3' }]);
    await pending;

    expect(store.externalRewards).toEqual([{ amount: '7' }]);
    expect(store.claimableRewards).toEqual([{ amount: '7' }]);
    expect(store.rewardsFetching).toBe(false);
  });

  it('removes the prior external selection immediately and leaves it unavailable after a failed lookup', async () => {
    const store = useRewardsStore();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      shared.checkForExternalAccount.mockResolvedValueOnce([{ amount: '7' }]);
      await store.getExternalRewards('0xext');
      shared.web3Store.evmAddress = '0xnext';
      shared.checkForExternalAccount.mockRejectedValueOnce(new Error('unavailable'));
      const pending = store.getExternalRewards('0xnext');
      expect(store.claimableRewards).toEqual([]);
      expect(store.externalRewards).toEqual([]);
      expect(store.rewardsFetching).toBe(true);
      await pending;
      expect(store.rewardsAvailable).toBe(false);
      expect(store.rewardsFetching).toBe(false);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('keeps late fees and external lookups from repopulating reset state', async () => {
    const store = useRewardsStore();
    const fee = Promise.withResolvers<string>();
    const external = Promise.withResolvers<Array<{ amount: string }>>();
    shared.getNetworkFee.mockReturnValueOnce(fee.promise);
    shared.checkForExternalAccount.mockReturnValueOnce(external.promise);
    const estimate = store.setSelectedRewards({ selectedVested: { limit: '1', total: '2', rewards: [] } });
    const pending = store.getExternalRewards('0xext');
    store.reset();
    fee.resolve('40');
    external.resolve([{ amount: '3' }]);
    await Promise.all([estimate, pending]);
    expect(store.fee).toBe('');
    expect(store.claimableRewards).toEqual([]);
    expect(store.externalRewards).toEqual([]);
  });

  it('prevents a delayed subscription startup from repopulating a reset store', async () => {
    const store = useRewardsStore();
    const pair = Promise.withResolvers<void>();
    shared.waitForAccountPair.mockImplementationOnce(async (handler) => {
      await pair.promise;
      await handler?.();
    });
    const pending = store.subscribeOnRewards();
    store.reset();
    pair.resolve();
    await pending;
    expect(store.claimableRewards).toEqual([]);
    expect(shared.getLiquidityProvisionRewardsSubscription).not.toHaveBeenCalled();
  });

  it('refreshes selected amounts from live sources without restoring deselected rewards', async () => {
    const store = useRewardsStore();
    const liquidity = new BehaviorSubject({ amount: '4' });
    const vested = new BehaviorSubject({ limit: '1', total: '10', rewards: [] });
    const crowdloan = new BehaviorSubject({ first: [{ amount: '2' }], second: [{ amount: '3' }] });
    shared.getLiquidityProvisionRewardsSubscription.mockReturnValueOnce(
      liquidity as unknown as ReturnType<typeof shared.getLiquidityProvisionRewardsSubscription>
    );
    shared.getVestedRewardsSubscription.mockReturnValueOnce(
      vested as unknown as ReturnType<typeof shared.getVestedRewardsSubscription>
    );
    shared.getCrowdloanRewardsSubscription.mockResolvedValueOnce(
      crowdloan as unknown as Awaited<ReturnType<typeof shared.getCrowdloanRewardsSubscription>>
    );
    await store.subscribeOnRewards();
    await store.setSelectedRewards({ selectedCrowdloan: { first: store.crowdloanRewards.first } });
    liquidity.next({ amount: '6' });
    vested.next({ limit: '5', total: '10', rewards: [] });
    crowdloan.next({ first: [{ amount: '8' }], second: [{ amount: '9' }] });
    expect(store.claimableRewards).toEqual([{ amount: '8' }, { amount: '6' }, vested.value]);

    await store.setSelectedRewards({ selectedInternal: null, selectedVested: null });
    liquidity.next({ amount: '7' });
    vested.next({ limit: '6', total: '10', rewards: [] });
    expect(store.claimableRewards).toEqual([{ amount: '8' }]);
    crowdloan.next({ first: [{ amount: '0' }], second: [{ amount: '9' }] });
    expect(store.claimableRewards).toEqual([]);
    expect(store.fee).toBe('');
    store.unsubscribeFromRewards();
  });

  it('subscribes and unsubscribes rewards without the legacy bridge', async () => {
    const store = useRewardsStore();

    await store.subscribeOnRewards();

    expect(shared.waitForAccountPair).toHaveBeenCalledTimes(1);
    expect(shared.getLiquidityProvisionRewardsSubscription).toHaveBeenCalledTimes(1);
    expect(shared.getVestedRewardsSubscription).toHaveBeenCalledTimes(1);
    expect(shared.getCrowdloanRewardsSubscription).toHaveBeenCalledTimes(1);
    expect(store.internalRewards).toEqual({ amount: '4' });
    expect(store.vestedRewards).toEqual({ limit: '1', total: '2', rewards: [] });
    expect(store.crowdloanRewards).toEqual({ crowdloan: [{ amount: '3' }] });
    expect(store.selectedInternal).toEqual({ amount: '4' });
    expect(store.selectedVested).toEqual({ limit: '1', total: '2', rewards: [] });
    expect(store.selectedCrowdloan).toEqual({ crowdloan: [{ amount: '3' }] });

    store.unsubscribeFromRewards();

    expect(shared.liquidityRewardsUnsubscribe).toHaveBeenCalledTimes(1);
    expect(shared.vestedRewardsUnsubscribe).toHaveBeenCalledTimes(1);
    expect(shared.crowdloanRewardsUnsubscribe).toHaveBeenCalledTimes(1);
    expect(store.internalRewards).toBeNull();
    expect(store.vestedRewards).toBeNull();
    expect(store.crowdloanRewards).toEqual({});
    expect(store.claimableRewards).toEqual([]);
    expect(store.fee).toBe('');
  });

  it('cleans up partially initialized rewards subscriptions when a source errors', async () => {
    const store = useRewardsStore();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    shared.getLiquidityProvisionRewardsSubscription.mockReturnValueOnce(
      throwError(() => new Error('rewards source failed')) as unknown as ReturnType<
        typeof shared.getLiquidityProvisionRewardsSubscription
      >
    );

    try {
      await store.subscribeOnRewards();

      expect(store.liquidityProvisionRewardsSubscription).toBeNull();
      expect(store.vestedRewardsSubscription).toBeNull();
      expect(store.crowdloanRewardsSubscription).toBeNull();
      expect(store.claimableRewards).toEqual([]);
      expect(shared.vestedRewardsUnsubscribe).toHaveBeenCalledTimes(1);
      expect(shared.crowdloanRewardsUnsubscribe).toHaveBeenCalledTimes(1);
      expect(errorSpy).toHaveBeenCalledWith(
        '[rewards] Failed to initialize rewards subscriptions',
        expect.objectContaining({ message: 'rewards source failed' })
      );
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('claims rewards with the external-signature flow', async () => {
    const store = useRewardsStore();
    Object.assign(store, {
      selectedExternal: [{ amount: '5' }],
      fee: '10',
    });
    shared.groupRewardsByAssetsList.mockReturnValue([{ symbol: 'PSWAP', amount: '5' }]);

    await store.claimRewards({ internalAddress: 'sora', externalAddress: '0xext' });

    expect(shared.accountAddressToHex).toHaveBeenCalledWith('sora');
    expect(shared.getSigner).toHaveBeenCalledTimes(1);
    expect(shared.signMessage).toHaveBeenCalledTimes(1);
    expect(shared.claim).toHaveBeenCalledWith([{ amount: '5' }], '0xsigned', '10', '0xext');
    expect(store.receivedRewards).toEqual([{ symbol: 'PSWAP', amount: '5' }]);
    expect(store.transactionStep).toBe(1);
    expect(store.rewardsClaiming).toBe(false);
  });

  it('discards a signature if the active wallet changes while its prompt is open', async () => {
    const store = useRewardsStore();
    const signature = Promise.withResolvers<string>();
    shared.signMessage.mockReturnValueOnce(signature.promise);
    await store.setSelectedRewards({ selectedExternal: [externalReward] });
    const pending = store.claimRewards({ internalAddress: 'sora', externalAddress: '0xext' });
    await vi.waitFor(() => expect(shared.signMessage).toHaveBeenCalledTimes(1));
    shared.walletStore.address = 'new-sora';
    store.unsubscribeFromRewards();
    await store.setSelectedRewards({ selectedVested: { limit: '1', total: '2', rewards: [] } });
    signature.resolve('0xold');
    await expect(pending).rejects.toMatchObject({ key: 'ux.swap.status.reviewChanged' });
    expect(shared.claim).not.toHaveBeenCalled();
    expect(store.signature).toBe('');
    expect(store.rewardsClaiming).toBe(false);
  });

  it('rejects an obsolete selection before submission so notifications cannot report success', async () => {
    const store = useRewardsStore();
    const signer = Promise.withResolvers<{ signMessage: typeof shared.signMessage }>();
    shared.getSigner.mockReturnValueOnce(signer.promise);
    await store.setSelectedRewards({ selectedExternal: [externalReward] });
    const pending = store.claimRewards({ internalAddress: 'sora', externalAddress: '0xext' });
    await store.setSelectedRewards({ selectedExternal: [] });
    signer.resolve({ signMessage: shared.signMessage });
    await expect(pending).rejects.toMatchObject({ key: 'ux.swap.status.reviewChanged' });
    expect(shared.signMessage).not.toHaveBeenCalled();
    expect(shared.claim).not.toHaveBeenCalled();
    expect(store.transactionError).toBe(false);
    expect(store.rewardsClaiming).toBe(false);
  });
});
