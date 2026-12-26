<template>
  <DialogBase v-model:visible="isVisible" :title="title" custom-class="sora-stake-dialog">
    <div class="stake-dialog" ref="dialogRoot">
      <s-form class="el-form--actions" :show-message="false">
        <TokenInput
          key="stake-input"
          :balance="stakingBalanceCodec"
          :is-max-available="isMaxButtonAvailable"
          :title="inputTitle"
          :token="stakingAsset"
          :model-value="value"
          @update:model-value="handleValue"
          @max="handleMaxValue"
        ></TokenInput>
      </s-form>

      <div class="stake-dialog__summary">
        <InfoLine
          v-if="mode === StakeDialogMode.NEW"
          :label="t('soraStaking.info.selectedValidators')"
          :value="selectedValidatorsFormatted"
        ></InfoLine>
        <InfoLine
          v-if="mode === StakeDialogMode.NEW"
          :label="t('soraStaking.info.rewardToken')"
          :value="rewardAsset?.symbol"
        ></InfoLine>
        <InfoLine
          v-if="mode === StakeDialogMode.NEW && minNominatorBondAvailable"
          :label="t('soraStaking.info.minimumStake')"
          :value="minNominatorBondFormatted"
          :asset-symbol="stakingAsset?.symbol"
        />
        <InfoLine
          v-if="mode === StakeDialogMode.REMOVE"
          :label="t('soraStaking.info.unstakingPeriod')"
          :value="unbondPeriodFormatted"
        ></InfoLine>
        <InfoLine
          :label="t('networkFeeText')"
          :label-tooltip="t('networkFeeTooltipText')"
          :value="networkFeeFormatted"
          :asset-symbol="xor?.symbol"
          :fiat-value="networkFeeFiat"
          is-formatted
        >
          <template v-if="networkFee === null">{{ t('noDataText') }}</template>
        </InfoLine>
      </div>

      <s-card v-if="mode === StakeDialogMode.REMOVE" class="information" shadow="always" primary>
        <div class="information-content">
          <div class="information-text">
            {{ t('soraStaking.allWithdrawsDialog.information') }}
          </div>
          <div class="information-icon">
            <s-icon name="notifications-alert-triangle-24" size="20px"></s-icon>
          </div>
        </div>
      </s-card>

      <s-button
        v-if="stakingAsset"
        type="primary"
        class="action-button"
        :loading="buttonLoading"
        :disabled="confirmDisabled"
        @click="handleConfirm"
      >
        <template v-if="confirmDisabled && (insufficientBalance || insufficientXorForFee)">
          {{ t('insufficientBalanceText', { tokenSymbol: stakingAsset.symbol }) }}
        </template>
        <template v-else-if="valueFundsEmpty">
          {{ t('buttons.enterAmount') }}
        </template>
        <template v-else-if="belowMinimum">
          {{ t('soraStaking.info.minimumStake') }} {{ minNominatorBondFormatted }} {{ stakingAsset.symbol }}
        </template>
        <template v-else>
          {{ t('confirmText') }}
        </template>
      </s-button>
    </div>
  </DialogBase>
</template>

<script setup lang="ts">
import { FPNumber, Operation } from '@/lib/substrate/sdk';
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useTranslation } from '@/composables/useTranslation';

import TokenInput from '@/components/shared/Input/TokenInput.vue';
import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { useTransaction } from '@/composables/useTransaction';
import { useSoraStaking } from '@/modules/staking/sora/composables/useSoraStaking';
import { StakeDialogMode } from '@/modules/staking/sora/consts';
import { useSettingsStore } from '@/stores/settings';
import type { NetworkFeesObject, CodecString } from '@/lib/substrate/sdk';
import { hasInsufficientXorForFee } from '@/utils';
import WalletComponentDialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';
import WalletComponentInfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';

const props = defineProps<{
  mode: StakeDialogMode;
  parentLoading?: boolean;
}>();

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'confirm'): void;
}>();

const isVisible = defineModel<boolean>('visible', { default: false });
const { t } = useTranslation();
const { getFiatAmountByCodecString } = useFormattedAmount();

const {
  stakingAsset,
  rewardAsset,
  xor,
  validators,
  selectedValidators,
  minNominatorBond,
  minNominatorBondAvailable,
  minNominatorBondFormatted,
  unbondPeriodFormatted,
  lockedFunds,
  availableFunds,
  stakeAmount,
  formatCodecNumber,
  bondAndNominate,
  bondExtra,
  unbond,
  getBondAndNominateNetworkFee,
} = useSoraStaking();

const { loading, withNotifications, withApi } = useTransaction({
  parentLoading: () => Boolean(props.parentLoading),
});

const settingsStore = useSettingsStore();

const DialogBase = WalletComponentDialogBase;
const InfoLine = WalletComponentInfoLine;

const value = ref('');
const bondAndNominateNetworkFee = ref<string | null>(null);
const feeRequestId = ref(0);
const dialogRoot = ref<HTMLElement | null>(null);

const networkFees = computed(() => settingsStore.networkFees as NetworkFeesObject);
const shouldBalanceBeHidden = computed(() => settingsStore.shouldBalanceBeHidden);

const networkFee = computed<CodecString | null>(() => {
  switch (props.mode) {
    case StakeDialogMode.NEW:
      return bondAndNominateNetworkFee.value;
    case StakeDialogMode.ADD:
      return networkFees.value?.[Operation.StakingBondExtra] ?? null;
    default:
      return networkFees.value?.[Operation.StakingUnbond] ?? null;
  }
});

const networkFeeFormatted = computed(() => (networkFee.value === null ? null : formatCodecNumber(networkFee.value)));
const networkFeeFiat = computed(() =>
  xor.value && networkFee.value !== null ? getFiatAmountByCodecString(networkFee.value, xor.value) : null
);

const insufficientXorForFee = computed(() =>
  xor.value && networkFee.value !== null ? hasInsufficientXorForFee(xor.value, networkFee.value) : false
);

const stakingBalance = computed(() =>
  props.mode !== StakeDialogMode.REMOVE ? availableFunds.value : lockedFunds.value
);
const stakingBalanceCodec = computed(() => stakingBalance.value.toCodecString());

const valueFunds = computed(() => (value.value ? new FPNumber(value.value) : FPNumber.ZERO));
const valueFundsEmpty = computed(() => !valueFunds.value.isFinity() || !valueFunds.value.isGtZero());
/** Only initial nominations require the whole minimum in this transaction. */
const belowMinimum = computed(
  () =>
    props.mode === StakeDialogMode.NEW &&
    minNominatorBondAvailable.value &&
    valueFunds.value.lt(FPNumber.fromCodecValue(minNominatorBond.value, stakingAsset.value?.decimals))
);

const maxStake = computed(() => {
  if (!stakingAsset.value || networkFee.value === null) return FPNumber.ZERO;

  const fee = FPNumber.fromCodecValue(networkFee.value);

  return props.mode !== StakeDialogMode.REMOVE ? stakingBalance.value.sub(fee) : stakingBalance.value;
});

const isMaxButtonAvailable = computed(() => {
  if (shouldBalanceBeHidden.value) return false;
  return !FPNumber.eq(valueFunds.value, maxStake.value) && !FPNumber.lte(maxStake.value, FPNumber.ZERO);
});

const insufficientBalance = computed(() => {
  if (networkFee.value === null) return false;
  const availableBalance = new FPNumber(maxStake.value, stakingAsset.value?.decimals);
  return FPNumber.lt(availableBalance, valueFunds.value);
});

const selectedValidatorsFormatted = computed(() =>
  t('soraStaking.selectedValidators', {
    count: selectedValidators.value.length,
    max: validators.value.length,
  })
);

const title = computed(() => {
  switch (props.mode) {
    case StakeDialogMode.NEW:
      return t('soraStaking.actions.confirm');
    case StakeDialogMode.ADD:
      return t('soraStaking.actions.more');
    default:
      return t('soraStaking.actions.remove');
  }
});

const inputTitle = computed(() =>
  props.mode !== StakeDialogMode.REMOVE ? t('soraStaking.stakeDialog.toStake') : t('soraStaking.stakeDialog.toRemove')
);

const confirmDisabled = computed(
  () =>
    networkFee.value === null ||
    insufficientXorForFee.value ||
    valueFundsEmpty.value ||
    insufficientBalance.value ||
    belowMinimum.value
);
const buttonLoading = computed(() => Boolean(props.parentLoading) || loading.value);

/**
 * Keeps the bond-and-nominate fee in sync with the latest validator selection and mode.
 */
const updateBondNetworkFee = async () => {
  const currentId = ++feeRequestId.value;
  bondAndNominateNetworkFee.value = null;

  if (!isVisible.value || props.mode !== StakeDialogMode.NEW || !selectedValidators.value.length) return;

  try {
    await withApi(async () => {
      const fee = await getBondAndNominateNetworkFee();
      if (currentId === feeRequestId.value) {
        bondAndNominateNetworkFee.value = fee;
      }
    });
  } catch (error) {
    console.error('Failed to fetch bond and nominate fee', error);
    if (currentId === feeRequestId.value) {
      bondAndNominateNetworkFee.value = null;
    }
  }
};

watch([selectedValidators, () => props.mode, isVisible], updateBondNetworkFee, { immediate: true });

watch(isVisible, (visible) => {
  if (visible) {
    value.value = props.mode === StakeDialogMode.NEW ? stakeAmount.value : '';
  }
});

const handleValue = (nextValue: string | number) => {
  value.value = String(nextValue ?? '');
};

const handleMaxValue = () => {
  handleValue(maxStake.value.toString());
};

/**
 * Dispatches the appropriate staking extrinsic and emits completion only after submission.
 */
const handleConfirm = async () => {
  if (!stakingAsset.value || confirmDisabled.value) return;

  stakeAmount.value = value.value;

  let extrinsic = unbond;
  if (props.mode === StakeDialogMode.NEW) {
    extrinsic = bondAndNominate;
  } else if (props.mode === StakeDialogMode.ADD) {
    extrinsic = bondExtra;
  }

  const result = await withNotifications(async () => {
    await extrinsic();
  });

  if (result.submitted) {
    emit('confirm');
  }
};

onMounted(async () => {
  await nextTick();
  const input = dialogRoot.value?.querySelector<HTMLInputElement>('.s-input .el-input__inner');
  input?.focus();
});
</script>

<style lang="scss">
.dialog-card.sora-stake-dialog {
  // Bound the whole dialog so the body can scroll below a translated, multi-line title.
  max-height: calc(100vh - (#{$basic-spacing-big} * 2));
  max-height: calc(100dvh - (#{$basic-spacing-big} * 2));

  .dialog-card__title-text {
    font-size: clamp(18px, 5vw, 24px);
    line-height: 1.3;
    white-space: normal;
    overflow-wrap: anywhere;
  }

  .dialog-card__content {
    max-height: none;
  }
}

.s-input.s-input--stake-part {
  @include input-slider;
}
</style>

<style lang="scss" scoped>
.stake-dialog {
  @include full-width-button('action-button');

  & > *:not(:first-child) {
    margin-top: $inner-spacing-medium;
  }

  // Move the whole value below its label before splitting a count or fee.
  &__summary .info-line {
    flex-wrap: wrap;
    overflow-wrap: anywhere;
  }

  .action-button {
    height: auto;
    min-height: 42px;
    padding-block: $basic-spacing-mini;
    font-size: clamp(16px, 4vw, 24px);
    line-height: 1.2;
    letter-spacing: -0.02em;

    :deep(.s-button__text) {
      white-space: normal;
      overflow-wrap: anywhere;
      text-wrap: balance;
    }
  }
}

.el-form--actions {
  @include buttons;
}

.information {
  &-content {
    display: flex;
    gap: 38px;
  }

  &-text {
    font-size: 15px;
    line-height: 150%;
  }

  &-icon {
    display: flex;
    justify-content: center;
    align-items: center;
    height: 42px;
    width: 42px;
    margin-top: 8px;
    border-radius: 50%;
    flex-shrink: 0;
    background: var(--s-color-status-info);
    border: 2px solid var(--s-color-base-border-primary);
    i {
      margin-bottom: 2px;
      color: white;
    }
  }
}
</style>
