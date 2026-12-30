import { BridgeTxStatus } from '@/lib/substrate/sdk/bridgeProxy/consts';

import { BridgeReducer } from '@/utils/bridge/common/classes';
import type { RemoveTransactionByHash, IBridgeReducerOptions } from '@/utils/bridge/common/types';
import { getTransactionEvents } from '@/utils/bridge/common/utils';
import { evmBridgeApi } from '@/utils/bridge/evm/api';

import type { RegisteredAccountAsset } from '@/lib/substrate/sdk/assets/types';
import type { EvmHistory, EvmNetwork } from '@/lib/substrate/sdk/bridgeProxy/evm/types';
import type { Subscription } from 'rxjs';

type EvmBridgeReducerOptions<T extends EvmHistory> = IBridgeReducerOptions<T> & {
  removeTransactionByHash: RemoveTransactionByHash<EvmHistory>;
};

const createBridgeTrackingAbortError = (): Error => {
  const error = new Error('Bridge transaction tracking canceled');
  error.name = 'AbortError';
  return error;
};

export class EvmBridgeReducer extends BridgeReducer<EvmHistory> {
  protected readonly removeTransactionByHash!: RemoveTransactionByHash<EvmHistory>;

  constructor(options: EvmBridgeReducerOptions<EvmHistory>) {
    super(options);

    this.removeTransactionByHash = options.removeTransactionByHash;
  }
}

export class EvmBridgeIncomingReducer extends EvmBridgeReducer {
  async changeState(transaction: EvmHistory, _signal?: AbortSignal): Promise<void> {
    if (!transaction.id) throw new Error(`[${this.constructor.name}]: Transaction ID cannot be empty`);

    switch (transaction.transactionState) {
      case BridgeTxStatus.Pending: {
        return await this.handleState(transaction.id, {
          nextState: BridgeTxStatus.Done,
          rejectState: BridgeTxStatus.Failed,
          handler: async (id: string) => {
            throw new Error(`[${this.constructor.name}]: Not implemented yet :(`);
          },
        });
      }

      case BridgeTxStatus.Failed: {
        return await this.handleState(transaction.id, {
          nextState: BridgeTxStatus.Pending,
          rejectState: BridgeTxStatus.Failed,
        });
      }
    }
  }
}

export class EvmBridgeOutgoingReducer extends EvmBridgeReducer {
  async changeState(transaction: EvmHistory, signal?: AbortSignal): Promise<void> {
    if (!transaction.id) throw new Error(`[${this.constructor.name}]: Transaction ID cannot be empty`);

    switch (transaction.transactionState) {
      case BridgeTxStatus.Pending: {
        return await this.handleState(transaction.id, {
          nextState: BridgeTxStatus.Done,
          rejectState: BridgeTxStatus.Failed,
          handler: async (id: string) => {
            const currentId = id;
            this.beforeSubmit(currentId);
            this.updateTransactionParams(currentId, { transactionState: BridgeTxStatus.Pending });
            await this.checkTxId(currentId);
            await this.waitForTransactionBlockId(currentId);

            await this.checkTxSoraHash(currentId);
            await this.subscribeOnTxBySoraHash(currentId, signal);
            await this.onComplete(currentId);
          },
        });
      }

      case BridgeTxStatus.Failed: {
        return await this.handleState(transaction.id, {
          nextState: BridgeTxStatus.Pending,
          rejectState: BridgeTxStatus.Failed,
        });
      }
    }
  }

  private async checkTxId(id: string): Promise<void> {
    const tx = this.getTransaction(id);

    if (tx.txId) return;
    // transaction not signed
    await this.beforeSign(id, evmBridgeApi);
    const asset = this.getAssetByAddress(tx.assetAddress as string) as RegisteredAccountAsset;
    await evmBridgeApi.transfer(asset, tx.to as string, tx.amount as string, tx.externalNetwork as EvmNetwork, id);
    // update history to change tx status in ui
    this.updateHistory();
  }

  private async checkTxSoraHash(id: string): Promise<string> {
    const tx = this.getTransaction(id);

    if (tx.hash) return tx.hash;

    const blockHash = tx.blockId as string;
    const transactionHash = tx.txId as string;
    const transactionEvents = await getTransactionEvents(blockHash, transactionHash, evmBridgeApi.api);
    const requestEvent = transactionEvents.find((e) =>
      evmBridgeApi.api.events.bridgeProxy.RequestStatusUpdate.is(e.event)
    );
    if (!requestEvent) throw new Error('Unable to find "bridgeProxy.RequestStatusUpdate" event');
    const hash = requestEvent.event.data[0].toString();

    this.updateTransactionParams(id, { hash });

    return hash;
  }

  private async subscribeOnTxBySoraHash(id: string, signal?: AbortSignal): Promise<void> {
    const { hash, externalNetwork, from } = this.getTransaction(id);

    if (!from) {
      throw new Error(
        `[${this.constructor.name}]: Transaction "from" is empty, unable to subscribe on transacton data`
      );
    }

    if (!hash) {
      throw new Error(
        `[${this.constructor.name}]: Transaction "hash" is empty, unable to subscribe on transacton data`
      );
    }

    if (!externalNetwork) {
      throw new Error(`[${this.constructor.name}]: Transaction "externalNetwork": "${externalNetwork}" is not correct`);
    }

    let subscription: Subscription | undefined;
    let abortHandler: (() => void) | undefined;

    try {
      await new Promise<BridgeTxStatus>((resolve, reject) => {
        abortHandler = () => reject(createBridgeTrackingAbortError());
        signal?.addEventListener('abort', abortHandler, { once: true });

        if (signal?.aborted) {
          abortHandler();
          return;
        }

        const observable = evmBridgeApi.subscribeOnTransactionDetails(from, externalNetwork, hash);

        if (!observable) throw new Error(`[${this.constructor.name}]: Unable to subscribe on transacton data`);

        subscription = observable.subscribe((data) => {
          if (!data) {
            return reject(new Error(`[${this.constructor.name}]: Unable to get transacton data by "hash": "${hash}"`));
          }

          this.removeTransactionByHash({ tx: { hash }, force: true });

          const status = data.status;

          switch (status) {
            case BridgeTxStatus.Done:
            case BridgeTxStatus.Failed: {
              resolve(status);
              break;
            }
          }
        });
      });
    } finally {
      if (abortHandler) signal?.removeEventListener('abort', abortHandler);
      subscription?.unsubscribe();
    }
  }
}
