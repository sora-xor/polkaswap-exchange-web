import { api } from '@/lib/soraneo-wallet/src/api';
import {
  useTransactionNotifications,
  type TransactionNotificationResult,
} from '@/lib/soraneo-wallet/src/composables/useTransactionNotifications';
import pinia from '@/plugins/pinia';
import { useWalletStore } from '@/stores/wallet';

import { useLoading } from './useLoading';
import { useNotification, type AsyncFnWithoutArgs } from './useNotification';
import { useOperations } from './useOperations';
import { useTranslation } from './useTranslation';

export type { TransactionNotificationResult };

/** Bind transaction notifications to the app's loading options and wallet store. */
export function useTransaction(options?: Parameters<typeof useLoading>[0]) {
  const loadingApi = useLoading(options);
  const { t } = useTranslation();
  const { showAppNotification, withAppNotification } = useNotification();
  const { getOperationMessage } = useOperations();
  const { handleChangeTransaction, submitTransaction } = useTransactionNotifications(useWalletStore(pinia), {
    t,
    showAppNotification,
    getOperationMessage,
  });

  /** App callers use the original error to decide how to recover from a failed submission. */
  async function withNotifications(handler: AsyncFnWithoutArgs): Promise<TransactionNotificationResult> {
    let result: TransactionNotificationResult = { submitted: false };
    await loadingApi.withChainApi(api, async () => {
      await withAppNotification(async () => {
        result = await submitTransaction(handler);
      }, true).catch((error: unknown) => {
        result = { submitted: false, error };
      });
    });
    return result;
  }

  return { ...loadingApi, handleChangeTransaction, withNotifications };
}

export type TransactionComposable = ReturnType<typeof useTransaction>;
