<template>
  <DialogBase v-model:visible="isVisible" :title="title">
    <div class="pending-rewards-dialog">
      <s-scrollbar class="pending-rewards-scrollbar">
        <s-card class="information" shadow="always" primary>
          <div class="information-content">
            <div class="information-text">
              {{ t('soraStaking.pendingRewardsDialog.information') }}
            </div>
            <div class="information-icon">
              <s-icon name="notifications-alert-triangle-24" size="20px"></s-icon>
            </div>
          </div>
        </s-card>

        <s-card
          v-for="reward in rewards"
          :key="reward.id"
          class="reward"
          border-radius="medium"
          shadow="always"
          size="mini"
          @click="toggleRewardSelection(reward)"
        >
          <div class="reward-content">
            <ValidatorAvatar v-if="reward.validator" class="avatar" :validator="reward.validator">
              <template #icon>
                <s-icon
                  v-if="reward.alert"
                  class="alert-icon"
                  name="notifications-alert-triangle-24"
                  size="16px"
                ></s-icon>
              </template>
            </ValidatorAvatar>
            <div class="reward-lines">
              <div class="reward-line">
                <div class="name" :title="reward.address">
                  {{ reward.name }}
                </div>
                <FormattedAmount
                  class="value"
                  :asset-symbol="rewardAsset?.symbol"
                  :value="reward.valueFormatted"
                  value-can-be-hidden
                  symbol-as-decimal
                />
              </div>
              <div class="reward-line">
                <div :class="computedClassDaysLeft(reward.alert)">
                  {{ reward.daysLeftFormatted }}
                </div>
                <FormattedAmount
                  v-if="reward.valueFiat !== null"
                  class="value-fiat"
                  is-fiat-value
                  fiat-default-rounding
                  value-can-be-hidden
                  :value="reward.valueFiat"
                ></FormattedAmount>
              </div>
            </div>
            <div :class="{ ['reward-check']: true, ['reward-check--selected']: isRewardSelected(reward) }">
              <s-icon name="basic-check-mark-24" size="18px"></s-icon>
            </div>
          </div>
        </s-card>
      </s-scrollbar>

      <div class="info">
        <InfoLine
          :label="t('networkFeeText')"
          :label-tooltip="t('networkFeeTooltipText')"
          :value="networkFeeFormatted"
          :asset-symbol="xor?.symbol"
          :fiat-value="networkFeeFiat"
          is-formatted
        >
          <template v-if="payoutNetworkFee === null">{{ t('noDataText') }}</template>
        </InfoLine>
      </div>

      <s-button
        type="primary"
        class="s-typography-button--large action-button"
        :loading="buttonLoading"
        :disabled="confirmDisabled"
        @click="handleConfirm"
      >
        <template v-if="insufficientXorForFee">
          {{ t('insufficientBalanceText', { tokenSymbol: stakingAsset?.symbol ?? '' }) }}
        </template>
        <template v-else-if="noReward">
          {{ t('soraStaking.pendingRewardsDialog.noPendingRewards') }}
        </template>
        <template v-else-if="noSelectedRewards">
          {{ t('soraStaking.pendingRewardsDialog.noSelectedRewards') }}
        </template>
        <template v-else> {{ t('soraStaking.pendingRewardsDialog.payout') }} ({{ selectedRewards.length }}) </template>
      </s-button>
    </div>
  </DialogBase>
</template>

<script setup lang="ts">
import { FPNumber } from '@/lib/substrate/sdk';
import { computed, ref, watch } from 'vue';
import { useTranslation } from '@/composables/useTranslation';

import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { useTransaction } from '@/composables/useTransaction';
import ValidatorAvatar from '@/modules/staking/sora/components/ValidatorAvatar.vue';
import { useSoraStaking } from '@/modules/staking/sora/composables/useSoraStaking';
import { useValidatorsFormatting } from '@/modules/staking/sora/composables/useValidatorsFormatting';
import { ERA_HOURS } from '@/modules/staking/sora/consts';
import { formatAddress, hasInsufficientXorForFee } from '@/utils';

import type { CodecString } from '@/lib/substrate/sdk';
import type { ValidatorInfoFull } from '@/lib/substrate/sdk/staking/types';
import type { Nullable } from '@/types/common';
import WalletComponentDialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';
import WalletComponentInfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';
import WalletComponentFormattedAmount from '@/lib/soraneo-wallet/src/components/FormattedAmount.vue';

type Reward = {
  id: string;
  era: string;
  address: string;
  name: string;
  daysLeft: number;
  daysLeftFormatted: string;
  alert: boolean;
  value: string;
  valueFormatted: string;
  valueFiat: Nullable<string>;
  validator?: ValidatorInfoFull;
};

const props = defineProps<{
  parentLoading?: boolean;
}>();

const emit = defineEmits<{
  (event: 'close'): void;
}>();

const isVisible = defineModel<boolean>('visible', { default: false });
const { t } = useTranslation();
const { getFiatAmountByFPNumber, getFiatAmountByCodecString } = useFormattedAmount();
const validatorsFormatting = useValidatorsFormatting();

const {
  pendingRewards,
  rewardAsset,
  stakingAsset,
  validators,
  currentEra,
  formatCodecNumber,
  xor,
  getPayoutNetworkFee,
  getPendingRewards,
  payout,
} = useSoraStaking();

const { loading, withNotifications, withApi } = useTransaction({
  parentLoading: () => Boolean(props.parentLoading),
});
const historyDepth = validatorsFormatting.historyDepth;

const DialogBase = WalletComponentDialogBase;
const InfoLine = WalletComponentInfoLine;
const FormattedAmount = WalletComponentFormattedAmount;

const selectedRewards = ref<Reward[]>([]);
const payoutNetworkFee = ref<CodecString | null>(null);
const feeRequestToken = ref(0);

const closeDialog = (): void => {
  emit('close');
  isVisible.value = false;
};

const title = computed(() => t('soraStaking.pendingRewardsDialog.title'));

/** Each selected card authorizes one validator payout in one era. */
const payouts = computed(() => {
  const byEra = new Map<string, string[]>();
  for (const { era, address } of selectedRewards.value) {
    const addresses = byEra.get(era);
    if (addresses) addresses.push(address);
    else byEra.set(era, [address]);
  }
  return Array.from(byEra, ([era, validators]) => ({ era, validators }));
});

/**
 * Flattens pending payouts into reward cards enriched with formatting metadata.
 */
const rewards = computed<Reward[]>(() => {
  const asset = rewardAsset.value;
  if (!pendingRewards.value || !asset) return [];

  return pendingRewards.value
    .map((element) =>
      element.validators.map((validator) => {
        const validatorInfo = validators.value.find((item) => item.address === validator.address);
        // A validator from a past era may no longer appear in the current set.
        const name = validatorInfo
          ? validatorsFormatting.formatName(validatorInfo)
          : formatAddress(validator.address, 16);
        const hoursLeft = ((historyDepth.value ?? 0) - ((currentEra.value ?? 0) - Number(element.era))) * ERA_HOURS;
        const daysLeft = Math.floor(hoursLeft / 24);
        const daysLeftFormatted = daysLeft < 1 ? 'less then 1 day left' : `${daysLeft} days left`;
        const alert = daysLeft < 5;
        const value = validator.value;
        const rewardValue = FPNumber.fromNatural(value, asset.decimals);
        const valueFormatted = rewardValue.toLocaleString(asset.decimals);
        const valueFiat = getFiatAmountByFPNumber(rewardValue, asset);

        return {
          id: `${validator.address}-${element.era}`,
          era: element.era,
          address: validator.address,
          name,
          daysLeft,
          daysLeftFormatted,
          alert,
          value,
          valueFormatted,
          valueFiat,
          validator: validatorInfo,
        };
      })
    )
    .flat();
});

const noReward = computed(() => !rewards.value.length);
const noSelectedRewards = computed(() => !selectedRewards.value.length);

const networkFeeFormatted = computed(() =>
  payoutNetworkFee.value === null ? null : formatCodecNumber(payoutNetworkFee.value)
);
const networkFeeFiat = computed(() =>
  xor.value && payoutNetworkFee.value !== null ? getFiatAmountByCodecString(payoutNetworkFee.value, xor.value) : null
);
const insufficientXorForFee = computed(() =>
  xor.value && payoutNetworkFee.value !== null ? hasInsufficientXorForFee(xor.value, payoutNetworkFee.value) : false
);

const confirmDisabled = computed(
  () => payoutNetworkFee.value === null || insufficientXorForFee.value || noReward.value || noSelectedRewards.value
);
const buttonLoading = computed(() => Boolean(props.parentLoading) || loading.value);

const isRewardSelected = (reward: Reward) => selectedRewards.value.some((item) => item.id === reward.id);

const toggleRewardSelection = (reward: Reward) => {
  const index = selectedRewards.value.findIndex((item) => item.id === reward.id);

  if (index > -1) {
    const next = [...selectedRewards.value];
    next.splice(index, 1);
    selectedRewards.value = next;
  } else {
    selectedRewards.value = [...selectedRewards.value, reward];
  }
};

const computedClassDaysLeft = (alert: boolean) => {
  return ['days-left', alert ? 'days-left--alert' : ''].filter(Boolean).join(' ');
};

/**
 * Refreshes the payout network fee when selection changes, guarding against stale races.
 */
const updatePayoutFee = async () => {
  const currentToken = feeRequestToken.value + 1;
  feeRequestToken.value = currentToken;

  payoutNetworkFee.value = null;
  if (!payouts.value.length) return;

  const requestedPayouts = payouts.value;
  try {
    await withApi(async () => {
      const fee = await getPayoutNetworkFee({
        payouts: requestedPayouts,
      });

      if (currentToken === feeRequestToken.value) {
        payoutNetworkFee.value = fee;
      }
    });
  } catch (error) {
    console.error('Failed to fetch payout fee', error);
    if (currentToken === feeRequestToken.value) {
      payoutNetworkFee.value = null;
    }
  }
};

watch([isVisible, pendingRewards], () => {
  selectedRewards.value = [];
});

watch(payouts, updatePayoutFee, { immediate: true });

/**
 * Executes the payout and refreshes pending rewards before closing the dialog.
 */
const handleConfirm = async () => {
  if (confirmDisabled.value) return;

  const confirmedPayouts = payouts.value;
  await withNotifications(async () => {
    await payout({ payouts: confirmedPayouts });

    await getPendingRewards();
    closeDialog();
  });
};

defineExpose({
  rewards,
  selectedRewards,
  payoutNetworkFee,
  handleConfirm,
});
</script>

<style lang="scss">
.pending-rewards-scrollbar {
  .el-scrollbar__wrap {
    overflow-x: hidden;
  }
  .el-scrollbar__bar.is-horizontal {
    display: none;
  }
}
</style>

<style lang="scss" scoped>
.pending-rewards-dialog {
  @include full-width-button('action-button');

  & > *:not(:first-child) {
    margin-top: $inner-spacing-medium;
  }
}

.pending-rewards-scrollbar {
  height: 410px !important;
  margin: 0 -24px !important;
  @include scrollbar;

  ul {
    list-style-type: none;
    padding: 0 24px;
    padding-bottom: 64px;

    li {
      position: relative;
      display: flex;
      justify-content: space-between;
      align-items: center;
      height: 100%;
      padding: 10px 0;
      border-bottom: 1px solid var(--s-color-base-border-secondary);
    }
  }
}

.el-form--actions {
  @include buttons;
}

.information {
  margin: 12px 24px 24px;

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

.reward {
  margin: 12px 24px;
  cursor: pointer;
}

.reward-content {
  display: flex;
  align-items: center;
  width: 100%;
  gap: 12px;
  padding: 8px 18px 8px 12px;
  margin: 0;
}

.reward-lines {
  flex-grow: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.reward-line {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  min-height: 21px;
  column-gap: 6px;
  overflow-wrap: anywhere;
}

.reward-check {
  display: flex;
  flex-shrink: 0;
  justify-content: center;
  align-items: center;
  width: 32px;
  height: 32px;
  margin-right: -6px;
  background: var(--s-color-base-content-tertiary);
  border-radius: 50%;

  &--selected {
    background: var(--s-color-theme-accent);
  }

  i {
    color: var(--s-color-base-on-accent);
  }
}

.avatar {
  flex-shrink: 0;
}

/* Warning icon style */
.alert-icon {
  margin-bottom: 3px;
  color: var(--s-color-status-warning);
}

/* Item details */
.name {
  flex-grow: 1;
  font-weight: bold;
}

.days-left {
  color: var(--s-color-base-content-secondary);
  font-size: 0.9em;

  &--alert {
    color: var(--s-color-status-warning);
  }
}

.value,
.value-fiat {
  margin-inline-start: auto;
  text-align: end;
}

.value {
  font-weight: bold;
}
</style>
