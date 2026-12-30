import { computed } from 'vue';

import { beginTransactionSigningContext } from '@/lib/substrate/sdk/transactionSigningContext';
import { Operation, type HistoryItem } from '@/lib/substrate/sdk/types';
import { delay } from '@/utils/timing';

import { api } from '../api';

import {
  beginTransactionHistoryLookup,
  claimTransactionHistoryEntry,
  finishTransactionHistoryLookup,
  transactionOutcome,
  type TransactionHistoryLookup,
} from './transactionHistory';

import type { AsyncFnWithoutArgs, useNotification } from './useNotification';
import type { useOperations } from './useOperations';
import type { useWalletStore } from '@/stores/wallet';

/** A submitted transaction can still be waiting for its history entry. */
export interface TransactionNotificationResult {
  submitted: boolean;
  submittedAt?: number;
  transaction?: HistoryItem;
  historyTimedOut?: boolean;
  error?: unknown;
}

type TransactionMessages = Pick<ReturnType<typeof useNotification>, 't' | 'showAppNotification'> &
  Pick<ReturnType<typeof useOperations>, 'getOperationMessage'>;

const HISTORY_TIMEOUT_MS = 15_000;
const HISTORY_POLL_MS = 50;

/** Check immediately, then poll for a new entry reserved for this submission. */
async function waitForHistory(lookup: TransactionHistoryLookup): Promise<HistoryItem | undefined> {
  let tx = claimTransactionHistoryEntry(lookup, api.historyList);
  for (let elapsed = 0; !tx && elapsed < HISTORY_TIMEOUT_MS; elapsed += HISTORY_POLL_MS) {
    await delay(HISTORY_POLL_MS);
    tx = claimTransactionHistoryEntry(lookup, api.historyList);
  }
  return tx;
}

/** Share submission and history handling while each UI controls loading and error reporting. */
export function useTransactionNotifications(
  wallet: ReturnType<typeof useWalletStore>,
  { t, showAppNotification, getOperationMessage }: TransactionMessages
) {
  const shouldBalanceBeHidden = computed(() => wallet.shouldBalanceBeHidden);

  /** A registration can already be finalized the first time the UI sees it. */
  async function trackRegisteredAsset(address: string, symbol?: string): Promise<void> {
    if (wallet.accountAssetsAddressTable?.[address]) return;
    try {
      await wallet.addAsset(address);
      showAppNotification(t('addAsset.success', { symbol: symbol || '' }), 'success');
    } catch (error) {
      console.error('Failed to add asset after registration:', error);
    }
  }

  /** Announce each terminal outcome once and retire the active transaction. */
  function handleChangeTransaction(value: Nullable<HistoryItem>, oldValue: Nullable<HistoryItem>): void {
    if (!value?.id) return;
    const outcome = transactionOutcome(value.status);
    if (outcome === 'pending') return;

    if (oldValue?.id !== value.id || transactionOutcome(oldValue.status) !== outcome) {
      showAppNotification(getOperationMessage(value, shouldBalanceBeHidden.value), outcome);
    }
    if (outcome === 'success' && value.type === Operation.RegisterAsset && value.assetAddress) {
      void trackRegisteredAsset(value.assetAddress, value.symbol);
    }
    wallet.removeActiveTransactions([value.id]);
  }

  /** Hold the original signing context through preflight, submission and history lookup. */
  async function submitTransaction(handler: AsyncFnWithoutArgs): Promise<TransactionNotificationResult> {
    const signingPair = api.signer ? null : api.accountPair;
    const finishSigningContext = beginTransactionSigningContext(api);
    try {
      await wallet.beforeTransactionSign(api);
      const submittedAt = Date.now();
      const lookup = beginTransactionHistoryLookup(api, api.historyList, submittedAt);
      try {
        await handler();
        showAppNotification(t('transactionSubmittedText'), 'info');
        const transaction = await waitForHistory(lookup);
        if (!transaction?.id) return { submitted: true, submittedAt, historyTimedOut: true };

        wallet.addActiveTransaction(transaction.id);
        return { submitted: true, submittedAt, transaction };
      } finally {
        finishTransactionHistoryLookup(lookup);
      }
    } finally {
      finishSigningContext();
      // Failed preflight and rejected signing must not retain an unlocked local key.
      if (signingPair && !signingPair.isLocked) signingPair.lock();
    }
  }

  return { shouldBalanceBeHidden, handleChangeTransaction, submitTransaction };
}
