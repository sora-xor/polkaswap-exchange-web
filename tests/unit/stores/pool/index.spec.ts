import { FPNumber as MathFPNumber } from '@/lib/substrate/math';
import { FPNumber as SDKFPNumber } from '@/lib/substrate/sdk';
import { Api } from '@/lib/substrate/sdk/api';
import { createPinia, setActivePinia } from 'pinia';
import { ReplaySubject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AddLiquidityFocusedField } from '@/stores/pool/types';
import { usePoolStore } from '@/stores/pool';

const shared = vi.hoisted(() => {
  const walletStore = {
    isLoggedIn: true,
    address: 'account-a',
    accountSource: 'extension',
    accountAssetsAddressTable: {} as Record<string, unknown>,
  };

  const settingsStore = {
    slippageTolerance: '0.01',
  };

  const assetsStore = {
    assetDataByAddress: vi.fn<(address?: string) => { address: string; symbol: string; decimals: number } | null>(),
  };

  const demeterFarmingStore = {
    getLockedAmount: vi.fn(() => SDKFPNumber.ZERO),
  };

  const balanceAdd = vi.fn();
  const balanceRemove = vi.fn();

  const userPoolsUnsubscribe = vi.fn();
  const poolUpdatesUnsubscribe = vi.fn();
  const lockedLiquidityUnsubscribe = vi.fn();
  const availabilityUnsubscribe = vi.fn();
  const reservesUnsubscribe = vi.fn();
  const totalSupplyUnsubscribe = vi.fn();
  const poolApyUnsubscribe = vi.fn();

  const divideAssets = vi.fn((_a, _b, first: string, second: string, reversed: boolean) =>
    reversed ? `${second}/${first}` : `${first}/${second}`
  );
  const estimatePoolTokensMinted = vi.fn(() => ['10']);
  const add = vi.fn(async () => undefined);
  const create = vi.fn(async () => undefined);
  const remove = vi.fn(async () => undefined);
  const getUserPoolsSubscription = vi.fn(() => ({ unsubscribe: userPoolsUnsubscribe }));
  const unsubscribeFromAllUpdates = vi.fn();
  const getPoolPropertiesObservable = vi.fn(() => ({
    subscribe: (callback: (value: string[] | null) => void) => {
      callback(['pool', 'fees']);
      return { unsubscribe: availabilityUnsubscribe };
    },
  }));
  const getReservesObservable = vi.fn(() => ({
    subscribe: (callback: (value: string[]) => void) => {
      callback(['100000000000000000000', '200000000000000000000']);
      return { unsubscribe: reservesUnsubscribe };
    },
  }));
  const getTotalSupplyObservable = vi.fn(() => ({
    subscribe: (callback: (value: string | null) => void) => {
      callback('300000000000000000000');
      return { unsubscribe: totalSupplyUnsubscribe };
    },
  }));
  let accountLiquidityLoaded: {
    subscribe: (observer: ((value: boolean) => void) | { next?: (value: boolean) => void; complete?: () => void }) => {
      unsubscribe: ReturnType<typeof vi.fn>;
    };
  } = {
    subscribe: (observer: ((value: boolean) => void) | { next?: (value: boolean) => void; complete?: () => void }) => {
      if (typeof observer === 'function') {
        observer(true);
      } else {
        observer.next?.(true);
        observer.complete?.();
      }
      return { unsubscribe: vi.fn() };
    },
  };
  let poolUpdateCallbacks: Array<() => void> = [];
  const updated = {
    subscribe: (callback: () => void) => {
      poolUpdateCallbacks.push(callback);
      callback();
      return {
        unsubscribe: () => {
          poolUpdateCallbacks = poolUpdateCallbacks.filter((item) => item !== callback);
          poolUpdatesUnsubscribe();
        },
      };
    },
  };
  let accountLiquidity: Array<any> = [
    {
      firstAddress: 'base',
      secondAddress: 'quote',
      balance: '40000000000000000000',
      totalSupply: '100000000000000000000',
      reserveA: '50000000000000000000',
      reserveB: '80000000000000000000',
      firstBalance: '20000000000000000000',
      secondBalance: '32000000000000000000',
    },
  ];

  const getLockerDataObservable = vi.fn(() => ({
    subscribe: (callback: (data: Array<any>) => void) => {
      callback([{ assetA: 'base', assetB: 'quote', poolTokens: MathFPNumber.fromNatural(5) }]);
      return { unsubscribe: lockedLiquidityUnsubscribe };
    },
  }));

  const getAssetInfo = vi.fn(async (address: string) => ({ address }));

  const getPoolsApyObject = vi.fn(async (): Promise<Record<string, string>> => ({ '0xpool': '0.12' }));
  const createPoolsApySubscription = vi.fn((handler: (value: Record<string, string>) => void) => {
    handler({ '0xpool': '0.25' });
    return poolApyUnsubscribe;
  });
  const dexUpdate = vi.fn(async () => undefined);
  const waitUntil = vi.fn(async (condition: () => boolean) => {
    if (!condition()) {
      throw new Error('waitUntil predicate was not satisfied in the pool store test');
    }
  });
  let baseAssetsIds = ['base'];
  let poolBaseAssetsIds = ['base'];

  return {
    walletStore,
    settingsStore,
    assetsStore,
    demeterFarmingStore,
    balanceAdd,
    balanceRemove,
    userPoolsUnsubscribe,
    poolUpdatesUnsubscribe,
    lockedLiquidityUnsubscribe,
    availabilityUnsubscribe,
    reservesUnsubscribe,
    totalSupplyUnsubscribe,
    poolApyUnsubscribe,
    divideAssets,
    estimatePoolTokensMinted,
    add,
    create,
    remove,
    getUserPoolsSubscription,
    unsubscribeFromAllUpdates,
    getPoolPropertiesObservable,
    getReservesObservable,
    getTotalSupplyObservable,
    get accountLiquidityLoaded() {
      return accountLiquidityLoaded;
    },
    set accountLiquidityLoaded(value) {
      accountLiquidityLoaded = value;
    },
    updated,
    emitPoolUpdate: () => {
      poolUpdateCallbacks.forEach((callback) => callback());
    },
    resetPoolUpdateCallbacks: () => {
      poolUpdateCallbacks = [];
    },
    getLockerDataObservable,
    getAssetInfo,
    getPoolsApyObject,
    createPoolsApySubscription,
    dexUpdate,
    waitUntil,
    get baseAssetsIds() {
      return baseAssetsIds;
    },
    set baseAssetsIds(value: string[]) {
      baseAssetsIds = value;
    },
    get poolBaseAssetsIds() {
      return poolBaseAssetsIds;
    },
    set poolBaseAssetsIds(value: string[]) {
      poolBaseAssetsIds = value;
    },
    get accountLiquidity() {
      return accountLiquidity;
    },
    set accountLiquidity(value: Array<any>) {
      accountLiquidity = value;
    },
  };
});

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => shared.walletStore,
}));

vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => shared.settingsStore,
}));

vi.mock('@/stores/assets', () => ({
  useAssetsStore: () => shared.assetsStore,
}));

vi.mock('@/stores/demeterFarming', () => ({
  useDemeterFarmingStore: () => shared.demeterFarmingStore,
}));

vi.mock('@/utils', async () => {
  const actual = await vi.importActual<typeof import('@/utils')>('@/utils');

  return {
    ...actual,
    waitForAccountPair: async (fn?: () => Promise<void> | void) => await fn?.(),
    waitUntil: shared.waitUntil,
  };
});

vi.mock('@/utils/subscriptions', () => ({
  TokenBalanceSubscriptions: class {
    add = shared.balanceAdd;
    remove = shared.balanceRemove;
  },
}));

vi.mock('@/indexer/queries/pool/apy', () => ({
  getPoolsApyObject: shared.getPoolsApyObject,
  createPoolsApySubscription: shared.createPoolsApySubscription,
}));

vi.mock('@/lib/soraneo-wallet/src/api', () => ({
  api: {
    divideAssets: shared.divideAssets,
    dex: {
      update: shared.dexUpdate,
      get baseAssetsIds() {
        return shared.baseAssetsIds;
      },
      get poolBaseAssetsIds() {
        return shared.poolBaseAssetsIds;
      },
    },
    poolXyk: {
      estimatePoolTokensMinted: shared.estimatePoolTokensMinted,
      add: shared.add,
      create: shared.create,
      remove: shared.remove,
      getUserPoolsSubscription: shared.getUserPoolsSubscription,
      unsubscribeFromAllUpdates: shared.unsubscribeFromAllUpdates,
      getPoolPropertiesObservable: shared.getPoolPropertiesObservable,
      getReservesObservable: shared.getReservesObservable,
      getTotalSupplyObservable: shared.getTotalSupplyObservable,
      accountLiquidityLoaded: shared.accountLiquidityLoaded,
      updated: shared.updated,
      get accountLiquidity() {
        return shared.accountLiquidity;
      },
    },
    ceresLiquidityLocker: {
      getLockerDataObservable: shared.getLockerDataObservable,
    },
    assets: {
      getAssetInfo: shared.getAssetInfo,
    },
  },
}));

vi.mock('@tests/stubs/walletRuntime', async () => {
  const { createWalletMock } = await import('@tests/stubs/createWalletMock');

  // Use the same concrete API mock in SDK and wallet imports.
  const { api } = await import('@/lib/soraneo-wallet/src/api');
  return { ...createWalletMock(), api };
});

describe('pool store', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    shared.walletStore.isLoggedIn = true;
    shared.walletStore.address = 'account-a';
    shared.walletStore.accountAssetsAddressTable = {};
    shared.settingsStore.slippageTolerance = '0.01';
    shared.assetsStore.assetDataByAddress.mockReset();
    shared.assetsStore.assetDataByAddress.mockImplementation((address?: string) => {
      switch (address) {
        case 'base':
          return { address: 'base', symbol: 'BASE', decimals: 18 };
        case 'quote':
          return { address: 'quote', symbol: 'QUOTE', decimals: 18 };
        default:
          return null;
      }
    });
    shared.demeterFarmingStore.getLockedAmount.mockReset();
    shared.demeterFarmingStore.getLockedAmount.mockReturnValue(SDKFPNumber.ZERO);
    shared.balanceAdd.mockClear();
    shared.balanceRemove.mockClear();
    shared.userPoolsUnsubscribe.mockClear();
    shared.resetPoolUpdateCallbacks();
    shared.poolUpdatesUnsubscribe.mockClear();
    shared.lockedLiquidityUnsubscribe.mockClear();
    shared.availabilityUnsubscribe.mockClear();
    shared.reservesUnsubscribe.mockClear();
    shared.totalSupplyUnsubscribe.mockClear();
    shared.poolApyUnsubscribe.mockClear();
    shared.divideAssets.mockClear();
    shared.estimatePoolTokensMinted.mockClear();
    shared.add.mockClear();
    shared.create.mockClear();
    shared.remove.mockClear();
    shared.getUserPoolsSubscription.mockClear();
    shared.unsubscribeFromAllUpdates.mockClear();
    shared.getPoolPropertiesObservable.mockClear();
    shared.getReservesObservable.mockClear();
    shared.getTotalSupplyObservable.mockClear();
    shared.getLockerDataObservable.mockClear();
    shared.getAssetInfo.mockClear();
    shared.getPoolsApyObject.mockClear();
    shared.createPoolsApySubscription.mockClear();
    shared.dexUpdate.mockClear();
    shared.waitUntil.mockReset();
    shared.waitUntil.mockImplementation(async (condition: () => boolean) => {
      if (!condition()) {
        throw new Error('waitUntil predicate was not satisfied in the pool store test');
      }
    });
    shared.baseAssetsIds = ['base'];
    shared.poolBaseAssetsIds = ['base'];
    const codec = (value: number) => SDKFPNumber.fromNatural(value).toCodecString();

    shared.accountLiquidity = [
      {
        firstAddress: 'base',
        secondAddress: 'quote',
        balance: codec(40),
        totalSupply: codec(100),
        reserveA: codec(50),
        reserveB: codec(80),
        firstBalance: codec(20),
        secondBalance: codec(32),
      },
    ];
  });

  it('derives native pool, add-liquidity, and remove-liquidity state through Pinia', async () => {
    const store = usePoolStore();

    store.accountLiquidity = shared.accountLiquidity as any;
    store.accountLockedLiquidity = [
      { assetA: 'base', assetB: 'quote', poolTokens: MathFPNumber.fromNatural(5) },
    ] as any;
    store.addLiquidity.firstTokenAddress = 'base';
    store.addLiquidity.secondTokenAddress = 'quote';
    store.addLiquidity.firstTokenValue = '10';
    store.addLiquidity.secondTokenValue = '20';
    store.addLiquidity.firstTokenBalance = { transferable: '100' } as any;
    store.addLiquidity.secondTokenBalance = { transferable: '200' } as any;
    store.addLiquidity.reserve = ['100', '200'];
    store.addLiquidity.totalSupply = '300';
    store.addLiquidity.isAvailable = true;
    store.removeLiquidity.firstTokenAddress = 'base';
    store.removeLiquidity.secondTokenAddress = 'quote';
    store.removeLiquidity.removePart = '25';
    store.removeLiquidity.liquidityAmount = '10';
    store.removeLiquidity.firstTokenAmount = '5';
    store.removeLiquidity.secondTokenAmount = '8';

    expect(store.getLockedAmount('base', 'quote').toNumber()).toBe(5);
    expect(store.addLiquidityFirstTokenValue).toBe('10');
    expect(store.addLiquiditySecondTokenValue).toBe('20');
    expect(store.addLiquidityFirstToken).toEqual({
      address: 'base',
      symbol: 'BASE',
      decimals: 18,
      balance: { transferable: '100' },
    });
    expect(store.addLiquiditySecondToken).toEqual({
      address: 'quote',
      symbol: 'QUOTE',
      decimals: 18,
      balance: { transferable: '200' },
    });
    expect(store.addLiquidityIsAvailable).toBe(true);
    expect(store.addLiquidityLiquidityInfo).toEqual(shared.accountLiquidity[0]);
    expect(store.addLiquidityPrice).toBe('10/20');
    expect(store.addLiquidityPriceReversed).toBe('20/10');
    expect(store.removeLiquidityLiquidity).toEqual(shared.accountLiquidity[0]);
    expect(store.removeLiquidityFirstToken?.symbol).toBe('BASE');
    expect(store.removeLiquiditySecondToken?.symbol).toBe('QUOTE');
    expect(store.removeLiquidityPrice).toBe('20/32');
    expect(store.removeLiquidityPriceReversed).toBe('32/20');
  });

  it('calculates counter amounts with each asset precision', () => {
    shared.assetsStore.assetDataByAddress.mockImplementation((address?: string) => {
      if (address === 'base') return { address: 'base', symbol: 'BASE', decimals: 12 };
      if (address === 'quote') return { address: 'quote', symbol: 'QUOTE', decimals: 18 };
      return null;
    });
    const store = usePoolStore();

    store.addLiquidity.firstTokenAddress = 'base';
    store.addLiquidity.secondTokenAddress = 'quote';
    store.addLiquidity.reserve = ['1000000000000', '1000000000000000000'];
    store.addLiquidity.secondTokenValue = '1';

    store.updateAddLiquidityFirstTokenValue();
    expect(store.addLiquidity.firstTokenValue).toBe('1');

    store.addLiquidity.firstTokenValue = '0.5';
    store.updateAddLiquiditySecondTokenValue();
    expect(store.addLiquidity.secondTokenValue).toBe('0.5');

    store.addLiquidity.reserve = ['3000000000000', '1000000000000000000'];
    store.addLiquidity.firstTokenValue = '1';
    store.updateAddLiquiditySecondTokenValue();
    expect(store.addLiquidity.secondTokenValue).toBe('0.333333333333333333');

    store.addLiquidity.secondTokenValue = '0.123456789012345678';
    store.updateAddLiquidityFirstTokenValue();
    expect(store.addLiquidity.firstTokenValue).toBe('0.370370367037');
  });

  it('recalculates only the opposite field as reserves change and clears it with the input', async () => {
    const store = usePoolStore();
    store.selectAddLiquidityPair('base', 'quote');
    await store.setAddLiquiditySecondTokenValue('3.125000000000000002');
    expect(store.addLiquidityFirstTokenValue).toBe('1.562500000000000001');

    store.addLiquidity.reserve = ['200000000000000000000', '100000000000000000000'];
    store.updateAddLiquidityValues();
    expect(store.addLiquidityFirstTokenValue).toBe('6.250000000000000004');
    expect(store.addLiquiditySecondTokenValue).toBe('3.125000000000000002');
    await store.setAddLiquiditySecondTokenValue('');
    expect(store.addLiquidityFirstTokenValue).toBe('');
    await store.setAddLiquidityFirstTokenValue('10');
    expect(store.addLiquiditySecondTokenValue).toBe('5');
    await store.setAddLiquidityFirstTokenValue('');
    expect(store.addLiquiditySecondTokenValue).toBe('');
  });

  it('requires a supported base first for both pool reads and deposit readiness', () => {
    const store = usePoolStore();
    expect(store.addLiquidityPrice).toBe('0');
    expect(store.addLiquidityPriceReversed).toBe('0');
    expect(shared.divideAssets).not.toHaveBeenCalled();
    store.selectAddLiquidityPair('quote', 'base');
    expect(shared.getPoolPropertiesObservable).not.toHaveBeenCalled();
    store.addLiquidity.reserve = ['0', '0'];
    store.addLiquidity.totalSupply = '0';
    store.addLiquidity.isAvailable = false;
    expect(store.addLiquidityReady).toBe(false);
  });

  it('quotes both removal prices in natural units when the assets have different decimals', () => {
    const sdk = Object.create(Api.prototype) as Api;
    const divideAssets = sdk.divideAssets.bind(sdk);
    shared.divideAssets.mockImplementationOnce(divideAssets).mockImplementationOnce(divideAssets);
    shared.assetsStore.assetDataByAddress.mockImplementation((address?: string) => {
      if (address === 'base') return { address, symbol: 'BASE', decimals: 18 };
      if (address === 'quote') return { address, symbol: 'QUOTE', decimals: 6 };
      return null;
    });
    const store = usePoolStore();
    store.accountLiquidity = [{ ...shared.accountLiquidity[0], secondBalance: '32000000', reserveB: '80000000' }];
    store.setRemoveLiquidityAddresses({ firstAddress: 'base', secondAddress: 'quote' });

    expect(store.removeLiquidityPrice).toBe('0.625');
    expect(store.removeLiquidityPriceReversed).toBe('1.6');
  });

  it('matches the chain when the intermediate reserve product is below one fixed-point unit', async () => {
    const store = usePoolStore();
    store.addLiquidity.firstTokenAddress = 'base';
    store.addLiquidity.secondTokenAddress = 'quote';
    store.addLiquidity.reserve = ['100000000000000000', '200000000000000000'];

    await store.setAddLiquidityFirstTokenValue('0.000000000000000001');
    expect(store.addLiquiditySecondTokenValue).toBe('');
    await store.setAddLiquidityFirstTokenValue('0.000000000000000005');
    expect(store.addLiquiditySecondTokenValue).toBe('0.00000000000000001');
  });

  it('clears invalid counter amounts and skips autofill without two positive reserves', async () => {
    const store = usePoolStore();
    store.addLiquidity.firstTokenAddress = 'base';
    store.addLiquidity.secondTokenAddress = 'quote';
    store.addLiquidity.reserve = ['100', '200'];

    await store.setAddLiquidityFirstTokenValue('1');
    expect(store.addLiquiditySecondTokenValue).toBe('2');
    await store.setAddLiquidityFirstTokenValue('NaN');
    expect(store.addLiquiditySecondTokenValue).toBe('');
    await store.setAddLiquidityFirstTokenValue('-1');
    expect(store.addLiquiditySecondTokenValue).toBe('');

    for (const reserve of ['0', 'invalid']) {
      store.addLiquidity.reserve = [reserve, '200'];
      await store.setAddLiquidityFirstTokenValue('1');
      expect(store.addLiquiditySecondTokenValue).toBe('');
    }
  });

  it('subscribes native pool state and strategic apy without the legacy bridge', async () => {
    const store = usePoolStore();

    await store.subscribeOnAccountLiquidityList();
    await store.subscribeOnAccountLiquidityUpdates();
    await store.subscribeOnAccountLockedLiquidity();
    await store.subscribeOnPoolsApy();

    expect(shared.getUserPoolsSubscription).toHaveBeenCalledTimes(1);
    expect(store.accountLiquidity).toEqual(shared.accountLiquidity);
    expect(shared.getLockerDataObservable).toHaveBeenCalledTimes(1);
    expect(store.accountLockedLiquidity).toEqual([
      { assetA: 'base', assetB: 'quote', poolTokens: MathFPNumber.fromNatural(5) },
    ]);
    expect(shared.getPoolsApyObject).toHaveBeenCalledTimes(1);
    expect(shared.createPoolsApySubscription).toHaveBeenCalledTimes(1);
    expect(store.poolApyObject).toEqual({ '0xpool': '0.25' });

    await store.unsubscribeAccountLiquidityListAndUpdates();

    expect(shared.userPoolsUnsubscribe).toHaveBeenCalledTimes(1);
    expect(shared.poolUpdatesUnsubscribe).toHaveBeenCalledTimes(1);
    expect(shared.lockedLiquidityUnsubscribe).toHaveBeenCalledTimes(1);
    expect(shared.poolApyUnsubscribe).toHaveBeenCalledTimes(1);
    expect(shared.unsubscribeFromAllUpdates).toHaveBeenCalledTimes(1);
    expect(store.accountLiquidity).toEqual([]);
    expect(store.accountLockedLiquidity).toEqual([]);
    expect(store.poolApyObject).toEqual({});
  });

  it('keeps existing LP rows when add-liquidity updates only include the new pool', async () => {
    const store = usePoolStore();
    const codec = (value: number) => SDKFPNumber.fromNatural(value).toCodecString();
    const createLiquidity = (target: string, balance: number) => ({
      address: `pool-${target}`,
      firstAddress: 'base',
      secondAddress: target,
      balance: codec(balance),
      totalSupply: codec(100),
      reserveA: codec(50),
      reserveB: codec(80),
      firstBalance: codec(balance / 2),
      secondBalance: codec(balance),
    });
    const firstPool = createLiquidity('quote-a', 40);
    const secondPool = createLiquidity('quote-b', 20);
    const addedPool = createLiquidity('quote-c', 10);

    shared.accountLiquidity = [firstPool, secondPool];

    await store.subscribeOnAccountLiquidityUpdates();

    expect(store.accountLiquidity.map((liquidity) => liquidity.secondAddress)).toEqual(['quote-a', 'quote-b']);

    shared.accountLiquidity = [addedPool];
    shared.emitPoolUpdate();

    expect(store.accountLiquidity.map((liquidity) => liquidity.secondAddress)).toEqual([
      'quote-a',
      'quote-b',
      'quote-c',
    ]);

    shared.accountLiquidity = [firstPool, addedPool];
    shared.emitPoolUpdate();

    expect(store.accountLiquidity.map((liquidity) => liquidity.secondAddress)).toEqual(['quote-a', 'quote-c']);
  });

  it('waits for dex base assets before subscribing to account liquidity data', async () => {
    const store = usePoolStore();

    shared.baseAssetsIds = [];
    shared.waitUntil.mockImplementationOnce(async (condition: () => boolean) => {
      expect(condition()).toBe(false);
      shared.baseAssetsIds = ['base'];
      expect(condition()).toBe(true);
    });

    await store.subscribeOnAccountLiquidityList();

    expect(shared.waitUntil).toHaveBeenCalledTimes(1);
    expect(shared.getUserPoolsSubscription).toHaveBeenCalledTimes(1);
    expect(store.accountLiquidity).toEqual(shared.accountLiquidity);

    shared.baseAssetsIds = [];
    shared.waitUntil.mockImplementationOnce(async (condition: () => boolean) => {
      expect(condition()).toBe(false);
      shared.baseAssetsIds = ['base'];
      expect(condition()).toBe(true);
    });

    await store.subscribeOnAccountLiquidityUpdates();

    expect(shared.waitUntil).toHaveBeenCalledTimes(2);
    expect(store.accountLiquidity).toEqual(shared.accountLiquidity);
  });

  it('hydrates account liquidity when the initial loaded signal completes before the store awaits it', async () => {
    const store = usePoolStore();

    shared.getUserPoolsSubscription.mockImplementationOnce(() => {
      const loaded = new ReplaySubject<void>(1);
      shared.accountLiquidityLoaded = loaded as unknown as typeof shared.accountLiquidityLoaded;
      loaded.next();
      loaded.complete();
      return { unsubscribe: shared.userPoolsUnsubscribe };
    });

    await store.subscribeOnAccountLiquidityList();

    expect(shared.getUserPoolsSubscription).toHaveBeenCalledTimes(1);
    expect(store.accountLiquidity).toEqual(shared.accountLiquidity);
  });

  it('shows the current share before editing and requires an existing position for small top-ups', async () => {
    const store = usePoolStore();
    await store.setAddLiquidityDataFromLiquidity({ firstAddress: 'base', secondAddress: 'quote' });
    store.accountLiquidity = [{ ...shared.accountLiquidity[0], balance: '60000000000000000000' }];
    expect(store.addLiquidityShareOfPool).toBe('20');
    await store.setAddLiquidityFirstTokenValue('0.00001');
    await store.submitAddLiquidity();
    expect(shared.add).toHaveBeenCalledOnce();
    store.accountLiquidity = [];
    await expect(store.submitAddLiquidity()).rejects.toThrow();
    expect(shared.add).toHaveBeenCalledOnce();
  });

  it('rejects direct submission after logout, even with public pool data still present', async () => {
    const store = usePoolStore();
    await store.setAddLiquidityDataFromLiquidity({ firstAddress: 'base', secondAddress: 'quote' });
    await store.setAddLiquidityFirstTokenValue('1');
    shared.walletStore.isLoggedIn = false;
    await expect(store.submitAddLiquidity()).rejects.toThrow();
    expect(shared.add).not.toHaveBeenCalled();
    expect(shared.create).not.toHaveBeenCalled();
  });

  it('keeps new-pair creation unavailable until every pool read resolves and revokes it on error', async () => {
    const store = usePoolStore();
    const properties = new ReplaySubject<string[] | null>(1);
    const supply = new ReplaySubject<string | null>(1);
    shared.getPoolPropertiesObservable.mockReturnValueOnce({
      subscribe: (next, error?: () => void) => {
        const sub = properties.subscribe(next, error);
        return { unsubscribe: vi.fn(() => sub.unsubscribe()) };
      },
    });
    shared.getTotalSupplyObservable.mockReturnValueOnce({
      subscribe: (next) => {
        const sub = supply.subscribe(next);
        return { unsubscribe: vi.fn(() => sub.unsubscribe()) };
      },
    });
    shared.getReservesObservable.mockReturnValueOnce({
      subscribe: (callback) => {
        callback(['0', '0']);
        return { unsubscribe: shared.reservesUnsubscribe };
      },
    });
    await store.setAddLiquidityDataFromLiquidity({ firstAddress: 'base', secondAddress: 'quote' });
    await store.setAddLiquidityFirstTokenValue('10');
    await store.setAddLiquiditySecondTokenValue('20');
    await expect(store.submitAddLiquidity()).rejects.toThrow();
    properties.next(null);
    await expect(store.submitAddLiquidity()).rejects.toThrow();
    expect(shared.create).not.toHaveBeenCalled();
    supply.next(null);
    await store.submitAddLiquidity();
    expect(shared.create).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ address: 'base' }),
      expect.objectContaining({ address: 'quote' }),
      '10',
      '20',
      '0.01'
    );
    properties.next(['pool', 'fees']);
    await store.submitAddLiquidity();
    expect(shared.add).toHaveBeenCalledTimes(1);
    properties.error(new Error('disconnected'));
    await expect(store.submitAddLiquidity()).rejects.toThrow();
    expect(shared.create).toHaveBeenCalledTimes(1);
    expect(shared.add).toHaveBeenCalledTimes(1);
  });

  it('clears pending estimates and ignores old callbacks even when the same pair is reselected', async () => {
    const store = usePoolStore();
    let emit!: (value: string[]) => void;
    shared.getReservesObservable.mockReturnValueOnce({
      subscribe: (callback) => {
        emit = callback;
        callback(['100', '200']);
        return { unsubscribe: shared.reservesUnsubscribe };
      },
    });
    await store.setAddLiquidityDataFromLiquidity({ firstAddress: 'base', secondAddress: 'quote' });
    await store.setAddLiquidityFirstTokenValue('10');
    await store.resetAddLiquiditySubscriptions();
    expect(store.addLiquidity.reserve).toBeNull();
    expect(store.addLiquidityShareOfPool).toBe('0');
    await expect(store.submitAddLiquidity()).rejects.toThrow();
    await store.updateAddLiquiditySubscriptions();
    emit(['100', '500']);
    expect(store.addLiquiditySecondTokenValue).toBe('20');
    expect(store.addLiquidityReady).toBe(true);
  });

  it.each(['selection', 'teardown', 'navigation'])('drops delayed pair lookups after %s', async (action) => {
    const store = usePoolStore();
    let resolve!: (asset: { address: string }) => void;
    shared.getAssetInfo.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      })
    );
    const pending = store.setAddLiquidityDataFromLiquidity({ firstAddress: 'base', secondAddress: 'quote' });
    if (action === 'selection') await store.setAddLiquidityFirstTokenAddress('base');
    if (action === 'teardown') await store.resetAddLiquidityData();
    if (action === 'navigation')
      await store.setAddLiquidityDataFromLiquidity({ firstAddress: 'base', secondAddress: '' });
    resolve({ address: 'base' });
    await pending;
    expect(store.addLiquidity.firstTokenAddress).toBe(action === 'teardown' ? '' : 'base');
    expect(store.addLiquidity.secondTokenAddress).toBe('');
    expect(shared.getPoolPropertiesObservable).not.toHaveBeenCalled();
  });

  it.each(['-1', '1e2', '1.0000000000000000001', '340282366920938463464', '0'])(
    'rejects %s without rounding it into an order',
    async (value) => {
      const store = usePoolStore();
      await store.setAddLiquidityDataFromLiquidity({ firstAddress: 'base', secondAddress: 'quote' });
      await store.setAddLiquidityFirstTokenValue(value);
      expect(store.addLiquiditySecondTokenValue).toBe('');
      await expect(store.submitAddLiquidity()).rejects.toThrow();
      expect(shared.add).not.toHaveBeenCalled();
      expect(shared.create).not.toHaveBeenCalled();
    }
  );

  it('updates add-liquidity values and dispatches pool add/create calls natively', async () => {
    const store = usePoolStore();

    await store.setAddLiquidityFirstTokenAddress('base');
    await store.setAddLiquiditySecondTokenAddress('quote');
    await store.setAddLiquiditySecondTokenValue('20');

    expect(store.addLiquidityFirstToken?.address).toBe('base');
    expect(store.addLiquiditySecondToken?.address).toBe('quote');
    expect(shared.balanceAdd).toHaveBeenCalledWith(
      'firstTokenValue',
      expect.objectContaining({ token: expect.objectContaining({ address: 'base' }) })
    );
    expect(shared.balanceAdd).toHaveBeenCalledWith(
      'secondTokenValue',
      expect.objectContaining({ token: expect.objectContaining({ address: 'quote' }) })
    );
    expect(store.addLiquidityIsAvailable).toBe(true);
    expect(store.addLiquidityFirstTokenValue).toBe('10');

    await store.submitAddLiquidity();

    expect(shared.add).toHaveBeenCalledWith(
      expect.objectContaining({ address: 'base' }),
      expect.objectContaining({ address: 'quote' }),
      '10',
      '20',
      '0.01'
    );

    store.addLiquidity.isAvailable = false;
    await expect(store.submitAddLiquidity()).rejects.toThrow();
    expect(shared.create).not.toHaveBeenCalled();

    store.addLiquidity.reserve = ['0', '0'];
    store.addLiquidity.totalSupply = '0';
    await store.submitAddLiquidity();

    expect(shared.create).toHaveBeenCalledTimes(1);

    await store.setAddLiquidityDataFromLiquidity({ firstAddress: 'base', secondAddress: 'quote' });
    expect(shared.getAssetInfo).toHaveBeenCalledWith('base');
    expect(shared.getAssetInfo).toHaveBeenCalledWith('quote');

    await store.resetAddLiquidityData();
    expect(store.addLiquidity.firstTokenAddress).toBe('');
    expect(store.addLiquidity.secondTokenAddress).toBe('');
  });

  it.each([
    [AddLiquidityFocusedField.First, 'base', 'firstTokenBalance'],
    [AddLiquidityFocusedField.Second, 'quote', 'secondTokenBalance'],
  ] as const)('clears %s when the next account already tracks the token', (field, address, balance) => {
    const store = usePoolStore();
    store.addLiquidity.firstTokenAddress = 'base';
    store.addLiquidity.secondTokenAddress = 'quote';
    store.updateAddLiquidityTokenSubscription(field);
    expect(shared.balanceAdd).toHaveBeenCalledWith(
      field,
      expect.objectContaining({ token: expect.objectContaining({ address }) })
    );
    const staleCallback = shared.balanceAdd.mock.calls[0][1].updateBalance;
    staleCallback({ transferable: '900' });
    expect(store.addLiquidity[balance]?.transferable).toBe('900');

    shared.walletStore.address = 'account-b';
    shared.walletStore.accountAssetsAddressTable = { [address]: true };
    store.updateAddLiquidityTokenSubscription(field);
    expect(store.addLiquidity[balance]).toBeNull();
    staleCallback({ transferable: '999' });
    expect(store.addLiquidity[balance]).toBeNull();
    expect(shared.balanceAdd).toHaveBeenCalledTimes(1);

    shared.walletStore.address = 'account-a';
    shared.walletStore.accountAssetsAddressTable = {};
    store.updateAddLiquidityTokenSubscription(field);
    shared.balanceAdd.mock.calls[1][1].updateBalance({ transferable: '25' });
    staleCallback({ transferable: '999' });
    expect(store.addLiquidity[balance]?.transferable).toBe('25');
  });

  it('does not restart pending pool discovery after the subscriptions were reset', async () => {
    const store = usePoolStore();
    let finishDiscovery!: () => void;
    shared.baseAssetsIds = [];
    shared.waitUntil.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishDiscovery = resolve;
      })
    );
    const pending = store.subscribeOnAccountLiquidityList();
    await Promise.resolve();
    await Promise.resolve();
    await store.unsubscribeAccountLiquidityListAndUpdates();
    shared.baseAssetsIds = ['base'];
    finishDiscovery();
    await pending;
    expect(shared.getUserPoolsSubscription).not.toHaveBeenCalled();
    expect(store.accountLiquidityList).toBeNull();
    expect(store.accountLiquidity).toEqual([]);
  });

  it('does not install an obsolete APY stream after account lifecycle teardown', async () => {
    const store = usePoolStore();
    let finishApy!: (value: Record<string, string>) => void;
    shared.getPoolsApyObject.mockReturnValueOnce(
      new Promise((resolve) => {
        finishApy = resolve;
      })
    );
    const pending = store.subscribeOnPoolsApy();
    await store.unsubscribeAccountLiquidityListAndUpdates();
    finishApy({ old: '1' });
    await pending;
    expect(shared.createPoolsApySubscription).not.toHaveBeenCalled();
    expect(store.poolApyObject).toEqual({});
    expect(store.poolApySubscription).toBeNull();
  });

  it('ignores old pool updates as soon as the account changes', async () => {
    const store = usePoolStore();
    await store.subscribeOnAccountLiquidityUpdates();
    const previous = [...store.accountLiquidity];
    shared.walletStore.address = 'account-b';
    shared.accountLiquidity = [];
    shared.emitPoolUpdate();
    expect(store.accountLiquidity).toEqual(previous);
  });

  it('normalizes add-liquidity route data so supported base pairs subscribe in base-first order', async () => {
    const store = usePoolStore();

    await store.setAddLiquidityDataFromLiquidity({ firstAddress: 'quote', secondAddress: 'base' });

    expect(shared.getAssetInfo).toHaveBeenCalledWith('quote');
    expect(shared.getAssetInfo).toHaveBeenCalledWith('base');
    expect(store.addLiquidity.firstTokenAddress).toBe('base');
    expect(store.addLiquidity.secondTokenAddress).toBe('quote');
    expect(shared.getPoolPropertiesObservable).toHaveBeenLastCalledWith('base', 'quote');
    expect(shared.getReservesObservable).toHaveBeenLastCalledWith('base', 'quote');
    expect(shared.getTotalSupplyObservable).toHaveBeenLastCalledWith('base', 'quote');
  });

  it.each(['first', 'second'])('clears the percentage when the %s output is capped at zero', async (side) => {
    const store = usePoolStore();
    const first = side === 'first';
    // A partial share of one base unit rounds down even with unlocked LP tokens.
    const dust = first ? { reserveA: '1', firstBalance: '0' } : { reserveB: '1', secondBalance: '0' };
    store.accountLiquidity = [{ ...shared.accountLiquidity[0], ...dust }];
    store.setRemoveLiquidityAddresses({ firstAddress: 'base', secondAddress: 'quote' });
    await store.setRemoveLiquidityPart('50');
    const max = first ? store.removeLiquidityFirstTokenBalance : store.removeLiquiditySecondTokenBalance;
    expect(max.toString()).toBe('0');
    if (first) await store.setRemoveLiquidityFirstTokenAmount(max.toString());
    else await store.setRemoveLiquiditySecondTokenAmount(max.toString());

    expect(store.removeLiquidityRemovePart).toBe('');
    expect(store.removeLiquidityLiquidityAmount).toBe('');
    expect(first ? store.removeLiquiditySecondTokenAmount : store.removeLiquidityFirstTokenAmount).toBe('');
    await expect(store.submitRemoveLiquidity()).rejects.toThrow('Invalid liquidity withdrawal');
    expect(shared.remove).not.toHaveBeenCalled();
  });

  it('preserves a single six-decimal unit in a position below one LP', async () => {
    const store = usePoolStore();
    shared.assetsStore.assetDataByAddress.mockImplementation((address) => ({
      address: address!,
      symbol: 'TOKEN',
      decimals: address === 'base' ? 18 : 6,
    }));
    store.accountLiquidity = [
      {
        ...shared.accountLiquidity[0],
        balance: '500000000000000000',
        totalSupply: '1000000000000000000',
        secondBalance: '2',
        reserveB: '4',
      },
    ];
    store.setRemoveLiquidityAddresses({ firstAddress: 'base', secondAddress: 'quote' });
    expect(store.removeLiquiditySecondTokenBalance.toString()).toBe('0.000001');
    await store.setRemoveLiquiditySecondTokenAmount('0.000001');
    expect(store.removeLiquidityLiquidityAmount).toBe('0.5');
    expect(store.removeLiquidityFirstTokenAmount).toBe('24.999999999999975');
    await store.setRemoveLiquidityPart('50');
    expect(store.removeLiquiditySecondTokenAmount).toBe('0');
    await expect(store.submitRemoveLiquidity()).rejects.toThrow();
    expect(shared.remove).not.toHaveBeenCalled();
  });

  it('uses the exact reserve ratio for repeating fractions and never upgrades a partial quote to Max', async () => {
    const store = usePoolStore();
    const three = '3000000000000000000';
    store.accountLiquidity = [
      {
        ...shared.accountLiquidity[0],
        balance: three,
        totalSupply: three,
        firstBalance: three,
        reserveA: three,
        secondBalance: '6000000000000000000',
        reserveB: '6000000000000000000',
      },
    ];
    store.setRemoveLiquidityAddresses({ firstAddress: 'base', secondAddress: 'quote' });
    await store.setRemoveLiquidityFirstTokenAmount('1');
    expect(store.removeLiquidityLiquidityAmount).toBe('1');
    expect(store.removeLiquiditySecondTokenAmount).toBe('1.999999999999999333');
    await store.setRemoveLiquidityFirstTokenAmount('2.999999999999999999');
    expect(store.removeLiquidityRemovePart).not.toBe('100');
    await store.submitRemoveLiquidity();
    expect(shared.remove).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      '2.999999999999999999',
      three,
      '6000000000000000000',
      three,
      '0.01'
    );
  });

  it.each(['-1', '1e1', 'Infinity', 'NaN', '0', '', '20.000000000000000001', '0.0000000000000000001'])(
    'blocks an invalid or excessive removal %s after a valid quote',
    async (value) => {
      const store = usePoolStore();
      store.accountLiquidity = shared.accountLiquidity;
      store.setRemoveLiquidityAddresses({ firstAddress: 'base', secondAddress: 'quote' });
      await store.setRemoveLiquidityPart('50');
      await store.setRemoveLiquidityFirstTokenAmount(value);
      expect(store.removeLiquidityLiquidityAmount).toBe('');
      await expect(store.submitRemoveLiquidity()).rejects.toThrow();
      expect(shared.remove).not.toHaveBeenCalled();
    }
  );

  it('uses both full reserves when all pool shares are withdrawn and disallows sending after a new lock', async () => {
    const store = usePoolStore();
    store.accountLiquidity = [{ ...shared.accountLiquidity[0], balance: shared.accountLiquidity[0].totalSupply }];
    store.setRemoveLiquidityAddresses({ firstAddress: 'base', secondAddress: 'quote' });
    await store.setRemoveLiquidityPart('100');
    expect(store.removeLiquidityOutputs.map((output) => output.toString())).toEqual(['50', '80']);
    store.accountLockedLiquidity = [
      { assetA: 'base', assetB: 'quote', poolTokens: MathFPNumber.ONE, unlockingTimestamp: 2_000_000_000 },
    ];
    await expect(store.submitRemoveLiquidity()).rejects.toThrow();
    expect(shared.remove).not.toHaveBeenCalled();
  });

  it.each(['-1', '101', '0', '0.1', '1e2'])('invalidates a previous quote on invalid percentage %s', async (value) => {
    const store = usePoolStore();
    store.accountLiquidity = shared.accountLiquidity;
    store.setRemoveLiquidityAddresses({ firstAddress: 'base', secondAddress: 'quote' });
    await store.setRemoveLiquidityPart('100');
    await store.setRemoveLiquidityPart(value);
    expect(store.removeLiquidityLiquidityAmount).toBe('');
    await expect(store.submitRemoveLiquidity()).rejects.toThrow();
    expect(shared.remove).not.toHaveBeenCalled();
  });

  it('updates remove-liquidity amounts and dispatches native remove calls', async () => {
    const store = usePoolStore();
    store.accountLiquidity = shared.accountLiquidity as any;
    store.setRemoveLiquidityAddresses({ firstAddress: 'base', secondAddress: 'quote' });

    await store.setRemoveLiquidityPart('50');

    expect(store.removeLiquidityLiquidityAmount).toBe('20');
    // SORA v2 accounts for the virtual 1,000 LP base units on a partial withdrawal.
    expect(store.removeLiquidityFirstTokenAmount).toBe('9.9999999999999999');
    expect(store.removeLiquiditySecondTokenAmount).toBe('15.99999999999999984');

    await store.setRemoveLiquidityFirstTokenAmount('5');
    await Promise.resolve();
    expect(store.removeLiquiditySecondTokenAmount).toBe('7.99999999999999992');
    expect(store.removeLiquidityOutputs[0].toString()).toBe('4.99999999999999995');

    await store.submitRemoveLiquidity();

    expect(shared.remove).toHaveBeenCalledWith(
      expect.objectContaining({ address: 'base' }),
      expect.objectContaining({ address: 'quote' }),
      '10',
      shared.accountLiquidity[0].reserveA,
      shared.accountLiquidity[0].reserveB,
      shared.accountLiquidity[0].totalSupply,
      '0.01'
    );

    await store.resetRemoveLiquidityData();
    expect(store.removeLiquidityRemovePart).toBe('');
    expect(store.removeLiquidityLiquidityAmount).toBe('');
    expect(store.removeLiquidityFirstTokenAmount).toBe('');
    expect(store.removeLiquiditySecondTokenAmount).toBe('');
    expect(store.removeLiquidityFocusedField).toBeNull();
  });
});
