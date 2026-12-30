<template>
  <dialog-base v-model:visible="isVisible" :title="title">
    <div class="stake-dialog">
      <dialog-title :base-asset="baseAsset" :pool-asset="poolAsset" :is-farm="isFarm"></dialog-title>

      <div v-if="isAdding" class="stake-dialog-info">
        <template v-if="pricesAvailable">
          <info-line :label="TranslationConsts.APR" :value="apr"></info-line>
          <info-line :label="t('demeterFarming.info.totalLiquidityLocked')" :value="tvl"></info-line>
        </template>
        <info-line :label="t('demeterFarming.info.rewardToken')" :value="rewardAssetSymbol"></info-line>
      </div>

      <s-form class="el-form--actions" :show-message="false">
        <s-float-input
          v-if="isFarm"
          key="farm-input"
          size="medium"
          :class="['s-input--stake-part', 'demeter-stake-part', valuePartCharClass]"
          :value="value"
          :decimals="0"
          :min="0"
          :max="100"
          @update:model-value="handleValue"
        >
          <div slot="top" class="input-title">{{ inputTitle }}</div>
          <div slot="right" class="el-buttons el-buttons--between">
            <span class="percent">%</span>
            <s-button
              v-if="isMaxButtonAvailable"
              class="el-button--max s-typography-button--small"
              type="primary"
              alternative
              size="mini"
              border-radius="mini"
              @click.stop="handleValue(100)"
            >
              {{ t('buttons.max') }}
            </s-button>
          </div>
          <s-slider
            slot="bottom"
            class="slider-container"
            :value="Number(value)"
            :show-tooltip="false"
            @input="handleValue"
          ></s-slider>
        </s-float-input>

        <token-input
          v-else
          key="stake-input"
          :balance="stakingBalanceCodec"
          :is-max-available="isMaxButtonAvailable"
          :title="inputTitle"
          :token="poolAsset"
          :model-value="value"
          @update:model-value="handleValue"
          @max="handleMaxValue"
        ></token-input>
      </s-form>

      <info-line
        v-if="hasStake"
        value-can-be-hidden
        :label="poolShareText"
        :value="poolShareFormatted"
        :fiat-value="poolShareFiat"
      ></info-line>
      <info-line
        value-can-be-hidden
        :label="poolShareAfterText"
        :value="poolShareAfterFormatted"
        :fiat-value="poolShareAfterFiat"
      ></info-line>
      <info-line
        v-if="isAdding"
        :label="t('demeterFarming.info.fee')"
        :label-tooltip="t('demeterFarming.info.feeTooltip')"
        :value="depositFeeFormatted"
      ></info-line>
      <info-line
        :label="t('networkFeeText')"
        :label-tooltip="t('networkFeeTooltipText')"
        :value="networkFeeFormatted"
        :asset-symbol="xorSymbol"
        :fiat-value="networkFee === null ? undefined : getFiatAmountByCodecString(networkFee)"
        is-formatted
      >
        <template v-if="networkFee === null">{{ t('noDataText') }}</template>
      </info-line>

      <s-button
        type="primary"
        class="s-typography-button--large action-button"
        :loading="parentLoading"
        :disabled="confirmDisabled"
        @click="handleConfirm"
      >
        <template v-if="isInsufficientXorForFee">
          {{ t('insufficientBalanceText', { tokenSymbol: xorSymbol }) }}
        </template>
        <template v-else-if="isInsufficientBalance">
          {{ t('insufficientBalanceText', { tokenSymbol: poolAssetSymbol }) }}
        </template>
        <template v-else-if="valueFundsEmpty">
          {{ t('buttons.enterAmount') }}
        </template>
        <template v-else>
          {{ t('confirmText') }}
        </template>
      </s-button>
    </div>
  </dialog-base>
</template>

<script lang="ts" setup>
import { FPNumber, Operation, type CodecString } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { computed, ref, toRefs, watch } from 'vue';

import TokenInput from '@/components/shared/Input/TokenInput.vue';
import { useTranslation } from '@/composables/useTranslation';
import { ZeroStringValue } from '@/consts';
import DialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';
import InfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';
import type { DemeterLiquidityParams } from '@/stores/demeterFarming/types';
import { useSettingsStore } from '@/stores/settings';
import { getMaxValue, hasInsufficientXorForFee, isXorAccountAsset } from '@/utils';

import { useDemeterPoolCard } from '../composables/useDemeterPoolCard';
import { useDemeterPoolStatus } from '../composables/useDemeterPoolStatus';
import { demeterAmountDialogProps } from './dialogProps';
import DialogTitle from './DialogTitle.vue';

const props = defineProps({
  ...demeterAmountDialogProps,
  isAdding: { type: Boolean, default: true },
  apr: { type: String, default: ZeroStringValue },
  tvl: { type: String, default: ZeroStringValue },
});

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'add' | 'remove', payload: DemeterLiquidityParams): void;
}>();

const isVisible = defineModel<boolean>('visible', { default: false });
const { isAdding } = toRefs(props);
const settingsStore = useSettingsStore();
const { t, TranslationConsts } = useTranslation();
const statusApi = useDemeterPoolStatus(props);
const { isFarm, pricesAvailable, hasStake, poolAsset, getFiatAmountByCodecString } = statusApi;
const { xor, rewardAssetSymbol, poolAssetSymbol, depositFee, depositFeeFormatted, poolShareFormatted, poolShareFiat } =
  useDemeterPoolCard(statusApi);

const value = ref<string>('');
watch(isVisible, () => {
  value.value = '';
});

const networkFee = computed<CodecString | null>(() => {
  const deposit = isFarm.value ? Operation.DemeterFarmingDepositLiquidity : Operation.DemeterFarmingStakeToken;
  const withdraw = isFarm.value ? Operation.DemeterFarmingWithdrawLiquidity : Operation.DemeterFarmingUnstakeToken;
  return settingsStore.networkFees?.[isAdding.value ? deposit : withdraw] ?? null;
});
const networkFeeFormatted = computed(() =>
  networkFee.value === null ? null : statusApi.formatCodecNumber(networkFee.value)
);
const xorSymbol = XOR.symbol;
const isInsufficientXorForFee = computed(
  () => networkFee.value !== null && hasInsufficientXorForFee(xor.value, networkFee.value)
);

const poolShareText = computed(() =>
  isFarm.value ? t('demeterFarming.info.poolShare') : t('demeterFarming.info.stake', { symbol: poolAssetSymbol.value })
);

/** Keep incomplete edits and out-of-range farm percentages out of the preview and transaction. */
const valueFunds = computed(() => {
  const asset = poolAsset.value;
  if (!asset) return FPNumber.ZERO;

  const input = new FPNumber(value.value || '0');
  if (!input.isFinity() || !input.isGtZero()) return FPNumber.ZERO;
  if (!isFarm.value) return input;
  if (FPNumber.gt(input, FPNumber.HUNDRED)) return FPNumber.ZERO;

  const part = input.div(FPNumber.HUNDRED);
  if (isAdding.value) {
    if (networkFee.value === null) return FPNumber.ZERO;
    const fee = FPNumber.fromCodecValue(networkFee.value);
    const amount = isXorAccountAsset(asset) ? statusApi.availableFunds.value.sub(fee) : statusApi.availableFunds.value;

    return amount.mul(part);
  }

  return statusApi.lockedFunds.value.mul(part);
});

const poolShareAfter = computed(() => {
  if (isAdding.value) {
    const fee = new FPNumber(depositFee.value);
    const feeFromValue = valueFunds.value.mul(fee);
    const fundsAfter = statusApi.lockedFunds.value.add(valueFunds.value.sub(feeFromValue));
    return isFarm.value ? fundsAfter.div(statusApi.funds.value.sub(feeFromValue)).mul(FPNumber.HUNDRED) : fundsAfter;
  }

  const funds = FPNumber.max(statusApi.lockedFunds.value, statusApi.funds.value) as FPNumber;
  const fundsAfter = FPNumber.max(statusApi.lockedFunds.value.sub(valueFunds.value), FPNumber.ZERO) as FPNumber;

  return isFarm.value ? fundsAfter.div(funds).mul(FPNumber.HUNDRED) : fundsAfter;
});

const poolShareAfterFiat = computed(() => {
  if (isFarm.value || !poolAsset.value) return null;
  return statusApi.getFiatAmountByFPNumber(poolShareAfter.value, poolAsset.value);
});

const poolShareAfterFormatted = computed(() => `${poolShareAfter.value.toLocaleString()}${isFarm.value ? '%' : ''}`);

const poolShareAfterText = computed(() =>
  isFarm.value
    ? t('demeterFarming.info.poolShareWillBe')
    : t('demeterFarming.info.stakeWillBe', { symbol: poolAssetSymbol.value })
);

const valueFundsEmpty = computed(() => !valueFunds.value.isFinity() || !valueFunds.value.isGtZero());

const stakingBalance = computed(() => (isAdding.value ? statusApi.availableFunds.value : statusApi.lockedFunds.value));
const stakingBalanceCodec = computed(() => stakingBalance.value.toCodecString());

const isMaxButtonAvailable = computed(() => {
  if (settingsStore.shouldBalanceBeHidden || networkFee.value === null) return false;
  const asset = poolAsset.value;
  if (!asset) return false;

  const fee = FPNumber.fromCodecValue(networkFee.value);
  const amount = isAdding.value && isXorAccountAsset(asset) ? stakingBalance.value.sub(fee) : stakingBalance.value;

  return !FPNumber.eq(valueFunds.value, amount);
});

const maxStake = computed(() => {
  const asset = poolAsset.value;
  if (!asset || networkFee.value === null) return ZeroStringValue;

  return isAdding.value ? getMaxValue(asset, networkFee.value) : statusApi.lockedFunds.value.toString();
});

const isInsufficientBalance = computed(() => {
  if (isFarm.value || networkFee.value === null) return false;

  const asset = poolAsset.value;
  if (!asset) return false;

  const availableBalance = new FPNumber(maxStake.value, asset.decimals);
  return FPNumber.lt(availableBalance, valueFunds.value);
});

const confirmDisabled = computed(
  () =>
    networkFee.value === null ||
    (isAdding.value && statusApi.depositDisabled.value) ||
    isInsufficientXorForFee.value ||
    valueFundsEmpty.value ||
    isInsufficientBalance.value
);

const valuePartCharClass = computed(() => {
  const charClassName =
    {
      3: 'three',
      2: 'two',
    }[value.value.length] ?? 'one';

  return `${charClassName}-char`;
});

const title = computed(() => {
  const actionKey = isAdding.value ? (hasStake.value ? 'add' : 'start') : 'remove';
  return t(`demeterFarming.actions.${actionKey}`);
});

const inputTitle = computed(() => {
  const key = isAdding.value ? 'amountAdd' : 'amountRemove';
  return t(`demeterFarming.${key}`);
});

const handleValue = (val: string | number) => {
  value.value = String(val ?? '');
};

const handleMaxValue = () => {
  handleValue(maxStake.value);
};

const handleConfirm = () => {
  if (confirmDisabled.value || !statusApi.pool.value || !statusApi.accountPool.value) return;

  const params: DemeterLiquidityParams = {
    pool: statusApi.pool.value,
    accountPool: statusApi.accountPool.value,
    value: valueFunds.value,
  };

  emit(isAdding.value ? 'add' : 'remove', params);
};
</script>

<style lang="scss" scoped>
.stake-dialog {
  @include full-width-button('action-button');

  & > *:not(:first-child) {
    margin-top: $inner-spacing-medium;
  }
}

.el-form--actions {
  @include buttons;
}
</style>

<style lang="scss">
.s-input.s-input--stake-part.demeter-stake-part {
  @include input-slider;

  &.three-char .el-input__inner {
    max-width: 3.6ch;
    width: 3.6ch;
  }

  .s-input__right .percent {
    display: inline-block;
    min-width: 1ch;
  }
}
</style>
