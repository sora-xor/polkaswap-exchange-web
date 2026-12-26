import { watch } from 'vue';
import { IndexerType, SoraNetwork } from '@/lib/soraneo-wallet/src/consts';
import { resolveGlobalPinia } from '@/plugins/pinia';
import { useSettingsStore } from '@/stores/settings';
import { useWalletStore } from '@/stores/wallet';

/** Observe the configured public source while the dashboard waits for the finalized node identity. */
export function watchDashboardSource(genesis: string, changed: (ready: boolean) => void): () => void {
  const pinia = resolveGlobalPinia();
  const wallet = useWalletStore(pinia);
  const settings = useSettingsStore(pinia);
  return watch(
    () =>
      wallet.soraNetwork === SoraNetwork.Prod &&
      settings.appConnection?.chainId === genesis &&
      wallet.indexers?.[IndexerType.POLKASWAP]?.endpoint === 'https://pi.soramitsu.io/graphql',
    changed,
    { immediate: true, flush: 'sync' }
  );
}
