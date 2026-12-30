import { computed, ref, watch } from 'vue';

import { useFormattedAmount } from '@/composables/useFormattedAmount';
import {
  createFillPriceHandler,
  formatOrderRows,
  orderBookPrecision,
  runOrderBookSubscription,
  type OrderBookPriceVolumeAggregated,
} from '@/composables/useOrderBook.utils';
import { LimitOrderType, ZeroStringValue } from '@/consts';
import { PriceVariant } from '@/lib/substrate/liquidity-proxy';
import { FPNumber } from '@/lib/substrate/sdk';
import { useOrderBookStore } from '@/stores/orderBook';
import { useSettingsStore } from '@/stores/settings';

import type { OrderBookState } from '@/stores/orderBook/types';
import type { AsyncFnWithoutArgs } from '@/types/common';

const ROW_HEIGHT = 24;

/** Frozen SDK snapshots retain FPNumber instances that Vue's deep unwrapping type would widen. */
function useDepthRows(store: ReturnType<typeof useOrderBookStore>) {
  return {
    asks: computed(() => store.asks as OrderBookState['asks']),
    bids: computed(() => store.bids as OrderBookState['bids']),
  };
}

/** Selected market and form fields. Writes still go through the Pinia actions. */
export function useOrderBook() {
  const store = useOrderBookStore();

  return {
    dexId: computed(() => store.dexId),
    baseAssetAddress: computed(() => store.baseAssetAddress),
    baseAsset: computed(() => store.baseAsset),
    quoteAsset: computed(() => store.quoteAsset),
    orderBookId: computed(() => store.orderBookId),
    currentOrderBook: computed(() => store.currentOrderBook),
    orderBookStats: computed(() => store.orderBookStats),
    ...useDepthRows(store),
    bookPrecision: computed(() => orderBookPrecision(store.currentOrderBook?.tickSize)),
    amountPrecision: computed(() => orderBookPrecision(store.currentOrderBook?.stepLotSize)),
    baseValue: computed({ get: () => store.baseValue, set: store.setBaseValue }),
    quoteValue: computed({ get: () => store.quoteValue, set: store.setQuoteValue }),
    amountSliderValue: computed({ get: () => store.amountSliderValue, set: store.setAmountSliderValue }),
    limitOrderType: computed({ get: () => store.limitOrderType, set: store.setLimitOrderType }),
    side: computed({ get: () => store.side, set: store.setSide }),
  };
}

type SubscriptionLoaders = {
  withLoading?: (handler: AsyncFnWithoutArgs) => Promise<void>;
  withParentLoading?: (handler: AsyncFnWithoutArgs) => Promise<void>;
};

const passthroughLoader = (handler: AsyncFnWithoutArgs) => handler();

/** Only the depth widget needs to follow the spread, format depth rows and manage the live feed. */
export function useOrderBookDepth(maxRows = 11) {
  const store = useOrderBookStore();
  const { asks, bids } = useDepthRows(store);
  const settings = useSettingsStore();
  const { getFiatAmount } = useFormattedAmount();
  const selectedStep = ref('');
  const tickSize = computed(() => store.currentOrderBook?.tickSize);

  /** Always include the chain tick and bound the number of steps independently of the price. */
  const steps = computed(() => {
    const price = asks.value[0]?.[0] ?? bids.value[0]?.[0];
    const tick = new FPNumber(tickSize.value ?? 0);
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
    [() => store.orderBookId, tickSize, steps],
    ([id, tick, options], [previousId, previousTick]) => {
      if (id !== previousId || tick !== previousTick || (options.length && !options.includes(selectedStep.value))) {
        selectedStep.value = tick?.toString() ?? '';
      }
    },
    { immediate: true }
  );

  const formatOrders = (orders: readonly OrderBookPriceVolumeAggregated[]) =>
    formatOrderRows({
      orders,
      tickSize: tickSize.value ?? 0,
      stepLotSize: store.currentOrderBook?.stepLotSize ?? 0,
      selectedStep: selectedStep.value,
    });

  const sellOrders = computed(() => formatOrders(asks.value).slice(-maxRows));
  const buyOrders = computed(() => formatOrders(bids.value).slice(0, maxRows));
  const trendsUp = computed(() => store.lastDeal?.side === PriceVariant.Buy);
  const lastPrice = computed(() => store.lastDeal?.price ?? FPNumber.ZERO);
  const lastPriceFormatted = computed(() => lastPrice.value.toLocaleString(orderBookPrecision(tickSize.value)));

  const fiatValue = computed(() => {
    if (!store.quoteAsset) return ZeroStringValue;
    const fiat = getFiatAmount(lastPrice.value.toString(), store.quoteAsset) ?? '0';
    const rate = settings.exchangeRate;
    const converted = new FPNumber(fiat).mul(typeof rate === 'number' && rate > 0 ? rate : 1).toLocaleString();
    return converted ? `${settings.currencySymbol ?? ''}${converted}` : ZeroStringValue;
  });

  const fillPrice = computed(() => createFillPriceHandler(store.limitOrderType, store));

  /** Nest the optional loading states around the store's market-bound subscription. */
  async function subscribeToOrderBook({
    withLoading = passthroughLoader,
    withParentLoading = passthroughLoader,
  }: SubscriptionLoaders = {}) {
    if (!store.orderBookId) return;
    await runOrderBookSubscription({ withLoading, withParentLoading, subscribe: store.subscribeToBidsAndAsks });
  }

  /** Stop listening when the book is cleared or the node disconnects. */
  function watchOrderBookSubscription(loaders?: SubscriptionLoaders) {
    return watch(
      [() => store.orderBookId, () => settings.nodeIsConnected],
      ([id, connected]) => (id && connected ? subscribeToOrderBook(loaders) : store.unsubscribeFromBidsAndAsks()),
      { immediate: true }
    );
  }

  return {
    sellOrders,
    buyOrders,
    sellMarginStyle: computed(() => `height: ${(maxRows - sellOrders.value.length) * ROW_HEIGHT}px`),
    isMarketOrder: computed(() => store.limitOrderType === LimitOrderType.market),
    steps,
    selectedStep,
    trendIcon: computed(() => (trendsUp.value ? 'arrows-arrow-bold-top-24' : 'arrows-arrow-bold-bottom-24')),
    trendClass: computed(() => `stock-book-delimiter stock-book-delimiter--${trendsUp.value ? 'up' : 'down'}`),
    lastPriceFormatted,
    fiatValue,
    fillPrice,
    subscribeToOrderBook,
    unsubscribeFromOrderBook: store.unsubscribeFromBidsAndAsks,
    watchOrderBookSubscription,
  };
}
