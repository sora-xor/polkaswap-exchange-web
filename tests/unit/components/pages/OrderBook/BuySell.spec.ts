import { flushPromises, mount } from '@vue/test-utils';
import { Subject, type Observable } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, reactive, ref } from 'vue';

import { formattedAmountStub, infoLineStub } from '@tests/stubs/walletComponents';
import { LimitOrderType } from '@/consts';
import { PriceVariant, OrderBookStatus, type OrderBook } from '@/lib/substrate/liquidity-proxy';
import { FPNumber, Operation } from '@/lib/substrate/sdk';
import { SwapModule } from '@/lib/substrate/sdk/swap';
import type { SwapQuoteData } from '@/lib/substrate/sdk/swap/types';

/** Keep asset identity and precision while the wallet and transaction provider stay offline. */
function asset(address: string) {
  return { address, symbol: address.toUpperCase(), decimals: 18 };
}

type Token = ReturnType<typeof asset>;
type Submit = () => Promise<void>;

const wallet = reactive({ address: 'active-account', soraNetwork: 'main' });
const settings = reactive({
  nodeIsConnected: true,
  networkFees: { [Operation.OrderBookPlaceLimitOrder]: '11', [Operation.Swap]: '22' },
  slippageTolerance: '0.01',
});
const assets = reactive<{ xor: Token | null }>({ xor: null });
const isLoggedIn = ref(false);
const showAppAlert = vi.fn();
const confirmOrExecute = vi.fn<(submit: Submit) => void>();
const withNotifications = vi.fn((submit: Submit) => submit());
const placeLimitOrder = vi.fn(async () => undefined);
const isOrderPlaceable = vi.fn(async () => true);
const execute = vi.fn<() => Promise<void>>();
const getSwapQuoteObservable = vi.fn<() => Observable<SwapQuoteData> | null>();
const hasInsufficientBalance = vi.fn((_asset: Token, _value: string, _fee: string) => false);
const hasInsufficientXorForFee = vi.fn(() => false);
const getMaxValue = vi.fn(() => '100');

type OrderFields = {
  baseValue: string;
  quoteValue: string;
  limitOrderType: LimitOrderType;
  side: PriceVariant;
};

/** The real order book composables bind these actions to writable computed values. */
function createBook() {
  const book = reactive({
    baseAsset: asset('base') as Token | null,
    quoteAsset: asset('quote') as Token | null,
    baseAssetAddress: 'base',
    dexId: 0,
    asks: [[new FPNumber('2'), FPNumber.ONE]],
    bids: [[FPNumber.ONE, FPNumber.ONE]],
    userLimitOrders: [],
    currentOrderBook: {
      status: OrderBookStatus.Trade,
      maxLotSize: new FPNumber('100'),
      minLotSize: FPNumber.ONE,
      stepLotSize: FPNumber.ONE,
      tickSize: FPNumber.ONE,
    },
    orderBookStats: { price: new FPNumber('10'), priceChange: FPNumber.ONE, volume: new FPNumber('100') },
    baseValue: '',
    quoteValue: '',
    amountSliderValue: 0,
    side: PriceVariant.Buy,
    limitOrderType: LimitOrderType.limit,
    setBaseValue: (value: string) => {
      book.baseValue = value;
    },
    setQuoteValue: (value: string) => {
      book.quoteValue = value;
    },
    setAmountSliderValue: (value: number) => {
      book.amountSliderValue = value;
    },
    setSide: (value: PriceVariant) => {
      book.side = value;
    },
    setLimitOrderType: (value: LimitOrderType) => {
      book.limitOrderType = value;
    },
    updateBalanceSubscription: vi.fn(),
    updateOrderBooksStats: vi.fn(),
  });
  return book;
}

let book: ReturnType<typeof createBook>;
const tokenFrom = ref<Token | null>(null);
const tokenTo = ref<Token | null>(null);
const fromValue = ref('');
const toValue = ref('');

vi.mock('@/stores/orderBook', () => ({ useOrderBookStore: () => book }));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => settings }));
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => wallet }));
vi.mock('@/stores/assets', () => ({ useAssetsStore: () => assets }));
vi.mock('@/stores/swap', () => ({ useSwapStore: () => ({ setLiquiditySource: vi.fn(), selectDexId: vi.fn() }) }));
vi.mock('@/composables/useInternalConnect', () => ({
  useInternalConnect: () => ({ isLoggedIn, connectSoraWallet: vi.fn() }),
}));
vi.mock('@/composables/useNotification', () => ({ useNotification: () => ({ showAppAlert }) }));
vi.mock('@/composables/useConfirmDialog', () => ({
  useConfirmDialog: () => ({ confirmDialogVisible: ref(false), confirmOrExecute }),
}));
vi.mock('@/composables/useTransaction', () => ({ useTransaction: () => ({ withNotifications }) }));
vi.mock('@/composables/useSwapAmounts', () => ({
  useSwapAmounts: () => ({
    tokenFrom,
    tokenTo,
    fromValue,
    toValue,
    areTokensSelected: computed(() => !!tokenFrom.value && !!tokenTo.value),
    setTokenFromAddress: (address: string) => {
      tokenFrom.value = address ? asset(address) : null;
    },
    setTokenToAddress: (address: string) => {
      tokenTo.value = address ? asset(address) : null;
    },
    setFromValue: (value: string) => {
      fromValue.value = value;
    },
    setToValue: (value: string) => {
      toValue.value = value;
    },
  }),
}));
vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string, args: { amount: string; amount2: string }) =>
      key === 'orderBook.tradingPair.total' ? `${args.amount} @ ${args.amount2}` : key,
  }),
}));
vi.mock('@/lib/soraneo-wallet/src/api', () => ({
  api: {
    orderBook: { placeLimitOrder, isOrderPlaceable },
    swap: { execute, getMinMaxValue: SwapModule.prototype.getMinMaxValue, getSwapQuoteObservable },
  },
}));
vi.mock('@/utils', async () => ({
  asZeroValue: (await import('@/utils/asset-formatting')).asZeroValue,
  getAssetBalance: (token: Token | null) => (token ? '100' : '0'),
  getMaxValue,
  hasInsufficientBalance,
  hasInsufficientXorForFee,
  isMaxButtonAvailable: () => true,
}));

const { default: BuySell } = await import('@/features/misc/components/order-book/BuySell.vue');

beforeEach(() => {
  vi.resetAllMocks();
  getSwapQuoteObservable.mockReturnValue(null);
  book = createBook();
  assets.xor = asset('xor');
  wallet.soraNetwork = 'main';
  settings.nodeIsConnected = true;
  isLoggedIn.value = true;
  tokenFrom.value = tokenTo.value = null;
  fromValue.value = toValue.value = '';
});

/** Exercise real pair, quote and amount handling while stubbing child views. */
async function mountComponent(fields: Partial<OrderFields> = {}, market: Partial<OrderBook> = {}) {
  Object.assign(book, fields);
  Object.assign(book.currentOrderBook, market);
  const wrapper = mount(BuySell, {
    global: {
      stubs: {
        TokenInput: {
          name: 'TokenInputStub',
          props: ['modelValue', 'withSlider'],
          emits: ['update:modelValue', 'slide'],
          template: '<div />',
        },
        PairTokenLogo: true,
        PairListPopover: true,
        PlaceConfirm: true,
        PlaceTransactionDetails: true,
        PriceChange: true,
        Error: true,
        FormattedAmount: formattedAmountStub,
        InfoLine: infoLineStub,
        's-tabs': true,
        's-tab': true,
        's-icon': true,
        's-popover-panel': { template: '<div><slot name="reference" /><slot /></div>' },
        's-button': { template: '<button class="s-button-stub"><slot /></button>' },
      },
    },
  });
  await flushPromises();
  return wrapper;
}

/** Invoke the callback captured when the user opened the order review. */
function confirm() {
  expect(confirmOrExecute).toHaveBeenCalledOnce();
  return confirmOrExecute.mock.calls[0][0]();
}

/** Pause confirmation at the price-level check so the form can change before it resolves. */
async function startPendingConfirmation() {
  const wrapper = await mountComponent({ baseValue: '1', quoteValue: '2' });
  await wrapper.get('button').trigger('click');
  const capacity = Promise.withResolvers<boolean>();
  isOrderPlaceable.mockReturnValueOnce(capacity.promise);
  const pending = confirm();
  expect(isOrderPlaceable).toHaveBeenCalledOnce();
  return { wrapper, capacity, pending };
}

/** An order-book stream quotes the total in quote-asset codec units. */
const quote = (value: string): SwapQuoteData => ({
  quote: () => ({ dexId: 0, result: { amount: new FPNumber(value).toCodecString(), fee: '0', rewards: [] } }),
  isAvailable: true,
  liquiditySources: [],
});

describe('BuySell.vue', () => {
  it('invalidates a same-pair quote across network, connection and trading status changes', async () => {
    const first = new Subject<SwapQuoteData>();
    const second = new Subject<SwapQuoteData>();
    const third = new Subject<SwapQuoteData>();
    getSwapQuoteObservable.mockReturnValueOnce(first).mockReturnValueOnce(second).mockReturnValueOnce(third);
    const wrapper = await mountComponent({ limitOrderType: LimitOrderType.market, baseValue: '2' });
    first.next(quote('4'));
    await flushPromises();
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined();
    wallet.soraNetwork = 'test';
    await flushPromises();
    expect(first.observed).toBe(false);
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
    second.next({ ...quote('4'), isAvailable: false });
    await flushPromises();
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
    second.next(quote('5'));
    await flushPromises();
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined();
    settings.nodeIsConnected = false;
    await flushPromises();
    expect(second.observed).toBe(false);
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
    settings.nodeIsConnected = true;
    await flushPromises();
    third.next(quote('6'));
    await flushPromises();
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined();
    book.currentOrderBook.status = OrderBookStatus.PlaceAndCancel;
    await flushPromises();
    expect(third.observed).toBe(false);
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
  });

  it('waits 300ms for a market price and removes the warning when a quote arrives', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const stream = new Subject<SwapQuoteData>();
      getSwapQuoteObservable.mockReturnValue(stream);
      const wrapper = await mountComponent({ limitOrderType: LimitOrderType.market, baseValue: '2' });
      await vi.advanceTimersByTimeAsync(299);
      expect(wrapper.text()).not.toContain('orderBook.error.marketNotAvailable.reason');
      await vi.advanceTimersByTimeAsync(1);
      expect(wrapper.text()).toContain('orderBook.error.marketNotAvailable.reason');
      expect(wrapper.get('button').attributes('disabled')).toBeDefined();
      stream.next(quote('4'));
      await flushPromises();
      expect(wrapper.text()).not.toContain('orderBook.error.marketNotAvailable.reason');
      expect(wrapper.get('button').attributes('disabled')).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the market buy total and checks the exact slippage cap even across multiple price levels', async () => {
    const stream = new Subject<SwapQuoteData>();
    getSwapQuoteObservable.mockReturnValue(stream);
    const cap = '4.000400000000000001';
    hasInsufficientBalance.mockImplementation((_asset, value) => new FPNumber(value).gt(new FPNumber('4.0004')));
    const wrapper = await mountComponent({ limitOrderType: LimitOrderType.market });
    wrapper.findAllComponents({ name: 'TokenInputStub' })[1].vm.$emit('update:modelValue', '3');
    await flushPromises();
    stream.next(quote('4.000000000000000001'));
    await flushPromises();
    expect(wrapper.get('.order-book-total .total-line:last-child').text()).toContain('4.000000000000000001');
    expect(hasInsufficientBalance).toHaveBeenLastCalledWith(expect.objectContaining({ address: 'quote' }), cap, '22');
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
    stream.next(quote('4'));
    await flushPromises();
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined();
    await wrapper.get('button').trigger('click');
    await confirm();
    expect(execute).toHaveBeenCalledWith(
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
    const stream = new Subject<SwapQuoteData>();
    getSwapQuoteObservable.mockReturnValue(stream);
    const wrapper = await mountComponent({ limitOrderType: LimitOrderType.market, side: PriceVariant.Sell });
    wrapper.findAllComponents({ name: 'TokenInputStub' })[1].vm.$emit('update:modelValue', '3');
    await flushPromises();
    stream.next(quote('4.5'));
    await flushPromises();
    expect(wrapper.get('.order-book-total .total-line:last-child').text()).toContain('4.5');
    expect(hasInsufficientBalance).toHaveBeenLastCalledWith(expect.objectContaining({ address: 'base' }), '3', '22');
    stream.error(new Error('Disconnected'));
    await flushPromises();
    expect(fromValue.value).toBe('');
    expect(toValue.value).toBe('');
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
  });

  it('withdraws the previous market order until a quote for the edited amount arrives', async () => {
    tokenFrom.value = asset('quote');
    tokenTo.value = asset('base');
    const first = new Subject<SwapQuoteData>();
    const second = new Subject<SwapQuoteData>();
    getSwapQuoteObservable.mockReturnValueOnce(first).mockReturnValueOnce(second);
    const wrapper = await mountComponent({ limitOrderType: LimitOrderType.market });
    const amount = wrapper.findAllComponents({ name: 'TokenInputStub' })[1];
    amount.vm.$emit('update:modelValue', '2');
    await flushPromises();
    first.next(quote('4'));
    await flushPromises();
    expect(book.quoteValue).toBe('2');
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined();

    amount.vm.$emit('update:modelValue', '3');
    await flushPromises();
    expect(first.observed).toBe(false);
    expect(book.quoteValue).toBe('');
    expect(fromValue.value).toBe('');
    expect(toValue.value).toBe('');
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();

    second.next(quote('9'));
    await flushPromises();
    await wrapper.get('button').trigger('click');
    execute.mockImplementationOnce(async () => {
      second.next(quote('10'));
    });
    await confirm();
    expect(execute).toHaveBeenCalledWith(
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

  it.each(['price', 'network'])('discards a late price limit when only the %s changes', async (field) => {
    const wrapper = await mountComponent({ baseValue: '1' });
    const previous = Promise.withResolvers<boolean>();
    isOrderPlaceable.mockReturnValueOnce(previous.promise);
    const price = wrapper.findAllComponents({ name: 'TokenInputStub' })[0];
    price.vm.$emit('update:modelValue', '2');
    await flushPromises();
    expect(isOrderPlaceable).toHaveBeenCalledOnce();
    expect(isOrderPlaceable).toHaveBeenCalledWith('base', 'quote', PriceVariant.Buy, '2');
    if (field === 'price') price.vm.$emit('update:modelValue', '3');
    else wallet.soraNetwork = 'test';
    await flushPromises();
    expect(isOrderPlaceable).toHaveBeenCalledTimes(2);
    previous.resolve(false);
    await flushPromises();
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined();
    expect(wrapper.text()).not.toContain('orderBook.error.singlePriceLimit.reason');
  });

  it.each(['baseAsset', 'quoteAsset'] as const)(
    'blocks editing and confirmation while %s is unavailable',
    async (field) => {
      const wrapper = await mountComponent({ baseValue: '1', quoteValue: '2' });
      await wrapper.get('button').trigger('click');
      book[field] = null;
      await flushPromises();
      expect(wrapper.get('button').attributes('disabled')).toBeDefined();
      await confirm();
      wrapper.findAllComponents({ name: 'TokenInputStub' })[1].vm.$emit('update:modelValue', '101');
      await flushPromises();
      expect(wrapper.get('button').attributes('disabled')).toBeDefined();
      expect(wrapper.text()).not.toContain('orderBook.error.outOfBounds.reason');
      expect(isOrderPlaceable).not.toHaveBeenCalled();
      expect(withNotifications).not.toHaveBeenCalled();
      expect(placeLimitOrder).not.toHaveBeenCalled();
    }
  );

  it('withdraws review if the node reconnects while checking the price level', async () => {
    const { wrapper, capacity, pending } = await startPendingConfirmation();
    settings.nodeIsConnected = false;
    await flushPromises();
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
    settings.nodeIsConnected = true;
    await flushPromises();
    capacity.resolve(true);
    await pending;
    expect(showAppAlert).toHaveBeenCalledWith('ux.swap.status.reviewChanged', 'errorText');
    expect(placeLimitOrder).not.toHaveBeenCalled();
    expect(withNotifications).not.toHaveBeenCalled();
  });

  it.each([true, false])('ignores a price check that resolves to %s after leaving the order form', async (allowed) => {
    const { wrapper, capacity, pending } = await startPendingConfirmation();
    wrapper.unmount();
    capacity.resolve(allowed);
    await pending;
    expect(showAppAlert).not.toHaveBeenCalled();
    expect(withNotifications).not.toHaveBeenCalled();
    expect(placeLimitOrder).not.toHaveBeenCalled();
  });

  it('does not sign an edited price during wallet preparation', async () => {
    const wrapper = await mountComponent({ baseValue: '1', quoteValue: '2' });
    withNotifications.mockImplementationOnce(async (handler: () => Promise<void>) => {
      book.quoteValue = '7';
      await handler();
    });
    await wrapper.get('button').trigger('click');
    await expect(confirm()).rejects.toMatchObject({ key: 'ux.swap.status.reviewChanged' });
    expect(placeLimitOrder).not.toHaveBeenCalled();
    expect(book.quoteValue).toBe('7');
  });

  it('submits once when confirmation repeats during a pending price check', async () => {
    const { capacity, pending } = await startPendingConfirmation();
    await confirm();
    expect(isOrderPlaceable).toHaveBeenCalledOnce();
    expect(placeLimitOrder).not.toHaveBeenCalled();
    capacity.resolve(true);
    await pending;
    expect(placeLimitOrder).toHaveBeenCalledTimes(1);
  });

  it('preserves the price tick independently of the base lot step when placing an order', async () => {
    const wrapper = await mountComponent(
      {},
      { tickSize: new FPNumber('0.00000001'), stepLotSize: new FPNumber('0.1') }
    );
    const [price, amount] = wrapper.findAllComponents({ name: 'TokenInputStub' });
    price.vm.$emit('update:modelValue', '0.00000001');
    amount.vm.$emit('update:modelValue', '2.51');
    await flushPromises();
    expect(book.quoteValue).toBe('0.00000001');
    expect(book.baseValue).toBe('2.5');
    await wrapper.get('button').trigger('click');
    await confirm();
    expect(placeLimitOrder).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      '0.00000001',
      '2.5',
      PriceVariant.Buy
    );
  });

  it('displays both the final price tick and the final lot unit in the order summary', async () => {
    const wrapper = await mountComponent(
      {
        baseValue: '1.000000001',
        quoteValue: '1.00000001',
      },
      { tickSize: new FPNumber('0.00000001'), stepLotSize: new FPNumber('0.000000001') }
    );
    expect(wrapper.text()).toContain('1.000000001 @ 1.00000001');
  });

  it('clears a previously valid order amount when the slider goes back to zero', async () => {
    const wrapper = await mountComponent({ baseValue: '1', quoteValue: '2' });
    wrapper.findAllComponents({ name: 'TokenInputStub' })[1].vm.$emit('slide', '0');
    await flushPromises();
    expect(book.baseValue).toBe('');
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
  });

  it.each(['0', '-2'])(
    'blocks a nonpositive limit price of %s even when it is a multiple of the tick',
    async (price) => {
      const wrapper = await mountComponent({ baseValue: '1', quoteValue: price });
      expect(wrapper.get('button[disabled]').text()).toBe('orderBook.setPrice');
      expect(confirmOrExecute).not.toHaveBeenCalled();
    }
  );

  it('selects the swap fee for market orders and the limit-order fee for limit orders', async () => {
    const stream = new Subject<SwapQuoteData>();
    getSwapQuoteObservable.mockReturnValue(stream);
    const wrapper = await mountComponent({ limitOrderType: LimitOrderType.market, baseValue: '1' });
    stream.next(quote('2'));
    await flushPromises();
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined();
    expect(wrapper.findAllComponents({ name: 'TokenInputStub' })[1].props('withSlider')).toBe(true);
    expect(hasInsufficientXorForFee).toHaveBeenCalledWith(assets.xor, '22');
    expect(getMaxValue).toHaveBeenCalledWith(expect.anything(), '22');

    book.setLimitOrderType(LimitOrderType.limit);
    book.setQuoteValue('2');
    await flushPromises();
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined();

    expect(getMaxValue).toHaveBeenCalledWith(expect.anything(), '11');
    expect(hasInsufficientXorForFee).toHaveBeenCalledWith(assets.xor, '11');
  });

  it('renders pair chooser and action button inside popover reference slots', async () => {
    isLoggedIn.value = false;
    const wrapper = await mountComponent();

    expect(wrapper.find('.order-book-choose-pair').exists()).toBe(true);
    expect(wrapper.get('.s-button-stub').text()).toBe('connectWalletText');
  });

  it('renders disabled action prompting to set price when limit order lacks a quote value', async () => {
    const wrapper = await mountComponent({
      baseValue: '0',
      quoteValue: '',
    });

    const disabledButton = wrapper.find('button[disabled]');
    expect(disabledButton.exists()).toBe(true);
    expect(disabledButton.text()).toBe('orderBook.setPrice');
    expect(confirmOrExecute).not.toHaveBeenCalled();
    expect(placeLimitOrder).not.toHaveBeenCalled();
  });

  it('renders a disabled stopped-book button when trading is unavailable', async () => {
    const wrapper = await mountComponent(
      {
        baseValue: '1',
        quoteValue: '1',
      },
      { status: OrderBookStatus.Stop }
    );

    const disabledButton = wrapper.find('button[disabled]');
    expect(disabledButton.exists()).toBe(true);
    expect(disabledButton.text()).toBe('orderBook.stop');
    expect(confirmOrExecute).not.toHaveBeenCalled();
  });

  it('executes place limit order when inputs are valid and confirmation is accepted', async () => {
    const wrapper = await mountComponent();

    book.setBaseValue('1');
    book.setQuoteValue('1');
    await flushPromises();

    expect(book.baseValue).toBe('1');
    expect(book.quoteValue).toBe('1');

    expect(book.limitOrderType).toBe(LimitOrderType.limit);

    await wrapper.get('button').trigger('click');

    expect(confirmOrExecute).toHaveBeenCalledTimes(1);

    await confirm();

    expect(withNotifications).toHaveBeenCalledTimes(1);
    expect(placeLimitOrder).toHaveBeenCalledWith(book.baseAsset, book.quoteAsset, '1', '1', PriceVariant.Buy);
  });

  it('does not start transaction notifications when the single-price limit blocks placement', async () => {
    const wrapper = await mountComponent();
    book.setBaseValue('1');
    book.setQuoteValue('1');
    await flushPromises();
    isOrderPlaceable.mockClear().mockResolvedValue(false);

    await wrapper.get('button').trigger('click');
    await confirm();

    expect(isOrderPlaceable).toHaveBeenCalledTimes(1);
    expect(showAppAlert).toHaveBeenCalledWith('orderBook.error.singlePriceLimit.reading', 'errorText');
    expect(withNotifications).not.toHaveBeenCalled();
    expect(placeLimitOrder).not.toHaveBeenCalled();
  });

  it('does not throw on unmount when XOR asset is unavailable', async () => {
    assets.xor = null;

    const wrapper = await mountComponent();

    expect(() => wrapper.unmount()).not.toThrow();
  });
});
