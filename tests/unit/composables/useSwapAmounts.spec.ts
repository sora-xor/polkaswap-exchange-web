import { createPinia, setActivePinia } from 'pinia';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, watch } from 'vue';
import { Storage } from '@/lib/substrate/sdk';

const walletApiMock = {
  divideAssets: vi.fn(() => '0'),
  swap: {
    getDexesSwapQuoteObservable: vi.fn(),
    getPriceImpact: vi.fn(() => '0'),
    getMinMaxValue: vi.fn(() => '0'),
  },
};

const walletRuntimeMock = {
  api: walletApiMock,
  storage: new Storage('wallet-mock'),
  settingsStorage: new Storage('settings-mock'),
};

vi.mock('@tests/stubs/walletRuntime', async () => {
  const { createWalletMock } = await import('@tests/stubs/createWalletMock');
  return createWalletMock(walletRuntimeMock);
});

const assetDataByAddress = vi.hoisted(() =>
  vi.fn((address: string) => ({
    address,
    symbol: address.toUpperCase(),
    decimals: 18,
    balance: {
      transferable: '0',
    },
  }))
);

vi.mock('@/lib/substrate/sdk/dex/consts', () => ({
  DexId: { XOR: 0 },
}));

vi.mock('@/utils', () => ({ asZeroValue: (value: string) => !value || Number(value) === 0 }));

const TokenBalanceSubscriptionsMock = vi
  .fn(function TokenBalanceSubscriptionsStub(this: unknown) {
    return {
      add: vi.fn(),
      remove: vi.fn(),
    };
  })
  .mockName('TokenBalanceSubscriptionsMock');

vi.mock('@/utils/subscriptions', () => ({
  TokenBalanceSubscriptions: TokenBalanceSubscriptionsMock,
}));

const { localStorageMock } = vi.hoisted(() => {
  const storage = {
    getItem: vi.fn(() => null),
    setItem: vi.fn(),
    removeItem: vi.fn(),
    clear: vi.fn(),
  };

  vi.stubGlobal('localStorage', storage);

  return { localStorageMock: storage };
});

describe('useSwapAmounts', () => {
  let useSwapAmounts: (typeof import('@/composables/useSwapAmounts'))['useSwapAmounts'];
  let useFeatureSwapAmounts: (typeof import('@/features/swap/composables/useSwapAmounts'))['useSwapAmounts'];
  let useSwapStore: typeof import('@/stores/swap').useSwapStore;

  beforeAll(async () => {
    ({ useSwapAmounts } = await import('@/composables/useSwapAmounts'));
    ({ useSwapAmounts: useFeatureSwapAmounts } = await import('@/features/swap/composables/useSwapAmounts'));
    ({ useSwapStore } = await import('@/stores/swap'));
  });

  beforeEach(async () => {
    setActivePinia(createPinia());
    assetDataByAddress.mockClear();
    localStorageMock.getItem.mockClear();
    localStorageMock.setItem.mockClear();
    localStorageMock.removeItem.mockClear();
    localStorageMock.clear.mockClear();
    walletApiMock.divideAssets.mockReturnValue('0');
    walletApiMock.swap.getDexesSwapQuoteObservable.mockReturnValue(undefined as any);
    walletApiMock.swap.getPriceImpact.mockReturnValue('0');
    walletApiMock.swap.getMinMaxValue.mockReturnValue('0');
    (globalThis as Record<string, any>).__ASSETS_STORE_OVERRIDE = {
      assetDataByAddress,
      registeredAssets: {},
      registeredAssetsFetching: false,
    };
  });

  afterEach(() => {
    delete (globalThis as Record<string, any>).__ASSETS_STORE_OVERRIDE;
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it('keeps the app-level swap amounts entrypoint aligned with the feature-local implementation', () => {
    expect(useSwapAmounts).toBe(useFeatureSwapAmounts);
  });

  it('exposes swap store values as computeds', async () => {
    const store = useSwapStore();
    const swap = useSwapAmounts();

    store.setTokenFromAddress('token-a');
    store.setTokenToAddress('token-b');
    store.setFromValue('12');
    store.setToValue('34');
    await nextTick();

    expect(assetDataByAddress).toHaveBeenCalledWith('token-a');
    expect(assetDataByAddress).toHaveBeenCalledWith('token-b');
    expect(store.tokenFrom?.symbol).toBe('TOKEN-A');
    expect(store.tokenTo?.symbol).toBe('TOKEN-B');

    expect(swap.tokenFrom.value?.symbol).toBe('TOKEN-A');
    expect(swap.tokenTo.value?.symbol).toBe('TOKEN-B');
    expect(swap.fromValue.value).toBe('12');
    expect(swap.toValue.value).toBe('34');
    expect(swap.areTokensSelected.value).toBe(true);
  });

  it('exposes zero-amount helpers', () => {
    const store = useSwapStore();
    const swap = useSwapAmounts();

    store.setFromValue('0');
    store.setToValue('');

    expect(swap.isZeroFromAmount.value).toBe(true);
    expect(swap.isZeroToAmount.value).toBe(true);
    expect(swap.hasZeroAmount.value).toBe(true);
    expect(swap.areZeroAmounts.value).toBe(true);
  });

  it('shares the selected pair across consumers without subscribing to the entire swap store', async () => {
    const store = useSwapStore();
    const subscribe = vi.spyOn(store, '$subscribe');
    const consumers = [useSwapAmounts(), useSwapAmounts(), useSwapAmounts()];

    store.setTokenFromAddress('token-a');
    store.setTokenToAddress('token-b');
    store.setFromValue('123');
    store.setRoute(['token-a', 'token-b']);
    await nextTick();

    expect(subscribe).not.toHaveBeenCalled();
    for (const amounts of consumers) {
      expect(amounts.tokenFrom.value).toBe(store.tokenFrom);
      expect(amounts.tokenTo.value).toBe(store.tokenTo);
      expect(amounts.fromValue.value).toBe('123');
    }
  });

  it('reflects token selection and balance invalidation immediately and notifies reactive consumers', async () => {
    const store = useSwapStore();
    const amounts = useSwapAmounts();
    const balances: (string | undefined)[] = [];
    const stop = watch(
      () => amounts.tokenTo.value?.balance?.transferable,
      (balance) => balances.push(balance)
    );

    try {
      expect(amounts.areTokensSelected.value).toBe(false);
      amounts.setTokenFromAddress('token-a');
      amounts.setTokenToAddress('token-b');
      expect(amounts.tokenFrom.value?.address).toBe('token-a');
      expect(amounts.areTokensSelected.value).toBe(true);

      const value = '900719925474099312345';
      store.setTokenToBalance({
        free: value,
        reserved: '0',
        frozen: '0',
        bonded: '0',
        locked: '0',
        total: value,
        transferable: value,
      });
      expect(amounts.tokenTo.value?.balance?.transferable).toBe(value);
      await nextTick();

      store.setTokenToBalance(null);
      expect(amounts.tokenTo.value?.balance).toBeUndefined();
      await nextTick();
      expect(balances).toEqual([value, undefined]);

      amounts.setTokenToAddress();
      expect(amounts.tokenTo.value).toBeNull();
      expect(amounts.areTokensSelected.value).toBe(false);
    } finally {
      stop();
    }
  });

  it('passes through setter helpers', () => {
    const store = useSwapStore();
    const swap = useSwapAmounts();

    swap.setTokenFromAddress('foo');
    swap.setTokenToAddress('bar');
    swap.setFromValue('10');
    swap.setToValue('20');

    expect(store.tokenFromAddress).toBe('foo');
    expect(store.tokenToAddress).toBe('bar');
    expect(store.fromValue).toBe('10');
    expect(store.toValue).toBe('20');
  });
});
