import { FPNumber } from '@/lib/substrate/math';
import { LiquiditySourceTypes } from '@/lib/substrate/liquidity-proxy/consts';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { createPinia, setActivePinia } from 'pinia';
import { BehaviorSubject, Subject } from 'rxjs';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { MarketAlgorithms } from '@/consts';
import { useSettingsStore } from '@/stores/settings';
import { useSwapStore } from '@/stores/swap';
import { useWalletStore } from '@/stores/wallet';
import { hasInsufficientBalance } from '@/utils';
import { settingsStorage } from '@/utils/storage';
import type { AccountBalance } from '@/lib/substrate/sdk/assets/types';

type SwapMathDeps = {
  store: ReturnType<typeof useSwapStore>;
  settingsStore: ReturnType<typeof useSettingsStore>;
};

vi.mock('@/lib/substrate/sdk/dex/consts', () => ({
  DexId: { XOR: 0 },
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

const { walletApiMock, walletSettingsStorageMock, walletStorageMock } = vi.hoisted(() => {
  const api = {
    divideAssets: vi.fn(() => '0'),
    swap: {
      getDexesSwapQuoteObservable: vi.fn(),
      getPriceImpact: vi.fn(() => '0'),
      getMinMaxValue: vi.fn(() => '0'),
    },
    assets: {
      getAssetBalanceObservable: vi.fn(),
    },
  };

  const settingsStorage = {
    set: vi.fn(),
    get: vi.fn(() => null),
    remove: vi.fn(),
  };

  const storage = {
    set: vi.fn(),
    get: vi.fn(),
    remove: vi.fn(),
  };

  return {
    walletApiMock: api,
    walletSettingsStorageMock: settingsStorage,
    walletStorageMock: storage,
  };
});

vi.mock('@tests/stubs/walletRuntime', async () => {
  const walletStub = await vi.importActual<typeof import('@tests/stubs/walletRuntime')>('@tests/stubs/walletRuntime');
  return {
    ...walletStub,
    api: walletApiMock,
    settingsStorage: walletSettingsStorageMock,
    storage: walletStorageMock,
    default: {
      ...(walletStub as { default?: Record<string, unknown> }).default,
      api: walletApiMock,
      settingsStorage: walletSettingsStorageMock,
      storage: walletStorageMock,
    },
  };
});

describe('swap store', () => {
  beforeEach(async () => {
    setActivePinia(createPinia());
    vi.stubGlobal('__ASSETS_STORE_OVERRIDE', undefined);
    vi.clearAllMocks();
    localStorageMock.getItem.mockReset();
    localStorageMock.getItem.mockReturnValue(null);
    localStorageMock.setItem.mockClear();
    localStorageMock.removeItem.mockClear();
    localStorageMock.clear.mockClear();
    const settingsStore = useSettingsStore();
    const walletStore = useWalletStore();
    settingsStore.$reset();
    settingsStore.marketAlgorithm = MarketAlgorithms.SMART;
    settingsStore.slippageTolerance = '0';
    walletStore.accountState.address = '';
    walletStore.accountState.source = '';
    walletStore.accountState.accountAssets = [];
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  const setupSwapMath = async (): Promise<SwapMathDeps> => {
    const store = useSwapStore();
    const settingsStore = useSettingsStore();
    const wallet = await import('@tests/stubs/walletRuntime');
    const divideAssets = vi.mocked(wallet.api.divideAssets);
    const priceImpactMock = vi.mocked(wallet.api.swap.getPriceImpact);
    const minMaxMock = vi.mocked(wallet.api.swap.getMinMaxValue);

    divideAssets.mockImplementation(
      (tokenFrom: any, tokenTo: any, fromValue: string, toValue: string, reversed: boolean) => {
        const from = new FPNumber(fromValue || '0', tokenFrom?.decimals ?? 18);
        const to = new FPNumber(toValue || '0', tokenTo?.decimals ?? 18);

        if (from.isZero() || to.isZero()) return '0';

        const ratio = reversed ? from.div(to) : to.div(from);
        return ratio.toString();
      }
    );

    priceImpactMock.mockImplementation(
      (tokenFrom: any, tokenTo: any, fromValue: string, toValue: string, amountWithoutImpact: string) => {
        const to = new FPNumber(toValue || '0', tokenTo?.decimals ?? 18);
        const withoutImpact = new FPNumber(amountWithoutImpact || '0', tokenTo?.decimals ?? 18);
        if (to.isZero()) return '0';

        return to.sub(withoutImpact).div(to).toString();
      }
    );

    minMaxMock.mockImplementation(
      (
        tokenFrom: any,
        tokenTo: any,
        fromValue: string,
        toValue: string,
        isExchangeB: boolean,
        slippageTolerance: string
      ) => {
        const base = isExchangeB
          ? new FPNumber(fromValue || '0', tokenFrom?.decimals ?? 18)
          : new FPNumber(toValue || '0', tokenTo?.decimals ?? 18);
        const slippage = new FPNumber(slippageTolerance || '0');
        const factor = FPNumber.ONE.sub(slippage);
        return base.mul(factor).toString();
      }
    );

    return { store, settingsStore };
  };

  it('initializes with default state', () => {
    const store = useSwapStore();

    expect(store.tokenFromAddress).toBe(XOR.address);
    expect(store.tokenToAddress).toBe('');
    expect(store.isPathAvailable).toBe(false);
    expect(store.fromValue).toBe('');
    expect(store.toValue).toBe('');
    expect(store.isExchangeB).toBe(false);
    expect(store.allowLossPopup).toBe(true);
  });

  it('keeps the loss warning enabled when its persisted flag is corrupt', () => {
    localStorageMock.getItem.mockReturnValueOnce('{');

    const store = useSwapStore();

    expect(store.allowLossPopup).toBe(true);
  });

  it('sets token addresses without touching other fields', () => {
    const store = useSwapStore();
    store.updateTokenSubscription = vi.fn();

    store.setTokenFromAddress('foo');
    store.setTokenToAddress('bar');

    expect(store.tokenFromAddress).toBe('foo');
    expect(store.tokenToAddress).toBe('bar');
  });

  it('resets swap values but keeps selected tokens', () => {
    const store = useSwapStore();
    store.updateTokenSubscription = vi.fn();

    store.setTokenFromAddress('foo');
    store.setTokenToAddress('bar');
    store.setFromValue('10');
    store.setToValue('20');
    store.setExchangeB(true);

    store.reset();

    expect(store.tokenFromAddress).toBe('foo');
    expect(store.tokenToAddress).toBe('bar');
    expect(store.fromValue).toBe('');
    expect(store.toValue).toBe('');
    expect(store.isExchangeB).toBe(false);
  });

  it('realigns selected token caches with preserved addresses on reset', () => {
    const walletStore = useWalletStore();
    walletStore.accountState.assets = [
      { address: 'foo', symbol: 'FOO', name: 'Foo Token', decimals: 18 },
      { address: 'bar', symbol: 'BAR', name: 'Bar Token', decimals: 18 },
    ] as never;

    const store = useSwapStore();
    store.updateTokenSubscription = vi.fn();

    store.setTokenFromAddress('foo');
    store.setTokenToAddress('bar');
    store.setFromValue('10');
    store.setToValue('20');

    store.reset();

    expect(store.tokenFromAddress).toBe('foo');
    expect(store.tokenToAddress).toBe('bar');
    expect(store.tokenFrom?.address).toBe('foo');
    expect(store.tokenTo?.address).toBe('bar');
    expect(store.fromValue).toBe('');
    expect(store.toValue).toBe('');
  });

  it('preserves path availability when quote payload updates omit it', () => {
    const store = useSwapStore();

    store.setPathAvailability(true);
    store.setSubscriptionPayload({
      isAvailable: false,
      liquiditySources: [],
      quote: null,
    });

    expect(store.isPathAvailable).toBe(true);

    store.setSubscriptionPayload();

    expect(store.isPathAvailable).toBe(false);
  });

  it('tracks and resets quote calculation failures', () => {
    const store = useSwapStore();

    store.setQuoteError(true);

    expect(store.quoteError).toBe(true);

    store.setSubscriptionPayload();

    expect(store.quoteError).toBe(false);

    store.setQuoteError(true);
    store.reset();

    expect(store.quoteError).toBe(false);
  });

  it('falls back to SMART when the persisted market algorithm is not available for the pair', () => {
    const store = useSwapStore();
    const settingsStore = useSettingsStore();

    settingsStore.marketAlgorithm = MarketAlgorithms.XYK;
    store.setSubscriptionPayload({
      liquiditySources: [LiquiditySourceTypes.MulticollateralBondingCurvePool],
    });

    expect(store.marketAlgorithms).toEqual([MarketAlgorithms.SMART, MarketAlgorithms.TBC]);
    expect(store.swapLiquiditySource).toBe(LiquiditySourceTypes.Default);
    expect(store.swapMarketAlgorithm).toBe(MarketAlgorithms.SMART);
  });

  it('uses the selected market algorithm when it is available for the pair', () => {
    const store = useSwapStore();
    const settingsStore = useSettingsStore();

    settingsStore.marketAlgorithm = MarketAlgorithms.TBC;
    store.setSubscriptionPayload({
      liquiditySources: [LiquiditySourceTypes.MulticollateralBondingCurvePool],
    });

    expect(store.swapLiquiditySource).toBe(LiquiditySourceTypes.MulticollateralBondingCurvePool);
    expect(store.swapMarketAlgorithm).toBe(MarketAlgorithms.TBC);
  });

  it('persists the loss warning flag', () => {
    const store = useSwapStore();
    const setSpy = vi.spyOn(settingsStorage, 'set');

    store.setAllowLossPopup(false);

    expect(store.allowLossPopup).toBe(false);
    expect(setSpy).toHaveBeenCalledWith('allowSwapLossPopup', false);
    setSpy.mockRestore();
  });

  it('derives price, reversed price, price impact, and min/max received with FPNumber precision', async () => {
    const { store, settingsStore } = await setupSwapMath();

    const tokenFrom = { address: 'AAA', decimals: 12 };
    const tokenTo = { address: 'BBB', decimals: 18 };

    store.tokenFromAddress = tokenFrom.address;
    store.tokenToAddress = tokenTo.address;
    store.tokenFromCache = tokenFrom as any;
    store.tokenToCache = tokenTo as any;
    store.setFromValue('10');
    store.setToValue('5');
    store.setAmountWithoutImpact('4.8');
    store.setExchangeB(false);

    settingsStore.slippageTolerance = '0.01';

    const price = new FPNumber(store.price);
    const priceReversed = new FPNumber(store.priceReversed);
    const priceImpact = new FPNumber(store.priceImpact);
    const minMax = new FPNumber(store.minMaxReceived);

    const expectedPrice = new FPNumber('5', tokenTo.decimals).div(new FPNumber('10', tokenFrom.decimals));
    const expectedReversed = new FPNumber('10', tokenFrom.decimals).div(new FPNumber('5', tokenTo.decimals));
    const expectedImpact = new FPNumber('5').sub(new FPNumber('4.8')).div(new FPNumber('5'));
    const expectedMinMax = new FPNumber('5').mul(FPNumber.ONE.sub(new FPNumber('0.01')));

    expect(price.eq(expectedPrice)).toBe(true);
    expect(priceReversed.eq(expectedReversed)).toBe(true);
    expect(priceImpact.eq(expectedImpact)).toBe(true);
    expect(minMax.eq(expectedMinMax)).toBe(true);
  });

  it('maintains precision when swapping by output (exchange B) with heterogeneous decimals', async () => {
    const { store, settingsStore } = await setupSwapMath();

    const tokenFrom = { address: 'CCC', decimals: 18 };
    const tokenTo = { address: 'DDD', decimals: 8 };

    store.tokenFromAddress = tokenFrom.address;
    store.tokenToAddress = tokenTo.address;
    store.tokenFromCache = tokenFrom as any;
    store.tokenToCache = tokenTo as any;
    store.setExchangeB(true);
    store.setFromValue('2.34567890123456789');
    store.setToValue('0.12345678');
    store.setAmountWithoutImpact('0.11845678');

    settingsStore.slippageTolerance = '0.005'; // 0.5%

    const price = new FPNumber(store.price, tokenTo.decimals);
    const priceReversed = new FPNumber(store.priceReversed, tokenFrom.decimals);
    const priceImpact = new FPNumber(store.priceImpact);
    const minMax = new FPNumber(store.minMaxReceived, tokenFrom.decimals);

    const expectedPrice = new FPNumber('0.12345678', tokenTo.decimals).div(
      new FPNumber('2.34567890123456789', tokenFrom.decimals)
    );
    const expectedReversed = new FPNumber('2.34567890123456789', tokenFrom.decimals).div(
      new FPNumber('0.12345678', tokenTo.decimals)
    );
    const expectedImpact = new FPNumber('0.12345678', tokenTo.decimals)
      .sub(new FPNumber('0.11845678', tokenTo.decimals))
      .div(new FPNumber('0.12345678', tokenTo.decimals));
    const expectedMinMax = new FPNumber('2.34567890123456789', tokenFrom.decimals).mul(
      FPNumber.ONE.sub(new FPNumber(settingsStore.slippageTolerance))
    );

    expect(price.eq(expectedPrice)).toBe(true);
    expect(priceReversed.eq(expectedReversed)).toBe(true);
    expect(priceImpact.eq(expectedImpact)).toBe(true);
    expect(minMax.eq(expectedMinMax)).toBe(true);
  });

  it('skips balance subscriptions when wallet API is unavailable', async () => {
    const { store } = await setupSwapMath();
    const wallet = await import('@tests/stubs/walletRuntime');
    const walletStore = useWalletStore();

    walletStore.accountState.address = '5Fswap';
    walletStore.accountState.source = 'polkadot-js' as any;
    walletStore.accountState.accountAssets = [];

    store.tokenFromCache = { address: '0xTOKEN' } as any;

    const originalAssets = wallet.api.assets;

    // @ts-expect-error intentional to simulate missing API segment
    delete wallet.api.assets;

    expect(() => store.updateTokenSubscription('from')).not.toThrow();

    if (originalAssets === undefined) {
      delete wallet.api.assets;
    } else {
      wallet.api.assets = originalAssets;
    }
    store.resetSubscriptions();
    walletStore.accountState.address = '';
    walletStore.accountState.source = '';
  });

  it.each([false, true])('rebinds each balance once when reversing an exchangeByOutput=%s pair', async (byOutput) => {
    const wallet = useWalletStore();
    wallet.accountState.address = 'switch-account';
    wallet.accountState.source = 'polkadot-js' as never;
    vi.stubGlobal('__ASSETS_STORE_OVERRIDE', { assetDataByAddress: (address: string) => ({ ...XOR, address }) });
    const store = useSwapStore();
    const oldFrom = new Subject<AccountBalance>();
    const oldTo = new Subject<AccountBalance>();
    const nextFrom = new BehaviorSubject<AccountBalance>({ transferable: '300' } as AccountBalance);
    const nextTo = new Subject<AccountBalance>();
    const observe = walletApiMock.assets.getAssetBalanceObservable;
    observe.mockReturnValueOnce(oldFrom).mockReturnValueOnce(oldTo);
    store.setTokenFromAddress('A');
    store.setTokenToAddress('B');
    oldFrom.next({ transferable: '111' } as AccountBalance);
    oldTo.next({ transferable: '222' } as AccountBalance);
    store.setFromValue('1.000000000000000001');
    store.setToValue('2.000000000000000002');
    store.setExchangeB(byOutput);
    observe.mockClear().mockReturnValueOnce(nextFrom).mockReturnValueOnce(nextTo);

    await store.switchTokens();

    expect(observe).toHaveBeenCalledTimes(2);
    expect([oldFrom.observed, oldTo.observed]).toEqual([false, false]);
    expect(store.tokenFrom?.balance?.transferable).toBe('300');
    expect(store.tokenTo?.balance).toBeUndefined();
    expect(store.isExchangeB).toBe(!byOutput);
    expect(store.fromValue).toBe(byOutput ? '2.000000000000000002' : '');
    expect(store.toValue).toBe(byOutput ? '' : '1.000000000000000001');
    nextFrom.next({ transferable: '333' } as AccountBalance);
    nextTo.next({ transferable: '444' } as AccountBalance);
    expect(store.tokenFrom).toMatchObject({ address: 'B', balance: { transferable: '333' } });
    expect(store.tokenTo).toMatchObject({ address: 'A', balance: { transferable: '444' } });
    store.resetSubscriptions();
  });

  it('keeps balance subscriptions bound to each swap store and its wallet', () => {
    const firstBalances = new Subject<AccountBalance>();
    const secondBalances = new Subject<AccountBalance>();
    walletApiMock.assets.getAssetBalanceObservable
      .mockReturnValueOnce(firstBalances)
      .mockReturnValueOnce(secondBalances);

    const firstWallet = useWalletStore();
    firstWallet.accountState.address = 'first-account';
    firstWallet.accountState.source = 'polkadot-js' as never;
    const firstStore = useSwapStore();
    firstStore.updateTokenSubscription('from');

    setActivePinia(createPinia());
    const secondWallet = useWalletStore();
    secondWallet.accountState.address = 'second-account';
    secondWallet.accountState.source = 'polkadot-js' as never;
    const secondStore = useSwapStore();
    secondStore.updateTokenSubscription('from');

    firstBalances.next({ transferable: '1000000000000000000' } as AccountBalance);
    secondBalances.next({ transferable: '2000000000000000000' } as AccountBalance);

    expect(firstStore.tokenFromBalance?.transferable).toBe('1000000000000000000');
    expect(secondStore.tokenFromBalance?.transferable).toBe('2000000000000000000');

    secondStore.resetSubscriptions();
    firstBalances.next({ transferable: '3000000000000000000' } as AccountBalance);
    expect(firstStore.tokenFromBalance?.transferable).toBe('3000000000000000000');

    firstStore.resetSubscriptions();
  });

  it.each(['from', 'to'] as const)(
    'clears an invalidated %s balance without restoring the wallet cache',
    (direction) => {
      const wallet = useWalletStore();
      wallet.accountState.address = 'balance-account';
      wallet.accountState.source = 'polkadot-js' as never;
      const staleBalance = { transferable: '9000000000000000000' } as AccountBalance;
      wallet.setAccountAssets([{ ...XOR, balance: staleBalance }]);
      vi.stubGlobal('__ASSETS_STORE_OVERRIDE', {
        assetDataByAddress: (address: string) => ({
          ...XOR,
          address,
          balance: wallet.accountAssetsAddressTable[address]?.balance,
        }),
      });
      const store = useSwapStore();
      if (direction === 'from') store.setTokenFromAddress(XOR.address);
      else store.setTokenToAddress(XOR.address);
      const setBalance = direction === 'from' ? store.setTokenFromBalance : store.setTokenToBalance;
      setBalance({ transferable: '8000000000000000000' } as AccountBalance);

      setBalance(null);

      const token = direction === 'from' ? store.tokenFrom : store.tokenTo;
      expect(token?.address).toBe(XOR.address);
      expect(token?.balance).toBeUndefined();
      expect(hasInsufficientBalance(token!, '1', '0')).toBe(true);
      expect(wallet.accountAssetsAddressTable[XOR.address]?.balance?.transferable).toBe(staleBalance.transferable);
      store.resetSubscriptions();
    }
  );
});
