import type { TransactionReceipt, TransactionResponse } from 'ethers';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { IBridgeTransaction } from '@/lib/substrate/sdk';
import {
  getEvmTransactionFee,
  getEvmTransactionReceiptByHash,
  onEvmTransactionPending,
  waitForEvmTransactionMined,
} from '@/utils/bridge/common/utils';

const provider = vi.hoisted(() => ({
  calcEvmFee: vi.fn((price: bigint, amount: bigint) => `fee(${price},${amount})`),
  getBlockNumber: vi.fn(async () => 100),
  getEvmTransaction: vi.fn(),
  getEvmTransactionReceipt: vi.fn(),
}));
vi.mock('@/utils/ethers-util', () => ({ default: provider }));
vi.mock('@/utils/bridge/eth/utils', () => ({}));
vi.mock('@/utils/bridge/evm/utils', () => ({}));
vi.mock('@/utils/bridge/sub/utils', () => ({}));

const receipt = { fee: 777n, from: '0xabc', blockNumber: 321, blockHash: '0xblock', status: 1 };
const metadata = { externalNetworkFee: '777', externalBlockHeight: 321, externalBlockId: '0xblock' };
const update = vi.fn();

/** Return a replaceable transfer with a controllable receipt or wait failure. */
function transaction(wait = vi.fn().mockResolvedValue(receipt), overrides: Partial<TransactionResponse> = {}) {
  return {
    hash: '0xoriginal',
    to: '0xbridge',
    data: '0xabcdef',
    value: 0n,
    gasPrice: 2n,
    gasLimit: 3n,
    blockNumber: 10,
    replaceableTransaction: vi.fn(() => ({ wait })),
    ...overrides,
  } as TransactionResponse;
}

/** Ethers reports a replacement by rejecting the original wait with the replacement response. */
function replacedBy(replacement: TransactionResponse, cancelled = false) {
  const error = Object.assign(new Error('replaced'), {
    code: 'TRANSACTION_REPLACED',
    reason: cancelled ? 'cancelled' : 'repriced',
    cancelled,
    replacement,
  });
  return transaction(vi.fn().mockRejectedValue(error), { blockNumber: null });
}

/** Track only the external hash, keeping all history writes observable. */
function pending(externalHash: string | undefined) {
  return onEvmTransactionPending('tx-id', () => ({ externalHash }) as IBridgeTransaction, update);
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe('EVM receipt metadata', () => {
  it('calculates mined fees from gas used and pending fees from the limit', () => {
    expect(getEvmTransactionFee({ gasPrice: 123n, gasUsed: 456n } as TransactionReceipt)).toBe('fee(123,456)');
    expect(provider.calcEvmFee).toHaveBeenCalledWith(123n, 456n);
    expect(getEvmTransactionFee(transaction(undefined, { gasPrice: 123n, gasLimit: 21000n }))).toBe('fee(123,21000)');
    expect(provider.calcEvmFee).toHaveBeenCalledWith(123n, 21000n);
  });

  it('converts a receipt fee to exact decimal text and tolerates an absent status', async () => {
    provider.getEvmTransactionReceipt.mockResolvedValue({ ...receipt, status: undefined });
    await expect(getEvmTransactionReceiptByHash('0xhash')).resolves.toEqual({
      fee: '777',
      from: '0xabc',
      blockNumber: 321,
      blockHash: '0xblock',
    });
  });

  it('returns null after a failed receipt lookup', async () => {
    provider.getEvmTransactionReceipt.mockRejectedValue(new Error('missing receipt'));
    await expect(getEvmTransactionReceiptByHash('0xmissing')).resolves.toBeNull();
  });

  it.each([{ fee: null }, { blockNumber: null }, { blockHash: '' }])(
    'rejects an incomplete receipt with %o',
    async (invalid) => {
      provider.getEvmTransactionReceipt.mockResolvedValue({ ...receipt, ...invalid });
      await expect(getEvmTransactionReceiptByHash('0xhash')).resolves.toBeNull();
    }
  );
});

describe('waiting for EVM transactions', () => {
  it('rejects an empty transaction', async () => {
    await expect(waitForEvmTransactionMined(null)).rejects.toThrow('[waitForEvmTransactionMined]: tx cannot be empty!');
  });

  it.each([55, null, 0])('waits from block %s or the current height when absent', async (blockNumber) => {
    const wait = vi.fn().mockResolvedValue(receipt);
    const tx = transaction(wait, { blockNumber });
    await expect(waitForEvmTransactionMined(tx)).resolves.toBe(receipt);
    expect(tx.replaceableTransaction).toHaveBeenCalledWith(blockNumber ?? 100);
    expect(provider.getBlockNumber).toHaveBeenCalledTimes(blockNumber === null ? 1 : 0);
    expect(wait).toHaveBeenCalledOnce();
  });

  it('follows a repriced transaction and reports the replacement', async () => {
    const replacement = transaction(undefined, {
      hash: '0xreplacement',
      blockNumber: 77,
      to: '0xBRIDGE',
      data: '0xABCDEF',
    });
    const original = replacedBy(replacement);
    const callback = vi.fn();
    await expect(waitForEvmTransactionMined(original, callback)).resolves.toBe(receipt);
    expect(provider.getBlockNumber).toHaveBeenCalledOnce();
    expect(original.replaceableTransaction).toHaveBeenCalledWith(100);
    expect(callback).toHaveBeenCalledWith(replacement);
    expect(replacement.replaceableTransaction).toHaveBeenCalledWith(77);
  });

  it.each([
    ['cancellation', {}, true],
    ['recipient', { to: '0xuser' }, false],
    ['calldata', { data: '0xdifferent' }, false],
    ['value', { value: 1n }, false],
  ] as const)('rejects a changed %s before following a replacement', async (_, changes, cancelled) => {
    const replacement = transaction(undefined, { hash: '0xreplacement', ...changes });
    const callback = vi.fn();
    await expect(waitForEvmTransactionMined(replacedBy(replacement, cancelled), callback)).rejects.toThrow(
      '[waitForEvmTransactionMined]: EVM transaction 0xoriginal was replaced by a different transaction'
    );
    expect(callback).not.toHaveBeenCalled();
    expect(replacement.replaceableTransaction).not.toHaveBeenCalled();
  });

  it('rethrows unrelated wait failures', async () => {
    const timeout = new Error('rpc timeout');
    await expect(waitForEvmTransactionMined(transaction(vi.fn().mockRejectedValue(timeout)))).rejects.toBe(timeout);
  });
});

describe('pending EVM transactions', () => {
  it.each(['', undefined])('rejects a missing hash %o before accessing the provider', async (hash) => {
    await expect(pending(hash)).rejects.toThrow('[onEvmTransactionPending] Evm transaction hash is empty');
    expect(update).not.toHaveBeenCalled();
    expect(provider.getEvmTransaction).not.toHaveBeenCalled();
  });

  it('records mined metadata without requesting the receipt again', async () => {
    provider.getEvmTransaction.mockResolvedValue(transaction());
    await pending('0xoriginal');
    expect(provider.getEvmTransaction).toHaveBeenCalledWith('0xoriginal');
    expect(provider.getEvmTransactionReceipt).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith('tx-id', metadata);
  });

  it.each([true, false])(
    'persists the replacement hash before receipt metadata with direct receipt %s',
    async (direct) => {
      const replacement = transaction(vi.fn().mockResolvedValue(direct ? receipt : null), { hash: '0xreplacement' });
      provider.getEvmTransaction.mockResolvedValue(replacedBy(replacement));
      provider.getEvmTransactionReceipt.mockResolvedValue(receipt);
      await pending('0xoriginal');
      if (direct) expect(provider.getEvmTransactionReceipt).not.toHaveBeenCalled();
      else expect(provider.getEvmTransactionReceipt).toHaveBeenCalledWith('0xreplacement');
      expect(update).toHaveBeenNthCalledWith(1, 'tx-id', {
        externalHash: '0xreplacement',
        externalNetworkFee: 'fee(2,3)',
      });
      expect(update).toHaveBeenNthCalledWith(2, 'tx-id', metadata);
    }
  );

  it('does not persist a replacement with different bridge calldata', async () => {
    const replacement = transaction(undefined, { hash: '0xreplacement', data: '0xdifferent' });
    provider.getEvmTransaction.mockResolvedValue(replacedBy(replacement));
    await expect(pending('0xoriginal')).rejects.toThrow(
      'EVM transaction 0xoriginal was replaced by a different transaction'
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('falls back to the receipt when the transaction response is unavailable', async () => {
    provider.getEvmTransaction.mockResolvedValue(null);
    provider.getEvmTransactionReceipt.mockResolvedValue(receipt);
    await pending('0xmined');
    expect(provider.getEvmTransactionReceipt).toHaveBeenCalledWith('0xmined');
    expect(update).toHaveBeenCalledWith('tx-id', metadata);
  });

  it('preserves the external hash when no receipt can be found', async () => {
    provider.getEvmTransaction.mockResolvedValue(transaction(vi.fn().mockResolvedValue(null)));
    provider.getEvmTransactionReceipt.mockResolvedValue(null);
    await expect(pending('0xmissing')).rejects.toThrow(
      '[onEvmTransactionPending]: Ethereum transaction receipt not found, hash: 0xmissing.'
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('records failed receipt metadata before surfacing the failure', async () => {
    provider.getEvmTransaction.mockResolvedValue(transaction(vi.fn().mockResolvedValue({ ...receipt, status: 0 })));
    await expect(pending('0xfailed')).rejects.toThrow(
      '[onEvmTransactionPending]: Ethereum transaction has failed status, hash: 0xfailed.'
    );
    expect(update).toHaveBeenCalledWith('tx-id', metadata);
  });
});
