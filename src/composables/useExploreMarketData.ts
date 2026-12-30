import { computed, onScopeDispose, shallowRef, watch } from 'vue';

import { useLoading } from '@/composables/useLoading';
import { KnownAssets } from '@/lib/substrate/sdk/assets/consts';
import { useAssetsStore } from '@/stores/assets';
import { useSettingsStore } from '@/stores/settings';
import { createCoalescedAsyncTask } from '@/utils/asyncTask';

import type { Asset } from '@/lib/substrate/sdk/assets/types';
import type { Nullable } from '@/types/common';

/**
 * Load an Explore table from its asset query. Clear rows when the source
 * changes and coalesce pending changes into one read of the latest selection.
 */
export function useExploreMarketData<T extends object>(
  read: (assets: Asset[]) => Promise<Nullable<T>>,
  empty: NoInfer<T>,
  parentLoading: () => boolean
) {
  const assets = useAssetsStore();
  const settings = useSettingsStore();
  let disposed = false;
  const { loading, withLoading, withParentLoading } = useLoading({ parentLoading: () => !disposed && parentLoading() });
  const loadingState = computed(() => parentLoading() || loading.value);
  const endpoint = computed(() => {
    const type = settings.indexerType;
    return type ? (settings.indexers?.[type]?.endpoint ?? '') : '';
  });
  const whitelist = computed(() => assets.whitelistAssets ?? []);
  const addresses = computed(() => whitelist.value.map((asset) => asset.address).join(';'));
  const data = shallowRef<Readonly<T>>(empty);
  let revision = 0;

  onScopeDispose(() => {
    disposed = true;
  });

  /** Publish only a completed read from the still-selected source. */
  const load = async (request: number): Promise<void> => {
    if (disposed || request !== revision || !endpoint.value.trim()) return;
    const result = await read(whitelist.value.length ? whitelist.value : [...KnownAssets]).catch(() => null);
    if (disposed || request !== revision) return;
    data.value = Object.freeze(result ?? empty);
  };

  const refresh = createCoalescedAsyncTask(async () => {
    const request = revision;
    await withLoading(() => withParentLoading(() => load(request)));
  });

  watch(
    [endpoint, addresses],
    ([url]) => {
      revision += 1;
      data.value = empty;
      if (url.trim()) void refresh();
    },
    { immediate: true }
  );

  return { data, loadingState };
}
