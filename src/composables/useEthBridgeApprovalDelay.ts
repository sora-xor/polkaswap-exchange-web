import { computed, type ComputedRef } from 'vue';

import { Operation, TransactionStatus } from '@/lib/substrate/sdk/types';
import { useSettingsStore } from '@/stores/settings';
import { ethBridgeApi } from '@/utils/bridge/eth/api';
import { ETH_BRIDGE_STATES } from '@/utils/bridge/eth/constants';

import type { IBridgeTransaction } from '@/lib/substrate/sdk';
import type { Nullable } from '@/types/common';

/**
 * SDK statuses of a SORA extrinsic that failed, never landed or whose outcome is unknown. A row can
 * still be `SORA_PENDING` with one of these until its tracker moves it on; the notice is never
 * shown then. The SDK saves Polkadot.js's status name in lower case, so `dropped` and
 * `finalitytimeout` can be saved although `TransactionStatus` does not list them.
 */
const FAILED_EXTRINSIC_STATUSES = new Set<unknown>([
  TransactionStatus.Error,
  TransactionStatus.Invalid,
  TransactionStatus.Usurped,
  'dropped',
  'finalitytimeout',
]);

/**
 * The bridge peers' signing delay for the transaction page's "Security delay" notice, in whole
 * seconds rounded down, so the notice never states a longer minimum than the runtime's. 0 hides
 * the notice.
 *
 * It is positive only while the page row is an outgoing Hashi transfer in `SORA_PENDING` whose
 * SORA extrinsic is not known to have failed, the node is connected and the loaded runtime has a
 * delay of at least one second (`ethBridge.outgoingApprovalDelayMs`, 120 s on SORA v2 mainnet
 * spec 142). The notice states the runtime's general rule only. It makes no provider request,
 * reads no chain state or saved history, starts no subscription or timer and says nothing about
 * this transfer's progress, so it cannot affect signing, submission, tracking, receipts or
 * recovery.
 *
 * The constant is read again whenever the row, the connection flag or the wallet's block number
 * changes. A reconnect or node switch toggles the connection flag; a runtime upgrade shows with the
 * next wallet block update.
 */
export function useEthBridgeApprovalDelay(tx: ComputedRef<Nullable<IBridgeTransaction>>) {
  const settingsStore = useSettingsStore();

  const delaySeconds = computed<number>(() => {
    const item = tx.value;

    if (item?.type !== Operation.EthBridgeOutgoing || item.transactionState !== ETH_BRIDGE_STATES.SORA_PENDING) {
      return 0;
    }
    if (FAILED_EXTRINSIC_STATUSES.has(item.status)) return 0;
    if (!settingsStore.nodeIsConnected) return 0;
    // The metadata is not reactive: the wallet's block updates prompt a fresh read (no RPC).
    void settingsStore.blockNumber;

    return Math.floor(ethBridgeApi.getOutgoingApprovalDelayMs() / 1000);
  });

  return { delaySeconds };
}
