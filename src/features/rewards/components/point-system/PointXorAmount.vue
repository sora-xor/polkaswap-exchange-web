<template>
  <div class="item s-flex">
    <span class="item-title">{{ label }}</span>
    <div class="item-value s-flex">
      <div class="s-flex-column">
        <formatted-amount class="item-value__tokens" :value="tokens.amount">
          <template #prefix>{{ XOR.symbol }}</template>
          {{ tokens.suffix }}
        </formatted-amount>
        <formatted-amount
          class="item-value__fiat"
          is-fiat-value
          fiat-default-rounding
          value-can-be-hidden
          :font-size-rate="FontSizeRate.MEDIUM"
          :value="fiat"
          is-formatted
        ></formatted-amount>
      </div>
      <token-logo class="item-value__icon" :token="assetsStore.xor" :size="LogoSize.SMALL"></token-logo>
    </div>
  </div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';

import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { ZeroStringValue } from '@/consts';
import FormattedAmount from '@/lib/soraneo-wallet/src/components/FormattedAmount.vue';
import TokenLogo from '@/lib/soraneo-wallet/src/components/TokenLogo.vue';
import { FontSizeRate, LogoSize } from '@/lib/soraneo-wallet/src/consts';
import type { FPNumber } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { useAssetsStore } from '@/stores/assets';
import { formatAmountWithSuffix } from '@/utils';

/** Displays one verified XOR metric and its wallet-currency equivalent. */
const props = defineProps<{ label: string; amount: FPNumber }>();
const assetsStore = useAssetsStore();
const { getFiatAmountByFPNumber } = useFormattedAmount();
const tokens = computed(() => formatAmountWithSuffix(props.amount));
const fiat = computed(() => getFiatAmountByFPNumber(props.amount) || ZeroStringValue);
</script>

<style lang="scss" scoped>
.item {
  align-items: center;
  font-size: var(--s-font-size-small);
  font-weight: 700;
  &-title {
    flex: 1;
    margin-right: $inner-spacing-mini;
    color: var(--s-color-base-content-secondary);
    text-transform: uppercase;
  }
  &-value {
    align-items: center;
    & > div {
      align-items: flex-end;
    }
    &__icon {
      margin-left: $inner-spacing-mini;
    }
  }
}
</style>
