import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Operation, type IBridgeTransaction } from '@/lib/substrate/sdk';
import { TBCD, XOR } from '@/lib/substrate/sdk/assets/consts';
import { EthAssetKind } from '@/lib/substrate/sdk/bridgeProxy/eth/consts';
import {
  getBlockEventsByTxIndex,
  getTransactionEvents,
  isDenominatedAsset,
  isOutgoingTransaction,
  isUnsignedTx,
  isWaitingForAction,
} from '@/utils/bridge/common/utils';
import * as eth from '@/utils/bridge/eth/utils';
import * as evm from '@/utils/bridge/evm/utils';
import * as sub from '@/utils/bridge/sub/utils';

const { events, extrinsics } = vi.hoisted(() => ({ events: vi.fn(), extrinsics: vi.fn() }));
vi.mock('@/lib/soraneo-wallet/src/api', async () => {
  const { createWalletMock } = await import('@tests/stubs/createWalletMock');
  const { api } = createWalletMock();
  return { api: { ...api, system: { ...api.system, getBlockEvents: events, getExtrinsicsFromBlock: extrinsics } } };
});
vi.mock('@/utils/ethers-util', () => ({ default: {} }));
vi.mock('@/lib/substrate/sdk', async () => {
  const sdk = await import('@stubs/sora-sdk');
  return {
    ...sdk,
    isEthOperation: (type: string) => type === sdk.Operation.EthBridgeOutgoing,
    isSubstrateOperation: (type: string) => type === sdk.Operation.SubstrateOutgoing,
  };
});
vi.mock('@/utils/bridge/eth/utils', () => ({
  isOutgoingTx: vi.fn(() => true),
  isUnsignedTx: vi.fn(() => false),
  isWaitingForAction: vi.fn(() => true),
}));
vi.mock('@/utils/bridge/evm/utils', () => ({
  isOutgoingTx: vi.fn(() => false),
  isUnsignedTx: vi.fn(() => true),
}));
vi.mock('@/utils/bridge/sub/utils', () => ({
  isOutgoingTx: vi.fn(() => true),
  isUnsignedTx: vi.fn(() => false),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('bridge denomination', () => {
  it('applies denomination only to XOR and TBCD', () => {
    expect(isDenominatedAsset(XOR.address)).toBe(true);
    expect(isDenominatedAsset(TBCD.address)).toBe(true);
    expect(isDenominatedAsset('0x0000000000000000000000000000000000000001')).toBe(false);
  });

  it('exempts only the current Thischain XOR registration from the Ethereum denomination', () => {
    expect(isDenominatedAsset(XOR.address, EthAssetKind.Thischain)).toBe(false);
    expect(isDenominatedAsset(XOR.address, EthAssetKind.SidechainOwned)).toBe(true);
    expect(isDenominatedAsset(TBCD.address, EthAssetKind.Thischain)).toBe(true);
  });
});

describe('bridge block events', () => {
  const chain = {} as Parameters<typeof getTransactionEvents>[2];

  /** Model just the phase and index used to associate an event with an extrinsic. */
  function blockEvent(index: number, isApplyExtrinsic = true) {
    return { phase: { isApplyExtrinsic, asApplyExtrinsic: { toNumber: () => index } } };
  }

  it('filters by extrinsic index and ignores initialization events', async () => {
    const matching = blockEvent(2);
    events.mockResolvedValueOnce([matching, blockEvent(1), blockEvent(2, false)]);

    await expect(getBlockEventsByTxIndex('0xblock', 2, chain)).resolves.toEqual([matching]);
    expect(events).toHaveBeenCalledWith('0xblock', chain);
  });

  it('resolves the matching extrinsic and returns only its events', async () => {
    const matching = blockEvent(1);
    extrinsics.mockResolvedValueOnce([{ hash: '0xfirst' }, { hash: '0xtarget' }]);
    events.mockResolvedValueOnce([matching, blockEvent(1, false), blockEvent(0)]);

    await expect(getTransactionEvents('0xblock', '0xtarget', chain)).resolves.toEqual([matching]);
    expect(extrinsics).toHaveBeenCalledWith('0xblock', chain);
    expect(events).toHaveBeenCalledWith('0xblock', chain);
  });

  it('rejects a missing extrinsic without querying block events', async () => {
    extrinsics.mockResolvedValueOnce([{ hash: '0xother' }]);
    await expect(getTransactionEvents('0xblock', '0xtarget', chain)).rejects.toThrow(
      'Unable to find extrinsic "0xtarget" in block "0xblock"'
    );
    expect(events).not.toHaveBeenCalled();
  });
});

describe('bridge operation routing', () => {
  it.each([
    [Operation.EthBridgeOutgoing, eth, true, false, true],
    [Operation.EvmIncoming, evm, false, true, false],
    [Operation.SubstrateOutgoing, sub, true, false, false],
  ] as const)('delegates %s to its own bridge', (type, bridge, outgoing, unsigned, waiting) => {
    const tx = { type } as IBridgeTransaction;
    expect(isOutgoingTransaction(tx)).toBe(outgoing);
    expect(isUnsignedTx(tx)).toBe(unsigned);
    expect(isWaitingForAction(tx)).toBe(waiting);
    expect(bridge.isOutgoingTx).toHaveBeenCalledWith(tx);
    expect(bridge.isUnsignedTx).toHaveBeenCalledWith(tx);
    expect(eth.isWaitingForAction).toHaveBeenCalledTimes(waiting ? 1 : 0);
  });

  it.each([null, { type: Operation.Transfer } as unknown as IBridgeTransaction])('uses safe defaults for %o', (tx) => {
    expect(isOutgoingTransaction(tx)).toBe(false);
    expect(isUnsignedTx(tx)).toBe(true);
    expect(isWaitingForAction(tx)).toBe(false);
  });
});
