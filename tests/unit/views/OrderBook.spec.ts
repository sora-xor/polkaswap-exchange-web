import { DAI, KUSD } from '@/lib/substrate/sdk/assets/consts';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PageNames } from '@/consts';
import { BreakpointClass } from '@/consts/layout';
import { reactive, ref } from 'vue';

const usePiniaTelemetryMock = vi.fn();
const pushMock = vi.fn();

const settingsStoreStub = reactive({
  $id: 'settings-store-stub',
  screenBreakpointClass: BreakpointClass.Desktop,
  orderBookEnabled: true,
});
const walletStoreStub = reactive({
  whitelistIdsBySymbol: {} as Record<string, string>,
  assetsDataTable: {} as Record<string, { address: string; symbol?: string }>,
});

const orderBookIdRef = ref('orderbook-aaa-bbb');
const baseAssetRef = ref({ symbol: 'AAA', address: 'addr-1' });
const quoteAssetRef = ref({ symbol: 'BBB', address: 'addr-2' });
const orderBookStoreStub = {
  $id: 'order-book-store-stub',
  orderBooks: {
    foo: { orderBookId: { base: 'addr-1', quote: 'addr-2', dexId: 0 }, status: 2 },
  },
  setCurrentOrderBook: vi.fn(),
  getOrderBooksInfo: vi.fn(async () => undefined),
  subscribeToOrderBookStats: vi.fn(async () => undefined),
  unsubscribeFromOrderBookStats: vi.fn(),
  unsubscribeFromBidsAndAsks: vi.fn(),
};

const firstRouteAddressRef = ref('addr-1');
const secondRouteAddressRef = ref('addr-2');
const routeMock = reactive({
  name: PageNames.OrderBook,
  params: {} as Record<string, string | undefined>,
});
const parseCurrentRouteMock = vi.fn(() => true);
const updateRouteAfterSelectTokensMock = vi.fn();
type TokensChangeHandler = (params: { firstAddress: string; secondAddress: string }) => Promise<void> | void;
let tokensChangeHandler: TokensChangeHandler;

vi.mock('@/composables/usePiniaTelemetry', () => ({
  usePiniaTelemetry: usePiniaTelemetryMock,
}));

vi.mock('@/stores/orderBook', () => ({
  useOrderBookStore: () => orderBookStoreStub,
}));

vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => settingsStoreStub,
}));

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => walletStoreStub,
}));

vi.mock('@/composables/useOrderBook', () => ({
  useOrderBook: () => ({
    orderBookId: orderBookIdRef,
    baseAsset: baseAssetRef,
    quoteAsset: quoteAssetRef,
  }),
}));

vi.mock('@/shared/navigation/useSelectedTokensRoute', () => ({
  useSelectedTokensRoute: (handler: TokensChangeHandler) => {
    tokensChangeHandler = handler;
    return {
      route: routeMock,
      firstRouteAddress: firstRouteAddressRef,
      secondRouteAddress: secondRouteAddressRef,
      parseCurrentRoute: parseCurrentRouteMock,
      updateRouteAfterSelectTokens: updateRouteAfterSelectTokensMock,
    };
  },
}));

vi.mock('vue-router', () => ({ useRouter: () => ({ push: pushMock }) }));
vi.mock('@/composables/useLoading', () => ({
  useLoading: () => ({ withApi: (callback: () => Promise<void>) => callback() }),
}));

const widget = { default: { template: '<div />' } };
vi.mock('@/features/misc/components/order-book/BookWidget.vue', () => widget);
vi.mock('@/features/misc/components/order-book/SetLimitOrderWidget.vue', () => widget);
vi.mock('@/features/misc/components/order-book/HistoryOrderWidget.vue', () => widget);
vi.mock('@/features/misc/components/order-book/BookChartsWidget.vue', () => widget);
vi.mock('@/features/misc/components/order-book/MarketTradesWidget.vue', () => widget);
vi.mock('@/features/misc/components/order-book/Dialogs/CustomisePage.vue', () => widget);

const OrderBookView = (await import('@/features/misc/pages/OrderBookPage.vue')).default;

beforeEach(() => {
  vi.clearAllMocks();
  orderBookStoreStub.setCurrentOrderBook.mockReset();
  orderBookIdRef.value = 'orderbook-aaa-bbb';
  baseAssetRef.value = { symbol: 'AAA', address: 'addr-1' };
  quoteAssetRef.value = { symbol: 'BBB', address: 'addr-2' };
  firstRouteAddressRef.value = 'addr-1';
  secondRouteAddressRef.value = 'addr-2';
  routeMock.name = PageNames.OrderBook;
  routeMock.params = { first: 'AAA', second: 'BBB' };
  walletStoreStub.whitelistIdsBySymbol = { AAA: 'addr-1', BBB: 'addr-2' };
  walletStoreStub.assetsDataTable = {
    'addr-1': { address: 'addr-1', symbol: 'AAA' },
  };
  settingsStoreStub.orderBookEnabled = true;
});

describe('OrderBookView', () => {
  it('registers Pinia telemetry with metadata', async () => {
    const wrapper = mount(OrderBookView);
    await flushPromises();

    expect(usePiniaTelemetryMock).toHaveBeenCalledTimes(1);
    const [flowId, targets, options] = usePiniaTelemetryMock.mock.calls[0];
    expect(flowId).toBe('order-book');
    expect(targets).toEqual([
      { store: settingsStoreStub, storeId: 'settings' },
      { store: orderBookStoreStub, storeId: 'orderBook' },
    ]);
    const metadata = options?.metadata;
    expect(typeof metadata).toBe('function');
    expect(metadata?.()).toEqual({
      orderBookId: 'orderbook-aaa-bbb',
      baseAsset: 'AAA',
      quoteAsset: 'BBB',
    });

    wrapper.unmount();
  });

  it('selects an incoming pair through the store and detaches live subscriptions on exit', async () => {
    const wrapper = mount(OrderBookView);
    await flushPromises();
    expect(orderBookStoreStub.subscribeToOrderBookStats).toHaveBeenCalledOnce();

    orderBookStoreStub.setCurrentOrderBook.mockClear();
    await tokensChangeHandler({ firstAddress: 'addr-1', secondAddress: 'addr-2' });
    expect(orderBookStoreStub.setCurrentOrderBook).toHaveBeenCalledExactlyOnceWith(
      orderBookStoreStub.orderBooks.foo.orderBookId
    );
    wrapper.unmount();
    expect(orderBookStoreStub.unsubscribeFromOrderBookStats).toHaveBeenCalledOnce();
    expect(orderBookStoreStub.unsubscribeFromBidsAndAsks).toHaveBeenCalledOnce();
  });

  it('normalizes trade URL when route params are not provided', async () => {
    firstRouteAddressRef.value = '';
    secondRouteAddressRef.value = '';
    routeMock.params = {};

    const wrapper = mount(OrderBookView);
    await flushPromises();

    expect(updateRouteAfterSelectTokensMock).toHaveBeenCalledWith(
      expect.objectContaining({ address: 'addr-1', symbol: 'AAA' }),
      expect.objectContaining({ address: 'addr-2', symbol: 'BBB' })
    );

    wrapper.unmount();
  });

  it('uses DAI and KUSD for an empty trade route without a previous pair', async () => {
    routeMock.params = {};
    firstRouteAddressRef.value = '';
    secondRouteAddressRef.value = '';
    baseAssetRef.value = { address: '', symbol: '' };
    quoteAssetRef.value = { address: '', symbol: '' };
    orderBookIdRef.value = '';
    const wrapper = mount(OrderBookView);
    await flushPromises();

    expect(updateRouteAfterSelectTokensMock).toHaveBeenCalledExactlyOnceWith(DAI, KUSD);
    wrapper.unmount();
  });

  it('syncs trade URL when explicit route params are present', async () => {
    routeMock.params = { first: 'AAA', second: 'BBB' };
    firstRouteAddressRef.value = 'addr-1';
    secondRouteAddressRef.value = 'addr-2';

    const wrapper = mount(OrderBookView);
    await flushPromises();

    expect(updateRouteAfterSelectTokensMock).toHaveBeenCalledWith(
      expect.objectContaining({ address: 'addr-1', symbol: 'AAA' }),
      expect.objectContaining({ address: 'addr-2', symbol: 'BBB' })
    );

    wrapper.unmount();
  });

  it('does not override explicit trade params while route symbols are unresolved', async () => {
    routeMock.params = { first: 'LLD', second: 'XOR' };
    firstRouteAddressRef.value = '';
    secondRouteAddressRef.value = '';
    walletStoreStub.whitelistIdsBySymbol = {};
    walletStoreStub.assetsDataTable = {};

    const wrapper = mount(OrderBookView);
    await flushPromises();

    expect(updateRouteAfterSelectTokensMock).not.toHaveBeenCalled();

    wrapper.unmount();
  });

  it('falls back when route symbols remain unresolved after lookup tables are ready', async () => {
    routeMock.params = { first: 'FOO', second: 'BAR' };
    firstRouteAddressRef.value = '';
    secondRouteAddressRef.value = '';
    orderBookIdRef.value = '';
    walletStoreStub.whitelistIdsBySymbol = { XOR: 'addr-2' };
    walletStoreStub.assetsDataTable = {
      'addr-2': { address: 'addr-2', symbol: 'XOR' },
    };
    parseCurrentRouteMock.mockReturnValueOnce(false);
    orderBookStoreStub.setCurrentOrderBook.mockImplementationOnce(() => {
      orderBookIdRef.value = 'fallback';
    });

    const wrapper = mount(OrderBookView);
    await flushPromises();

    expect(parseCurrentRouteMock).toHaveBeenCalled();
    expect(orderBookStoreStub.setCurrentOrderBook).toHaveBeenCalled();

    wrapper.unmount();
  });

  it('parses explicit route params even when a previous order-book selection exists', async () => {
    orderBookIdRef.value = 'existing-orderbook';
    routeMock.params = { first: 'LLD', second: 'XOR' };
    firstRouteAddressRef.value = 'addr-1';
    secondRouteAddressRef.value = 'addr-2';

    const wrapper = mount(OrderBookView);
    await flushPromises();

    expect(parseCurrentRouteMock).toHaveBeenCalledTimes(1);

    wrapper.unmount();
  });

  it('redirects to swap when the order-book feature is disabled', async () => {
    settingsStoreStub.orderBookEnabled = false;

    const wrapper = mount(OrderBookView);
    await flushPromises();

    expect(pushMock).toHaveBeenCalledWith({ name: PageNames.Swap });

    wrapper.unmount();
  });
});
