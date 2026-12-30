import { computed, onScopeDispose, ref, watch, type ComputedRef, type Ref } from 'vue';

interface ProgressPolling<T> {
  key: ComputedRef<string>;
  progress: Ref<T>;
  intervalMs: number;
  shouldPoll: () => boolean;
  read: (isCurrent: () => boolean, contextChanged: boolean) => Promise<void>;
}

/**
 * Run one receipt reader for the selected purchase. A new context or manual refresh
 * supersedes outstanding work. Readers also check their own provider before publishing.
 */
export function useGetTsProgressPolling<T>({ key, progress, intervalMs, shouldPoll, read }: ProgressPolling<T>) {
  const refreshing = ref(false);
  let generation = 0;

  /** Clear the busy flag only for the latest read, including synchronous draft handoffs. */
  async function update(contextChanged: boolean) {
    const run = ++generation;
    const captured = key.value;
    const isCurrent = () => run === generation && captured === key.value;
    refreshing.value = shouldPoll();
    try {
      await read(isCurrent, contextChanged);
    } finally {
      if (run === generation) refreshing.value = false;
    }
  }

  watch(key, () => void update(true), { immediate: true, flush: 'sync' });
  const timer = setInterval(() => {
    if (!refreshing.value && shouldPoll()) void update(false);
  }, intervalMs);
  onScopeDispose(() => {
    generation++;
    clearInterval(timer);
  });

  return {
    progress: computed(() => progress.value),
    refreshing: computed(() => refreshing.value),
    refresh: () => update(false),
  };
}
