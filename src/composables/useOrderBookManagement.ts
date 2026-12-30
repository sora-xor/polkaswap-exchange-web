import { computed } from 'vue';

import { useOrderBookStore } from '@/stores/orderBook';

import type { OrderBook } from '@/lib/substrate/liquidity-proxy';

/** Read the live book list and expose the active Pinia store's bound actions. */
export function useOrderBookManagement() {
  const store = useOrderBookStore();

  return {
    orderBooks: computed(() => (store.orderBooks as Record<string, OrderBook>) ?? {}),
    setCurrentOrderBook: store.setCurrentOrderBook,
    getOrderBooksInfo: store.getOrderBooksInfo,
    subscribeToOrderBookStats: store.subscribeToOrderBookStats,
    unsubscribeFromOrderBookStats: async () => store.unsubscribeFromOrderBookStats(),
    unsubscribeFromBidsAndAsks: async () => store.unsubscribeFromBidsAndAsks(),
    updateBalanceSubscription: store.updateBalanceSubscription,
    updateOrderBooksStats: store.updateOrderBooksStats,
  };
}

export type OrderBookManagementComposable = ReturnType<typeof useOrderBookManagement>;
