import { effectScope, reactive, ref } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const navigate = vi.hoisted(() => vi.fn());
const addAsset = vi.hoisted(() => vi.fn());
const getWhitelist = vi.hoisted(() => vi.fn(async () => {}));
const subscribeOnAssets = vi.hoisted(() => vi.fn(async () => {}));
const showAppNotification = vi.hoisted(() => vi.fn());
const addedAddresses = vi.hoisted(() => new Set<string>());
const activeWallet = reactive({ address: 'cnWallet', soraNetwork: 'main' });
const xor = { address: 'xor', symbol: 'XOR', name: 'SORA', decimals: 18, isMintable: true };
const val = { ...xor, address: 'val', symbol: 'VAL' };
const walletMockState = vi.hoisted(() => ({
  whitelist: {} as Record<string, unknown>,
  assets: [] as any[],
}));

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => ({
    get address() {
      return activeWallet.address;
    },
    get soraNetwork() {
      return activeWallet.soraNetwork;
    },
    get assets() {
      return walletMockState.assets;
    },
    get accountAssets() {
      return [];
    },
    get accountAssetsAddressTable() {
      return {};
    },
    get whitelist() {
      return walletMockState.whitelist;
    },
    addAsset,
    navigate,
    getWhitelist,
    subscribeOnAssets,
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/api', () => ({
  api: {
    get address() {
      return activeWallet.address;
    },
    connection: { api: {} },
    assets: { getAsset: (address: string) => (addedAddresses.has(address) ? { address } : null) },
  },
}));

vi.mock('@/lib/soraneo-wallet/src/composables/useLoading', () => ({
  useLoading: () => {
    const loading = ref(false);
    return {
      loading,
      parentLoading: ref(false),
      withLoading: async (handler: () => Promise<unknown>) => {
        loading.value = true;
        try {
          return await handler();
        } finally {
          loading.value = false;
        }
      },
    };
  },
}));

vi.mock('@/lib/soraneo-wallet/src/composables/useNotification', () => ({
  useNotification: () => ({
    showAppNotification,
    t: (key: string) => key,
  }),
}));

import { useAddAsset } from '@/lib/soraneo-wallet/src/composables/useAddAsset';

describe('useAddAsset', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    activeWallet.address = 'cnWallet';
    activeWallet.soraNetwork = 'main';
    addedAddresses.clear();
    addAsset.mockReset().mockImplementation(async (address: string) => {
      addedAddresses.add(address);
    });
    walletMockState.whitelist = {};
    walletMockState.assets = [];
  });

  it('hydrates whitelist and assets when the add-asset catalog is empty', async () => {
    const state = useAddAsset();

    await state.ensureAssetCatalogLoaded();

    expect(getWhitelist).toHaveBeenCalledTimes(1);
    expect(subscribeOnAssets).toHaveBeenCalledTimes(1);
  });

  it('skips catalog hydration when assets and whitelist are already present', async () => {
    walletMockState.whitelist = { xor: { symbol: 'XOR' } };
    walletMockState.assets = [{ address: 'xor', symbol: 'XOR', name: 'SORA', decimals: 18 }];

    const state = useAddAsset();

    await state.ensureAssetCatalogLoaded();

    expect(getWhitelist).not.toHaveBeenCalled();
    expect(subscribeOnAssets).not.toHaveBeenCalled();
  });

  it('routes added assets through the wallet store boundary', async () => {
    const state = useAddAsset();

    await state.addAccountAsset(xor);

    expect(addAsset).toHaveBeenCalledWith('xor');
    expect(navigate).toHaveBeenCalledWith({ name: 'Wallet', params: { asset: xor } });
    expect(showAppNotification).toHaveBeenCalled();
  });

  it('waits for the whole selection, ignores duplicate submissions and navigates once', async () => {
    const first = Promise.withResolvers<void>();
    addAsset.mockImplementationOnce(async (address: string) => {
      await first.promise;
      addedAddresses.add(address);
    });
    const state = useAddAsset();
    const pending = state.addAccountAsset([xor, val, xor]);
    await state.addAccountAsset([xor, val]);
    expect(addAsset).toHaveBeenCalledTimes(1);
    expect(addAsset).toHaveBeenCalledWith(xor.address);
    expect(navigate).not.toHaveBeenCalled();
    expect(state.loading.value).toBe(true);
    first.resolve();
    await pending;
    expect(addAsset.mock.calls).toEqual([['xor'], ['val']]);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(state.loading.value).toBe(false);
  });

  it('keeps the review open if the store resolves without attaching the asset', async () => {
    const state = useAddAsset();
    addAsset.mockResolvedValueOnce(undefined);
    await state.addAccountAsset(xor);
    expect(navigate).not.toHaveBeenCalled();
    expect(showAppNotification.mock.calls).toEqual([[expect.any(String), 'error']]);
    expect(state.loading.value).toBe(false);
  });

  it('does not report a swallowed store failure as success and retries only missing assets', async () => {
    const state = useAddAsset();
    addAsset.mockImplementationOnce(async () => addedAddresses.add(xor.address)).mockResolvedValueOnce(undefined);
    await state.addAccountAsset([xor, val]);
    expect(navigate).not.toHaveBeenCalled();
    expect(showAppNotification).toHaveBeenLastCalledWith(expect.any(String), 'error');
    await state.addAccountAsset([xor, val]);
    expect(addAsset.mock.calls).toEqual([['xor'], ['val'], ['val']]);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(showAppNotification.mock.calls.filter(([, type]) => type === 'success')).toHaveLength(2);
  });

  it.each(['account', 'network', 'closed'])('abandons pending additions on %s changes', async (change) => {
    const scope = effectScope();
    const state = scope.run(() => useAddAsset())!;
    try {
      state.handleSelectAsset(xor);
      state.handleSelectAsset(val);
      const first = Promise.withResolvers<void>();
      addAsset.mockReturnValueOnce(first.promise);
      const pending = state.addAccountAsset(state.selectedAssets.value);
      if (change === 'account') activeWallet.address = 'cnOther';
      if (change === 'network') activeWallet.soraNetwork = 'test';
      if (change === 'closed') scope.stop();
      first.resolve();
      await pending;
      expect(addAsset).toHaveBeenCalledTimes(1);
      expect(showAppNotification).not.toHaveBeenCalled();
      expect(navigate).not.toHaveBeenCalled();
      if (change !== 'closed') expect(state.selectedAssets.value).toEqual([]);
    } finally {
      scope.stop();
    }
  });
});
