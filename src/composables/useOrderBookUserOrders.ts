import { computed } from 'vue';
import { OrderBookStatus } from '@/lib/substrate/liquidity-proxy';

import { useOrderBookStore } from '@/stores/orderBook';
import { useSettingsStore } from '@/stores/settings';

import type { OrderBook } from '@/lib/substrate/liquidity-proxy';
import type { LimitOrder } from '@/lib/substrate/sdk/orderBook/types';
import type { Nullable } from '@/types/common';

/** Read the user's orders and manage their subscriptions in the active order book. */
export function useOrderBookUserOrders() {
  const orderBookStore = useOrderBookStore();
  const settingsStore = useSettingsStore();

  const userLimitOrders = computed<LimitOrder[]>(() => (orderBookStore.userLimitOrders as LimitOrder[]) ?? []);
  const ordersToBeCancelled = computed<LimitOrder[]>(() => (orderBookStore.ordersToBeCancelled as LimitOrder[]) ?? []);
  const currentOrderBook = computed<Nullable<OrderBook>>(
    () => (orderBookStore.currentOrderBook as Nullable<OrderBook>) ?? null
  );

  const nodeIsConnected = computed<boolean>(() => settingsStore.nodeIsConnected);
  const isBookStopped = computed<boolean>(
    () => !currentOrderBook.value || currentOrderBook.value.status === OrderBookStatus.Stop
  );

  return {
    userLimitOrders,
    ordersToBeCancelled,
    currentOrderBook,
    nodeIsConnected,
    isBookStopped,
    subscribeToUserLimitOrders: orderBookStore.subscribeToUserLimitOrders,
    unsubscribeFromUserLimitOrders: async () => orderBookStore.unsubscribeFromUserLimitOrders(),
    subscribeOnLimitOrders: orderBookStore.subscribeOnLimitOrders,
    resetPagedUserLimitOrdersSubscription: orderBookStore.resetPagedUserLimitOrdersSubscription,
    setOrdersToBeCancelled: orderBookStore.setOrdersToBeCancelled,
  };
}

export type OrderBookUserOrdersComposable = ReturnType<typeof useOrderBookUserOrders>;
