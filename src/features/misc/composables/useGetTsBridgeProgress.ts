import { computed, ref, toValue, type MaybeRefOrGetter } from 'vue';

import { SoraNetwork } from '@/consts';
import {
  evaluateGetTsBridgeProgress,
  matchGetTsBridgeHistory,
  type GetTsBridgeProgress,
} from '@/features/misc/lib/getTsBridgeProgress';
import type { GetTsPurpose } from '@/features/misc/lib/getTsFlow';
import { isGetTsTransactionReference } from '@/features/misc/lib/getTsPlan';
import { SORA_FUNDING_MAINNET_GENESIS } from '@/features/misc/lib/tonswapLiquidity';
import { api } from '@/lib/soraneo-wallet/src/api';
import { toAssetId } from '@/lib/substrate/sdk/assets';
import type { EthHistory } from '@/lib/substrate/sdk/bridgeProxy/eth/types';
import { useBridgeStore } from '@/stores/bridge';
import { useSettingsStore } from '@/stores/settings';
import { useWalletStore } from '@/stores/wallet';
import { useWeb3Store } from '@/stores/web3';

import { useGetTsBridgeDraftTracking } from './useGetTsBridgeDraftTracking';
import { useGetTsPlan } from './useGetTsPlan';
import { useGetTsProgressPolling } from './useGetTsProgressPolling';

/** Read-only progress for the explicitly tracked bridge; it never starts/retries a transfer or trusts saved success. */
export function useGetTsBridgeProgress(purpose: MaybeRefOrGetter<GetTsPurpose> = 'ts') {
  const bridge = useBridgeStore();
  const wallet = useWalletStore();
  const web3 = useWeb3Store();
  const settings = useSettingsStore();
  const { plan } = useGetTsPlan(purpose);
  const retryDraft = useGetTsBridgeDraftTracking(purpose);
  const progress = ref<GetTsBridgeProgress>({ state: 'idle' });
  const context = computed(() => ({
    reference: plan.value.references.bridge ?? '',
    purpose: toValue(purpose),
    soraAddress: wallet.address,
    evmAddress: web3.evmAddress,
    mainnet: settings.nodeIsConnected && settings.soraNetwork === SoraNetwork.Prod && web3.ethBridgeEvmNetwork === 1,
  }));
  const matched = computed(() =>
    matchGetTsBridgeHistory(Object.values(bridge.historyRecord) as EthHistory[], context.value)
  );
  const key = computed(() =>
    JSON.stringify([context.value, matched.value?.id, matched.value?.amount, matched.value?.externalHash])
  );

  /** Revalidates the incoming transfer at one finalized block and discards results after any account/plan change. */
  async function read(isCurrent: () => boolean, contextChanged: boolean): Promise<void> {
    const row = matched.value;
    if (!context.value.reference) {
      progress.value = { state: 'idle' };
      if (plan.value.bridgeDraft) await retryDraft();
      return;
    }
    const chain = api.connection?.api;
    if (!row || !chain?.isConnected || !context.value.mainnet) {
      progress.value = { state: 'unavailable', reference: context.value.reference };
      return;
    }
    /** Genesis is available only after the selected API has initialized its metadata. */
    const mainnet = () =>
      api.connection?.api === chain &&
      chain.isConnected &&
      chain.genesisHash.toString().toLowerCase() === SORA_FUNDING_MAINNET_GENESIS;
    if (contextChanged) progress.value = { state: 'unavailable' };
    const unavailable: GetTsBridgeProgress = { state: 'unavailable', reference: row.externalHash, historyId: row.id };
    try {
      await chain.isReady;
      if (!isCurrent()) return;
      if (!mainnet()) {
        progress.value = { state: 'unavailable', reference: context.value.reference };
        return;
      }
      const finalizedBlock = (await chain.rpc.chain.getFinalizedHead()).toString();
      const at = await chain.at(finalizedBlock);
      // Hashi's SORA storage network is 0; the corresponding EVM chain is Ethereum mainnet (1).
      const requestHash = (await at.query.ethBridge.loadToIncomingRequestHash(0, row.externalHash!)).toString();
      let result: GetTsBridgeProgress;
      if (!isGetTsTransactionReference(requestHash)) {
        result = {
          state: 'pending',
          reference: row.externalHash,
          historyId: row.id,
          amount: row.amount,
          finalizedBlock,
        };
      } else {
        const [status, data] = await Promise.all([
          at.query.ethBridge.requestStatuses(0, requestHash),
          at.query.ethBridge.requests(0, requestHash),
        ]);
        const request = data.isSome ? data.unwrap() : null;
        const transfer =
          request?.isIncoming && request.asIncoming[0].isTransfer ? request.asIncoming[0].asTransfer : null;
        result = evaluateGetTsBridgeProgress(row, {
          finalizedBlock,
          // Failed and Broken carry dispatch errors in their human-readable encodings.
          status: status.isSome ? status.unwrap().type : null,
          ...(transfer
            ? {
                ethereumHash: transfer.txHash.toString(),
                from: transfer.from.toString(),
                to: transfer.to.toString(),
                assetAddress: toAssetId(transfer.assetId),
                amountCodec: transfer.amount.toString(),
              }
            : {}),
        });
      }
      if (isCurrent()) progress.value = mainnet() ? result : unavailable;
    } catch {
      if (isCurrent()) progress.value = unavailable;
    }
  }

  return useGetTsProgressPolling({
    key,
    progress,
    intervalMs: 15_000,
    shouldPoll: () => !!(context.value.reference || plan.value.bridgeDraft),
    read,
  });
}
