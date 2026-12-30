<template>
  <transaction-details :info-only="infoOnly" class="info-line-container">
    <div v-if="!emptyAssets" class="info-line-container">
      <p class="info-line-container__title">{{ t('createPair.pricePool') }}</p>
      <info-line
        :label="t('firstPerSecond', { first: firstTokenSymbol, second: secondTokenSymbol })"
        :value="formattedPrice"
      ></info-line>
      <info-line
        :label="t('firstPerSecond', { first: secondTokenSymbol, second: firstTokenSymbol })"
        :value="formattedPriceReversed"
      ></info-line>
      <info-line v-if="strategicBonusApy" :label="t('pool.strategicBonusApy')" :value="strategicBonusApy"></info-line>
      <info-line
        is-formatted
        :label="t('networkFeeText')"
        :label-tooltip="t('networkFeeTooltipText')"
        :value="formattedFee"
        :asset-symbol="XOR_SYMBOL"
        :fiat-value="hasNetworkFee ? getFiatAmountByCodecString(networkFee) : null"
      ></info-line>
    </div>

    <div class="info-line-container">
      <p class="info-line-container__title">{{ t('createPair.yourPosition') }}</p>
      <info-line
        v-for="(item, index) in positions"
        :key="index"
        is-formatted
        value-can-be-hidden
        :label="item.symbol"
        :value="item.amount"
        :fiat-value="item.fiat"
      ></info-line>
      <info-line value-can-be-hidden :label="t('createPair.shareOfPool')" :value="`${shareOfPool}%`"></info-line>
    </div>
  </transaction-details>
</template>

<script setup lang="ts">
import { FPNumber } from '@/lib/substrate/sdk';
import TransactionDetails from '@/components/shared/TransactionDetails.vue';
import { computed } from 'vue';

import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { useTranslation } from '@/composables/useTranslation';
import { usePoolTokenPair } from '@/modules/pool/composables/usePoolTokenPair';
import { usePoolApy } from '@/modules/pool/composables/usePoolApy';
import { usePoolStore } from '@/stores/pool';

import type { AccountAsset } from '@/lib/substrate/sdk/assets/types';
import InfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';

withDefaults(defineProps<{ infoOnly?: boolean }>(), { infoOnly: true });

const { t } = useTranslation();
const { getFiatAmountByCodecString, getFiatAmountByFPNumber } = useFormattedAmount();
const { getPoolApyFormatted } = usePoolApy();
const poolStore = usePoolStore();
const {
  XOR_SYMBOL,
  firstToken,
  secondToken,
  firstTokenValue,
  secondTokenValue,
  formattedPrice,
  formattedPriceReversed,
  formattedFee,
  networkFee,
  hasNetworkFee,
  emptyAssets,
} = usePoolTokenPair();

const firstTokenSymbol = computed(() => firstToken.value?.symbol ?? '');
const secondTokenSymbol = computed(() => secondToken.value?.symbol ?? '');
const shareOfPool = computed(() => poolStore.addLiquidityShareOfPool);
const strategicBonusApy = computed(() => getPoolApyFormatted(firstToken.value?.address, secondToken.value?.address));

/** Decode the existing position and proposed deposit in this asset's units before formatting either value. */
function position(token: Nullable<AccountAsset>, balance: string | undefined, value: string) {
  const previous = FPNumber.fromCodecValue(balance ?? 0, token?.decimals);
  const amount = emptyAssets.value ? previous : previous.add(FPNumber.fromNatural(value, token?.decimals));
  return {
    symbol: token?.symbol ?? '',
    amount: amount.toLocaleString(amount.precision),
    fiat: token ? getFiatAmountByFPNumber(amount, token) : null,
  };
}

const positions = computed(() => {
  const info = poolStore.addLiquidityLiquidityInfo;
  return [
    position(firstToken.value, info?.firstBalance, firstTokenValue.value),
    position(secondToken.value, info?.secondBalance, secondTokenValue.value),
  ];
});
</script>
