import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { effectScope, ref } from 'vue';

import routeWhitelistBySymbol from '@/consts/routeWhitelistBySymbol.json';
import { VAL, XOR } from '@/lib/substrate/sdk/assets/consts';
import { deriveAddressNamespaces } from '@/lib/substrate/sdk/crypto';
import { AccountStorage } from '@/lib/substrate/sdk/storage';
import { canHideAsset, useWalletAssetVisibility } from '@/stores/wallet/assetVisibility';

// The shared SDK stub uses 'xor', which fails the format check before the fee-asset guard.
vi.unmock('@/lib/substrate/sdk/assets/consts');

const { KBTC } = routeWhitelistBySymbol;

/** Create a fresh wallet view over the test's persisted preferences. */
function openAccount() {
  const scope = effectScope();
  onTestFinished(() => scope.stop());
  const address = ref('alice');
  const network = ref<string | null>('Prod');
  const visibility = scope.run(() => useWalletAssetVisibility(address, network))!;
  return { address, network, ...visibility };
}

describe('wallet asset visibility', () => {
  let account: AccountStorage;

  beforeEach(() => {
    const entries = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: vi.fn((key: string) => entries.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => entries.set(key, value)),
    });
    account = new AccountStorage(deriveAddressNamespaces('alice').current);
    vi.mocked(localStorage.setItem).mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('persists hiding and restoring KBTC without changing tracked assets or another hidden row', () => {
    const tracked = JSON.stringify([XOR.address, KBTC, VAL.address]);
    account.set('assetsAddresses', tracked);
    const wallet = openAccount();
    expect(canHideAsset(KBTC)).toBe(true);
    wallet.setAssetHidden(KBTC, true);
    wallet.setAssetHidden(VAL.address, true);
    wallet.setAssetHidden(KBTC, true);
    expect(wallet.hiddenAssetAddresses.value).toEqual(new Set([KBTC, VAL.address]));

    const reloaded = openAccount();
    expect(reloaded.hiddenAssetAddresses.value).toEqual(new Set([KBTC, VAL.address]));
    reloaded.setAssetHidden(KBTC, false);
    expect(openAccount().hiddenAssetAddresses.value).toEqual(new Set([VAL.address]));
    expect(account.get('assetsAddresses')).toBe(tracked);
  });

  it('never hides the fee asset or accepts a symbol or malformed asset ID', () => {
    const wallet = openAccount();
    expect(XOR.address).toBe(routeWhitelistBySymbol.XOR);
    const truncated = KBTC.slice(0, -1);
    for (const id of [XOR.address, XOR.address.toUpperCase(), '', 'KBTC', truncated, truncated + 'z']) {
      expect(canHideAsset(id)).toBe(false);
      wallet.setAssetHidden(id, true);
    }
    expect(wallet.hiddenAssetAddresses.value.size).toBe(0);
    expect(localStorage.setItem).not.toHaveBeenCalled();
  });

  it('isolates choices by account and network and clears them immediately on logout', () => {
    const { address, network, hiddenAssetAddresses, setAssetHidden } = openAccount();
    setAssetHidden(KBTC, true);
    address.value = 'bob';
    expect(hiddenAssetAddresses.value.size).toBe(0);
    setAssetHidden(VAL.address, true);
    address.value = 'alice';
    expect(hiddenAssetAddresses.value).toEqual(new Set([KBTC]));
    network.value = 'Test';
    expect(hiddenAssetAddresses.value.size).toBe(0);
    setAssetHidden(VAL.address, true);
    network.value = null;
    setAssetHidden(KBTC, true);
    expect(hiddenAssetAddresses.value.size).toBe(0);
    network.value = 'Test';
    expect(hiddenAssetAddresses.value).toEqual(new Set([VAL.address]));
    network.value = 'Prod';
    expect(hiddenAssetAddresses.value).toEqual(new Set([KBTC]));
    address.value = '';
    setAssetHidden(VAL.address, true);
    expect(hiddenAssetAddresses.value.size).toBe(0);
    address.value = 'alice';
    expect(hiddenAssetAddresses.value).toEqual(new Set([KBTC]));
    expect(localStorage.setItem).toHaveBeenCalledTimes(3);
  });

  it.each([
    '{',
    '{}',
    JSON.stringify([KBTC, null]),
    JSON.stringify([KBTC, 'invalid']),
    JSON.stringify([KBTC, XOR.address]),
  ])('shows all assets when the saved list is corrupt (%s)', (raw) => {
    account.set('hiddenAssets.Prod', raw);
    expect(openAccount().hiddenAssetAddresses.value.size).toBe(0);
  });

  it('shows every row if reading preferences fails on an account switch', () => {
    const wallet = openAccount();
    wallet.setAssetHidden(KBTC, true);
    vi.mocked(localStorage.getItem).mockImplementation(() => {
      throw new Error('Storage unavailable');
    });
    wallet.address.value = 'bob';
    expect(wallet.hiddenAssetAddresses.value.size).toBe(0);
  });

  it('allows in-session hiding and restoring when storage writes are blocked', () => {
    const wallet = openAccount();
    vi.mocked(localStorage.setItem).mockImplementation(() => {
      throw new Error('Quota exceeded');
    });
    wallet.setAssetHidden(KBTC, true);
    expect(wallet.hiddenAssetAddresses.value.has(KBTC)).toBe(true);
    expect(openAccount().hiddenAssetAddresses.value.size).toBe(0);
    wallet.setAssetHidden(KBTC, false);
    expect(wallet.hiddenAssetAddresses.value.size).toBe(0);
  });
});
