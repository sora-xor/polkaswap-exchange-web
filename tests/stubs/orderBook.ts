/** Import before a widget to exercise the real order-book composables with offline market feeds. */
import { beforeEach, expect, vi } from 'vitest';
import { reactive } from 'vue';

import { LimitOrderType } from '@/consts';
import { PriceVariant, type OrderBookPriceVolume } from '@/lib/substrate/liquidity-proxy';
import { FPNumber } from '@/lib/substrate/sdk';
import type { OrderBookDealData } from '@/types/orderBook';

const telemetry = vi.fn();
export const getFiatAmount = vi.fn(() => '10');
export const settings = reactive({ nodeIsConnected: true, exchangeRate: 2, currencySymbol: '$' });

/** Reset mutable market data for each mount, including the action spies. */
function initialMarket() {
  return {
    $id: 'orderBook',
    orderBookId: 'order-book-1',
    dexId: 0,
    baseAsset: { address: 'addr-1', symbol: 'AAA' },
    quoteAsset: { address: 'addr-2', symbol: 'BBB' },
    currentOrderBook: { tickSize: new FPNumber('0.01'), stepLotSize: new FPNumber('0.001') },
    lastDeal: { price: new FPNumber(10), side: PriceVariant.Buy },
    asks: [] as OrderBookPriceVolume[],
    bids: [] as OrderBookPriceVolume[],
    deals: [] as OrderBookDealData[],
    side: PriceVariant.Buy,
    limitOrderType: LimitOrderType.limit,
    baseValue: '',
    quoteValue: '',
    amountSliderValue: 0,
    subscribeToBidsAndAsks: vi.fn(async () => undefined),
    unsubscribeFromBidsAndAsks: vi.fn(),
    setBaseValue: vi.fn(),
    setQuoteValue: vi.fn(),
    setAmountSliderValue: vi.fn(),
    setLimitOrderType: vi.fn(),
    setSide: vi.fn(),
  };
}

export const book = reactive(initialMarket());

vi.mock('@/stores/orderBook', () => ({ useOrderBookStore: () => book }));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => settings }));
vi.mock('@/composables/usePiniaTelemetry', () => ({ usePiniaTelemetry: telemetry }));
vi.mock('@/composables/useFormattedAmount', () => ({ useFormattedAmount: () => ({ getFiatAmount }) }));

beforeEach(() => {
  telemetry.mockClear();
  getFiatAmount.mockReset();
  Object.assign(book, initialMarket());
  Object.assign(settings, { nodeIsConnected: true, exchangeRate: 2, currencySymbol: '$' });
});

/** Each widget reports the current pair once, with a chart ID fallback only on the chart. */
export function expectWidget(widget: string, orderBookId = 'order-book-1') {
  expect(telemetry).toHaveBeenCalledOnce();
  const [flow, targets, options] = telemetry.mock.calls[0];
  expect(flow).toBe('order-book');
  expect(targets).toEqual([{ store: book, storeId: 'orderBook' }]);
  expect(options.metadata()).toEqual({ widget, orderBookId, baseAsset: 'AAA', quoteAsset: 'BBB' });
}
