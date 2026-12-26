import { computed } from 'vue';
import { storeToRefs } from 'pinia';

import { asZeroValue } from '@/utils';

import { useSwapStore } from '../stores/useSwapStore';

import type { AccountAsset } from '@/lib/substrate/sdk/assets/types';
import type { Nullable } from '@/types/common';

/**
 * Reads the selected pair directly so each widget tracks only the values it
 * uses, without a deep subscription to every quote and amount update.
 */
export function useSwapAmounts() {
  const swapStore = useSwapStore();
  const { fromValue, toValue } = storeToRefs(swapStore);

  const tokenFrom = computed<Nullable<AccountAsset>>(() => swapStore.tokenFrom ?? null);
  const tokenTo = computed<Nullable<AccountAsset>>(() => swapStore.tokenTo ?? null);

  const areTokensSelected = computed(() => !!(tokenFrom.value && tokenTo.value));
  const isZeroFromAmount = computed(() => asZeroValue(fromValue.value));
  const isZeroToAmount = computed(() => asZeroValue(toValue.value));
  const hasZeroAmount = computed(() => isZeroFromAmount.value || isZeroToAmount.value);
  const areZeroAmounts = computed(() => isZeroFromAmount.value && isZeroToAmount.value);

  return {
    tokenFrom,
    tokenTo,
    fromValue,
    toValue,
    areTokensSelected,
    isZeroFromAmount,
    isZeroToAmount,
    hasZeroAmount,
    areZeroAmounts,
    setTokenFromAddress: swapStore.setTokenFromAddress,
    setTokenToAddress: swapStore.setTokenToAddress,
    setFromValue: swapStore.setFromValue,
    setToValue: swapStore.setToValue,
  };
}

export type SwapAmountsComposable = ReturnType<typeof useSwapAmounts>;
