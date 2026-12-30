import { computed } from 'vue';
import { useRouter } from 'vue-router';

import { useLoading } from '@/composables/useLoading';
import { PageNames } from '@/consts';
import { resolveBridgeBackLocation } from '@/features/bridge/services/navigationHistory';
import { getTsFundingQuery, parseGetTsFundingPurpose } from '@/features/misc/lib/getTsFlow';
import { getTonswapBridgeFundingPurpose } from '@/features/misc/lib/tonswapBridgeLiquidity';
import { useBridgeStore } from '@/stores/bridge';
import { useSettingsStore } from '@/stores/settings';
import { isOutgoingTransaction } from '@/utils/bridge/common/utils';

import type { IBridgeTransaction } from '@/lib/substrate/sdk';

/** Access canonical bridge history and open the selected transfer from the bridge or MoonPay. */
export function useBridgeHistory<T extends IBridgeTransaction>(options?: Parameters<typeof useLoading>[0]) {
  const router = useRouter();
  const settingsStore = useSettingsStore();
  const bridgeStore = useBridgeStore();
  const loadingApi = useLoading(options);
  const history = computed(() => bridgeStore.historyRecord as Record<string, T>);
  const networkHistoryLoading = computed(() => {
    const id = bridgeStore.networkHistoryId;
    return Boolean(id && bridgeStore.historyLoading[id]);
  });

  /** Keep a guided DAI transfer on its originating funding flow. */
  function handleBack() {
    const purpose = parseGetTsFundingPurpose(router.currentRoute?.value?.query ?? {});
    if (purpose) {
      router.push({ name: PageNames.Bridge, query: { ...getTsFundingQuery(purpose), asset: 'DAI' } });
      return;
    }
    router.push(resolveBridgeBackLocation() ?? { name: PageNames.Bridge });
  }

  /** Select one canonical row before routing. The asset action refreshes live balances in the background. */
  async function showHistory(id?: string) {
    if (!id) return handleBack();
    const tx = history.value[id];
    if (!tx) return;

    await loadingApi.withLoading(() => {
      const purpose = getTonswapBridgeFundingPurpose(tx);
      bridgeStore.updateForm({ isSoraToEvm: isOutgoingTransaction(tx) });
      void bridgeStore.setAssetAddress(tx.assetAddress ?? '');
      bridgeStore.setHistoryId(tx.id);
      router.push({ name: PageNames.BridgeTransaction, ...(purpose ? { query: getTsFundingQuery(purpose) } : {}) });
    });
  }

  return {
    ...loadingApi,
    history,
    historySourceKey: computed(() => bridgeStore.historySourceKey),
    networkHistoryLoading,
    networkFees: computed(() => settingsStore.networkFees),
    setHistoryPage: bridgeStore.setHistoryPage,
    generateHistoryItem: (item?: unknown) => bridgeStore.generateHistoryItem(item) as Promise<T>,
    updateInternalHistory: bridgeStore.updateInternalHistory,
    updateExternalHistory: bridgeStore.updateExternalHistory,
    handleBack,
    showHistory,
  };
}
