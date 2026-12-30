import { Operation, type History } from '@/lib/substrate/sdk/types';
import { computed } from 'vue';

import { useWalletStore } from '@/stores/wallet';

import { createOperationMessageFormatter } from './operationMessage';
import { useNumberFormatter } from './useNumberFormatter';
import { useWalletTranslation } from './useWalletTranslation';

import type { PolkadotJsAccount } from '../types/common';

/** Provide transaction titles and messages with the wallet's translation and amount helpers. */
export function useOperations() {
  const walletStore = useWalletStore();
  const translation = useWalletTranslation();
  const { t } = translation;
  const numberFormatter = useNumberFormatter();
  const { formatStringValue } = numberFormatter;

  const account = computed<PolkadotJsAccount>(() => walletStore.account as PolkadotJsAccount);

  const getTitle = (value?: History): string => {
    if (!value || !Object.values(Operation).includes(value.type)) {
      return '';
    }

    const params = { ...value } as Record<string, unknown>;

    if (value.type === Operation.ReferralSetInvitedUser) {
      const isInvitedUser = account.value.address === value.from;
      const linkedRole = isInvitedUser ? 'transaction.referrer' : 'transaction.referral';
      params.role = t(linkedRole);
    }

    return t(`operations.${value.type}`, params);
  };

  const getOperationMessage = createOperationMessageFormatter(account, t, formatStringValue);

  return {
    ...translation,
    ...numberFormatter,
    account,
    getTitle,
    getOperationMessage,
  };
}
