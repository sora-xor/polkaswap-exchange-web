import { computed } from 'vue';

import { useNumberFormatter } from '@/composables/useNumberFormatter';
import { useTranslation } from '@/composables/useTranslation';
import { createOperationMessageFormatter } from '@/lib/soraneo-wallet/src/composables/operationMessage';
import { Operation } from '@/lib/substrate/sdk/types';
import pinia from '@/plugins/pinia';
import { useWalletStore } from '@/stores/wallet';

import type { PolkadotJsAccount } from '@/lib/soraneo-wallet/src/types/common';

/** Include Polkamarkt amounts in the app's transaction notifications. */
export function useOperations() {
  const { t } = useTranslation();
  const { formatStringValue } = useNumberFormatter();
  const walletStore = useWalletStore(pinia);
  const account = computed(() => walletStore.account as PolkadotJsAccount);
  const getOperationMessage = createOperationMessageFormatter(account, t, formatStringValue, [
    Operation.PolkamarktCreateMarket,
    Operation.PolkamarktBuy,
    Operation.PolkamarktSell,
    Operation.PolkamarktReportEarlyResolution,
  ]);

  return { account, getOperationMessage };
}

export type OperationsComposable = ReturnType<typeof useOperations>;
