import { TransactionStatus, type Operation } from '@/lib/substrate/sdk';
import { BridgeTxStatus } from '@/lib/substrate/sdk/bridgeProxy/consts';

import { getCurrentIndexer } from '@/lib/soraneo-wallet/src/services/indexer';

import type { HistoryElement } from '@/lib/soraneo-wallet/src/services/indexer/types';
import type { EvmHistory } from '@/lib/substrate/sdk/bridgeProxy/evm/types';
import type { SubHistory } from '@/lib/substrate/sdk/bridgeProxy/sub/types';

type BridgeHistoryItem = EvmHistory | SubHistory;

/** Read account history in indexer order. Each bridge chooses its operations and starting timestamp. */
export async function fetchBridgeHistoryElements(
  address: string,
  operations: Operation[],
  timestamp: number
): Promise<HistoryElement[]> {
  const indexer = getCurrentIndexer();
  const filter = indexer.historyElementsFilter({ address, operations, timestamp });
  const history: HistoryElement[] = [];
  let after = '';

  for (;;) {
    const page = await indexer.services.explorer.account.getHistoryPaged({ after, filter, first: 100 });
    if (Array.isArray(page?.edges)) {
      for (const edge of page.edges) {
        if (edge?.node) history.push(edge.node);
      }
    }

    const cursor = page?.pageInfo?.endCursor;
    if (!page?.pageInfo?.hasNextPage || !cursor || cursor === after) return history;
    after = cursor;
  }
}

/** Use the first valid timestamp from newest-first history, retaining the previous cursor if none qualify. */
export function getLatestHistoryTimestamp(
  history: HistoryElement[],
  normalize: (value: unknown) => number,
  fallback: number
): number {
  for (const item of history) {
    const timestamp = normalize(item?.timestamp);
    if (timestamp) return timestamp;
  }
  return fallback;
}

/** Match only populated identifiers after the caller has checked the network. */
export function isSameHistoryItem(local: BridgeHistoryItem, indexed: BridgeHistoryItem): boolean {
  return Boolean(
    (local.id && local.id === indexed.id) ||
    (local.txId && local.txId === indexed.txId) ||
    (local.hash && local.hash === indexed.hash)
  );
}

/** Explicit bridge state takes precedence over the indexed transaction outcome. */
export function normalizeTransactionState(item: BridgeHistoryItem): BridgeTxStatus {
  if (item.transactionState) return item.transactionState;
  return item.status === TransactionStatus.Error ? BridgeTxStatus.Failed : BridgeTxStatus.Done;
}

/** A UI refresh failure must not interrupt history restoration. */
export async function notifyHistoryUpdate(update?: FnWithoutArgs | AsyncFnWithoutArgs): Promise<void> {
  try {
    await update?.();
  } catch {
    // Continue with the next history item.
  }
}
