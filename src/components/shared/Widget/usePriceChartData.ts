import debounce from 'lodash/debounce';
import { computed, ref, shallowRef, watch, type Ref } from 'vue';

import { useLoading } from '@/composables/useLoading';
import { SECONDS_IN_TYPE } from '@/consts/snapshots';
import { fetchAssetPriceData } from '@/indexer/queries/asset/price';
import { useSettingsStore } from '@/stores/settings';
import { createCoalescedAsyncTask } from '@/utils/asyncTask';

import { mergeSnapshots } from './priceChart.utils';

import type { RequestMethod, RequestSubscription, SnapshotItem } from '@/types/chart';
import type { SnapshotFilter } from '@/types/filters';

export type PriceChartSource = {
  requestEntityId?: string | null;
  requestMethod?: RequestMethod;
  requestSubscription?: RequestSubscription | null;
};

type History = { nodes: SnapshotItem[]; cursor?: string; done?: boolean };

/** Extend one entity's history by raw observations. Filtered candles never count as cursor offsets. */
async function extendHistory(
  request: RequestMethod,
  id: string,
  { type, count }: SnapshotFilter,
  active: () => boolean,
  previous?: History
): Promise<History> {
  if (previous && (previous.done || previous.nodes.length >= count)) return previous;
  const nodes = previous ? [...previous.nodes] : [];
  let cursor = previous?.cursor;
  const seen = new Set<string>();
  while (active() && nodes.length < count) {
    const first = Math.min(100, count - nodes.length);
    if (cursor) seen.add(cursor);
    const page = await request(id, type, first, cursor);
    if (!page?.edges.length) return { nodes, done: true };
    for (const { node } of page.edges.slice(0, first)) nodes.push(node);
    cursor = page.pageInfo.endCursor;
    if (!page.pageInfo.hasNextPage || !cursor || seen.has(cursor)) return { nodes, done: true };
  }
  return { nodes, cursor };
}

/** Limit each side to its actual observation window. Gaps are never filled with synthetic candles. */
function observations({ nodes }: History, count: number, interval: number) {
  const rows = nodes.filter(({ timestamp }) => Number.isFinite(timestamp));
  const latest = rows.reduce((max, row) => Math.max(max, row.timestamp), -Infinity);
  const start = latest - interval * (count - 1);
  return new Map(rows.filter(({ timestamp }) => timestamp >= start).map((row) => [row.timestamp, row]));
}

/** Follow one asset, pair or order book. History, live reads and their cleanup belong to the same source. */
export function usePriceChartData(
  source: PriceChartSource,
  entities: Readonly<Ref<string[]>>,
  available: Readonly<Ref<boolean>>,
  filter: Readonly<Ref<SnapshotFilter>>
) {
  const settings = useSettingsStore();
  const { withApi } = useLoading();
  const dataset = shallowRef<readonly SnapshotItem[]>([]);
  const loading = ref(false);
  const isFetchingError = ref(false);
  const timeDifference = computed(() => SECONDS_IN_TYPE[filter.value.type] * 1000);
  const lastMissing = ref<number | null>(null);
  const bookQuoteUnavailable = computed(
    () => lastMissing.value !== null && lastMissing.value >= (dataset.value.at(-1)?.timestamp ?? 0)
  );
  const zoomStart = ref(0);
  const zoomEnd = ref(100);
  let refresh: VoidFunction | undefined;

  watch(
    [
      () => entities.value[0],
      () => entities.value[1],
      available,
      () => filter.value.type,
      () => source.requestEntityId,
      () => source.requestMethod,
      () => source.requestSubscription,
      () => settings.soraNetwork,
      () => settings.indexerType,
      () => settings.indexerType && settings.indexers?.[settings.indexerType]?.endpoint,
    ],
    ([first, second, enabled, type, book, method, subscribe], _, onCleanup) => {
      dataset.value = [];
      lastMissing.value = null;
      isFetchingError.value = false;
      loading.value = false;
      zoomStart.value = 0;
      zoomEnd.value = 100;
      if (!enabled || !first) return;

      const ids = second ? [first, second] : [first];
      const request = method ?? fetchAssetPriceData;
      const interval = timeDifference.value;
      let active = true;
      let history: History[] = [];
      let loadedCount = 0;
      let firstLiveBucket = Infinity;
      let unsubscribe: VoidFunction | null | undefined;

      /** Apply the same checks to both history and updates, including missing order-book quotes. */
      function candle(a?: SnapshotItem, b?: SnapshotItem) {
        if (!a || !Number.isFinite(a.timestamp) || (second && a.timestamp !== b?.timestamp)) return;
        const item = mergeSnapshots(a, b);
        const valid = item.price.every((value) => Number.isFinite(value) && (!(book || second) || value > 0));
        if (book && !valid) lastMissing.value = Math.max(lastMissing.value ?? item.timestamp, item.timestamp);
        if (!valid || (item.price[0] === 0 && item.price[1] === 0)) return;
        return item;
      }

      /** Keep history and cursors together until both sides of the request have completed. */
      async function loadHistory(selected: SnapshotFilter) {
        const pages = await Promise.all(
          ids.map((id, i) => extendHistory(request, id, selected, () => active, history[i]))
        );
        if (!active) return;
        const [base, quote] = pages.map((page) => observations(page, selected.count, interval));
        // Widening the range must not overwrite a live replacement for the newest candle.
        const updates = dataset.value.filter((row) => row.timestamp >= firstLiveBucket);
        const earlier: SnapshotItem[] = [];
        for (const [timestamp, row] of base) {
          if (timestamp >= firstLiveBucket) continue;
          const item = candle(row, quote?.get(timestamp));
          if (item) earlier.push(item);
        }
        earlier.sort((a, b) => a.timestamp - b.timestamp);
        dataset.value = [...earlier, ...updates];
        history = pages;
        loadedCount = selected.count;
      }

      const live = createCoalescedAsyncTask(async () => {
        if (!active) return;
        const rows = await Promise.all(ids.map(async (id) => request(id, type, 1, undefined))).catch(() => null);
        if (!active || !rows) return;
        const item = candle(rows[0]?.edges[0]?.node, rows[1]?.edges[0]?.node);
        const latest = dataset.value.at(-1);
        if (
          !item ||
          (latest && latest.timestamp > item.timestamp) ||
          (lastMissing.value !== null && item.timestamp < lastMissing.value)
        )
          return;
        lastMissing.value = null;
        // The latest block time advances inside an existing candle.
        const bucket = Math.floor(item.timestamp / interval) * interval;
        firstLiveBucket = Math.min(firstLiveBucket, bucket);
        const replace = latest && latest.timestamp >= bucket;
        dataset.value = [...(replace ? dataset.value.slice(0, -1) : dataset.value), item];
      });

      /** Widen a loaded history without opening another subscription. */
      async function load() {
        if (!active) return;
        if (filter.value.count > loadedCount) await loadHistory(filter.value);
        if (!active) return;
        loading.value = false;
        isFetchingError.value = false;
        if (unsubscribe !== undefined) return;

        if (subscribe) {
          unsubscribe = (await subscribe(live)) ?? null;
          if (!active) unsubscribe?.();
        } else {
          const timer = setInterval(live, 30_000);
          unsubscribe = () => clearInterval(timer);
        }
      }

      const refreshPrices = createCoalescedAsyncTask(async () => {
        if (!active || (filter.value.count <= loadedCount && !isFetchingError.value)) return;
        loading.value = true;
        try {
          await withApi(load);
        } catch {
          if (!active) return;
          isFetchingError.value = true;
          loading.value = false;
        }
      });

      const delayed = debounce(refreshPrices, 250);
      refresh = delayed;
      delayed();
      onCleanup(() => {
        active = false;
        delayed.cancel();
        refresh = undefined;
        unsubscribe?.();
      });
    },
    { immediate: true }
  );

  return {
    dataset,
    loading,
    isFetchingError,
    bookQuoteUnavailable,
    timeDifference,
    zoomStart,
    zoomEnd,
    updatePrices: () => refresh?.(),
  };
}
