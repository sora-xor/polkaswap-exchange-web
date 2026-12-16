import { onScopeDispose, shallowRef, watch, type ComputedRef } from 'vue';

import type { Nullable } from '@/types/common';

/**
 * Bind an Explore table to the current indexer and asset list. Pass `load` to
 * the page's coalesced refresh so a delayed result cannot repopulate a table
 * after its source changed, including when the endpoint was disabled.
 */
export function useExploreMarketData<T extends object>(
  endpoint: ComputedRef<string>,
  whitelistSignature: ComputedRef<string>,
  empty: T,
  read: () => Promise<Nullable<T>>
) {
  const data = shallowRef<Readonly<T>>(empty);
  let revision = 0;
  let disposed = false;

  watch([endpoint, whitelistSignature], () => {
    revision += 1;
    data.value = empty;
  });
  onScopeDispose(() => {
    disposed = true;
  });

  /** Publish only a completed read from the still-selected source. */
  const load = async (): Promise<void> => {
    if (disposed || !endpoint.value.trim()) return;
    const request = revision;
    const result = await read().catch(() => null);
    if (disposed || request !== revision) return;
    data.value = Object.freeze(result ?? empty);
  };

  return { data, load };
}
