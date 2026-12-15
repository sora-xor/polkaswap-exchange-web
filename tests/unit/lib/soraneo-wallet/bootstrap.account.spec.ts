import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Api } from '@/lib/substrate/sdk/api';
import { Storage } from '@/lib/substrate/sdk/storage';
import { Operation } from '@/lib/substrate/sdk/types';

vi.unmock('@/lib/soraneo-wallet/src/bootstrap');
// The SDK derives a separate storage namespace from each real public key.
vi.unmock('@polkadot/util-crypto');

const wallet = vi.hoisted(() => ({
  setupProvider: vi.fn(),
  checkAvailability: vi.fn(),
  syncRoute: vi.fn(),
  setMstAvailable: vi.fn(),
  source: 'polkadot-js',
}));

vi.mock('@/plugins/pinia', () => ({ resolveGlobalPinia: () => ({}) }));
vi.mock('@/platform/wallet/navigation', () => ({ syncWalletCurrentRoute: wallet.syncRoute }));
vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => ({
    accountSource: wallet.source,
    checkWalletAvailability: wallet.checkAvailability,
    setIsMstAvailable: wallet.setMstAvailable,
    updateAvailableWallets: vi.fn(),
    activateInternalSubscriptions: vi.fn(),
    selectIndexer: vi.fn(),
    setWalletLoaded: vi.fn(),
    getWhitelist: vi.fn(),
    getNftBlacklist: vi.fn(),
    activateNetworkSubscriptions: vi.fn(),
    initMultisigAddress: vi.fn(),
  }),
}));
vi.mock('@/lib/soraneo-wallet/src/consts', () => ({
  TranslationConsts: { Polkaswap: 'Polkaswap' },
  AppWallet: { FearlessWallet: 'fearless-wallet' },
}));
vi.mock('@/lib/soraneo-wallet/src/services/sorawallet', () => ({ addSoraWalletLocally: vi.fn() }));
vi.mock('@/lib/soraneo-wallet/src/services/google/wallet', () => ({ addGDriveWalletLocally: vi.fn() }));
vi.mock('@/lib/soraneo-wallet/src/services/wallet', () => ({ initializeWallets: vi.fn() }));
vi.mock('@/lib/soraneo-wallet/src/util', () => ({ delay: vi.fn() }));
vi.mock('@/lib/soraneo-wallet/src/services/walletconnect', () => ({ addWcSubWalletLocally: wallet.setupProvider }));

describe('restoring bridge accounts during wallet startup', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    localStorage.clear();
  });
  afterEach(() => {
    vi.doUnmock('@/lib/soraneo-wallet/src/api');
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it.each([
    { providerFails: false, source: 'polkadot-js', multisig: false, selected: true },
    { providerFails: true, source: 'polkadot-js', multisig: false, selected: true },
    { providerFails: true, source: 'fearless-wallet', multisig: true, selected: true },
    { providerFails: true, source: '', multisig: false, selected: false },
  ])(
    'preserves the selected $source history and permissions with providerFails=$providerFails',
    async ({ providerFails, source, multisig, selected }) => {
      const api = new Api();
      const storage = new Storage();
      api.setStorage(storage);
      const bridge = api.bridgeProxy.eth;
      const address = `0x${'01'.repeat(32)}`;
      const otherAddress = `0x${'02'.repeat(32)}`;

      wallet.source = source;
      if (selected) {
        storage.set('address', address);
        storage.set('source', source);
        storage.set('isExternal', true);
      }

      bridge.saveHistory({ id: 'selected', from: address, type: Operation.EthBridgeIncoming });
      bridge.saveHistory({ id: 'other', from: otherAddress, type: Operation.EthBridgeIncoming });
      expect(Object.keys(bridge.history)).toEqual([]);

      const initialize = vi.spyOn(api, 'initialize').mockResolvedValue(undefined);
      const restore = vi.spyOn(api, 'restoreActiveAccount');
      const providerError = new Error('Chain API is initializing');
      const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      wallet.setupProvider.mockImplementation(() => {
        if (providerFails) throw providerError;
      });
      vi.doMock('@/lib/soraneo-wallet/src/api', () => ({ api, connection: { api: {}, loading: false } }));
      const { initWallet } = await import('@/lib/soraneo-wallet/src/bootstrap');
      await Promise.all([initWallet(), initWallet()]);

      expect(Object.keys(bridge.history)).toEqual(selected ? ['selected'] : []);
      expect(wallet.setupProvider).toHaveBeenCalledOnce();
      expect(restore).toHaveBeenCalledOnce();
      expect(wallet.setupProvider).toHaveBeenCalledBefore(restore);
      expect(wallet.checkAvailability).toHaveBeenCalledOnce();
      expect(wallet.syncRoute).toHaveBeenCalledOnce();
      expect(wallet.setMstAvailable).toHaveBeenCalledExactlyOnceWith(multisig);
      expect(initialize).toHaveBeenCalledExactlyOnceWith(false);
      if (providerFails)
        expect(warning).toHaveBeenCalledWith('[wallet] initWallet provider setup skipped', providerError);
    }
  );
});
