import { BLOCK_PRODUCE_TIME_MS, ETH_BRIDGE_STATES } from '@/utils/bridge/eth/constants';

/**
 * Time added to the peers' signing delay, counted from the moment the page sees the request's block
 * finalized: for peers that see the finalized block later than the page does, and for the
 * signatures to reach a block.
 */
export const ETH_BRIDGE_APPROVAL_ALLOWANCE_MS = 30_000;

/** How far the wait for the peers' signatures has gone. */
export type EthBridgeApprovalDelayEstimate = {
  /** Expected share of the wait that has passed, 0-100. */
  percent: number;
  /** Expected milliseconds until the peers have signed; 0 once that estimate has passed. */
  remainingMs: number;
};

/** What the transaction page's signing-delay panel shows. */
export type EthBridgeApprovalDelayProgress = EthBridgeApprovalDelayEstimate & {
  /** SORA block at which the request was last read as `Pending`; the panel names it. */
  block: number;
  /**
   * Whether the request's block has been seen finalized. Until then there is no estimate:
   * `percent` and `remainingMs` are 0, because the peers have not started their timers.
   */
  isFinalized: boolean;
};

const soraPendingStates = new Set<unknown>([ETH_BRIDGE_STATES.SORA_SUBMITTED, ETH_BRIDGE_STATES.SORA_PENDING]);
const externalPendingStates = new Set<unknown>([ETH_BRIDGE_STATES.EVM_SUBMITTED, ETH_BRIDGE_STATES.EVM_PENDING]);
const externalConfirmationStates = new Set<unknown>([ETH_BRIDGE_STATES.EVM_SUBMITTED, ETH_BRIDGE_STATES.EVM_REJECTED]);

/**
 * Builds the accessible label for a bridge address row by pairing the transfer
 * direction with the network-specific account label.
 */
export function buildBridgeAddressAriaLabel(direction: string, networkAddressLabel: string): string {
  return [direction.trim(), networkAddressLabel.trim()].filter(Boolean).join(': ');
}

/**
 * Determines whether the current transaction phase can ask the external wallet
 * to sign. EVM bridge flows can require that wallet in multiple phases; a
 * Substrate bridge only needs it for an unsigned incoming transfer.
 */
export function requiresBridgeExternalAccountMatch({
  isEvmTransaction,
  isSubTransaction,
  isOutgoing,
  isUnsigned,
}: {
  isEvmTransaction: boolean;
  isSubTransaction: boolean;
  isOutgoing: boolean;
  isUnsigned: boolean;
}): boolean {
  return isEvmTransaction || (isSubTransaction && !isOutgoing && isUnsigned);
}

/**
 * Requires the external network when the next action can sign there. An
 * outgoing Hashi transfer needs Ethereum again after SORA approval, while
 * SORA approval and already-submitted incoming transfers can be tracked
 * without changing the external wallet's network.
 */
export function requiresBridgeExternalNetworkMatch({
  isEvmTransaction,
  isOutgoing,
  isUnsigned,
  transactionState,
}: {
  isEvmTransaction: boolean;
  isOutgoing: boolean;
  isUnsigned: boolean;
  transactionState: unknown;
}): boolean {
  if (!isOutgoing) return isUnsigned;

  return isEvmTransaction && externalConfirmationStates.has(transactionState);
}

/**
 * Detects legacy ETH bridge states that are still waiting on the SORA-side
 * transaction or request approval before the EVM leg can continue.
 */
export function isBridgeWaitingForSoraConfirmation(transactionState: unknown): boolean {
  return soraPendingStates.has(transactionState);
}

/**
 * Resolves the network name shown in the disabled pending action. Legacy ETH
 * transfers have explicit SORA and EVM phases; single-step bridge variants fall
 * back to the transfer source network.
 */
export function resolveBridgePendingNetworkName({
  transactionState,
  isOutgoing,
  internalNetworkName,
  externalNetworkName,
}: {
  transactionState: unknown;
  isOutgoing: boolean;
  internalNetworkName: string;
  externalNetworkName: string;
}): string {
  const internalName = internalNetworkName.trim();
  const externalName = externalNetworkName.trim();

  if (soraPendingStates.has(transactionState)) return internalName;
  if (externalPendingStates.has(transactionState)) return externalName || internalName;

  return isOutgoing ? internalName : externalName || internalName;
}

/**
 * Estimates how far an outgoing Hashi request is through the bridge peers' signing delay, counted
 * from `startBlock`: the best block at which the request's block was first seen finalized (peers
 * start their timers only after finality). Elapsed time is the SORA blocks since then at
 * `blockTimeMs` each, but never more than `maxElapsedMs` (the monotonic time between those two
 * blocks' arrival), so blocks that arrive in a burst cannot make the estimate run faster than real
 * time. Block timestamps and the wall-clock date are not used. Returns `null` when there is
 * nothing to show: no delay on the connected runtime, or an unknown block.
 */
export function getEthBridgeApprovalDelayEstimate({
  delayMs,
  startBlock,
  currentBlock,
  maxElapsedMs = Number.POSITIVE_INFINITY,
  blockTimeMs = BLOCK_PRODUCE_TIME_MS,
  allowanceMs = ETH_BRIDGE_APPROVAL_ALLOWANCE_MS,
}: {
  delayMs: number;
  startBlock: number;
  currentBlock: number;
  maxElapsedMs?: number;
  blockTimeMs?: number;
  allowanceMs?: number;
}): EthBridgeApprovalDelayEstimate | null {
  if (!(delayMs > 0 && startBlock > 0 && currentBlock > 0 && blockTimeMs > 0)) return null;

  const totalMs = delayMs + Math.max(allowanceMs, 0);
  const elapsedCapMs = Number.isNaN(maxElapsedMs) ? 0 : Math.max(maxElapsedMs, 0);
  const elapsedMs = Math.min(Math.max(currentBlock - startBlock, 0) * blockTimeMs, elapsedCapMs);
  const remainingMs = Math.max(totalMs - elapsedMs, 0);

  return {
    percent: Math.min(Math.floor((elapsedMs * 100) / totalMs), 100),
    remainingMs,
  };
}

/**
 * Formats a countdown as `m:ss`, rounding up to whole seconds so it reaches `0:00` only when
 * the wait is over.
 */
export function formatBridgeCountdown(ms: number): string {
  const totalSeconds = Number.isFinite(ms) ? Math.max(Math.ceil(ms / 1000), 0) : 0;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
