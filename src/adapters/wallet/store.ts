import { createCachedImport } from '@/shared/asyncImport';

const loadWallet = createCachedImport(() => import('@/stores/wallet'));

/** Let both routers read the active Pinia wallet without loading it during router setup. */
export async function getWalletStore() {
  const { useWalletStore } = await loadWallet();
  return useWalletStore();
}
