import { computed, ref, toValue, type MaybeRefOrGetter } from 'vue';

import { SoraNetwork } from '@/consts';
import type { GetTsPurpose } from '@/features/misc/lib/getTsFlow';
import { getTsSwapAsset, getTsSwapAssetAddress } from '@/features/misc/lib/getTsPlan';
import { readGetTsSwapArchive } from '@/features/misc/lib/getTsSwapArchive';
import { matchGetTsSwapDraft } from '@/features/misc/lib/getTsSwapDraft';
import {
  matchGetTsSwapHistory,
  readGetTsSwapProgress,
  type GetTsArchivedSwapEvidence,
  type GetTsSwapProgress,
  type GetTsSwapReadClient,
} from '@/features/misc/lib/getTsSwapProgress';
import { SORA_FUNDING_MAINNET_GENESIS } from '@/features/misc/lib/tonswapLiquidity';
import { api } from '@/lib/soraneo-wallet/src/api';
import { Operation, type HistoryItem } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { useSettingsStore } from '@/stores/settings';
import { useWalletStore } from '@/stores/wallet';

import { useGetTsPlan } from './useGetTsPlan';
import { useGetTsProgressPolling } from './useGetTsProgressPolling';

/** Observes the tracked swap without wallet actions; balances never prove this transaction completed. */
export function useGetTsSwapProgress(purpose: MaybeRefOrGetter<GetTsPurpose> = 'ts') {
  const wallet = useWalletStore();
  const settings = useSettingsStore();
  const { plan, trackSwapSubmission } = useGetTsPlan(purpose);
  const progress = ref<GetTsSwapProgress>({ state: 'idle' });
  const sdkEvidence = ref<{ purpose: GetTsPurpose; reference: string; row: HistoryItem } | null>(null);
  let terminal: { chain: typeof api.connection.api; progress: GetTsSwapProgress } | undefined;
  const reference = computed(() => plan.value.references.swap ?? '');
  const histories = computed(() => [
    ...Object.values(wallet.history ?? {}),
    ...Object.values(wallet.externalHistory ?? {}),
    ...Object.values(wallet.externalHistoryUpdates ?? {}),
  ]);
  const draftRow = computed(() => histories.value.find((row) => row.id === plan.value.swapDraft?.id));
  const row = computed(() =>
    matchGetTsSwapHistory(
      [
        ...histories.value,
        ...(sdkEvidence.value?.purpose === toValue(purpose) && sdkEvidence.value.reference === reference.value
          ? [sdkEvidence.value.row]
          : []),
      ],
      reference.value,
      wallet.address
    )
  );
  const key = computed(() =>
    JSON.stringify([
      toValue(purpose),
      reference.value,
      plan.value.swapDraft,
      draftRow.value?.txId,
      wallet.address,
      settings.soraNetwork,
      settings.nodeIsConnected,
      row.value?.id,
      row.value?.blockId,
    ])
  );

  /** Only a canonical finalized receipt can advance the purchase. A saved block is a lookup hint. */
  async function read(isCurrent: () => boolean, contextChanged: boolean): Promise<void> {
    if (contextChanged) terminal = undefined;
    const draft = plan.value.swapDraft;
    const hash = reference.value;
    if (!draft && !hash) {
      progress.value = { state: 'idle' };
      return;
    }

    const unavailable: GetTsSwapProgress = hash
      ? { state: 'unavailable', reference: hash }
      : { state: 'unavailable', historyId: draft?.id };
    const chain = api.connection?.api;
    const connected = () =>
      settings.nodeIsConnected &&
      settings.soraNetwork === SoraNetwork.Prod &&
      api.connection?.api === chain &&
      !!chain?.isConnected;
    if (!chain || !connected()) {
      terminal = undefined;
      progress.value = unavailable;
      return;
    }

    // Keep a verified receipt visible only while rechecking the same purchase on the same connection.
    if (terminal?.chain !== chain) {
      terminal = undefined;
      progress.value = unavailable;
    }
    // The SDK can connect its transport before supplying initialized chain metadata.
    let genesis: string;
    try {
      await chain.isReady;
      if (!isCurrent()) return;
      if (!connected()) {
        progress.value = unavailable;
        return;
      }
      genesis = chain.genesisHash.toString().toLowerCase();
    } catch {
      if (isCurrent()) progress.value = unavailable;
      return;
    }
    if (genesis !== SORA_FUNDING_MAINNET_GENESIS) {
      progress.value = unavailable;
      return;
    }

    if (draft) {
      // The SDK writes this deterministic row before Pinia history can catch up.
      const submitted = api.getHistory?.(draft.id) ?? draftRow.value;
      if (submitted && trackSwapSubmission(submitted, wallet.address, genesis)) return;
    }
    if (!hash && draft) {
      const sameDraft = matchGetTsSwapDraft(
        {
          id: draft.id,
          amount: draft.amount,
          from: wallet.address,
          type: Operation.Swap,
          assetAddress: getTsSwapAssetAddress(getTsSwapAsset(plan.value)),
          asset2Address: XOR.address,
        },
        draft,
        wallet.address,
        genesis,
        toValue(purpose)
      );
      progress.value = sameDraft && connected() ? { state: 'pending', historyId: draft.id } : unavailable;
      return;
    }

    // SDK-only txId and blockId writes become visible on the next poll.
    try {
      const sdkRow = matchGetTsSwapHistory(api.historyList ?? [], hash, wallet.address);
      if (sdkRow) sdkEvidence.value = { purpose: toValue(purpose), reference: hash, row: { ...sdkRow } };
    } catch {
      /* Unavailable storage cannot manufacture receipt evidence. */
    }
    if (!isCurrent()) return; // A synchronous history update started its own read.

    const current = () =>
      isCurrent() && connected() && chain.genesisHash.toString().toLowerCase() === SORA_FUNDING_MAINNET_GENESIS;
    if (!current() || !row.value) {
      progress.value = unavailable;
      return;
    }
    if (terminal) {
      progress.value = terminal.progress;
      return;
    }
    const result = await readGetTsSwapProgress(
      chain as unknown as GetTsSwapReadClient,
      row.value,
      hash,
      wallet.address,
      current,
      async (hash, height) => {
        const registry = chain.registry;
        const version = chain.runtimeVersion;
        const runtime = {
          specName: version.specName.toString(),
          specVersion: version.specVersion.toNumber(),
          transactionVersion: version.transactionVersion.toNumber(),
          stateVersion: version.stateVersion.toNumber(),
        };
        return readGetTsSwapArchive(hash, height, runtime, {
          fetch: globalThis.fetch.bind(globalThis),
          isCurrent: () => current() && chain.registry === registry && chain.runtimeVersion === version,
          decodeBlock: (value) => registry.createType('SignedBlock', value).block,
          decodeEvents: (value) =>
            registry.createType('Vec<EventRecord>', value) as unknown as GetTsArchivedSwapEvidence['events'],
        });
      }
    );
    if (!isCurrent()) return;
    if (!current()) {
      progress.value = unavailable;
      return;
    }
    if (result.state === 'received' || result.state === 'failed') terminal = { chain, progress: result };
    progress.value = result;
  }

  return useGetTsProgressPolling({
    key,
    progress,
    intervalMs: 10_000,
    shouldPoll: () => !!(reference.value || plan.value.swapDraft),
    read,
  });
}
