<template>
  <dialog-base v-model:visible="isVisible" :title="t('demeterFarming.actions.claim')">
    <div class="claim-dialog">
      <div class="claim-dialog-title">
        <token-logo class="claim-dialog-logo" :token="rewardAsset" size="large"></token-logo>

        <formatted-amount
          value-can-be-hidden
          symbol-as-decimal
          :value="rewardsFormatted"
          :font-size-rate="FontSizeRate.SMALL"
          :asset-symbol="rewardAssetSymbol"
          class="claim-dialog-value"
        ></formatted-amount>
        <formatted-amount
          value-can-be-hidden
          is-fiat-value
          :value="rewardsFiat"
          :font-size-rate="FontSizeRate.MEDIUM"
          class="claim-dialog-value--fiat"
        ></formatted-amount>
      </div>

      <div class="claim-dialog-info">
        <info-line
          :label="t('networkFeeText')"
          :label-tooltip="t('networkFeeTooltipText')"
          :value="networkFeeFormatted"
          :asset-symbol="xorSymbol"
          :fiat-value="getFiatAmountByCodecString(networkFee)"
          is-formatted
        ></info-line>
      </div>

      <s-button
        type="primary"
        class="s-typography-button--large action-button"
        :loading="parentLoading"
        :disabled="isInsufficientXorForFee"
        @click="confirm"
      >
        <template v-if="isInsufficientXorForFee">
          {{ t('insufficientBalanceText', { tokenSymbol: xorSymbol }) }}
        </template>
        <template v-else>
          {{ t('signAndClaimText') }}
        </template>
      </s-button>
    </div>
  </dialog-base>
</template>

<script lang="ts" setup>
import { XOR } from '@/lib/substrate/sdk/assets/consts';

import { useTranslation } from '@/composables/useTranslation';
import DialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';
import FormattedAmount from '@/lib/soraneo-wallet/src/components/FormattedAmount.vue';
import InfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';
import TokenLogo from '@/lib/soraneo-wallet/src/components/TokenLogo.vue';
import { FontSizeRate } from '@/lib/soraneo-wallet/src/consts';

import { useDemeterPoolCard } from '../composables/useDemeterPoolCard';
import { useDemeterPoolStatus } from '../composables/useDemeterPoolStatus';
import { demeterDialogProps } from './dialogProps';

import type { DemeterAccountPool } from '@/lib/substrate/sdk/demeterFarming/types';
import type { Nullable } from '@/types/common';

const props = defineProps(demeterDialogProps);

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'confirm', payload: Nullable<DemeterAccountPool>): void;
}>();

const isVisible = defineModel<boolean>('visible', { default: false });
const { t } = useTranslation();
const statusApi = useDemeterPoolStatus(props);
const { getFiatAmountByCodecString } = statusApi;
const { rewardAssetSymbol, rewardsFormatted, rewardsFiat, networkFee, networkFeeFormatted, isInsufficientXorForFee } =
  useDemeterPoolCard(statusApi);
const xorSymbol = XOR.symbol;

const confirm = () => {
  emit('confirm', statusApi.accountPool.value ?? null);
};
</script>

<style lang="scss" scoped>
.claim-dialog {
  @include full-width-button('action-button');

  & > *:not(:last-child) {
    margin-top: $inner-spacing-medium;
  }

  &-logo {
    margin-bottom: $inner-spacing-mini;
  }

  &-title {
    display: flex;
    flex-flow: column nowrap;
    align-items: center;
  }

  &-value {
    font-size: var(--s-font-size-large);
    font-weight: 700;
    line-height: var(--s-line-height-reset);

    &--fiat {
      font-size: var(--s-font-size-big);
      font-weight: 600;
      line-height: var(--s-line-height-small);
    }
  }
}
</style>
