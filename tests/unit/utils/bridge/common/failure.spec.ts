import { describe, expect, it } from 'vitest';
import { bridgeFailureActions, bridgeFailureReason, bridgeProviderCode } from '@/utils/bridge/common/failure';
import { EVM_SUBMISSION_LOCK_UNAVAILABLE } from '@/utils/bridge/eth/submissionLock';
import en from '@/lang/en.json';

describe('bridge failure guidance', () => {
  it.each([
    ['Cancelled', 'canceled', 'confirm'],
    ['User rejected the request.', 'canceled', 'confirm'],
    [{ code: 4001 }, 'canceled', 'confirm'],
    ['ACTION_REJECTED', 'canceled', 'confirm'],
    ['bridge:canceled', 'canceled', 'confirm'],
    [{ code: 'ACTION_REJECTED', reason: 'pending' }, 'pending', 'resolvePending'],
    [{ code: 'UNKNOWN_ERROR', info: { error: { code: -32002 } } }, 'pending', 'resolvePending'],
    ['A signing confirmation is already pending.', 'pending', 'resolvePending'],
    [EVM_SUBMISSION_LOCK_UNAVAILABLE, 'browser', 'updateBrowser'],
    ['[Bridge]: Secure cross-tab EVM submission locking is unavailable', 'browser', 'updateBrowser'],
    ['Transaction sign visibility store is unavailable.', 'prompt', 'updateBrowser'],
    ['Signing account is locked.', 'locked', 'reconnect'],
    ['Cannot sign with a locked key pair', 'locked', 'reconnect'],
    ['No signer specified, please pass a keyring', 'wallet', 'reconnect'],
    ['Signing account is unavailable.', 'wallet', 'reconnect'],
    ['Signing context changed; review the transaction again.', 'wallet', 'reconnect'],
    ['Change account in ethereum wallet to 0x123', 'wallet', 'reconnect'],
    ['Change evm network in wallet', 'network', 'switchNetwork'],
    [{ error: { code: 4901 } }, 'network', 'switchNetwork'],
    ['Failed to fetch', 'connection', 'restore'],
    ['WebSocket is not connected', 'connection', 'restore'],
    ['No response received from RPC endpoint in 60s', 'connection', 'restore'],
    ['TIMEOUT', 'connection', 'restore'],
    ['INSUFFICIENT_FUNDS', 'fee', 'checkFee'],
    [{ section: 'tokens', name: 'BalanceTooLow' }, 'balance', 'checkBalance'],
    ['[Bridge]: SORA transaction "0xabc" failed: bridgeProxy.TransferLimitReached', 'limit', 'wait'],
    ['bridgeProxy.NotEnoughLockedLiquidity', 'liquidity', 'wait'],
    ['[Bridge]: Approved Ethereum bridge recipient does not match the transaction', 'mismatch', 'support'],
    ['[Bridge]: Transaction was failed or canceled', 'request', 'support'],
    ['[onEvmTransactionPending]: Ethereum transaction has failed status, hash: 0x123.', 'reverted', 'checkHistory'],
    ['system.ExtrinsicFailed', 'source', 'support'],
    ['bridge:reverted', 'reverted', 'checkHistory'],
  ] as const)('maps %j to localized guidance', (failure, reason, action) => {
    expect(bridgeFailureReason(failure)).toBe(reason);
    expect(bridgeFailureActions[reason]).toBe(action);
    expect(en.bridgeTransaction.failure[reason]).toBeTruthy();
    expect(en.bridgeTransaction.failure[action]).toBeTruthy();
  });

  it.each([
    null,
    undefined,
    '',
    'Not canceled',
    'bridge:__proto__',
    'bridge:confirm',
    { code: 'CALL_EXCEPTION' },
    '<script>Cancelled</script>',
    { section: {}, name: 42 },
  ])('uses neutral guidance when no specific reason is known (%j)', (error) => {
    expect(bridgeFailureReason(error)).toBe('unknown');
    expect(bridgeFailureActions.unknown).toBe('checkHistory');
  });

  it('does not coerce arbitrary provider data to a code', () => {
    expect(bridgeProviderCode({ code: { toString: () => '4001' } })).toBeUndefined();
    expect(bridgeProviderCode({ code: 'UNKNOWN_ERROR', error: { code: 4100 } })).toBe('4100');
  });
});
