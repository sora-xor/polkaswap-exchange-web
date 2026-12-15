import { shallowRef, watch, type Ref } from 'vue';

import { IndexerType } from '@/indexer/queries/indexerConsts';
import { fetchChartHistory, type ChartHistory } from '@/indexer/queries/asset/tradeHistory';
import { useWalletStore } from '@/stores/wallet';

import type { Asset } from '@/lib/substrate/sdk/assets/types';

const REFRESH_MS = 30_000;

/** Follow the displayed pair without allowing a late response from a previous wallet or network to publish. */
export function useTradeChartHistory(base: Ref<Asset | null>, quote: Ref<Asset | null>, available: Ref<boolean>) {
  const wallet = useWalletStore();
  const history = shallowRef<ChartHistory | null>(null);
  watch(
    [
      () => (wallet.isLoggedIn && !wallet.shouldBalanceBeHidden ? wallet.address : ''),
      () => wallet.soraNetwork,
      () => (wallet.indexerType === IndexerType.POLKASWAP ? wallet.indexers[IndexerType.POLKASWAP]?.endpoint : null),
      () => base.value?.address,
      () => quote.value?.address,
      () => base.value?.decimals,
      () => quote.value?.decimals,
      available,
    ],
    ([owner, network, endpoint, baseId, quoteId, baseDecimals, quoteDecimals, enabled], _, onCleanup) => {
      history.value = null;
      if (
        !owner ||
        !network ||
        !endpoint ||
        !enabled ||
        !baseId ||
        !quoteId ||
        baseId === quoteId ||
        baseDecimals == null ||
        quoteDecimals == null
      )
        return;

      let active = true;
      let timer: ReturnType<typeof setTimeout>;
      onCleanup(() => {
        active = false;
        clearTimeout(timer);
      });

      /** Schedule from completion so a slow response cannot start overlapping history reads. */
      const refresh = async () => {
        const result = await fetchChartHistory(
          owner,
          { address: baseId, decimals: baseDecimals },
          { address: quoteId, decimals: quoteDecimals }
        ).catch(() => null);
        if (!active) return;
        history.value = result;
        timer = setTimeout(refresh, REFRESH_MS);
      };
      void refresh();
    },
    { immediate: true }
  );
  return history;
}
