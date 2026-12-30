import { useWalletStore } from '@/stores/wallet';

import { api } from '../api';

import { useLoading } from './useLoading';
import { useNotification, type AsyncFnWithoutArgs } from './useNotification';
import { useOperations } from './useOperations';
import { useTransactionNotifications, type TransactionNotificationResult } from './useTransactionNotifications';

export type { TransactionNotificationResult };

/** Expose wallet transaction actions alongside the wallet's loading and display helpers. */
export function useTransaction() {
  const wallet = useWalletStore();
  const loadingApi = useLoading({ isWalletLoaded: () => wallet.isWalletLoaded });
  const notification = useNotification();
  const operations = useOperations();
  const { shouldBalanceBeHidden, handleChangeTransaction, submitTransaction } = useTransactionNotifications(wallet, {
    t: notification.t,
    showAppNotification: notification.showAppNotification,
    getOperationMessage: operations.getOperationMessage,
  });

  /** The wallet reports errors in its notification and returns an unsubmitted result. */
  async function withNotifications(handler: AsyncFnWithoutArgs): Promise<TransactionNotificationResult> {
    let result: TransactionNotificationResult = { submitted: false };
    await loadingApi.withChainApi(api, async () => {
      await notification.withAppNotification(async () => {
        result = await submitTransaction(handler);
      });
    });
    return result;
  }

  return {
    ...loadingApi,
    ...notification,
    ...operations,
    shouldBalanceBeHidden,
    handleChangeTransaction,
    withNotifications,
  };
}
