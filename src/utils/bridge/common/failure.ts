import { EVM_SUBMISSION_LOCK_UNAVAILABLE } from '@/utils/bridge/eth/submissionLock';

import type en from '@/lang/en.json';

export type BridgeFailureKey = keyof typeof en.bridgeTransaction.failure;

/** Default guidance for a failed draft. A recorded submission or claim takes precedence on the page. */
export const bridgeFailureActions = {
  balance: 'checkBalance',
  browser: 'updateBrowser',
  canceled: 'confirm',
  connection: 'restore',
  fee: 'checkFee',
  limit: 'wait',
  liquidity: 'wait',
  locked: 'reconnect',
  mismatch: 'support',
  network: 'switchNetwork',
  pending: 'resolvePending',
  prompt: 'updateBrowser',
  request: 'support',
  reverted: 'checkHistory',
  source: 'support',
  unknown: 'checkHistory',
  wallet: 'reconnect',
} as const satisfies Partial<Record<BridgeFailureKey, BridgeFailureKey>>;

type Reason = keyof typeof bridgeFailureActions;

const providerReasons = new Map<string, Reason>([
  [EVM_SUBMISSION_LOCK_UNAVAILABLE, 'browser'],
  ['4001', 'canceled'],
  ['ACTION_REJECTED', 'canceled'],
  ['-32002', 'pending'],
  ['4100', 'wallet'],
  ['4900', 'connection'],
  ['4901', 'network'],
  ['INSUFFICIENT_FUNDS', 'fee'],
  ['NETWORK_ERROR', 'connection'],
  ['TIMEOUT', 'connection'],
]);

/** Read only known provider codes, including ethers' wrapped wallet errors. Never serialize the provider payload. */
export function bridgeProviderCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return;
  const {
    code,
    info,
    reason,
    error: nested,
  } = error as {
    code?: unknown;
    reason?: unknown;
    info?: { error?: { code?: unknown } };
    error?: { code?: unknown };
  };
  if (code === 'ACTION_REJECTED' && reason === 'pending') return '-32002';
  for (const value of [info?.error?.code, nested?.code, code]) {
    if ((typeof value === 'number' || typeof value === 'string') && providerReasons.has(String(value))) {
      return String(value);
    }
  }
}

/** Recognize saved SDK dispatch errors, error codes and older messages without rendering untrusted text. */
export function bridgeFailureReason(error: unknown): Reason {
  const code = bridgeProviderCode(error);
  let message = typeof error === 'string' ? error : '';
  if (error && typeof error === 'object') {
    const fields = error as Record<string, unknown>;
    if (fields.code === 'CALL_EXCEPTION' && (fields.receipt as { status?: unknown } | null)?.status === 0)
      return 'reverted';
    if (typeof fields.section === 'string' && typeof fields.name === 'string') {
      message = `${fields.section}.${fields.name}`;
    } else if (typeof fields.message === 'string') {
      message = fields.message;
    }
  }

  const text = message.trim().slice(0, 512);
  if (text.startsWith('bridge:')) {
    const saved = text.slice('bridge:'.length);
    if (Object.hasOwn(bridgeFailureActions, saved)) return saved as Reason;
  }
  const providerReason = providerReasons.get(code ?? text);
  if (providerReason) return providerReason;
  if (text === '[Bridge]: Secure cross-tab EVM submission locking is unavailable') return 'browser';
  if (text === 'Transaction sign visibility store is unavailable.') return 'prompt';
  if (text === 'Signing account is locked.' || text === 'Cannot sign with a locked key pair') return 'locked';
  if (text === 'A signing confirmation is already pending.') return 'pending';
  if (text === 'Change evm network in wallet') return 'network';
  if (
    text === 'Signing account is unavailable.' ||
    text === 'Signing context changed; review the transaction again.' ||
    text === 'Signing confirmation expired.' ||
    text === 'You should connect wallet' ||
    text === 'Connect account in ethereum wallet' ||
    text.startsWith('No signer specified') ||
    text.startsWith('Invalid signer interface') ||
    text.includes('is not allowed to interact with this extension') ||
    text.startsWith('Change account in external wallet to ') ||
    text.startsWith('Change account in ethereum wallet to ') ||
    text.startsWith('[Bridge]: Ethereum account changed')
  )
    return 'wallet';
  if (
    /^(?:cancelled|canceled|request rejected by user)[.!]?$/i.test(text) ||
    /^user (?:rejected|denied|cancelled|canceled)\b/i.test(text)
  )
    return 'canceled';
  if (
    /^(?:unavailable network|failed to fetch|network error|network request failed|disconnected|connection (?:closed|failed|lost)|request timed out|websocket is not connected|no response received from rpc endpoint)\b/i.test(
      text
    )
  )
    return 'connection';
  if (/^(?:insufficient funds for (?:gas|intrinsic transaction cost)|inability to pay some fees)/i.test(text))
    return 'fee';
  if (text.startsWith('[Bridge]: Approved Ethereum bridge ')) return 'mismatch';
  if (text.startsWith('[onEvmTransactionPending]: Ethereum transaction has failed status')) return 'reverted';
  if (text === '[Bridge]: Transaction was failed or canceled') return 'request';

  // The outgoing reducer wraps the original pallet error with the transaction ID.
  const dispatch = text.replace(/^\[Bridge\]: SORA transaction "[^"]+" failed: /, '');
  if (dispatch === 'bridgeProxy.TransferLimitReached') return 'limit';
  if (dispatch === 'bridgeProxy.NotEnoughLockedLiquidity') return 'liquidity';
  if (/^(?:tokens|balances|assets)\.(?:BalanceTooLow|InsufficientBalance|LiquidityRestrictions)$/.test(dispatch))
    return 'balance';
  if (dispatch === 'system.ExtrinsicFailed') return 'source';
  return 'unknown';
}
