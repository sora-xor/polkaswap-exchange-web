<template>
  <div :class="classes">
    <s-icon v-if="!neutral" class="price-change-arrow" :name="icon" size="14px" />
    <formatted-amount :value="formatted" :font-weight-rate="FontWeightRate.MEDIUM" :integer-only="integerOnly">
      %
    </formatted-amount>
  </div>
</template>

<script lang="ts" setup>
import { FPNumber } from '@/lib/substrate/sdk';
import BigNumber from 'bignumber.js';
import { computed } from 'vue';

import { FontWeightRate } from '@/lib/soraneo-wallet/src/consts';
import { toPrecision } from '@/utils/fp';
import WalletComponentFormattedAmount from '@/lib/soraneo-wallet/src/components/FormattedAmount.vue';

/**
 * Renders percentage change with an arrow indicator and wallet-styled formatting.
 */
defineOptions({
  name: 'PriceChange',
  components: {
    FormattedAmount: WalletComponentFormattedAmount,
  },
});

const props = defineProps<{
  value?: FPNumber;
  /** Statistics uses adaptive precision and a neutral marker for an unchanged observation. */
  statistics?: boolean;
}>();

const price = computed(() => props.value ?? FPNumber.ZERO);
const neutral = computed(() => props.statistics && price.value.isZero());
const increased = computed(() => FPNumber.gte(price.value, FPNumber.ZERO));
const icon = computed(() => `arrows-arrow-bold-${increased.value ? 'top' : 'bottom'}-24`);
const classes = computed(() => {
  const baseClass = 'price-change';
  if (neutral.value) return [baseClass, `${baseClass}--neutral`];
  return increased.value ? [baseClass, `${baseClass}--increased`] : [baseClass];
});
const rounded = computed(() =>
  Number(toPrecision(increased.value ? price.value : price.value.mul(new FPNumber(-1)), 2).toFixed(2))
);
/** Keep two significant digits for small changes and avoid a long row of zeroes on narrow cards. */
function formatStatisticsChange(value: FPNumber): string {
  const magnitude = value.value.abs();
  const exponent = magnitude.e ?? 0;
  const { decimal, thousand } = FPNumber.DELIMITERS_CONFIG;
  if (exponent < -4 || exponent >= 9) {
    return magnitude.precision(3, BigNumber.ROUND_HALF_UP).toExponential().replace('.', decimal);
  }
  return magnitude
    .dp(Math.max(2, 1 - exponent), BigNumber.ROUND_HALF_UP)
    .toFormat({ groupSize: 3, groupSeparator: thousand, decimalSeparator: decimal });
}

const formatted = computed(() => {
  if (props.statistics) return formatStatisticsChange(price.value);
  return new Intl.NumberFormat(undefined, {
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  }).format(rounded.value);
});
const integerOnly = computed(() =>
  props.statistics ? !formatted.value.includes(FPNumber.DELIMITERS_CONFIG.decimal) : Number.isInteger(rounded.value)
);
</script>

<style lang="scss" scoped>
.price-change {
  display: inline-flex;
  align-items: baseline;
  color: var(--s-color-theme-accent);
  font-size: inherit;
  font-weight: 600;
  line-height: var(--s-line-height-medium);

  &--increased {
    color: var(--s-color-theme-secondary-hover);
  }

  &--neutral {
    color: var(--s-color-base-content-secondary);
  }

  :deep(.price-change-arrow) {
    color: inherit;
    font-size: 14px !important;
    line-height: 14px !important;
  }
}
</style>
