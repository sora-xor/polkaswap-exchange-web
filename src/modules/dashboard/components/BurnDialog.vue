<template>
  <DialogBase :title="title" v-model:visible="isVisible" tooltip="COMING SOON...">
    <div class="dashboard-burn">
      <p class="p3 dashboard-burn__text">ENTER THE AMOUNT YOU WANT TO BURN</p>
      <TokenInput
        ref="tokenInput"
        class="dashboard-burn__token-input"
        with-slider
        title="AMOUNT"
        v-model="value"
        :is-fiat-editable="editableFiat"
        :is-max-available="isMaxAvailable"
        :token="asset"
        :balance="balance"
        :slider-value="valuePercent"
        :disabled="loading"
        @max="handleMaxValue"
        @slide="handlePercentChange"
      ></TokenInput>
      <s-button
        type="primary"
        class="s-typography-button--large action-button dashboard-burn__button"
        :disabled="disabled"
        @click="handleBurn"
      >
        <template v-if="isInsufficientXorForFee">
          {{ t('insufficientBalanceText', { tokenSymbol: xorSymbol }) }}
        </template>
        <template v-else-if="emptyValue">
          {{ t('buttons.enterAmount') }}
        </template>
        <template v-else-if="isInsufficientBalance">
          {{ t('insufficientBalanceText', { tokenSymbol }) }}
        </template>
        <template v-else>{{ title }}</template>
      </s-button>
      <InfoLine
        :label="t('networkFeeText')"
        :label-tooltip="t('networkFeeTooltipText')"
        :value="networkFeeFormatted"
        :asset-symbol="xorSymbol"
        :fiat-value="networkFee === null ? undefined : getFiatAmountByCodecString(networkFee)"
        is-formatted
        ><template v-if="networkFee === null">{{ t('noDataText') }}</template></InfoLine
      >
    </div>
  </DialogBase>
</template>

<script lang="ts" setup>
import { useAssetSubmission } from '@/lib/soraneo-wallet/src/composables/useAssetSubmission';
import { isBalanceCodec, parseAssetAmount } from '@/lib/soraneo-wallet/src/util/assetAmount';
import { Operation } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { api } from '@/lib/soraneo-wallet/src/api';
import { computed, getCurrentInstance, nextTick, ref, watch } from 'vue';

import TokenInput from '@/components/shared/Input/TokenInput.vue';
import { HundredNumber, ObjectInit, ZeroStringValue } from '@/consts';
import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { useTransaction } from '@/composables/useTransaction';
import { useTranslation } from '@/composables/useTranslation';
import type { OwnedAsset } from '@/modules/dashboard/types';
import { useAssetsStore } from '@/stores/assets';

import { FPNumber } from '@/lib/substrate/math';
import { getMaxBalance, isMaxButtonAvailable } from '@/utils';

import type TokenInputComponent from '@/components/shared/Input/TokenInput.vue';
import type { CodecString } from '@/lib/substrate/sdk';
import type { AccountAsset } from '@/lib/substrate/sdk/assets/types';
import WalletComponentDialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';
import WalletComponentInfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';

const DialogBase = WalletComponentDialogBase;
const InfoLine = WalletComponentInfoLine;

const props = withDefaults(
  defineProps<{
    balance?: CodecString;
    editableFiat?: boolean;
    asset?: OwnedAsset;
  }>(),
  {
    balance: ZeroStringValue,
    editableFiat: false,
    asset: () => ObjectInit as OwnedAsset,
  }
);

const { t } = useTranslation();
const { loading, withNotifications } = useTransaction();
const { formatCodecNumber, getFiatAmountByCodecString } = useFormattedAmount();

const assetsStore = useAssetsStore();

const isVisible = defineModel<boolean>('visible', { default: false });
const value = ref('');
const tokenInput = ref<InstanceType<typeof TokenInputComponent> | null>(null);

const xorSymbol = XOR.symbol;
const asset = computed(() => props.asset);
const editableFiat = computed(() => props.editableFiat);
const balance = computed(() => props.balance);

const { networkFee, isInsufficientXorForFee, unavailable, submitting, submitAsset } = useAssetSubmission(
  Operation.Burn,
  () => [isVisible.value, asset.value?.address, asset.value?.decimals, value.value]
);
const accountXor = computed(() => assetsStore.xor);

const tokenSymbol = computed(() => asset.value?.symbol ?? '');
const title = computed(() => `Burn ${tokenSymbol.value}`);
const networkFeeFormatted = computed(() =>
  networkFee.value === null ? undefined : formatCodecNumber(networkFee.value)
);

const assetWithBalance = computed<Nullable<AccountAsset>>(() => {
  if (!asset.value?.address || !isBalanceCodec(balance.value)) return null;
  return { ...asset.value, balance: { transferable: balance.value } } as unknown as AccountAsset;
});

const amount = computed(() => (asset.value?.address ? parseAssetAmount(value.value, asset.value.decimals) : null));
const emptyValue = computed(() => !amount.value);
const maxBalance = computed(() => {
  if (!assetWithBalance.value || networkFee.value === null) return FPNumber.ZERO;
  return getMaxBalance(assetWithBalance.value, networkFee.value);
});
const isInsufficientBalance = computed(() => !!amount.value && FPNumber.gt(amount.value, maxBalance.value));

const isMaxAvailable = computed(() => {
  if (!assetWithBalance.value || !accountXor.value || networkFee.value === null || !maxBalance.value.isGtZero())
    return false;
  return isMaxButtonAvailable(assetWithBalance.value, value.value ?? '', networkFee.value, accountXor.value);
});

const valuePercent = computed(() => {
  if (!amount.value || !maxBalance.value.isGtZero()) return 0;
  if (FPNumber.gte(amount.value, maxBalance.value)) return HundredNumber;
  return amount.value.value.times(HundredNumber).dividedToIntegerBy(maxBalance.value.value).toNumber();
});

const disabled = computed(
  () => loading.value || submitting.value || unavailable.value || emptyValue.value || isInsufficientBalance.value
);

const instance = getCurrentInstance();
const showAlert = (message: string) => {
  const proxy = instance?.proxy as { $alert?: (msg: string, options?: Record<string, unknown>) => void } | null;
  proxy?.$alert?.(message, { title: t('errorText') });
};

const resetForm = () => {
  value.value = '';
};

/** Native range inputs emit strings. Multiply before division to preserve whole tokens. */
const handlePercentChange = (percent: string | number) => {
  if (!/^(?:100|[1-9]?\d)$/.test(String(percent))) return;
  value.value = maxBalance.value.mul(percent).div(HundredNumber).toString();
};

const handleMaxValue = () => {
  value.value = maxBalance.value.toString();
};

const handleBurn = async () => {
  if (disabled.value) {
    if (isInsufficientBalance.value) {
      showAlert(t('insufficientBalanceText', { tokenSymbol: tokenSymbol.value }));
    }
    return;
  }

  if (!asset.value) return;

  try {
    const submitted = await submitAsset(
      withNotifications,
      () => isVisible.value && !!amount.value && !isInsufficientBalance.value,
      async () => {
        await api.assets.burn(asset.value, value.value);
      }
    );
    if (submitted) {
      isVisible.value = false;
    }
  } catch (error) {
    console.error(error);
  }
};

watch(
  isVisible,
  async (visible) => {
    if (visible) {
      resetForm();
      await nextTick();
      tokenInput.value?.focus?.();
    }
  },
  { immediate: true }
);

defineExpose({
  isVisible,
  value,
  disabled,
  isInsufficientBalance,
  isInsufficientXorForFee,
  handleBurn,
  handleMaxValue,
  handlePercentChange,
  resetForm,
});
</script>

<style lang="scss" scoped>
.dashboard-burn {
  @include full-width-button('action-button');

  &__text,
  &__button {
    margin-bottom: 16px;
  }
}
</style>
