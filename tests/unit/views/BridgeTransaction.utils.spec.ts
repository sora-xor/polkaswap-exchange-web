import { describe, expect, it } from 'vitest';

import {
  buildBridgeAddressAriaLabel,
  ETH_BRIDGE_APPROVAL_ALLOWANCE_MS,
  formatBridgeCountdown,
  getEthBridgeApprovalDelayEstimate,
  isBridgeWaitingForSoraConfirmation,
  requiresBridgeExternalAccountMatch,
  requiresBridgeExternalNetworkMatch,
  resolveBridgePendingNetworkName,
} from '@/features/bridge/pages/bridgeTransactionPage.utils';
import { ETH_BRIDGE_STATES } from '@/utils/bridge/eth/constants';

describe('bridgeTransactionPage.utils', () => {
  it('builds bridge address labels with explicit direction and network context', () => {
    expect(buildBridgeAddressAriaLabel('From', 'SORA Account address')).toBe('From: SORA Account address');
    expect(buildBridgeAddressAriaLabel(' To ', ' Ethereum Account address ')).toBe('To: Ethereum Account address');
  });

  it('omits empty address label parts', () => {
    expect(buildBridgeAddressAriaLabel('', 'SORA Account address')).toBe('SORA Account address');
    expect(buildBridgeAddressAriaLabel('From', '')).toBe('From');
  });

  it('requires the external signer only for EVM phases and unsigned incoming Substrate transfers', () => {
    expect(
      requiresBridgeExternalAccountMatch({
        isEvmTransaction: true,
        isSubTransaction: false,
        isOutgoing: true,
        isUnsigned: false,
      })
    ).toBe(true);
    expect(
      requiresBridgeExternalAccountMatch({
        isEvmTransaction: false,
        isSubTransaction: true,
        isOutgoing: false,
        isUnsigned: true,
      })
    ).toBe(true);
    expect(
      requiresBridgeExternalAccountMatch({
        isEvmTransaction: false,
        isSubTransaction: true,
        isOutgoing: true,
        isUnsigned: true,
      })
    ).toBe(false);
    expect(
      requiresBridgeExternalAccountMatch({
        isEvmTransaction: false,
        isSubTransaction: true,
        isOutgoing: false,
        isUnsigned: false,
      })
    ).toBe(false);
  });

  it('identifies legacy ETH bridge states that still wait on SORA confirmation', () => {
    expect(isBridgeWaitingForSoraConfirmation(ETH_BRIDGE_STATES.SORA_SUBMITTED)).toBe(true);
    expect(isBridgeWaitingForSoraConfirmation(ETH_BRIDGE_STATES.SORA_PENDING)).toBe(true);
    expect(isBridgeWaitingForSoraConfirmation(ETH_BRIDGE_STATES.EVM_PENDING)).toBe(false);
  });

  it.each([
    [ETH_BRIDGE_STATES.INITIAL, false],
    [ETH_BRIDGE_STATES.SORA_SUBMITTED, false],
    [ETH_BRIDGE_STATES.SORA_PENDING, false],
    [ETH_BRIDGE_STATES.EVM_SUBMITTED, true],
    [ETH_BRIDGE_STATES.EVM_REJECTED, true],
    [ETH_BRIDGE_STATES.EVM_PENDING, false],
    [ETH_BRIDGE_STATES.EVM_COMMITED, false],
  ])('requires the outgoing Ethereum network in %s only when confirmation is needed', (transactionState, required) => {
    expect(
      requiresBridgeExternalNetworkMatch({
        isEvmTransaction: true,
        isOutgoing: true,
        isUnsigned: false,
        transactionState,
      })
    ).toBe(required);
  });

  it('requires the incoming source network before signing but permits submitted transfer tracking', () => {
    const incoming = { isEvmTransaction: true, isOutgoing: false, transactionState: 'Pending' };

    expect(requiresBridgeExternalNetworkMatch({ ...incoming, isUnsigned: true })).toBe(true);
    expect(requiresBridgeExternalNetworkMatch({ ...incoming, isUnsigned: false })).toBe(false);
    expect(
      requiresBridgeExternalNetworkMatch({
        isEvmTransaction: false,
        isOutgoing: true,
        isUnsigned: false,
        transactionState: ETH_BRIDGE_STATES.EVM_REJECTED,
      })
    ).toBe(false);
  });

  it('resolves the pending network for legacy ETH bridge phases', () => {
    const base = {
      isOutgoing: true,
      internalNetworkName: 'SORA',
      externalNetworkName: 'Ethereum',
    };

    expect(
      resolveBridgePendingNetworkName({
        ...base,
        transactionState: ETH_BRIDGE_STATES.SORA_PENDING,
      })
    ).toBe('SORA');
    expect(
      resolveBridgePendingNetworkName({
        ...base,
        transactionState: ETH_BRIDGE_STATES.EVM_PENDING,
      })
    ).toBe('Ethereum');
  });

  it('falls back to the source network for single-step pending bridge states', () => {
    expect(
      resolveBridgePendingNetworkName({
        transactionState: 'Pending',
        isOutgoing: true,
        internalNetworkName: 'SORA',
        externalNetworkName: 'Ethereum',
      })
    ).toBe('SORA');
    expect(
      resolveBridgePendingNetworkName({
        transactionState: 'Pending',
        isOutgoing: false,
        internalNetworkName: 'SORA',
        externalNetworkName: 'Ethereum',
      })
    ).toBe('Ethereum');
  });

  describe('getEthBridgeApprovalDelayEstimate', () => {
    const delayMs = 120_000;
    const totalMs = delayMs + ETH_BRIDGE_APPROVAL_ALLOWANCE_MS;

    it('counts SORA blocks since finality was seen against the delay plus the allowance', () => {
      expect(getEthBridgeApprovalDelayEstimate({ delayMs, startBlock: 100, currentBlock: 100 })).toEqual({
        percent: 0,
        remainingMs: totalMs,
      });
      expect(getEthBridgeApprovalDelayEstimate({ delayMs, startBlock: 100, currentBlock: 110 })).toEqual({
        percent: 40,
        remainingMs: totalMs - 60_000,
      });
    });

    it('never counts more time than passed between the two blocks arriving', () => {
      // Ten blocks arrived within 12 s (a node catching up): only 12 s count.
      expect(
        getEthBridgeApprovalDelayEstimate({ delayMs, startBlock: 100, currentBlock: 110, maxElapsedMs: 12_000 })
      ).toEqual({ percent: 8, remainingMs: totalMs - 12_000 });
      // Slower blocks than 6 s: the block count is the smaller one.
      expect(
        getEthBridgeApprovalDelayEstimate({ delayMs, startBlock: 100, currentBlock: 110, maxElapsedMs: 90_000 })
      ).toEqual({ percent: 40, remainingMs: totalMs - 60_000 });
      // A current block that arrived before the start, or an unusable time, counts as no time.
      expect(
        getEthBridgeApprovalDelayEstimate({ delayMs, startBlock: 100, currentBlock: 110, maxElapsedMs: -5 })
      ).toEqual({ percent: 0, remainingMs: totalMs });
      expect(
        getEthBridgeApprovalDelayEstimate({ delayMs, startBlock: 100, currentBlock: 110, maxElapsedMs: Number.NaN })
      ).toEqual({ percent: 0, remainingMs: totalMs });
    });

    it('stops at 100% with nothing remaining once the estimate has passed', () => {
      expect(getEthBridgeApprovalDelayEstimate({ delayMs, startBlock: 100, currentBlock: 125 })).toEqual({
        percent: 100,
        remainingMs: 0,
      });
      expect(getEthBridgeApprovalDelayEstimate({ delayMs, startBlock: 100, currentBlock: 5_000 })).toEqual({
        percent: 100,
        remainingMs: 0,
      });
    });

    it('treats a live block behind the start block as no progress', () => {
      expect(getEthBridgeApprovalDelayEstimate({ delayMs, startBlock: 100, currentBlock: 90 })).toEqual({
        percent: 0,
        remainingMs: totalMs,
      });
    });

    it('honours custom block time and allowance', () => {
      expect(
        getEthBridgeApprovalDelayEstimate({
          delayMs: 60_000,
          startBlock: 10,
          currentBlock: 13,
          blockTimeMs: 10_000,
          allowanceMs: 0,
        })
      ).toEqual({ percent: 50, remainingMs: 30_000 });
    });

    it('returns null without a delay, a start block or a live block', () => {
      expect(getEthBridgeApprovalDelayEstimate({ delayMs: 0, startBlock: 100, currentBlock: 110 })).toBeNull();
      expect(getEthBridgeApprovalDelayEstimate({ delayMs, startBlock: 0, currentBlock: 110 })).toBeNull();
      expect(getEthBridgeApprovalDelayEstimate({ delayMs, startBlock: 100, currentBlock: 0 })).toBeNull();
      expect(getEthBridgeApprovalDelayEstimate({ delayMs: Number.NaN, startBlock: 100, currentBlock: 110 })).toBeNull();
    });
  });

  describe('formatBridgeCountdown', () => {
    it('formats minutes and zero-padded seconds, rounding up', () => {
      expect(formatBridgeCountdown(150_000)).toBe('2:30');
      expect(formatBridgeCountdown(59_001)).toBe('1:00');
      expect(formatBridgeCountdown(5_000)).toBe('0:05');
      expect(formatBridgeCountdown(1)).toBe('0:01');
    });

    it('never goes below 0:00', () => {
      expect(formatBridgeCountdown(0)).toBe('0:00');
      expect(formatBridgeCountdown(-3_000)).toBe('0:00');
      expect(formatBridgeCountdown(Number.NaN)).toBe('0:00');
    });
  });
});
