import { Operation } from '@/lib/substrate/sdk';
import { BridgeNetworkType, BridgeTxStatus } from '@/lib/substrate/sdk/bridgeProxy/consts';

import { getCurrentIndexer } from '@/lib/soraneo-wallet/src/services/indexer';
import {
  fetchBridgeHistoryElements,
  getLatestHistoryTimestamp,
  isSameHistoryItem,
  normalizeTransactionState,
  notifyHistoryUpdate,
} from '@/utils/bridge/common/history';
import { evmBridgeApi } from '@/utils/bridge/evm/api';

import type { HistoryElement } from '@/lib/soraneo-wallet/src/services/indexer/types';
import type { EvmHistory, EvmNetwork } from '@/lib/substrate/sdk/bridgeProxy/evm/types';

type BridgeActionContext<TRootState = any> = {
  rootState: TRootState;
};

const EvmBridgeOperations = [Operation.EvmOutgoing, Operation.EvmIncoming];

const MAX_SYNC_TIMESTAMP_FUTURE_SKEW_SECONDS = 5 * 60;

const normalizeSyncTimestamp = (timestamp: unknown): number => {
  const value = Number(timestamp);
  const latestPlausibleTimestamp = Math.floor(Date.now() / 1000) + MAX_SYNC_TIMESTAMP_FUTURE_SKEW_SECONDS;

  return Number.isSafeInteger(value) && value > 0 && value <= latestPlausibleTimestamp ? value : 0;
};

const matchesNetwork = (item: EvmHistory, network: EvmNetwork): boolean => {
  const rawNetwork = item.externalNetwork as unknown;

  if (rawNetwork === undefined || rawNetwork === null || rawNetwork === '') return false;

  const itemNetwork = Number(rawNetwork);
  const selectedNetwork = Number(network);

  return Number.isFinite(itemNetwork) && Number.isFinite(selectedNetwork) && itemNetwork === selectedNetwork;
};

export class EvmBridgeHistory {
  public get historySyncTimestamp(): number {
    return normalizeSyncTimestamp(evmBridgeApi.accountStorage?.get('evmBridgeHistorySyncTimestamp'));
  }

  public set historySyncTimestamp(timestamp: number) {
    evmBridgeApi.accountStorage?.set('evmBridgeHistorySyncTimestamp', normalizeSyncTimestamp(timestamp));
  }

  /**
   * Reads EVM bridge SORA-side history from the Polkaswap indexer.
   */
  public fetchHistoryElements(address: string, timestamp = 0): Promise<HistoryElement[]> {
    return fetchBridgeHistoryElements(address, EvmBridgeOperations, normalizeSyncTimestamp(timestamp));
  }

  /**
   * Clears restored EVM bridge history for the selected network while keeping in-progress transactions.
   */
  public async clearHistory(
    network: EvmNetwork,
    inProgressIds: Record<string, boolean> = {},
    updateCallback?: FnWithoutArgs | AsyncFnWithoutArgs
  ): Promise<void> {
    const ids = Object.entries(evmBridgeApi.history)
      .filter(([id, item]) => !(id in inProgressIds) && matchesNetwork(item as EvmHistory, network))
      .map(([id]) => id);

    evmBridgeApi.removeHistory(...ids);
    this.historySyncTimestamp = 0;
    await notifyHistoryUpdate(updateCallback);
  }

  /**
   * Restores finalized EVM bridge transactions indexed from SORA bridgeProxy calls.
   */
  public async updateAccountHistory(
    address: string,
    network: EvmNetwork,
    inProgressIds: Record<string, boolean> = {},
    updateCallback?: FnWithoutArgs | AsyncFnWithoutArgs
  ): Promise<void> {
    const indexer = getCurrentIndexer();
    const historyElements = await this.fetchHistoryElements(address, this.historySyncTimestamp);

    if (!historyElements.length) return;

    const currentHistory = [...(evmBridgeApi.historyList as EvmHistory[])];
    const historySyncTimestampUpdated = getLatestHistoryTimestamp(
      historyElements,
      normalizeSyncTimestamp,
      this.historySyncTimestamp
    );

    for (const historyElement of historyElements) {
      let historyItem: Nullable<EvmHistory>;

      try {
        historyItem = (await indexer.services.dataParser.parseTransactionAsHistoryItem(
          historyElement
        )) as Nullable<EvmHistory>;
      } catch {
        continue;
      }

      if (!historyItem?.id) continue;
      if (!EvmBridgeOperations.includes(historyItem.type)) continue;
      if (!matchesNetwork(historyItem, network)) continue;

      const localHistoryItem = currentHistory.find(
        (item) => matchesNetwork(item, network) && isSameHistoryItem(item, historyItem)
      );

      if ((localHistoryItem?.id as string) in inProgressIds) continue;
      const state = localHistoryItem?.transactionState;
      if (state === BridgeTxStatus.Done || state === BridgeTxStatus.Failed) continue;

      const nextHistoryItem: EvmHistory = {
        ...localHistoryItem,
        ...historyItem,
        externalNetwork: network,
        externalNetworkType: BridgeNetworkType.Evm,
        transactionState: normalizeTransactionState(historyItem),
      };

      evmBridgeApi.saveHistory(nextHistoryItem);
      currentHistory.push(nextHistoryItem);
      await notifyHistoryUpdate(updateCallback);
    }

    this.historySyncTimestamp = historySyncTimestampUpdated;
  }
}

/**
 * Restores EVM bridge account transactions from the Polkaswap indexer.
 */
export const updateEvmBridgeHistory =
  (context: BridgeActionContext) =>
  async (clearHistory = false, updateCallback?: VoidFunction): Promise<void> => {
    try {
      const { rootState } = context;
      const {
        wallet: {
          account: { address },
        },
        web3: { networkSelected },
        bridge: { inProgressIds = {} } = {},
      } = rootState;

      if (networkSelected === undefined || networkSelected === null) return;
      if (!address) return;

      const network = networkSelected as EvmNetwork;
      const evmBridgeHistory = new EvmBridgeHistory();

      if (clearHistory) {
        await evmBridgeHistory.clearHistory(network, inProgressIds, updateCallback);
      }

      await evmBridgeHistory.updateAccountHistory(address, network, inProgressIds, updateCallback);
    } catch (error) {
      console.error(error);
    }
  };
