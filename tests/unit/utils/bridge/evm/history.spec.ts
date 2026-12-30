import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Operation, TransactionStatus } from '@/lib/substrate/sdk';
import { BridgeNetworkType, BridgeTxStatus } from '@/lib/substrate/sdk/bridgeProxy/consts';

import {
  bridgeApi as evmBridgeApiMock,
  getHistoryPagedMock,
  historyElementsFilterMock,
  historyPage,
  indexer,
  parseTransactionAsHistoryItemMock,
  resetBridgeHistory,
} from '@stubs/bridgeHistory';

vi.mock('@/lib/soraneo-wallet/src/services/indexer', () => ({ getCurrentIndexer: () => indexer }));
vi.mock('@/utils/bridge/evm/api', () => ({
  evmBridgeApi: evmBridgeApiMock,
}));

import { EvmBridgeHistory, updateEvmBridgeHistory } from '@/utils/bridge/evm/classes/history';

describe('EvmBridgeHistory', () => {
  beforeEach(resetBridgeHistory);

  it('retains the saved cursor and explicit bridge state when a row has no valid timestamp', async () => {
    evmBridgeApiMock.storage.evmBridgeHistorySyncTimestamp = '60';
    getHistoryPagedMock.mockResolvedValueOnce(historyPage([{ id: 'pending', timestamp: Number.MAX_SAFE_INTEGER }]));
    parseTransactionAsHistoryItemMock.mockResolvedValueOnce({
      id: 'pending',
      type: Operation.EvmOutgoing,
      externalNetwork: 111,
      status: TransactionStatus.Finalized,
      transactionState: BridgeTxStatus.Pending,
    });

    await new EvmBridgeHistory().updateAccountHistory('sora-address', 111);

    expect(historyElementsFilterMock).toHaveBeenCalledWith(expect.objectContaining({ timestamp: 60 }));
    expect(evmBridgeApiMock.storage.evmBridgeHistorySyncTimestamp).toBe('60');
    expect(evmBridgeApiMock.history.pending.transactionState).toBe(BridgeTxStatus.Pending);
  });

  it('restores EVM bridge history from Polkaswap indexer bridgeProxy records', async () => {
    const updateCallback = vi.fn();

    getHistoryPagedMock.mockResolvedValueOnce(historyPage([{ id: 'tx-1', timestamp: 10 }]));
    parseTransactionAsHistoryItemMock.mockResolvedValueOnce({
      id: 'tx-1',
      txId: 'tx-1',
      type: Operation.EvmOutgoing,
      status: TransactionStatus.Finalized,
      externalNetwork: 111,
    });

    await new EvmBridgeHistory().updateAccountHistory('sora-address', 111, {}, updateCallback);

    expect(historyElementsFilterMock).toHaveBeenCalledWith({
      address: 'sora-address',
      operations: [Operation.EvmOutgoing, Operation.EvmIncoming],
      timestamp: 0,
    });
    expect(evmBridgeApiMock.saveHistory).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'tx-1',
        externalNetwork: 111,
        externalNetworkType: BridgeNetworkType.Evm,
        transactionState: BridgeTxStatus.Done,
      })
    );
    expect(updateCallback).toHaveBeenCalled();
    expect(evmBridgeApiMock.accountStorage.set).toHaveBeenCalledWith('evmBridgeHistorySyncTimestamp', 10);
  });

  it('paginates restore results and ignores malformed or non-EVM records', async () => {
    const updateCallback = vi.fn();

    getHistoryPagedMock
      .mockResolvedValueOnce(
        historyPage(
          [
            { id: 'tx-1', timestamp: 20 },
            { id: 'malformed', timestamp: 19 },
          ],
          'cursor-1'
        )
      )
      .mockResolvedValueOnce(historyPage([{ id: 'wrong-operation', timestamp: 18 }]));
    parseTransactionAsHistoryItemMock
      .mockResolvedValueOnce({
        id: 'tx-1',
        txId: 'tx-1',
        type: Operation.EvmIncoming,
        status: TransactionStatus.Error,
        externalNetwork: 111,
      })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'wrong-operation',
        type: Operation.Swap,
        status: TransactionStatus.Finalized,
        externalNetwork: 111,
      });

    await new EvmBridgeHistory().updateAccountHistory('sora-address', 111, {}, updateCallback);

    expect(getHistoryPagedMock).toHaveBeenNthCalledWith(1, {
      after: '',
      filter: {
        address: 'sora-address',
        operations: [Operation.EvmOutgoing, Operation.EvmIncoming],
        timestamp: 0,
      },
      first: 100,
    });
    expect(getHistoryPagedMock).toHaveBeenNthCalledWith(2, {
      after: 'cursor-1',
      filter: {
        address: 'sora-address',
        operations: [Operation.EvmOutgoing, Operation.EvmIncoming],
        timestamp: 0,
      },
      first: 100,
    });
    expect(evmBridgeApiMock.saveHistory).toHaveBeenCalledTimes(1);
    expect(evmBridgeApiMock.saveHistory).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'tx-1',
        transactionState: BridgeTxStatus.Failed,
      })
    );
    expect(updateCallback).toHaveBeenCalledTimes(1);
    expect(evmBridgeApiMock.accountStorage.set).toHaveBeenCalledWith('evmBridgeHistorySyncTimestamp', 20);
  });

  it('stops pagination cleanly when the indexer response disappears mid-restore', async () => {
    getHistoryPagedMock
      .mockResolvedValueOnce(historyPage([{ id: 'tx-1', timestamp: 15 }], 'cursor-1'))
      .mockResolvedValueOnce(null);

    const history = await new EvmBridgeHistory().fetchHistoryElements('sora-address', 12);

    expect(history).toEqual([{ id: 'tx-1', timestamp: 15 }]);
    expect(getHistoryPagedMock).toHaveBeenNthCalledWith(2, {
      after: 'cursor-1',
      filter: {
        address: 'sora-address',
        operations: [Operation.EvmOutgoing, Operation.EvmIncoming],
        timestamp: 12,
      },
      first: 100,
    });
  });

  it('stops pagination when the indexer repeats a cursor', async () => {
    getHistoryPagedMock
      .mockResolvedValueOnce(historyPage([{ id: 'tx-1', timestamp: 17 }], 'cursor-1'))
      .mockResolvedValueOnce(historyPage([{ id: 'tx-2', timestamp: 16 }], 'cursor-1'));

    const history = await new EvmBridgeHistory().fetchHistoryElements('sora-address');

    expect(history).toEqual([
      { id: 'tx-1', timestamp: 17 },
      { id: 'tx-2', timestamp: 16 },
    ]);
    expect(getHistoryPagedMock).toHaveBeenCalledTimes(2);
  });

  it('treats malformed page edges as an empty page instead of throwing', async () => {
    getHistoryPagedMock.mockResolvedValueOnce({
      edges: null,
      pageInfo: { hasNextPage: false, endCursor: '' },
    });

    await expect(new EvmBridgeHistory().fetchHistoryElements('sora-address')).resolves.toEqual([]);
  });

  it('skips cross-network, in-progress, and finalized local bridge history', async () => {
    const updateCallback = vi.fn();

    evmBridgeApiMock.history = {
      pendingLocal: { id: 'pendingLocal', hash: '0xpending-request', externalNetwork: 111 },
      doneLocal: {
        id: 'doneLocal',
        hash: '0xdone-request',
        externalNetwork: 111,
        transactionState: BridgeTxStatus.Done,
      },
    };
    getHistoryPagedMock.mockResolvedValueOnce(
      historyPage([
        { id: 'other-network', timestamp: 31 },
        { id: 'pending-indexer', timestamp: 30 },
        { id: 'done-indexer', timestamp: 29 },
        { id: 'fresh', timestamp: 28 },
      ])
    );
    parseTransactionAsHistoryItemMock
      .mockResolvedValueOnce({
        id: 'other-network',
        type: Operation.EvmOutgoing,
        status: TransactionStatus.Finalized,
        externalNetwork: 222,
      })
      .mockResolvedValueOnce({
        id: 'pending-indexer',
        type: Operation.EvmOutgoing,
        hash: '0xpending-request',
        status: TransactionStatus.Finalized,
        externalNetwork: 111,
      })
      .mockResolvedValueOnce({
        id: 'done-indexer',
        type: Operation.EvmIncoming,
        hash: '0xdone-request',
        status: TransactionStatus.Finalized,
        externalNetwork: 111,
      })
      .mockResolvedValueOnce({
        id: 'fresh',
        type: Operation.EvmIncoming,
        status: TransactionStatus.Finalized,
        externalNetwork: 111,
      });

    await new EvmBridgeHistory().updateAccountHistory('sora-address', 111, { pendingLocal: true }, updateCallback);

    expect(evmBridgeApiMock.saveHistory).toHaveBeenCalledTimes(1);
    expect(evmBridgeApiMock.saveHistory).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'fresh',
        externalNetwork: 111,
        transactionState: BridgeTxStatus.Done,
      })
    );
    expect(evmBridgeApiMock.history).toEqual({
      pendingLocal: { id: 'pendingLocal', hash: '0xpending-request', externalNetwork: 111 },
      doneLocal: {
        id: 'doneLocal',
        hash: '0xdone-request',
        externalNetwork: 111,
        transactionState: BridgeTxStatus.Done,
      },
      fresh: expect.objectContaining({ id: 'fresh' }),
    });
    expect(updateCallback).toHaveBeenCalledTimes(1);
  });

  it('does not let same-hash local history from another EVM network suppress restore', async () => {
    const updateCallback = vi.fn();

    evmBridgeApiMock.history = {
      doneOtherNetwork: {
        id: 'doneOtherNetwork',
        hash: '0xshared-done-request',
        externalNetwork: 222,
        transactionState: BridgeTxStatus.Done,
      },
      pendingOtherNetwork: {
        id: 'pendingOtherNetwork',
        hash: '0xshared-pending-request',
        externalNetwork: 222,
      },
    };
    getHistoryPagedMock.mockResolvedValueOnce(
      historyPage([
        { id: 'selected-done-hash', timestamp: 33 },
        { id: 'selected-pending-hash', timestamp: 32 },
      ])
    );
    parseTransactionAsHistoryItemMock
      .mockResolvedValueOnce({
        id: 'selected-done-hash',
        type: Operation.EvmIncoming,
        hash: '0xshared-done-request',
        status: TransactionStatus.Finalized,
        externalNetwork: 111,
      })
      .mockResolvedValueOnce({
        id: 'selected-pending-hash',
        type: Operation.EvmOutgoing,
        hash: '0xshared-pending-request',
        status: TransactionStatus.Finalized,
        externalNetwork: 111,
      });

    await new EvmBridgeHistory().updateAccountHistory(
      'sora-address',
      111,
      { pendingOtherNetwork: true },
      updateCallback
    );

    expect(evmBridgeApiMock.saveHistory).toHaveBeenCalledTimes(2);
    expect(evmBridgeApiMock.saveHistory).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ id: 'selected-done-hash', externalNetwork: 111 })
    );
    expect(evmBridgeApiMock.saveHistory).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ id: 'selected-pending-hash', externalNetwork: 111 })
    );
    expect(updateCallback).toHaveBeenCalledTimes(2);
  });

  it('deduplicates repeated indexer records from the same restore batch', async () => {
    const updateCallback = vi.fn();

    getHistoryPagedMock.mockResolvedValueOnce(
      historyPage([
        { id: 'first-copy', timestamp: 41 },
        { id: 'duplicate-copy', timestamp: 40 },
      ])
    );
    parseTransactionAsHistoryItemMock
      .mockResolvedValueOnce({
        id: 'first-copy',
        txId: 'first-copy',
        hash: '0xsame-request',
        type: Operation.EvmOutgoing,
        status: TransactionStatus.Finalized,
        externalNetwork: 111,
      })
      .mockResolvedValueOnce({
        id: 'duplicate-copy',
        txId: 'duplicate-copy',
        hash: '0xsame-request',
        type: Operation.EvmOutgoing,
        status: TransactionStatus.Finalized,
        externalNetwork: 111,
      });

    await new EvmBridgeHistory().updateAccountHistory('sora-address', 111, {}, updateCallback);

    expect(evmBridgeApiMock.saveHistory).toHaveBeenCalledTimes(1);
    expect(evmBridgeApiMock.saveHistory).toHaveBeenCalledWith(expect.objectContaining({ id: 'first-copy' }));
    expect(evmBridgeApiMock.history).toEqual({
      'first-copy': expect.objectContaining({
        id: 'first-copy',
        hash: '0xsame-request',
      }),
    });
    expect(updateCallback).toHaveBeenCalledTimes(1);
  });

  it('continues restoring later records when parsing one indexer record fails', async () => {
    const updateCallback = vi.fn();

    getHistoryPagedMock.mockResolvedValueOnce(
      historyPage([
        { id: 'broken-row', timestamp: 62 },
        { id: 'valid-row', timestamp: 61 },
      ])
    );
    parseTransactionAsHistoryItemMock.mockRejectedValueOnce(new Error('bad indexer row')).mockResolvedValueOnce({
      id: 'valid-row',
      type: Operation.EvmIncoming,
      status: TransactionStatus.Finalized,
      externalNetwork: 111,
    });

    await new EvmBridgeHistory().updateAccountHistory('sora-address', 111, {}, updateCallback);

    expect(evmBridgeApiMock.saveHistory).toHaveBeenCalledTimes(1);
    expect(evmBridgeApiMock.saveHistory).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'valid-row',
        transactionState: BridgeTxStatus.Done,
      })
    );
    expect(updateCallback).toHaveBeenCalledTimes(1);
  });

  it('continues restoring later records when the update callback throws', async () => {
    const updateCallback = vi.fn().mockRejectedValueOnce(new Error('render failed')).mockResolvedValueOnce(undefined);

    getHistoryPagedMock.mockResolvedValueOnce(
      historyPage([
        { id: 'first-row', timestamp: 66 },
        { id: 'second-row', timestamp: 65 },
      ])
    );
    parseTransactionAsHistoryItemMock
      .mockResolvedValueOnce({
        id: 'first-row',
        type: Operation.EvmIncoming,
        status: TransactionStatus.Finalized,
        externalNetwork: 111,
      })
      .mockResolvedValueOnce({
        id: 'second-row',
        type: Operation.EvmOutgoing,
        status: TransactionStatus.Finalized,
        externalNetwork: 111,
      });

    await new EvmBridgeHistory().updateAccountHistory('sora-address', 111, {}, updateCallback);

    expect(evmBridgeApiMock.saveHistory).toHaveBeenCalledTimes(2);
    expect(evmBridgeApiMock.history).toEqual({
      'first-row': expect.objectContaining({ id: 'first-row' }),
      'second-row': expect.objectContaining({ id: 'second-row' }),
    });
    expect(updateCallback).toHaveBeenCalledTimes(2);
    expect(evmBridgeApiMock.accountStorage.set).toHaveBeenCalledWith('evmBridgeHistorySyncTimestamp', 66);
  });

  it('still clears history and resets sync timestamp when the clear callback throws', async () => {
    evmBridgeApiMock.history = {
      remove: { id: 'remove', externalNetwork: 111 },
    };

    await expect(
      new EvmBridgeHistory().clearHistory(111, {}, vi.fn().mockRejectedValueOnce(new Error('render failed')))
    ).resolves.toBeUndefined();

    expect(evmBridgeApiMock.history).toEqual({});
    expect(evmBridgeApiMock.accountStorage.set).toHaveBeenCalledWith('evmBridgeHistorySyncTimestamp', 0);
  });

  it('uses the first valid indexer timestamp when leading records have corrupt timestamps', async () => {
    getHistoryPagedMock.mockResolvedValueOnce(
      historyPage([
        { id: 'bad-timestamp', timestamp: 'not-a-number' },
        { id: 'valid-timestamp', timestamp: 64 },
      ])
    );
    parseTransactionAsHistoryItemMock.mockResolvedValueOnce(null).mockResolvedValueOnce({
      id: 'valid-timestamp',
      type: Operation.EvmIncoming,
      status: TransactionStatus.Finalized,
      externalNetwork: 111,
    });

    await new EvmBridgeHistory().updateAccountHistory('sora-address', 111, {});

    expect(evmBridgeApiMock.accountStorage.set).toHaveBeenCalledWith('evmBridgeHistorySyncTimestamp', 64);
  });

  it('does not restore EVM bridge history when the indexer cannot prove the external network', async () => {
    const updateCallback = vi.fn();

    getHistoryPagedMock.mockResolvedValueOnce(
      historyPage([
        { id: 'missing-network', timestamp: 52 },
        { id: 'null-network', timestamp: 51 },
        { id: 'valid-network', timestamp: 50 },
      ])
    );
    parseTransactionAsHistoryItemMock
      .mockResolvedValueOnce({
        id: 'missing-network',
        type: Operation.EvmOutgoing,
        status: TransactionStatus.Finalized,
      })
      .mockResolvedValueOnce({
        id: 'null-network',
        type: Operation.EvmIncoming,
        status: TransactionStatus.Finalized,
        externalNetwork: null,
      })
      .mockResolvedValueOnce({
        id: 'valid-network',
        type: Operation.EvmIncoming,
        status: TransactionStatus.Finalized,
        externalNetwork: '111',
      });

    await new EvmBridgeHistory().updateAccountHistory('sora-address', 111, {}, updateCallback);

    expect(evmBridgeApiMock.saveHistory).toHaveBeenCalledTimes(1);
    expect(evmBridgeApiMock.saveHistory).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'valid-network',
        externalNetwork: 111,
      })
    );
    expect(evmBridgeApiMock.history).toEqual({
      'valid-network': expect.objectContaining({ id: 'valid-network' }),
    });
    expect(updateCallback).toHaveBeenCalledTimes(1);
  });

  it('clears only selected-network restored history and preserves in-progress transactions', async () => {
    evmBridgeApiMock.history = {
      keepProgress: { id: 'keepProgress', externalNetwork: 111 },
      remove: { id: 'remove', externalNetwork: 111 },
      otherNetwork: { id: 'otherNetwork', externalNetwork: 222 },
      unknownNetwork: { id: 'unknownNetwork' },
    };

    await new EvmBridgeHistory().clearHistory(111, { keepProgress: true });

    expect(evmBridgeApiMock.removeHistory).toHaveBeenCalledWith('remove');
    expect(evmBridgeApiMock.history).toEqual({
      keepProgress: { id: 'keepProgress', externalNetwork: 111 },
      otherNetwork: { id: 'otherNetwork', externalNetwork: 222 },
      unknownNetwork: { id: 'unknownNetwork' },
    });
  });

  it.each(['not-a-number', String(Date.now()), String(Number.MAX_SAFE_INTEGER)])(
    'normalizes an invalid sync timestamp before querying the indexer: %s',
    async (timestamp) => {
      evmBridgeApiMock.storage.evmBridgeHistorySyncTimestamp = timestamp;

      await new EvmBridgeHistory().updateAccountHistory('sora-address', 111, {});

      expect(historyElementsFilterMock).toHaveBeenCalledWith({
        address: 'sora-address',
        operations: [Operation.EvmOutgoing, Operation.EvmIncoming],
        timestamp: 0,
      });
    }
  );

  it('wires the bridge action context into account history restoration', async () => {
    const updateHistorySpy = vi.spyOn(EvmBridgeHistory.prototype, 'updateAccountHistory').mockResolvedValue(undefined);

    await updateEvmBridgeHistory({
      rootState: {
        wallet: { account: { address: 'sora-address' } },
        web3: { networkSelected: 111 },
        bridge: { inProgressIds: { pending: true } },
      },
    } as any)(false);

    expect(updateHistorySpy).toHaveBeenCalledWith('sora-address', 111, { pending: true }, undefined);

    updateHistorySpy.mockRestore();
  });

  it('uses an empty in-progress map when the bridge store has not initialized it yet', async () => {
    const updateHistorySpy = vi.spyOn(EvmBridgeHistory.prototype, 'updateAccountHistory').mockResolvedValue(undefined);

    await updateEvmBridgeHistory({
      rootState: {
        wallet: { account: { address: 'sora-address' } },
        web3: { networkSelected: 111 },
        bridge: {},
      },
    } as any)(false);

    expect(updateHistorySpy).toHaveBeenCalledWith('sora-address', 111, {}, undefined);

    updateHistorySpy.mockRestore();
  });

  it('does not query EVM bridge history before the wallet address is available', async () => {
    const updateHistorySpy = vi.spyOn(EvmBridgeHistory.prototype, 'updateAccountHistory').mockResolvedValue(undefined);

    await updateEvmBridgeHistory({
      rootState: {
        wallet: { account: { address: '' } },
        web3: { networkSelected: 111 },
        bridge: { inProgressIds: {} },
      },
    } as any)(false);

    expect(updateHistorySpy).not.toHaveBeenCalled();

    updateHistorySpy.mockRestore();
  });
});
