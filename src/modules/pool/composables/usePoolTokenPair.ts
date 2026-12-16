import { FPNumber, Operation, type NetworkFeesObject, type CodecString } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { depositUnits } from '@/lib/substrate/sdk/poolXyk/deposit';
import { isBalanceCodec } from '@/lib/soraneo-wallet/src/util/assetAmount';
import { computed } from 'vue';

import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { ZeroStringValue } from '@/consts';
import { usePoolStore } from '@/stores/pool';
import { useSettingsStore } from '@/stores/settings';

import type { AccountAsset } from '@/lib/substrate/sdk/assets/types';

/**
 * Shared pool token state (replacement for `BaseTokenPairMixin`).
 */
export function usePoolTokenPair() {
  const { formatStringValue } = useFormattedAmount();
  const poolStore = usePoolStore();
  const settingsStore = useSettingsStore();

  const networkFees = computed<NetworkFeesObject>(() => settingsStore.networkFees);
  const firstTokenValue = computed(() => poolStore.addLiquidityFirstTokenValue);
  const secondTokenValue = computed(() => poolStore.addLiquiditySecondTokenValue);
  const isAvailable = computed(() => poolStore.addLiquidityIsAvailable);

  const firstToken = computed(() => poolStore.addLiquidityFirstToken as Nullable<AccountAsset>);
  const secondToken = computed(() => poolStore.addLiquiditySecondToken as Nullable<AccountAsset>);
  const price = computed(() => poolStore.addLiquidityPrice);
  const priceReversed = computed(() => poolStore.addLiquidityPriceReversed);

  const quotedFee = computed(() => {
    const operation = isAvailable.value ? Operation.AddLiquidity : Operation.CreatePair;

    return poolStore.addLiquidityReady ? networkFees.value?.[operation] : undefined;
  });

  const hasNetworkFee = computed(() => isBalanceCodec(quotedFee.value));
  const networkFee = computed<CodecString>(() => (isBalanceCodec(quotedFee.value) ? quotedFee.value : ZeroStringValue));
  const formattedFee = computed(() =>
    hasNetworkFee.value ? FPNumber.fromCodecValue(networkFee.value, XOR.decimals).toLocaleString(XOR.decimals) : '—'
  );
  const formattedPrice = computed(() => formatStringValue(price.value));
  const formattedPriceReversed = computed(() => formatStringValue(priceReversed.value));

  const emptyAssets = computed(
    () =>
      !firstToken.value ||
      !secondToken.value ||
      !depositUnits(firstTokenValue.value, firstToken.value.decimals) ||
      !depositUnits(secondTokenValue.value, secondToken.value.decimals)
  );

  return {
    XOR_SYMBOL: XOR.symbol,
    networkFees,
    firstTokenValue,
    secondTokenValue,
    isAvailable,
    firstToken,
    secondToken,
    price,
    priceReversed,
    networkFee,
    hasNetworkFee,
    formattedFee,
    formattedPrice,
    formattedPriceReversed,
    emptyAssets,
  };
}

export type PoolTokenPairComposable = ReturnType<typeof usePoolTokenPair>;
