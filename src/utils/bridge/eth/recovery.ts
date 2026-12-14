import { Operation, TransactionStatus, type IBridgeTransaction } from '@/lib/substrate/sdk';
import { BridgeTxStatus } from '@/lib/substrate/sdk/bridgeProxy/consts';

/** Only a recorded source hash without a finalized failure can require response-loss reconciliation. */
export function hasUnknownHashiSubmission(tx?: IBridgeTransaction | null): boolean {
  return Boolean(
    tx?.type === Operation.EthBridgeOutgoing &&
    tx.txId &&
    !tx.externalHash &&
    tx.status === TransactionStatus.Error &&
    !tx.blockId
  );
}

/** A failed source extrinsic or a terminal request cannot be advanced by replaying the same signed row. */
export function hasTerminalHashiFailure(tx?: IBridgeTransaction | null): boolean {
  if (tx?.type !== Operation.EthBridgeOutgoing || tx.externalHash) return false;
  const status = tx.payload?.hashiRequestFailure;
  return (
    status === BridgeTxStatus.Failed ||
    status === BridgeTxStatus.Broken ||
    Boolean(
      tx.txId &&
      ((tx.status === TransactionStatus.Error && tx.blockId) ||
        (tx.status && (tx.status === TransactionStatus.Invalid || tx.status === TransactionStatus.Usurped)))
    )
  );
}
