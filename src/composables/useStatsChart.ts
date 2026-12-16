import { onScopeDispose, ref, shallowRef, watch, type WatchSource } from 'vue';

import { useSettingsStore } from '@/stores/settings';

type ChartRequest<T> = {
  parentLoading: () => boolean;
  sources: WatchSource[];
  resetComparison?: () => void;
  load: (signal: AbortSignal, publish: (points: T[]) => void, requestedAt: number) => Promise<T[]>;
};

/**
 * Bind a chart to its active network, endpoint and controls. A progressive loader can
 * publish partial coverage through the same guard that protects its final result.
 */
export function useStatsChart<T>({ parentLoading, sources, load, resetComparison }: ChartRequest<T>) {
  const settings = useSettingsStore();
  const data = shallowRef<readonly T[]>([]);
  const loading = ref(false);
  const requestedAt = ref(0);
  const isFetchingError = ref(false);
  let controller: AbortController | undefined;

  /** Resolve the configured endpoint each time so a removed source cannot reuse a previous client. */
  const endpoint = () => {
    const type = settings.indexerType;
    return type ? settings.indexers?.[type]?.endpoint : undefined;
  };

  /** Only the active request can clear loading or reveal an error. */
  const updateData = async () => {
    controller?.abort();
    data.value = [];
    resetComparison?.();
    isFetchingError.value = false;
    loading.value = parentLoading();
    if (loading.value || !endpoint()) return;

    controller = new AbortController();
    const { signal } = controller;
    loading.value = true;
    const publish = (points: T[]) => {
      if (signal.aborted) return;
      data.value = Object.freeze(points);
      loading.value = false;
    };

    try {
      requestedAt.value = Date.now();
      publish(await load(signal, publish, requestedAt.value));
    } catch {
      if (signal.aborted) return;
      data.value = [];
      isFetchingError.value = true;
      loading.value = false;
    }
  };

  watch([parentLoading, () => settings.indexerType, endpoint, () => settings.soraNetwork, ...sources], updateData, {
    immediate: true,
  });
  onScopeDispose(() => controller?.abort());
  return { data, requestedAt, loading, isFetchingError, updateData };
}
