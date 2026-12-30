import { computed, getCurrentScope, onScopeDispose, ref, watch } from 'vue';

import { useWalletStore } from '@/stores/wallet';

import { api } from '../api';
import { RouteNames } from '../consts';

import { useLoading } from './useLoading';
import { useNotification } from './useNotification';

import type { WalletNavigationTarget } from '@/platform/wallet/navigation';
import type { Asset } from '@/lib/substrate/sdk/assets/types';

export function useAddAsset() {
  const walletStore = useWalletStore();
  const loadingApi = useLoading();
  const notification = useNotification();
  const { withLoading } = loadingApi;
  const { showAppNotification, t } = notification;

  const selectedAsset = ref<Nullable<Asset>>(null);
  const selectedAssets = ref<Asset[]>([]);
  const search = ref('');
  const context = computed(() => ({ address: walletStore.address, network: walletStore.soraNetwork }));
  let disposed = false;

  if (getCurrentScope()) {
    watch(
      context,
      () => {
        selectedAsset.value = null;
        selectedAssets.value = [];
      },
      { flush: 'sync' }
    );
    onScopeDispose(() => {
      disposed = true;
    });
  }

  const assets = computed(() => walletStore.assets);
  const accountAssets = computed(() => walletStore.accountAssets);
  const accountAssetsAddressTable = computed(() => walletStore.accountAssetsAddressTable);
  const searchValue = computed(() => (search.value ? search.value.trim().toLowerCase() : ''));
  const whitelist = computed(() => walletStore.whitelist);

  const addAsset = (address: string) => walletStore.addAsset(address);

  const navigate = (options: WalletNavigationTarget): void => {
    walletStore.navigate(options);
  };

  const getSoughtAssets = (items: Asset[]): Asset[] => {
    return items.filter(
      ({ name, symbol, address }) =>
        address.toLowerCase() === searchValue.value ||
        symbol.toLowerCase().includes(searchValue.value) ||
        name.toLowerCase().includes(searchValue.value)
    );
  };

  const resetSearch = (): void => {
    search.value = '';
  };

  const ensureAssetCatalogLoaded = async (): Promise<void> => {
    if (assets.value.length && Object.keys(whitelist.value ?? {}).length) {
      return;
    }

    await withLoading(async () => {
      if (!Object.keys(whitelist.value ?? {}).length) {
        await walletStore.getWhitelist();
      }

      if (!assets.value.length) {
        await walletStore.subscribeOnAssets();
      }
    });
  };

  /** Add the reviewed selection once, stopping if the wallet changes or an asset fails to load. */
  const addAccountAsset = async (selection: Nullable<Asset> | Asset[]): Promise<boolean> => {
    if (!selection || loadingApi.loading.value || disposed) return false;
    const batch = Array.isArray(selection) ? [...selection] : [selection];
    const original = context.value;
    if (!original.address || !original.network || !batch.length || batch.some((asset) => !asset.address)) return false;
    const chain = api.connection?.api;
    const isCurrent = () =>
      !disposed && original === context.value && api.address === original.address && chain === api.connection?.api;

    return withLoading(async () => {
      for (const asset of batch) {
        if (!isCurrent()) return false;
        if (api.assets.getAsset(asset.address)) continue;
        await addAsset(asset.address);
        if (!isCurrent()) return false;
        // The store also resolves on SDK errors. The SDK list updates before the balance subscription does.
        if (!api.assets.getAsset(asset.address)) {
          showAppNotification(t('unknownErrorText'), 'error');
          return false;
        }
        showAppNotification(t('addAsset.success', { symbol: asset.symbol }), 'success');
      }
      navigate({ name: RouteNames.Wallet, params: { asset: batch[0] } });
      return true;
    });
  };

  const handleSelectAsset = (asset: Asset): void => {
    if (!asset) return;

    const assetIndex = selectedAssets.value.findIndex((item) => item.address === asset.address);

    if (assetIndex >= 0) {
      selectedAssets.value.splice(assetIndex, 1);
    } else {
      selectedAssets.value.push(asset);
    }
  };

  return {
    ...loadingApi,
    ...notification,
    selectedAsset,
    selectedAssets,
    search,
    assets,
    accountAssets,
    accountAssetsAddressTable,
    whitelist,
    searchValue,
    addAsset,
    navigate,
    getSoughtAssets,
    resetSearch,
    ensureAssetCatalogLoaded,
    addAccountAsset,
    handleSelectAsset,
  };
}
