<template>
  <dialog-base
    v-model:visible="isVisible"
    :title="t('confirmSupply.title')"
    v-if="firstToken && secondToken"
    append-to-body
  >
    <div class="pool-tokens-amount">{{ shareOfPool }}%</div>
    <s-row flex align="middle" class="pool-tokens">
      <pair-token-logo :first-token="firstToken" :second-token="secondToken" size="small"></pair-token-logo>
      {{ t('createPair.firstSecondPoolTokens', { first: firstToken.symbol, second: secondToken.symbol }) }}
    </s-row>
    <div class="output-description">
      {{ t('confirmSupply.outputDescription', { slippageTolerance: formatStringValue(slippageTolerance) }) }}
    </div>
    <s-divider></s-divider>
    <info-line
      v-for="{ token, value } in deposits"
      :key="token.address"
      :label="`${token.symbol} ${t('createPair.deposit')}`"
      :value="getFPNumber(value, token.decimals).toLocaleString(token.decimals)"
      :fiat-value="getFiatAmount(value, token)"
      is-formatted
    >
      <template #info-line-prefix>
        <token-logo class="token-logo" :token="token" size="small"></token-logo>
      </template>
    </info-line>
    <info-line
      :label="t('priceText')"
      :value="`1 ${firstToken.symbol} = ${formatStringValue(priceReversed)}`"
      :asset-symbol="secondToken.symbol"
    ></info-line>
    <info-line
      :value="`1 ${secondToken.symbol} = ${formatStringValue(price)}`"
      :asset-symbol="firstToken.symbol"
    ></info-line>
    <info-line
      v-if="formattedFee"
      is-formatted
      :label="t('networkFeeText')"
      :value="formattedFee"
      :asset-symbol="XOR.symbol"
    />
    <info-line v-if="strategicBonusApy" :label="t('pool.strategicBonusApy')" :value="strategicBonusApy"></info-line>
    <template #footer>
      <account-confirmation-option with-hint class="confirmation-option"></account-confirmation-option>
      <s-button
        type="primary"
        class="s-typography-button--large"
        :loading="parentLoading"
        :disabled="parentLoading || !!insufficientBalanceTokenSymbol"
        @click="handleConfirm"
      >
        <template v-if="insufficientBalanceTokenSymbol">
          {{ t('insufficientBalanceText', { tokenSymbol: insufficientBalanceTokenSymbol }) }}
        </template>
        <template v-else>
          {{ t('confirmText') }}
        </template>
      </s-button>
    </template>
  </dialog-base>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import PairTokenLogo from '@/components/shared/PairTokenLogo.vue';

import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { useTranslation } from '@/composables/useTranslation';
import { usePoolApy } from '@/modules/pool/composables/usePoolApy';

import type { AccountAsset } from '@/lib/substrate/sdk/assets/types';
import DialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';
import TokenLogo from '@/lib/soraneo-wallet/src/components/TokenLogo.vue';
import InfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';
import AccountConfirmationOption from '@/lib/soraneo-wallet/src/components/Account/Settings/ConfirmationOption.vue';

type Props = {
  shareOfPool?: string;
  formattedFee?: string;
  firstToken: Nullable<AccountAsset>;
  secondToken: Nullable<AccountAsset>;
  firstTokenValue?: string;
  secondTokenValue?: string;
  price?: string;
  priceReversed?: string;
  slippageTolerance?: string;
  insufficientBalanceTokenSymbol?: string;
  parentLoading?: boolean;
};

const props = withDefaults(defineProps<Props>(), {
  shareOfPool: '100',
  firstTokenValue: '',
  secondTokenValue: '',
  price: '0',
  priceReversed: '0',
  slippageTolerance: '0',
  insufficientBalanceTokenSymbol: '',
  parentLoading: false,
});

const emit = defineEmits<{
  (event: 'confirm'): void;
}>();

const isVisible = defineModel<boolean>('visible', { default: false });
const { t } = useTranslation();
const { getFPNumber, formatStringValue, getFiatAmount } = useFormattedAmount();
const { getPoolApyFormatted } = usePoolApy();

const deposits = computed(() => {
  const { firstToken, secondToken, firstTokenValue, secondTokenValue } = props;
  if (!firstToken || !secondToken) return [];
  return [
    { token: firstToken, value: firstTokenValue },
    { token: secondToken, value: secondTokenValue },
  ];
});
const strategicBonusApy = computed(() => getPoolApyFormatted(props.firstToken?.address, props.secondToken?.address));

/** Only the parent knows whether the wallet accepted this deposit. */
const handleConfirm = () => {
  if (isVisible.value && !props.parentLoading && !props.insufficientBalanceTokenSymbol) emit('confirm');
};
</script>

<style lang="scss" scoped>
.output-description {
  margin-top: $inner-spacing-mini;
  margin-bottom: $inner-spacing-mini;
  font-size: var(--s-font-size-mini);
  line-height: var(--s-line-height-big);
  text-align: center;
  max-width: 300px;
  margin: auto;
}

.pool-tokens-amount {
  font-size: var(--s-heading1-font-size);
  font-weight: var(--s-heading1-font-weight);
  text-align: center;
  margin-bottom: $inner-spacing-mini;
}

.pool-tokens {
  justify-content: center;
  margin-bottom: $inner-spacing-big;
}

.confirmation-option {
  margin-bottom: $inner-spacing-mini;
}
</style>
