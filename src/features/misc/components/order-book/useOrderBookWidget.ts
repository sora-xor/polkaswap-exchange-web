import type { ComputedRef } from 'vue';

import { usePiniaTelemetry } from '@/composables/usePiniaTelemetry';
import { useOrderBookStore } from '@/stores/orderBook';

type Widget = 'book' | 'book-charts' | 'history' | 'market-trades' | 'set-limit-order';

/** Register the mounted widget against its live market. The chart also has an indexer ID during setup. */
export function useOrderBookWidget(widget: Widget, chartId?: ComputedRef<string | null>) {
  const store = useOrderBookStore();
  usePiniaTelemetry('order-book', [{ store, storeId: 'orderBook' }], {
    metadata: () => ({
      widget,
      orderBookId: store.orderBookId || chartId?.value || null,
      baseAsset: store.baseAsset?.symbol ?? null,
      quoteAsset: store.quoteAsset?.symbol ?? null,
    }),
  });
  return store;
}
