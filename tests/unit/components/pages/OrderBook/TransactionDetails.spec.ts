import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, reactive, ref } from 'vue';

import TransactionDetails from '@/features/misc/components/order-book/TransactionDetails.vue';
import { PriceVariant } from '@/lib/substrate/liquidity-proxy';
import { Operation } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { MAX_TIMESTAMP as LIMIT_ORDER_LIFESPAN_MS } from '@/lib/substrate/sdk/orderBook/consts';

const base = { address: 'base', symbol: 'BASE', decimals: 8 };
const quote = { address: 'quote', symbol: 'QUOTE', decimals: 6 };
const initialOrder = {
  side: PriceVariant.Buy,
  baseValue: '2',
  quoteValue: '3',
  baseAsset: base as typeof base | null,
  quoteAsset: quote as typeof quote | undefined,
};
const book = reactive({ ...initialOrder });
const language = ref('en');
const fees = reactive<Partial<Record<Operation, string>>>({});

vi.mock('@/stores/orderBook', () => ({ useOrderBookStore: () => book }));
vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => ({
    networkFees: fees,
    fiatPriceObject: {
      base: '4000000000000000000',
      quote: '3000000000000000000',
      [XOR.address]: '2000000000000000000',
    },
  }),
}));
vi.mock('@/composables/useSwapAmounts', () => ({
  useSwapAmounts: () => ({ fromValue: ref('6.000000000000000001'), toValue: ref('2') }),
}));
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key, language }) }));
vi.mock('@/components/shared/TransactionDetails.vue', () => ({ default: { template: '<div><slot /></div>' } }));
vi.mock('@/lib/soraneo-wallet/src/components/InfoLine.vue', () => ({
  default: {
    props: ['label', 'value', 'assetSymbol', 'fiatValue'],
    template: '<div :label="label" :data-symbol="assetSymbol" :data-fiat="fiatValue">{{ value }}</div>',
  },
}));

describe('OrderBook TransactionDetails', () => {
  const expiryRow = '[label="orderBook.txDetails.expiryDate"]';
  const lockedRow = '[label="assets.balance.locked"]';
  const feeRow = '[label="networkFeeText"]';

  beforeEach(() => {
    Object.assign(book, initialOrder);
    fees[Operation.OrderBookPlaceLimitOrder] = '110000000000000000';
    fees[Operation.Swap] = '220000000000000000';
  });

  afterEach(() => {
    vi.useRealTimers();
    language.value = 'en';
  });

  it('shows the localized 30-day limit expiry across a short month and updates when the language changes', async () => {
    vi.setSystemTime(new Date(2026, 0, 31, 12));
    const wrapper = mount(TransactionDetails, { props: { infoOnly: false } });

    expect(wrapper.get(expiryRow).text()).toBe('March 2, 2026');
    language.value = 'fr';
    await nextTick();
    expect(wrapper.get(expiryRow).text()).toBe('2 mars 2026');
  });

  it('omits expiry for market orders and shows it when switching to a limit order', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 14, 12));
    const wrapper = mount(TransactionDetails, { props: { isMarketType: true } });

    expect(wrapper.find(expiryRow).exists()).toBe(false);
    await wrapper.setProps({ isMarketType: false });
    expect(wrapper.get(expiryRow).text()).toBe('January 13, 2027');
    await wrapper.setProps({ isMarketType: true });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('refreshes an open preview when the projected expiry crosses midnight and stops on unmount', async () => {
    vi.useFakeTimers();
    const midnight = new Date(2026, 2, 15).getTime();
    vi.setSystemTime(midnight - LIMIT_ORDER_LIFESPAN_MS - 1_000);
    const wrapper = mount(TransactionDetails);

    expect(wrapper.get(expiryRow).text()).toBe('March 14, 2026');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(wrapper.get(expiryRow).text()).toBe('March 15, 2026');
    wrapper.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([false, true])('prices the locked token in its own units for market=%s', async (isMarketType) => {
    const wrapper = mount(TransactionDetails, { props: { isMarketType } });
    expect(wrapper.get('.limit-order-type--buy').text()).toBe('orderBook.Buy');
    expect(wrapper.get(lockedRow).text()).toBe('6');
    expect(wrapper.get(lockedRow).attributes()).toMatchObject({ 'data-symbol': 'QUOTE', 'data-fiat': '18' });

    book.side = PriceVariant.Sell;
    book.baseValue = '0.00000001';
    await nextTick();
    expect(wrapper.get('.limit-order-type--sell').text()).toBe('orderBook.Sell');
    expect(wrapper.get(lockedRow).text()).toBe('0.00000001');
    expect(wrapper.get(lockedRow).attributes('data-symbol')).toBe('BASE');
    book.baseValue = '2';
    await nextTick();
    expect(wrapper.get(lockedRow).attributes('data-fiat')).toBe('8');
  });

  it('keeps an 18-decimal market input separate from the limit price calculation', async () => {
    book.quoteAsset = { ...quote, decimals: 18 };
    const wrapper = mount(TransactionDetails, { props: { isMarketType: true, infoOnly: false } });
    expect(wrapper.find('.limit-order-type--buy').exists()).toBe(false);
    expect(wrapper.get(lockedRow).text()).toBe('6.000000000000000001');
    await wrapper.setProps({ isMarketType: false });
    expect(wrapper.get(lockedRow).text()).toBe('6');
  });

  it('withdraws the locked amount until both assets are available again', async () => {
    const wrapper = mount(TransactionDetails);
    book.quoteAsset = undefined;
    await nextTick();
    expect(wrapper.find(lockedRow).exists()).toBe(false);
    book.quoteAsset = quote;
    book.baseAsset = null;
    book.side = PriceVariant.Sell;
    await nextTick();
    expect(wrapper.find(lockedRow).exists()).toBe(false);
    book.baseAsset = base;
    await nextTick();
    expect(wrapper.get(lockedRow).attributes('data-symbol')).toBe('BASE');
  });

  it('formats swap and limit fees in XOR and updates when the quote disappears', async () => {
    const wrapper = mount(TransactionDetails, { props: { isMarketType: true } });
    expect(wrapper.get(feeRow).text()).toBe('0.22');
    expect(wrapper.get(feeRow).attributes()).toMatchObject({ 'data-symbol': 'XOR', 'data-fiat': '0.44' });
    await wrapper.setProps({ isMarketType: false });
    expect(wrapper.get(feeRow).text()).toBe('0.11');
    expect(wrapper.get(feeRow).attributes('data-fiat')).toBe('0.22');
    delete fees[Operation.OrderBookPlaceLimitOrder];
    await nextTick();
    expect(wrapper.get(feeRow).text()).toBe('0');
  });
});
