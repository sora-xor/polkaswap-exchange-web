import { PriceVariant } from '@/lib/substrate/liquidity-proxy';
import { FPNumber } from '@/lib/substrate/sdk';
import dayjs from 'dayjs/esm';
import { computed, nextTick, ref, watch } from 'vue';

import { LimitOrderType, ZeroStringValue } from '@/consts';
import { useFormattedAmount } from '@/composables/useFormattedAmount';
import {
  createFillPriceHandler,
  formatOrderRows,
  orderBookPrecision,
  runOrderBookSubscription,
  type LimitOrderForm,
  type OrderBookPriceVolumeAggregated,
} from '@/composables/useOrderBook.utils';
import { useOrderBookStore } from '@/stores/orderBook';
import { useSettingsStore } from '@/stores/settings';

import type { OrderBook } from '@/lib/substrate/liquidity-proxy';
import type { AccountAsset } from '@/lib/substrate/sdk/assets/types';
import type { OrderBookState } from '@/stores/orderBook/types';
import type { OrderBookDealData, OrderBookStats } from '@/types/orderBook';
import type { AsyncFnWithoutArgs, Nullable } from '@/types/common';

const ROW_HEIGHT = 24;

type SubscriptionLoaders = {
  withLoading?: (handler: AsyncFnWithoutArgs) => Promise<void>;
  withParentLoading?: (handler: AsyncFnWithoutArgs) => Promise<void>;
};

const passthroughLoader = async (handler: AsyncFnWithoutArgs): Promise<void> => {
  await handler();
};

export function useOrderBook(options: { maxRows?: number } = {}) {
  const maxRows = options.maxRows ?? 11;
  const formattedAmount = useFormattedAmount();
  const orderBookStore = useOrderBookStore();
  const settingsStore = useSettingsStore();

  const dexId = computed(() => orderBookStore.dexId);
  const baseValue = computed({
    get: () => orderBookStore.baseValue ?? '',
    set: (value: string) => {
      orderBookStore.setBaseValue(value);
    },
  });
  const quoteValue = computed({
    get: () => orderBookStore.quoteValue ?? '',
    set: (value: string) => {
      orderBookStore.setQuoteValue(value);
    },
  });
  const amountSliderValue = computed<number>({
    get: () => orderBookStore.amountSliderValue ?? 0,
    set: (value: number) => {
      orderBookStore.setAmountSliderValue(value);
    },
  });

  const limitOrderType = computed<LimitOrderType>({
    get: () => orderBookStore.limitOrderType ?? LimitOrderType.limit,
    set: (value: LimitOrderType) => {
      orderBookStore.setLimitOrderType(value);
    },
  });
  // Pinia's unwrapped type omits FPNumber's private members. Keep the store's readonly rows.
  const asks = computed(() => (orderBookStore.asks as OrderBookState['asks']) ?? []);
  const bids = computed(() => (orderBookStore.bids as OrderBookState['bids']) ?? []);

  const currentOrderBook = computed<Nullable<OrderBook>>(
    () => (orderBookStore.currentOrderBook as Nullable<OrderBook>) ?? null
  );
  const baseAsset = computed<Nullable<AccountAsset>>(
    () => (orderBookStore.baseAsset as Nullable<AccountAsset>) ?? null
  );
  const quoteAsset = computed<Nullable<AccountAsset>>(
    () => (orderBookStore.quoteAsset as Nullable<AccountAsset>) ?? null
  );
  const orderBookLastDeal = computed<Nullable<OrderBookDealData>>(
    () => (orderBookStore.lastDeal as Nullable<OrderBookDealData>) ?? null
  );
  const orderBookId = computed(() => orderBookStore.orderBookId ?? '');
  const orderBookStats = computed<Nullable<OrderBookStats>>(
    () => (orderBookStore.orderBookStats as Nullable<OrderBookStats>) ?? null
  );
  const deals = computed<OrderBookDealData[]>(() => (orderBookStore.deals as OrderBookDealData[]) ?? []);
  const side = computed<PriceVariant>({
    get: () => orderBookStore.side ?? PriceVariant.Buy,
    set: (value: PriceVariant) => {
      orderBookStore.setSide(value);
    },
  });
  const setSideValue = (next: PriceVariant) => {
    orderBookStore.setSide(next);
  };
  const baseAssetAddress = computed(() => orderBookStore.baseAssetAddress ?? null);

  const exchangeRate = computed<number>(() => {
    const value = settingsStore.exchangeRate;
    return typeof value === 'number' && value > 0 ? value : 1;
  });

  const currencySymbol = computed<string>(() => settingsStore.currencySymbol ?? '');

  const nodeIsConnected = computed(() => settingsStore.nodeIsConnected);

  const averagePrice = computed<Nullable<FPNumber>>(() => {
    const firstAsk = asks.value?.[0]?.[0];
    const firstBid = bids.value?.[0]?.[0];
    return firstAsk ?? firstBid ?? null;
  });

  const selectedStep = ref('');

  watch(
    currentOrderBook,
    (next) => {
      selectedStep.value = next?.tickSize?.toString() ?? '';
    },
    { immediate: true, deep: true }
  );

  /** Always include the chain tick and bound the number of steps independently of the price. */
  const steps = computed<string[]>(() => {
    const price = averagePrice.value;
    const tick = new FPNumber(currentOrderBook.value?.tickSize ?? 0);
    if (!price?.isFinity() || !price.isGtZero() || !tick.isFinity() || !tick.isGtZero()) return [];

    const values = [tick.toString()];
    let step = new FPNumber(FPNumber.ONE.value.shiftedBy((tick.value.e ?? 0) + 1));
    if (!step.isZeroMod(tick)) step = tick.mul(FPNumber.TEN);
    while (values.length < 6 && step.lte(price)) {
      values.unshift(step.toString());
      step = step.mul(FPNumber.TEN);
    }
    return values;
  });

  watch(
    steps,
    (options) => {
      if (!options.length) {
        return;
      }

      if (!options.includes(selectedStep.value)) {
        selectedStep.value = options[options.length - 1];
      }
    },
    { immediate: true }
  );

  const bookPrecision = computed(() => orderBookPrecision(currentOrderBook.value?.tickSize));
  const amountPrecision = computed(() => orderBookPrecision(currentOrderBook.value?.stepLotSize));

  const formatOrders = (items: readonly OrderBookPriceVolumeAggregated[]) =>
    formatOrderRows({
      orders: items,
      tickSize: currentOrderBook.value?.tickSize ?? 0,
      stepLotSize: currentOrderBook.value?.stepLotSize ?? 0,
      selectedStep: selectedStep.value,
    });

  const asksFormatted = computed<LimitOrderForm[]>(() => formatOrders(asks.value ?? []));
  const bidsFormatted = computed<LimitOrderForm[]>(() => formatOrders(bids.value ?? []));

  const sellOrders = computed<LimitOrderForm[]>(() => asksFormatted.value.slice(-maxRows));
  const buyOrders = computed<LimitOrderForm[]>(() => bidsFormatted.value.slice(0, maxRows));

  const sellMarginStyle = computed(() => {
    const margin = Math.max(maxRows - asksFormatted.value.length, 0);
    return `height: ${margin * ROW_HEIGHT}px`;
  });

  const barStyle = (filled?: number): string => `width: ${(filled ?? 0).toString()}%`;
  const showAggregationOptions = computed(() => Boolean(asksFormatted.value.length && bidsFormatted.value.length));
  const isMarketOrder = computed(() => limitOrderType.value === LimitOrderType.market);

  const lastDealTrendsUp = computed(() => orderBookLastDeal.value?.side === PriceVariant.Buy);
  const trendIcon = computed(() =>
    lastDealTrendsUp.value ? 'arrows-arrow-bold-top-24' : 'arrows-arrow-bold-bottom-24'
  );
  const lastDealPrice = computed(() => orderBookLastDeal.value?.price ?? FPNumber.ZERO);
  const lastPriceFormatted = computed(() => lastDealPrice.value.toLocaleString(bookPrecision.value));

  const fiatValue = computed(() => {
    if (!quoteAsset.value) return ZeroStringValue;
    const fiatAmount = formattedAmount.getFiatAmount(lastDealPrice.value.toString(), quoteAsset.value) ?? '0';
    const converted = new FPNumber(fiatAmount).mul(exchangeRate.value).toLocaleString();
    return converted ? `${currencySymbol.value}${converted}` : ZeroStringValue;
  });

  const trendClass = computed(() =>
    ['stock-book-delimiter', lastDealTrendsUp.value ? 'stock-book-delimiter--up' : 'stock-book-delimiter--down'].join(
      ' '
    )
  );

  const fillPriceHandler = computed(() =>
    createFillPriceHandler(limitOrderType.value, {
      setSide: (value) => orderBookStore.setSide(value),
      setQuoteValue: (value) => orderBookStore.setQuoteValue(value),
    })
  );

  const fillPrice = (price: string, side: PriceVariant): void => {
    fillPriceHandler.value(price, side);
  };

  const subscribeToOrderBook = async (loaders: SubscriptionLoaders = {}): Promise<void> => {
    if (!orderBookId.value) return;

    const withLoading = loaders.withLoading ?? passthroughLoader;
    const withParentLoading = loaders.withParentLoading ?? passthroughLoader;

    await runOrderBookSubscription({
      withLoading,
      withParentLoading,
      subscribe: async () => {
        await orderBookStore.subscribeToBidsAndAsks();
      },
    });
  };

  const unsubscribeFromOrderBook = async (): Promise<void> => {
    await orderBookStore.unsubscribeFromBidsAndAsks();
  };

  const watchOrderBookSubscription = (loaders: SubscriptionLoaders = {}) => {
    return watch(
      [orderBookId, nodeIsConnected],
      async ([id, connected]) => {
        if (!id || !connected) {
          await unsubscribeFromOrderBook();
          return;
        }

        await subscribeToOrderBook(loaders);
      },
      { immediate: true }
    );
  };

  const isBookPrecisionEqual = (precision: string): boolean => {
    return precision === (currentOrderBook.value?.tickSize?.toString() ?? '');
  };

  const setSelectedStep = (value: string) => {
    selectedStep.value = value;
  };

  const completedOrders = computed(() =>
    deals.value.map((deal) => {
      const timestamp = deal.timestamp ?? Date.now();
      const date = dayjs(timestamp);
      const time = date.format('M/DD HH:mm:ss');
      const amountSymbol = baseAsset.value?.symbol ?? '';
      const priceSymbol = quoteAsset.value?.symbol ?? '';

      const amount = `${deal.amount.toLocaleString(amountPrecision.value)} ${amountSymbol}`;
      const price = `${deal.price.toLocaleString(bookPrecision.value)} ${priceSymbol}`;
      const isBuy = deal.side === PriceVariant.Buy;

      return { time, amount, price, isBuy };
    })
  );

  return {
    baseAsset,
    quoteAsset,
    currentOrderBook,
    asks,
    bids,
    asksFormatted,
    bidsFormatted,
    sellOrders,
    buyOrders,
    sellMarginStyle,
    barStyle,
    showAggregationOptions,
    isMarketOrder,
    steps,
    selectedStep,
    setSelectedStep,
    bookPrecision,
    amountPrecision,
    lastDealTrendsUp,
    trendIcon,
    trendClass,
    lastPriceFormatted,
    fiatValue,
    fillPrice,
    subscribeToOrderBook,
    unsubscribeFromOrderBook,
    watchOrderBookSubscription,
    orderBookId,
    orderBookStats,
    limitOrderType,
    side,
    setSide: setSideValue,
    completedOrders,
    dexId,
    baseValue,
    quoteValue,
    amountSliderValue,
    baseAssetAddress,
    PriceVariant,
  };
}

export type OrderBookComposable = ReturnType<typeof useOrderBook>;
