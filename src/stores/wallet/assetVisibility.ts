import { shallowRef, watch, type Ref } from 'vue';

import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { deriveAddressNamespaces } from '@/lib/substrate/sdk/crypto';
import { AccountStorage } from '@/lib/substrate/sdk/storage';
import { parseStoredJson } from '@/utils/storageParsing';

/** Only real asset IDs can be hidden. Keep the network fee asset visible. */
export function canHideAsset(address: string): boolean {
  return /^0x[0-9a-f]{64}$/i.test(address) && address.toLowerCase() !== XOR.address;
}

/** Reject invalid preferences so a corrupt entry cannot hide a wallet balance. */
function isHiddenAssetList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((id) => typeof id === 'string' && canHideAsset(id));
}

/** Keep Account row visibility separate from the SDK's tracked assets and balance subscriptions. */
export function useWalletAssetVisibility(address: Ref<string>, network: Ref<string | null>) {
  const hiddenAssetAddresses = shallowRef<ReadonlySet<string>>(new Set());
  let storage: AccountStorage | undefined;

  watch(
    [address, network],
    ([owner, chain]) => {
      storage = undefined;
      hiddenAssetAddresses.value = new Set();
      if (!owner || !chain) return;

      try {
        storage = new AccountStorage(deriveAddressNamespaces(owner).current);
        const stored = storage.get(`hiddenAssets.${chain}`);
        hiddenAssetAddresses.value = new Set(parseStoredJson(stored, [], isHiddenAssetList));
      } catch {
        // Browser storage can be unavailable. Start with all tracked assets visible.
      }
    },
    { immediate: true, flush: 'sync' }
  );

  /** Change only this account and network, retaining the in-session choice if storage is unavailable. */
  function setAssetHidden(id: string, hidden: boolean): void {
    if (!address.value || !network.value || !canHideAsset(id)) return;
    const next = new Set(hiddenAssetAddresses.value);
    if (hidden) next.add(id);
    else next.delete(id);
    hiddenAssetAddresses.value = next;

    try {
      storage?.set(`hiddenAssets.${network.value}`, JSON.stringify([...next]));
    } catch {
      // Keep the list usable even when the browser blocks writes or runs out of space.
    }
  }

  return { hiddenAssetAddresses, setAssetHidden };
}
