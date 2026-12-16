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
        :loading="combinedLoading"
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
import { computed, ref, toRefs, watch, type PropType } from 'vue';

import TokenInput from '@/components/shared/Input/TokenInput.vue';
import { ZeroStringValue } from '@/consts';
import { useTranslation } from '@/composables/useTranslation';
import DialogTitle from '@/modules/staking/demeter/components/DialogTitle.vue';
import { useAssetsStore } from '@/stores/assets';
import type { DemeterLiquidityParams } from '@/stores/demeterFarming/types';
import { useSettingsStore } from '@/stores/settings';
import type { Nullable } from '@/types/common';
import { getMaxValue, hasInsufficientXorForFee, isXorAccountAsset } from '@/utils';

import { useDemeterPoolCard } from '../composables/useDemeterPoolCard';
import { useDemeterPoolStatus } from '../composables/useDemeterPoolStatus';

import type { DemeterAsset, DemeterPool, DemeterAccountPool } from '../types';
import type { AccountLiquidity } from '@/lib/substrate/sdk/poolXyk/types';
import type { AccountAsset } from '@/lib/substrate/sdk/assets/types';
import WalletComponentDialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';
import WalletComponentInfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';

defineOptions({
  components: {
    DialogBase: WalletComponentDialogBase,
    InfoLine: WalletComponentInfoLine,
  },
});

const props = defineProps({
  parentLoading: { type: Boolean, default: false },
  isAdding: { type: Boolean, default: true },
  liquidity: { type: Object as PropType<Nullable<AccountLiquidity>>, default: null },
  baseAsset: { type: Object as PropType<Nullable<DemeterAsset>>, default: null },
  pool: { type: Object as PropType<Nullable<DemeterPool>>, default: null },
  accountPool: { type: Object as PropType<Nullable<DemeterAccountPool>>, default: null },
  poolAsset: { type: Object as PropType<Nullable<DemeterAsset>>, default: null },
  rewardAsset: { type: Object as PropType<Nullable<DemeterAsset>>, default: null },
  apr: { type: String, default: ZeroStringValue },
  tvl: { type: String, default: ZeroStringValue },
});

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'add', payload: DemeterLiquidityParams): void;
  (event: 'remove', payload: DemeterLiquidityParams): void;
}>();

const isVisible = defineModel<boolean>('visible', { default: false });
const { liquidity, pool, accountPool, poolAsset, rewardAsset, baseAsset, apr, tvl } = toRefs(props);

const settingsStore = useSettingsStore();
const assetsStore = useAssetsStore();

const networkFees = computed(() => settingsStore.networkFees);
const shouldBalanceBeHidden = computed(() => settingsStore.shouldBalanceBeHidden);
const xorAsset = computed(() => assetsStore.xor as Nullable<AccountAsset>);

const { t, TranslationConsts } = useTranslation();

const statusApi = useDemeterPoolStatus({
  liquidity,
  pool,
  accountPool,
  poolAsset,
  rewardAsset,
});
const cardApi = useDemeterPoolCard(statusApi);

const value = ref<string>('');
watch(isVisible, () => {
  value.value = '';
});

const isAdding = computed(() => props.isAdding);
const isFarm = computed(() => statusApi.isFarm.value);
const pricesAvailable = computed(() => statusApi.pricesAvailable.value);
const hasStake = computed(() => statusApi.hasStake.value);

const networkFee = computed<CodecString | null>(() => {
  const deposit = isFarm.value ? Operation.DemeterFarmingDepositLiquidity : Operation.DemeterFarmingStakeToken;
  const withdraw = isFarm.value ? Operation.DemeterFarmingWithdrawLiquidity : Operation.DemeterFarmingUnstakeToken;
  return networkFees.value?.[isAdding.value ? deposit : withdraw] ?? null;
});
const networkFeeFormatted = computed(() =>
  networkFee.value === null ? null : statusApi.formatCodecNumber(networkFee.value)
);
const xorSymbol = XOR.symbol;
const isInsufficientXorForFee = computed(
  () => networkFee.value !== null && hasInsufficientXorForFee(xorAsset.value, networkFee.value)
);

const rewardAssetSymbol = computed(() => cardApi.rewardAssetSymbol.value);
const poolAssetSymbol = computed(() => cardApi.poolAssetSymbol.value);
const depositFee = computed(() => cardApi.depositFee.value);
const depositFeeFormatted = computed(() => cardApi.depositFeeFormatted.value);
const poolShareFormatted = computed(() => cardApi.poolShareFormatted.value);
const poolShareFiat = computed(() => cardApi.poolShareFiat.value);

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
  if (isFarm.value || !statusApi.poolAsset.value) return null;
  return statusApi.getFiatAmountByFPNumber(poolShareAfter.value, statusApi.poolAsset.value as AccountAsset);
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
  if (shouldBalanceBeHidden.value || networkFee.value === null) return false;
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

const getFiatAmountByCodecString = statusApi.getFiatAmountByCodecString;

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

  const event = isAdding.value ? 'add' : 'remove';
  emit(event, params);
};

const combinedLoading = computed(() => props.parentLoading);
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
