import { computed, watch, toValue, type MaybeRefOrGetter } from 'vue';
import type { EthHistory } from '@/lib/substrate/sdk/bridgeProxy/eth/types';
import { api } from '@/lib/soraneo-wallet/src/api';
import { useBridgeStore } from '@/stores/bridge';
import { useWalletStore } from '@/stores/wallet';
import { useWeb3Store } from '@/stores/web3';
import { useSettingsStore } from '@/stores/settings';
import { SoraNetwork } from '@/consts';
import type { GetTsPurpose } from '@/features/misc/lib/getTsFlow';
import { SORA_FUNDING_MAINNET_GENESIS } from '@/features/misc/lib/tonswapLiquidity';
import { useGetTsPlan } from './useGetTsPlan';

/** Observes the reviewed row and returns a retry for transport reconnects that leave the reactive context unchanged. */
export function useGetTsBridgeDraftTracking(purpose: MaybeRefOrGetter<GetTsPurpose> = 'ts') {
  const bridge = useBridgeStore();
  const wallet = useWalletStore();
  const web3 = useWeb3Store();
  const settings = useSettingsStore();
  const { plan, trackBridgeSubmission } = useGetTsPlan(purpose);
  const context = computed(() => ({
    soraAddress: wallet.address,
    evmAddress: web3.evmAddress,
    mainnet: settings.nodeIsConnected && settings.soraNetwork === SoraNetwork.Prod && web3.ethBridgeEvmNetwork === 1,
  }));
  const reviewedRow = computed(() => {
    const draft = plan.value.bridgeDraft;
    if (!draft) return null;
    const matches = (Object.values(bridge.historyRecord ?? {}) as EthHistory[]).filter((row) => row.id === draft.id);
    return matches.length === 1 ? matches[0] : null;
  });
  let retry: (() => Promise<void>) | undefined;
  watch(
    () =>
      JSON.stringify([
        toValue(purpose),
        plan.value.bridgeDraft,
        context.value,
        reviewedRow.value && [
          reviewedRow.value.id,
          reviewedRow.value.type,
          reviewedRow.value.externalNetwork,
          reviewedRow.value.assetAddress,
          reviewedRow.value.from,
          reviewedRow.value.to,
          reviewedRow.value.amount,
          reviewedRow.value.payload,
          reviewedRow.value.externalHash,
        ],
      ]),
    (_, __, onCleanup) => {
      const row = reviewedRow.value;
      if (!row?.externalHash || !context.value.mainnet) return;
      let waitingFor: typeof api.connection.api | undefined;
      onCleanup(() => {
        waitingFor = undefined;
        retry = undefined;
      });
      /** Allow only one readiness check per connection for the same reviewed draft. */
      retry = async () => {
        const chain = api.connection?.api;
        if (!chain?.isConnected || waitingFor === chain) return;
        waitingFor = chain;
        try {
          await chain.isReady;
          if (
            waitingFor !== chain ||
            api.connection?.api !== chain ||
            !chain.isConnected ||
            chain.genesisHash.toString().toLowerCase() !== SORA_FUNDING_MAINNET_GENESIS
          )
            return;
        } catch {
          // Keep the reviewed pointer if the node cannot initialize its metadata.
          return;
        } finally {
          if (waitingFor === chain) waitingFor = undefined;
        }
        trackBridgeSubmission(row, context.value);
      };
      void retry();
    },
    { immediate: true, flush: 'sync' }
  );
  return () => retry?.();
}
