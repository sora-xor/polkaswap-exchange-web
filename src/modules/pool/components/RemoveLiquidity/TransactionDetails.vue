<template>
  <TransactionDetails :info-only="infoOnly" class="info-line-container">
    <InfoLine
      v-if="shareOfPool"
      value-can-be-hidden
      :label="t('removeLiquidity.shareOfPool')"
      :value="`${shareOfPool}%`"
    ></InfoLine>
    <template v-if="firstTokenSymbol && secondTokenSymbol">
      <InfoLine
        v-if="priceReversed"
        :label="t('priceText')"
        :value="`1 ${firstTokenSymbol} = ${formatStringValue(priceReversed)}`"
        :asset-symbol="secondTokenSymbol"
      ></InfoLine>
      <InfoLine
        v-if="price"
        :value="`1 ${secondTokenSymbol} = ${formatStringValue(price)}`"
        :asset-symbol="firstTokenSymbol"
      ></InfoLine>
    </template>
    <InfoLine
      v-if="networkFee"
      :label="t('networkFeeText')"
      :label-tooltip="t('networkFeeTooltipText')"
      :value="formatCodecNumber(networkFee)"
      :asset-symbol="XOR.symbol"
      :fiat-value="getFiatAmountByCodecString(networkFee)"
      is-formatted
    ></InfoLine>
  </TransactionDetails>
</template>

<script setup lang="ts">
import { Operation } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import TransactionDetails from '@/components/shared/TransactionDetails.vue';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { usePoolStore } from '@/stores/pool';
import { useSettingsStore } from '@/stores/settings';

import InfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';

withDefaults(defineProps<{ infoOnly?: boolean }>(), { infoOnly: true });

const { t } = useI18n();
const { formatStringValue, formatCodecNumber, getFiatAmountByCodecString } = useFormattedAmount();
const poolStore = usePoolStore();
const settingsStore = useSettingsStore();

const shareOfPool = computed(() => poolStore.removeLiquidityShareOfPool);
const firstTokenSymbol = computed(() => poolStore.removeLiquidityFirstToken?.symbol);
const secondTokenSymbol = computed(() => poolStore.removeLiquiditySecondToken?.symbol);
const priceReversed = computed(() => poolStore.removeLiquidityPriceReversed);
const price = computed(() => poolStore.removeLiquidityPrice);
const networkFee = computed(() => settingsStore.networkFees?.[Operation.RemoveLiquidity] ?? '0');
</script>
