import { PriceVariant, OrderBookStatus } from '@/lib/substrate/liquidity-proxy';
import { FPNumber, Operation } from '@/lib/substrate/sdk';
import type { AccountAsset } from '@/lib/substrate/sdk/assets/types';
import type { LimitOrder } from '@/lib/substrate/sdk/orderBook/types';
import type { SwapQuoteData } from '@/lib/substrate/sdk/swap/types';
import { SwapModule } from '@/lib/substrate/sdk/swap';
import type { OrderBook, OrderBookPriceVolume } from '@/lib/substrate/liquidity-proxy';
import type { OrderBookStats } from '@/types/orderBook';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { Subject, type Observable } from 'rxjs';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { computed, defineComponent, h, reactive, ref } from 'vue';

import { LimitOrderType } from '@/consts';
import { orderBookPrecision } from '@/composables/useOrderBook.utils';

const storeRef = vi.hoisted(() => ({ value: null as any }));

const walletApiMocks = vi.hoisted(() => {
  return {
    placeLimitOrder: vi.fn(async () => undefined),
    isOrderPlaceable: vi.fn(async () => true),
    execute: vi.fn(async () => undefined),
    getSwapQuoteObservable: vi.fn<() => Observable<SwapQuoteData> | null>(),
  };
});

const swapStore = vi.hoisted(() => ({
  setLiquiditySource: vi.fn(),
  selectDexId: vi.fn(),
}));

vi.mock('@/stores/swap', () => ({
  useSwapStore: () => swapStore,
}));

const routerStoreStub = vi.hoisted(() => ({
  prev: null as string | null,
  navigate: vi.fn(),
}));

vi.mock('@/stores/router', () => ({
  useRouterStore: () => routerStoreStub,
}));

const assetsStoreStub = vi.hoisted(() => ({
  xor: { symbol: 'XOR', balance: { transferable: '0' } } as AccountAsset,
}));

vi.mock('@/stores/assets', () => ({
  useAssetsStore: () => assetsStoreStub,
}));

const settingsStoreStub = reactive({
  nodeIsConnected: true,
  networkFees: {
    OrderBookPlaceLimitOrder: '11',
    Swap: '22',
  } as Record<string, string>,
  slippageTolerance: '0.01',
});

vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => settingsStoreStub,
}));

const walletStoreStub = reactive({
  address: 'active-account',
  soraNetwork: 'main',
  currencySymbol: '$',
  exchangeRate: 1,
  currency: null,
});

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => walletStoreStub,
}));

const swapInternals: Record<string, any> = {};

vi.mock('@/composables/useSwapAmounts', () => ({
  useSwapAmounts: () => swapInternals,
}));

const resetSwapState = () => {
  const tokenFrom = ref<AccountAsset | null>(null);
  const tokenTo = ref<AccountAsset | null>(null);
  const fromValue = ref('');
  const toValue = ref('');

  swapInternals.tokenFrom = tokenFrom;
  swapInternals.tokenTo = tokenTo;
  swapInternals.fromValue = fromValue;
  swapInternals.toValue = toValue;
  swapInternals.areTokensSelected = computed(() => Boolean(tokenFrom.value && tokenTo.value));
  swapInternals.setTokenFromAddress = vi.fn((address: string) => {
    tokenFrom.value = address ? ({ address, symbol: address.toUpperCase(), decimals: 18 } as AccountAsset) : null;
  });
  swapInternals.setTokenToAddress = vi.fn((address: string) => {
    tokenTo.value = address ? ({ address, symbol: address.toUpperCase(), decimals: 18 } as AccountAsset) : null;
  });
  swapInternals.setFromValue = vi.fn((value: string) => {
    fromValue.value = value;
  });
  swapInternals.setToValue = vi.fn((value: string) => {
    toValue.value = value;
  });
};

const internalConnect: Record<string, any> = {};

vi.mock('@/composables/useInternalConnect', () => ({
  useInternalConnect: () => internalConnect,
}));

const resetInternalConnect = () => {
  internalConnect.isLoggedIn = ref(false);
  internalConnect.connectSoraWallet = vi.fn();
};

const confirmDialog: Record<string, any> = {};

vi.mock('@/composables/useConfirmDialog', () => ({
  useConfirmDialog: () => ({
    confirmDialogVisible: confirmDialog.confirmDialogVisible,
    confirmOrExecute: confirmDialog.confirmOrExecute,
    closeConfirmDialog: confirmDialog.closeConfirmDialog,
  }),
}));

vi.mock('@tests/stubs/walletRuntime', async () => {
  const { createWalletMock } = await import('@tests/stubs/createWalletMock');
  return createWalletMock();
});

const swapMath = new SwapModule({} as never);
vi.mock('@/lib/soraneo-wallet/src/api', () => ({
  api: {
    orderBook: {
      placeLimitOrder: walletApiMocks.placeLimitOrder,
      isOrderPlaceable: walletApiMocks.isOrderPlaceable,
    },
    swap: {
      execute: walletApiMocks.execute,
      getMinMaxValue: swapMath.getMinMaxValue.bind(swapMath),
      getSwapQuoteObservable: walletApiMocks.getSwapQuoteObservable,
    },
  },
}));

const resetConfirmDialog = () => {
  confirmDialog.state = { handler: undefined as undefined | (() => Promise<void> | void) };
  confirmDialog.confirmDialogVisible = ref(false);
  confirmDialog.confirmOrExecute = vi.fn((handler: () => Promise<void> | void) => {
    confirmDialog.state.handler = handler;
    confirmDialog.confirmDialogVisible.value = true;
  });
  confirmDialog.closeConfirmDialog = vi.fn(() => {
    confirmDialog.confirmDialogVisible.value = false;
  });
};

vi.mock('@/composables/useFormattedAmount', () => ({
  useFormattedAmount: () => ({
    getFPNumber: (value: string) => new FPNumber(value || '0'),
    getFPNumberFromCodec: (value: string) => new FPNumber(value || '0'),
    formatCodecNumber: (value: string) => value,
    formatStringValue: (value: string, decimals?: number) => new FPNumber(value, decimals).toLocaleString(),
    getStringFromCodec: (value: string) => FPNumber.fromCodecValue(value).toString(),
  }),
}));

const transaction: Record<string, any> = {};

vi.mock('@/composables/useTransaction', () => ({
  useTransaction: () => transaction,
}));

const resetTransaction = () => {
  transaction.withNotifications = vi.fn(async (handler: () => Promise<void> | void) => {
    await handler();
  });
};

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string, args: { amount: string; amount2: string }) =>
      key === 'orderBook.tradingPair.total' ? `${args.amount} @ ${args.amount2}` : key,
  }),
}));

vi.mock('@/components/shared/Input/TokenInput.vue', () => ({
  default: {
    name: 'TokenInputStub',
    template: '<div class="token-input-stub" />',
  },
}));

vi.mock('@/components/shared/PairTokenLogo.vue', () => ({
  default: {
    name: 'PairTokenLogoStub',
    template: '<div class="pair-token-logo-stub" />',
  },
}));

vi.mock('@/features/misc/components/order-book/Popovers/PairListPopover.vue', () => ({
  default: {
    name: 'PairListPopoverStub',
    emits: ['close'],
    template: '<div class="pair-list-popover-stub" />',
  },
}));

vi.mock('@/features/misc/components/order-book/Dialogs/PlaceOrder.vue', () => ({
  default: {
    name: 'PlaceOrderDialogStub',
    props: ['visible'],
    emits: ['update:visible', 'confirm'],
    template: '<div class="place-order-dialog-stub" />',
  },
}));

vi.mock('@/features/misc/components/order-book/TransactionDetails.vue', () => ({
  default: {
    name: 'PlaceTransactionDetailsStub',
    template: '<div class="place-transaction-details-stub" />',
  },
}));

vi.mock('@/components/shared/PriceChange.vue', () => ({
  default: {
    name: 'PriceChangeStub',
    template: '<div class="price-change-stub" />',
  },
}));

vi.mock('@/features/misc/components/order-book/common/ErrorButton.vue', () => ({
  default: {
    name: 'OrderBookErrorButtonStub',
    template: '<div class="error-button-stub" />',
  },
}));

vi.mock('@/composables/useOrderBook', () => ({
  useOrderBook: () => ({
    baseAsset: computed(() => storeRef.value?.getters?.orderBook?.baseAsset ?? null),
    quoteAsset: computed(() => storeRef.value?.getters?.orderBook?.quoteAsset ?? null),
    asks: computed(() => storeRef.value?.state?.orderBook?.asks ?? []),
    bids: computed(() => storeRef.value?.state?.orderBook?.bids ?? []),
    dexId: computed(() => storeRef.value?.state?.orderBook?.dexId ?? 0),
    baseValue: computed({
      get: () => storeRef.value?.state?.orderBook?.baseValue ?? '',
      set: (value: string) => {
        storeRef.value?.commit?.orderBook?.setBaseValue?.(value);
      },
    }),
    quoteValue: computed({
      get: () => storeRef.value?.state?.orderBook?.quoteValue ?? '',
      set: (value: string) => {
        storeRef.value?.commit?.orderBook?.setQuoteValue?.(value);
      },
    }),
    limitOrderType: computed({
      get: () => storeRef.value?.state?.orderBook?.limitOrderType ?? LimitOrderType.limit,
      set: (value: LimitOrderType) => {
        storeRef.value?.commit?.orderBook?.setLimitOrderType?.(value);
      },
    }),
    side: computed({
      get: () => storeRef.value?.state?.orderBook?.side ?? PriceVariant.Buy,
      set: (value: PriceVariant) => {
        storeRef.value?.commit?.orderBook?.setSide?.(value);
      },
    }),
    amountSliderValue: computed({
      get: () => storeRef.value?.state?.orderBook?.amountSliderValue ?? 0,
      set: (value: number) => {
        storeRef.value?.commit?.orderBook?.setAmountSliderValue?.(value);
      },
    }),
    baseAssetAddress: computed(() => storeRef.value?.state?.orderBook?.baseAssetAddress ?? null),
    currentOrderBook: computed(() => storeRef.value?.getters?.orderBook?.currentOrderBook ?? null),
    bookPrecision: computed(() => orderBookPrecision(storeRef.value?.getters?.orderBook?.currentOrderBook?.tickSize)),
    amountPrecision: computed(() =>
      orderBookPrecision(storeRef.value?.getters?.orderBook?.currentOrderBook?.stepLotSize)
    ),
    orderBookStats: computed(() => storeRef.value?.getters?.orderBook?.orderBookStats ?? null),
  }),
}));

vi.mock('@/composables/useOrderBookManagement', () => ({
  useOrderBookManagement: () => ({
    updateBalanceSubscription: async (reset = false) => {
      await storeRef.value?.dispatch?.orderBook?.updateBalanceSubscription?.(reset);
    },
    updateOrderBooksStats: async () => {
      await storeRef.value?.dispatch?.orderBook?.updateOrderBooksStats?.();
    },
  }),
}));

vi.mock('@/composables/useOrderBookUserOrders', () => ({
  useOrderBookUserOrders: () => ({
    userLimitOrders: computed(() => storeRef.value?.state?.orderBook?.userLimitOrders ?? []),
  }),
}));

const utils: Record<string, any> = {};

vi.mock('@/utils', () => utils);

const resetUtils = () => {
  utils.asZeroValue = vi.fn((value: string) => value === '' || value === '0');
  utils.delay = vi.fn(async () => undefined);
  utils.getAssetBalance = vi.fn(() => '100');
  utils.getMaxValue = vi.fn(() => '100');
  utils.hasInsufficientBalance = vi.fn(() => false);
  utils.hasInsufficientXorForFee = vi.fn(() => false);
  utils.isMaxButtonAvailable = vi.fn(() => true);
};

vi.mock('@/utils/orderBook', () => ({
  MAX_ORDERS_PER_SIDE: 3,
  MAX_ORDERS_PER_USER: 3,
}));

const SButtonStub = defineComponent({
  name: 'SButtonStub',
  props: {
    disabled: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['click'],
  setup(props, { slots, emit }) {
    return () =>
      h(
        'button',
        {
          class: ['s-button-stub', props.disabled ? 'is-disabled' : ''],
          disabled: props.disabled,
          onClick: () => {
            if (!props.disabled) {
              emit('click');
            }
          },
        },
        slots.default?.()
      );
  },
});

const STabsStub = defineComponent({
  name: 'STabsStub',
  props: {
    modelValue: {
      type: String,
      default: '',
    },
  },
  emits: ['update:modelValue', 'input', 'click'],
  setup(_props, { slots }) {
    return () => h('div', { class: 's-tabs-stub' }, slots.default?.());
  },
});

const STabStub = defineComponent({
  name: 'STabStub',
  setup(_, { slots }) {
    return () => h('div', { class: 's-tab-stub' }, [slots.label?.(), slots.default?.()]);
  },
});

const STooltipStub = defineComponent({
  name: 'STooltipStub',
  setup(_, { slots }) {
    return () => h('span', { class: 's-tooltip-stub' }, slots.default?.());
  },
});

const SIconStub = defineComponent({
  name: 'SIconStub',
  setup() {
    return () => h('span', { class: 's-icon-stub' });
  },
});

const SPopoverPanelStub = defineComponent({
  name: 'SPopoverPanelStub',
  setup(_, { slots }) {
    return () => h('div', { class: 'el-popover-stub' }, [slots.reference?.(), slots.default?.()]);
  },
});

const globalStubs = {
  's-button': SButtonStub,
  's-tabs': STabsStub,
  's-tab': STabStub,
  's-tooltip': STooltipStub,
  's-icon': SIconStub,
  's-popover-panel': SPopoverPanelStub,
};

type StoreOverrides = {
  orderBook?: Partial<{
    asks: OrderBookPriceVolume[];
    bids: OrderBookPriceVolume[];
    baseAssetAddress: string;
    amountSliderValue: number;
    userLimitOrders: LimitOrder[];
    dexId: number;
    limitOrderType: LimitOrderType;
    baseValue: string;
    quoteValue: string;
    side: PriceVariant;
  }>;
  currentOrderBook?: Partial<OrderBook>;
  orderBookStats?: Partial<OrderBookStats>;
  networkFee?: string;
  slippageTolerance?: string;
  prevRoute?: string | null;
  baseAsset?: AccountAsset;
  quoteAsset?: AccountAsset;
  xorAsset?: AccountAsset;
};

const withDecimals = (value: FPNumber, decimals: number) => {
  (value as unknown as { decimals: number }).decimals = decimals;
  return value;
};

const createStoreMock = (overrides: StoreOverrides = {}) => {
  const defaultAsk = [FPNumber.fromNatural(2), FPNumber.fromNatural(1)] as unknown as OrderBookPriceVolume;
  const defaultBid = [FPNumber.fromNatural(1), FPNumber.fromNatural(1)] as unknown as OrderBookPriceVolume;

  const orderBookState = reactive({
    asks: overrides.orderBook?.asks ?? [defaultAsk],
    bids: overrides.orderBook?.bids ?? [defaultBid],
    baseAssetAddress: overrides.orderBook?.baseAssetAddress ?? 'base',
    amountSliderValue: overrides.orderBook?.amountSliderValue ?? 0,
    userLimitOrders: overrides.orderBook?.userLimitOrders ?? [],
    dexId: overrides.orderBook?.dexId ?? 0,
    limitOrderType: overrides.orderBook?.limitOrderType ?? LimitOrderType.limit,
    baseValue: overrides.orderBook?.baseValue ?? '',
    quoteValue: overrides.orderBook?.quoteValue ?? '',
    side: overrides.orderBook?.side ?? PriceVariant.Buy,
  });

  const baseAsset = overrides.baseAsset ?? ({ address: 'base', symbol: 'BASE', decimals: 18 } as AccountAsset);
  const quoteAsset = overrides.quoteAsset ?? ({ address: 'quote', symbol: 'QUOTE', decimals: 18 } as AccountAsset);

  const maxLotSize = overrides.currentOrderBook?.maxLotSize ?? FPNumber.fromNatural(100);
  const minLotSize = overrides.currentOrderBook?.minLotSize ?? FPNumber.fromNatural(1);
  const stepLotSize = overrides.currentOrderBook?.stepLotSize ?? withDecimals(FPNumber.fromNatural(1), 2);
  const tickSize = overrides.currentOrderBook?.tickSize ?? withDecimals(FPNumber.fromNatural(1), 2);
  const currentOrderBook = reactive({
    status: overrides.currentOrderBook?.status ?? OrderBookStatus.Trade,
    maxLotSize,
    minLotSize,
    stepLotSize,
    tickSize,
  }) as unknown as OrderBook;

  const orderBookStats =
    overrides.orderBookStats ??
    ({
      price: FPNumber.fromNatural(10),
      priceChange: FPNumber.fromNatural(1),
      volume: FPNumber.fromNatural(100),
    } as OrderBookStats);

  const store = {
    state: {
      router: { prev: overrides.prevRoute ?? null },
      wallet: {
        settings: {
          networkFees: {
            [Operation.OrderBookPlaceLimitOrder]: overrides.networkFee ?? '1',
          } as Record<string, string>,
        },
      },
      settings: {
        slippageTolerance: overrides.slippageTolerance ?? '0.01',
      },
      orderBook: orderBookState,
    },
    getters: {
      assets: {
        xor: overrides.xorAsset ?? ({ address: 'xor', symbol: 'XOR', decimals: 18 } as AccountAsset),
      },
      orderBook: {
        baseAsset,
        quoteAsset,
        currentOrderBook,
        orderBookStats,
      },
    },
    commit: {
      orderBook: {
        setAmountSliderValue: vi.fn((value: number) => {
          orderBookState.amountSliderValue = value;
        }),
        setLimitOrderType: vi.fn((value: LimitOrderType) => {
          orderBookState.limitOrderType = value;
        }),
        setBaseValue: vi.fn((value: string) => {
          orderBookState.baseValue = value;
        }),
        setQuoteValue: vi.fn((value: string) => {
          orderBookState.quoteValue = value;
        }),
        setSide: vi.fn((value: PriceVariant) => {
          orderBookState.side = value;
        }),
      },
    },
    dispatch: {
      orderBook: {
        updateBalanceSubscription: vi.fn(),
        updateOrderBooksStats: vi.fn(),
      },
    },
  };

  return { store, orderBookState };
};

let buySellModulePromise: Promise<typeof import('@/features/misc/components/order-book/BuySell.vue')> | null = null;
const mountedWrappers: Array<ReturnType<typeof mount>> = [];

const loadBuySellModule = async () => {
  if (!buySellModulePromise) {
    buySellModulePromise = import('@/features/misc/components/order-book/BuySell.vue');
  }
  return buySellModulePromise;
};

const mountComponent = async (overrides: StoreOverrides = {}) => {
  const { store, orderBookState } = createStoreMock(overrides);
  storeRef.value = store;
  const module = await loadBuySellModule();
  const wrapper = mount(module.default, {
    global: {
      stubs: globalStubs,
    },
  });
  mountedWrappers.push(wrapper);
  await flushPromises();
  return { wrapper, walletMocks: walletApiMocks, orderBookState };
};

beforeEach(() => {
  setActivePinia(createPinia());
  resetSwapState();
  resetInternalConnect();
  resetConfirmDialog();
  resetTransaction();
  resetUtils();
  settingsStoreStub.nodeIsConnected = true;
  walletStoreStub.address = 'active-account';
  walletStoreStub.soraNetwork = 'main';
  settingsStoreStub.networkFees = {
    [Operation.OrderBookPlaceLimitOrder]: '11',
    [Operation.Swap]: '22',
  };
  walletApiMocks.placeLimitOrder.mockReset().mockResolvedValue(undefined);
  walletApiMocks.isOrderPlaceable.mockReset().mockResolvedValue(true);
  walletApiMocks.execute.mockReset().mockResolvedValue(undefined);
  walletApiMocks.getSwapQuoteObservable.mockReset().mockReturnValue(null);
  swapStore.setLiquiditySource.mockClear();
  swapStore.selectDexId.mockClear();
});

afterEach(() => {
  mountedWrappers.splice(0).forEach((wrapper) => wrapper.unmount());
  storeRef.value = null;
});

/** An order-book stream quotes the total in quote-asset codec units. */
const quote = (value: string): SwapQuoteData => ({
  quote: () => ({ dexId: 0, result: { amount: new FPNumber(value).toCodecString(), fee: '0', rewards: [] } }),
  isAvailable: true,
  liquiditySources: [],
});

describe('BuySell.vue', () => {
  it('invalidates a same-pair quote across network, connection and trading status changes', async () => {
    internalConnect.isLoggedIn.value = true;
    const first = new Subject<SwapQuoteData>();
    const second = new Subject<SwapQuoteData>();
    const third = new Subject<SwapQuoteData>();
    walletApiMocks.getSwapQuoteObservable
      .mockReturnValueOnce(first)
      .mockReturnValueOnce(second)
      .mockReturnValueOnce(third);
    const { wrapper } = await mountComponent({ orderBook: { limitOrderType: LimitOrderType.market, baseValue: '2' } });
    first.next(quote('4'));
    await flushPromises();
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined();
    walletStoreStub.soraNetwork = 'test';
    await flushPromises();
    expect(first.observed).toBe(false);
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
    second.next({ ...quote('4'), isAvailable: false });
    await flushPromises();
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
    second.next(quote('5'));
    await flushPromises();
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined();
    settingsStoreStub.nodeIsConnected = false;
    await flushPromises();
    expect(second.observed).toBe(false);
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
    settingsStoreStub.nodeIsConnected = true;
    await flushPromises();
    third.next(quote('6'));
    await flushPromises();
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined();
    storeRef.value.getters.orderBook.currentOrderBook.status = OrderBookStatus.PlaceAndCancel;
    await flushPromises();
    expect(third.observed).toBe(false);
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
  });

  it('shows the market buy total and checks the exact slippage cap even across multiple price levels', async () => {
    internalConnect.isLoggedIn.value = true;
    const stream = new Subject<SwapQuoteData>();
    walletApiMocks.getSwapQuoteObservable.mockReturnValue(stream);
    const cap = '4.000400000000000001';
    utils.hasInsufficientBalance.mockImplementation((_asset: AccountAsset, value: string) =>
      new FPNumber(value).gt(new FPNumber('4.0004'))
    );
    const { wrapper } = await mountComponent({ orderBook: { limitOrderType: LimitOrderType.market } });
    wrapper.findAllComponents({ name: 'TokenInputStub' })[1].vm.$emit('update:model-value', '3');
    await flushPromises();
    stream.next(quote('4.000000000000000001'));
    await flushPromises();
    expect(wrapper.get('.order-book-total .total-line:last-child').text()).toContain('4.000000000000000001');
    expect(utils.hasInsufficientBalance).toHaveBeenLastCalledWith(
      expect.objectContaining({ address: 'quote' }),
      cap,
      '22'
    );
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
    stream.next(quote('4'));
    await flushPromises();
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined();
    await wrapper.get('button').trigger('click');
    await confirmDialog.state.handler();
    expect(walletApiMocks.execute).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      '4',
      '3',
      '0.01',
      true,
      expect.anything(),
      0
    );
  });

  it('keeps the actual market sell proceeds and withdraws them on a failed quote stream', async () => {
    internalConnect.isLoggedIn.value = true;
    const stream = new Subject<SwapQuoteData>();
    walletApiMocks.getSwapQuoteObservable.mockReturnValue(stream);
    const { wrapper } = await mountComponent({
      orderBook: { limitOrderType: LimitOrderType.market, side: PriceVariant.Sell },
    });
    wrapper.findAllComponents({ name: 'TokenInputStub' })[1].vm.$emit('update:model-value', '3');
    await flushPromises();
    stream.next(quote('4.5'));
    await flushPromises();
    expect(wrapper.get('.order-book-total .total-line:last-child').text()).toContain('4.5');
    expect(utils.hasInsufficientBalance).toHaveBeenLastCalledWith(
      expect.objectContaining({ address: 'base' }),
      '3',
      '22'
    );
    stream.error(new Error('Disconnected'));
    await flushPromises();
    expect(swapInternals.fromValue.value).toBe('');
    expect(swapInternals.toValue.value).toBe('');
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
  });

  it('withdraws the previous market order until a quote for the edited amount arrives', async () => {
    internalConnect.isLoggedIn.value = true;
    swapInternals.setTokenFromAddress('quote');
    swapInternals.setTokenToAddress('base');
    const first = new Subject<SwapQuoteData>();
    const second = new Subject<SwapQuoteData>();
    walletApiMocks.getSwapQuoteObservable.mockReturnValueOnce(first).mockReturnValueOnce(second);
    const { wrapper, orderBookState } = await mountComponent({ orderBook: { limitOrderType: LimitOrderType.market } });
    const amount = wrapper.findAllComponents({ name: 'TokenInputStub' })[1];
    amount.vm.$emit('update:model-value', '2');
    await flushPromises();
    first.next(quote('4'));
    await flushPromises();
    expect(orderBookState.quoteValue).toBe('2');
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined();

    amount.vm.$emit('update:model-value', '3');
    await flushPromises();
    expect(first.observed).toBe(false);
    expect(orderBookState.quoteValue).toBe('');
    expect(swapInternals.fromValue.value).toBe('');
    expect(swapInternals.toValue.value).toBe('');
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();

    second.next(quote('9'));
    await flushPromises();
    await wrapper.get('button').trigger('click');
    walletApiMocks.execute.mockImplementationOnce(async () => {
      second.next(quote('10'));
    });
    await confirmDialog.state.handler?.();
    expect(walletApiMocks.execute).toHaveBeenCalledWith(
      expect.objectContaining({ address: 'quote' }),
      expect.objectContaining({ address: 'base' }),
      '9',
      '3',
      '0.01',
      true,
      expect.anything(),
      0
    );
    expect(second.observed).toBe(false);
  });

  it('discards a late full-price-level response after the price changes', async () => {
    internalConnect.isLoggedIn.value = true;
    const { wrapper } = await mountComponent({ orderBook: { baseValue: '1' } });
    let resolveOld!: (available: boolean) => void;
    walletApiMocks.isOrderPlaceable.mockReturnValueOnce(new Promise((resolve) => (resolveOld = resolve)));
    const price = wrapper.findAllComponents({ name: 'TokenInputStub' })[0];
    price.vm.$emit('update:model-value', '1');
    price.vm.$emit('update:model-value', '2');
    await flushPromises();
    resolveOld(false);
    await flushPromises();
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined();
    expect(wrapper.text()).not.toContain('orderBook.error.singlePriceLimit.reason');
  });

  it('does not sign an edited price during wallet preparation', async () => {
    internalConnect.isLoggedIn.value = true;
    const { wrapper, orderBookState } = await mountComponent({ orderBook: { baseValue: '1', quoteValue: '2' } });
    transaction.withNotifications.mockImplementationOnce(async (handler: () => Promise<void>) => {
      orderBookState.quoteValue = '7';
      await handler();
    });
    await wrapper.get('button').trigger('click');
    await expect(confirmDialog.state.handler()).rejects.toMatchObject({ key: 'ux.swap.status.reviewChanged' });
    expect(walletApiMocks.placeLimitOrder).not.toHaveBeenCalled();
    expect(orderBookState.quoteValue).toBe('7');
  });

  it('submits once when confirmation repeats during a pending price check', async () => {
    internalConnect.isLoggedIn.value = true;
    const { wrapper } = await mountComponent({ orderBook: { baseValue: '1', quoteValue: '2' } });
    await wrapper.get('button').trigger('click');
    await Promise.all([confirmDialog.state.handler(), confirmDialog.state.handler()]);
    expect(walletApiMocks.placeLimitOrder).toHaveBeenCalledTimes(1);
  });

  it('preserves the price tick independently of the base lot step when placing an order', async () => {
    internalConnect.isLoggedIn.value = true;
    const { wrapper, orderBookState } = await mountComponent({
      currentOrderBook: { tickSize: new FPNumber('0.00000001'), stepLotSize: new FPNumber('0.1') },
    });
    const [price, amount] = wrapper.findAllComponents({ name: 'TokenInputStub' });
    price.vm.$emit('update:model-value', '0.00000001');
    amount.vm.$emit('update:model-value', '2.51');
    await flushPromises();
    expect(orderBookState.quoteValue).toBe('0.00000001');
    expect(orderBookState.baseValue).toBe('2.5');
    await wrapper.get('button').trigger('click');
    await confirmDialog.state.handler?.();
    expect(walletApiMocks.placeLimitOrder).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      '0.00000001',
      '2.5',
      PriceVariant.Buy
    );
  });

  it('displays both the final price tick and the final lot unit in the order summary', async () => {
    const { wrapper } = await mountComponent({
      currentOrderBook: { tickSize: new FPNumber('0.00000001'), stepLotSize: new FPNumber('0.000000001') },
      orderBook: { baseValue: '1.000000001', quoteValue: '1.00000001' },
    });
    expect(wrapper.text()).toContain('1.000000001 @ 1.00000001');
  });

  it('clears a previously valid order amount when the slider goes back to zero', async () => {
    internalConnect.isLoggedIn.value = true;
    const { wrapper, orderBookState } = await mountComponent({ orderBook: { baseValue: '1', quoteValue: '2' } });
    wrapper.findAllComponents({ name: 'TokenInputStub' })[1].vm.$emit('slide', '0');
    await flushPromises();
    expect(orderBookState.baseValue).toBe('');
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
  });

  it.each(['0', '-2'])(
    'blocks a nonpositive limit price of %s even when it is a multiple of the tick',
    async (price) => {
      internalConnect.isLoggedIn.value = true;
      const { wrapper } = await mountComponent({ orderBook: { baseValue: '1', quoteValue: price } });
      expect(wrapper.get('button[disabled]').text()).toBe('orderBook.setPrice');
      expect(confirmDialog.confirmOrExecute).not.toHaveBeenCalled();
    }
  );

  it('selects the swap fee for market orders and the limit-order fee for limit orders', async () => {
    const { wrapper, orderBookState } = await mountComponent({
      orderBook: { limitOrderType: LimitOrderType.market },
    });

    expect((wrapper.vm as any).networkFee).toBe('22');
    expect((wrapper.vm as any).isInsufficientXorForFee).toBe(false);
    expect((wrapper.vm as any).isSliderAvailable).toBe(true);
    expect(utils.hasInsufficientXorForFee).toHaveBeenCalledWith(assetsStoreStub.xor, '22');
    expect(utils.getMaxValue).toHaveBeenCalledWith(expect.anything(), '22');

    orderBookState.limitOrderType = LimitOrderType.limit;
    await flushPromises();

    expect((wrapper.vm as any).networkFee).toBe('11');
    expect((wrapper.vm as any).isInsufficientXorForFee).toBe(false);
    expect(utils.hasInsufficientXorForFee).toHaveBeenCalledWith(assetsStoreStub.xor, '11');
  });

  it('renders pair chooser and action button inside popover reference slots', async () => {
    const { wrapper } = await mountComponent();

    expect(wrapper.find('.order-book-choose-pair').exists()).toBe(true);
    expect(wrapper.find('.s-button-stub').exists()).toBe(true);
  });

  it('renders disabled action prompting to set price when limit order lacks a quote value', async () => {
    internalConnect.isLoggedIn.value = true;
    const { wrapper } = await mountComponent({
      orderBook: {
        baseValue: '0',
        quoteValue: '',
      },
    });

    const disabledButton = wrapper.find('button[disabled]');
    expect(disabledButton.exists()).toBe(true);
    expect(disabledButton.text()).toBe('orderBook.setPrice');
    expect(confirmDialog.confirmOrExecute).not.toHaveBeenCalled();
    expect(walletApiMocks.placeLimitOrder).not.toHaveBeenCalled();
  });

  it('renders a disabled stopped-book button when trading is unavailable', async () => {
    internalConnect.isLoggedIn.value = true;
    const { wrapper } = await mountComponent({
      currentOrderBook: {
        status: OrderBookStatus.Stop,
      },
      orderBook: {
        baseValue: '1',
        quoteValue: '1',
      },
    });

    const disabledButton = wrapper.find('button[disabled]');
    expect(disabledButton.exists()).toBe(true);
    expect(disabledButton.text()).toBe('orderBook.stop');
    expect(confirmDialog.confirmOrExecute).not.toHaveBeenCalled();
  });

  it('executes place limit order when inputs are valid and confirmation is accepted', async () => {
    internalConnect.isLoggedIn.value = true;
    const { wrapper, orderBookState } = await mountComponent();

    storeRef.value.commit.orderBook.setBaseValue('1');
    storeRef.value.commit.orderBook.setQuoteValue('1');
    await flushPromises();

    expect(orderBookState.baseValue).toBe('1');
    expect(orderBookState.quoteValue).toBe('1');

    expect(typeof walletApiMocks.placeLimitOrder).toBe('function');
    expect(typeof walletApiMocks.isOrderPlaceable).toBe('function');

    expect(orderBookState.limitOrderType).toBe(LimitOrderType.limit);

    await (wrapper.vm as unknown as { handleOrderPlacement: () => Promise<void> }).handleOrderPlacement();

    expect(confirmDialog.confirmOrExecute).toHaveBeenCalledTimes(1);
    expect(typeof confirmDialog.state.handler).toBe('function');

    await confirmDialog.state.handler?.();

    expect(transaction.withNotifications).toHaveBeenCalledTimes(1);
  });

  it('does not start transaction notifications when the single-price limit blocks placement', async () => {
    internalConnect.isLoggedIn.value = true;
    const { wrapper, walletMocks } = await mountComponent();
    const alertMock = vi.fn();
    const appContext = (wrapper.vm as any).$?.appContext;
    appContext.config.globalProperties.$alert = alertMock;
    storeRef.value.commit.orderBook.setBaseValue('1');
    storeRef.value.commit.orderBook.setQuoteValue('1');
    await flushPromises();
    walletMocks.isOrderPlaceable.mockClear().mockResolvedValue(false);

    await (wrapper.vm as unknown as { handleOrderPlacement: () => Promise<void> }).handleOrderPlacement();
    await confirmDialog.state.handler?.();

    expect(walletMocks.isOrderPlaceable).toHaveBeenCalledTimes(1);
    expect(alertMock).toHaveBeenCalledWith('orderBook.error.singlePriceLimit.reading', { title: 'errorText' });
    expect(transaction.withNotifications).not.toHaveBeenCalled();
    expect(walletMocks.placeLimitOrder).not.toHaveBeenCalled();
  });

  it('does not throw on unmount when XOR asset is unavailable', async () => {
    const previousXor = assetsStoreStub.xor;
    assetsStoreStub.xor = null as unknown as AccountAsset;

    const { wrapper } = await mountComponent();

    expect(() => wrapper.unmount()).not.toThrow();

    assetsStoreStub.xor = previousXor;
  });
});
