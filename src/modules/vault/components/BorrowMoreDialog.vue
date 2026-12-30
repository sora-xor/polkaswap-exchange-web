<template>
  <DialogBase :title="title" v-model:visible="isVisible" :tooltip="t('kensetsu.borrowMoreDescription')">
    <div class="borrow-more">
      <TokenInput
        ref="debtInput"
        class="borrow-more__debt-input borrow-more__token-input"
        with-slider
        is-fiat-editable
        v-model="borrowValue"
        :title="title"
        :balance-text="t('kensetsu.available')"
        :is-max-available="isMaxBorrowAvailable"
        :token="debtAsset"
        :balance="availableCodec"
        :slider-value="borrowValuePercent"
        :disabled="loading"
        @max="handleMaxBorrowValue"
        @slide="handleBorrowPercentChange"
      ></TokenInput>
      <SlippageTolerance class="slippage-tolerance-settings borrow-more__slippage"></SlippageTolerance>
      <PrevNextInfoLine
        :label="t('kensetsu.outstandingDebt')"
        :tooltip="t('kensetsu.outstandingDebtDescription')"
        :symbol="debtSymbol"
        :prev="formattedPrevBorrow"
        :next="formattedNextBorrow"
      ></PrevNextInfoLine>
      <PrevNextInfoLine
        symbol="%"
        :label="t('kensetsu.ltv')"
        :tooltip="t('kensetsu.ltvDescription')"
        :prev="formattedPrevLtv"
        :next="formattedLtv"
      >
        <ValueStatus v-if="ltv" class="ltv-badge-status" badge :value="ltvNumber" :get-status="resolveLtvStatus">
          {{ ltvText }}
        </ValueStatus>
      </PrevNextInfoLine>
      <s-button
        class="s-typography-button--large action-button borrow-more__button"
        type="primary"
        :disabled="disabled"
        @click="handleBorrowMore"
      >
        <template v-if="disabled">{{ errorMessage }}</template>
        <template v-else>{{ title }}</template>
      </s-button>
      <InfoLine
        :label="t('kensetsu.borrowTax')"
        :label-tooltip="t('kensetsu.borrowTaxDescription', { value: borrowTaxPercent })"
        :value="formattedBorrowTax"
        :asset-symbol="debtSymbol"
        is-formatted
      ></InfoLine>
      <NetworkFeeLine :fee="networkFee" />
    </div>
  </DialogBase>
</template>

<script lang="ts" setup>
import { Operation, FPNumber } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { api } from '@/lib/soraneo-wallet/src/api';
import { computed, nextTick, ref, watch } from 'vue';

import TokenInput from '@/components/shared/Input/TokenInput.vue';
import SlippageTolerance from '@/components/shared/Settings/SlippageTolerance.vue';
import ValueStatus from '@/components/shared/ValueStatusWrapper.vue';
import { HundredNumber, ZeroStringValue } from '@/consts';
import NetworkFeeLine from '@/components/shared/NetworkFeeLine.vue';
import { useDialogError } from '@/composables/useDialogError';
import { useTransaction } from '@/composables/useTransaction';
import { useTranslation } from '@/composables/useTranslation';
import { LtvTranslations } from '@/modules/vault/consts';
import PrevNextInfoLine from '@/modules/vault/components/PrevNextInfoLine.vue';
import { getLtvStatus as resolveLtvStatus, parseVaultAmount } from '@/modules/vault/util';
import { useVaultNetworkFee } from '@/modules/vault/useVaultNetworkFee';
import { useSettingsStore } from '@/stores/settings';
import { useWalletStore } from '@/stores/wallet';

import type { RegisteredAccountAsset } from '@/lib/substrate/sdk/assets/types';
import type { Collateral, Vault } from '@/lib/substrate/sdk/kensetsu/types';
import DialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';
import InfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';

const props = withDefaults(
  defineProps<{
    vault?: Nullable<Vault>;
    debtAsset?: Nullable<RegisteredAccountAsset>;
    collateral?: Nullable<Collateral>;
    prevLtv?: Nullable<FPNumber>;
    available?: FPNumber;
    maxSafeDebt?: FPNumber;
    maxLtv?: number;
    borrowTax?: number;
  }>(),
  {
    vault: null,
    debtAsset: null,
    collateral: null,
    prevLtv: () => FPNumber.ZERO,
    available: () => FPNumber.ZERO,
    maxSafeDebt: () => FPNumber.ZERO,
    maxLtv: HundredNumber,
    borrowTax: 0,
  }
);

const emit = defineEmits<{
  (event: 'confirm'): void;
}>();

const { t } = useTranslation();
const showAlert = useDialogError();
const { loading, withNotifications } = useTransaction();
const settingsStore = useSettingsStore();
const walletStore = useWalletStore();

const isVisible = defineModel<boolean>('visible', { default: false });
const borrowValue = ref('');
const debtInput = ref<InstanceType<typeof TokenInput> | null>(null);

const percentFormat = computed(() => settingsStore.percentFormat as Nullable<Intl.NumberFormat>);
const slippageTolerance = computed(() => settingsStore.slippageTolerance);
const shouldBalanceBeHidden = computed(() => walletStore.shouldBalanceBeHidden);

const { networkFee, isInsufficientXorForFee } = useVaultNetworkFee(Operation.BorrowVaultDebt);

const borrowFp = computed(() => parseVaultAmount(borrowValue.value, props.debtAsset?.decimals));
const isBorrowZero = computed(() => borrowFp.value.isZero());

const debtAvailable = computed(
  () => props.collateral?.riskParams.hardCap.sub(props.collateral.debtSupply) ?? FPNumber.ZERO
);
const availableOrTotal = computed(() =>
  props.available.gt(debtAvailable.value) ? debtAvailable.value : props.available
);

const isBorrowMoreThanAvailable = computed(() => borrowFp.value.gt(availableOrTotal.value));

const disabled = computed(
  () => loading.value || isInsufficientXorForFee.value || isBorrowZero.value || isBorrowMoreThanAvailable.value
);

const availableCodec = computed(() => availableOrTotal.value.dp(FPNumber.DEFAULT_PRECISION).codec);

const isMaxBorrowAvailable = computed(() => {
  if (shouldBalanceBeHidden.value || isBorrowZero.value) return true;
  if (!availableOrTotal.value.isFinity() || availableOrTotal.value.isLteZero()) return false;
  return !borrowFp.value.isEqualTo(availableOrTotal.value);
});

const debtSymbol = computed(() => props.debtAsset?.symbol ?? '');

const formattedPrevBorrow = computed(() => props.vault?.debt.toLocaleString() ?? ZeroStringValue);
const nextBorrow = computed(() => {
  const debt = props.vault?.debt;
  if (isBorrowZero.value) return debt ?? null;
  return debt?.add(borrowFp.value);
});
const formattedNextBorrow = computed(() => nextBorrow.value?.toLocaleString() ?? ZeroStringValue);

const formattedPrevLtv = computed(() => props.prevLtv?.toLocaleString(2) ?? ZeroStringValue);
const ltvCoeff = computed(() => {
  if (!nextBorrow.value || props.maxSafeDebt.isZero()) return null;
  return nextBorrow.value.div(props.maxSafeDebt);
});
const ltv = computed(() => (ltvCoeff.value?.isFinity() ? ltvCoeff.value.mul(HundredNumber) : null));
const ltvNumber = computed(() => ltv.value?.toNumber() ?? 0);
const formattedLtv = computed(() =>
  ltvCoeff.value ? ltvCoeff.value.mul(props.maxLtv).toLocaleString(2) : ZeroStringValue
);
const ltvText = computed(() => LtvTranslations[resolveLtvStatus(ltvNumber.value)]);

const borrowTaxPercent = computed(
  () => percentFormat.value?.format?.(props.borrowTax) ?? `${props.borrowTax * HundredNumber}%`
);
const formattedBorrowTax = computed(() => borrowFp.value.mul(props.borrowTax ?? 0).toLocaleString() ?? ZeroStringValue);

const borrowValuePercent = computed(() => {
  if (!borrowValue.value) return 0;
  if (availableOrTotal.value.isZero()) return 0;
  const percent = borrowFp.value.div(availableOrTotal.value).mul(HundredNumber).toNumber(0);
  return percent > HundredNumber ? HundredNumber : percent;
});

const title = computed(() => t('kensetsu.borrowMore'));

const errorMessage = computed(() => {
  if (isInsufficientXorForFee.value) {
    return t('insufficientBalanceText', { tokenSymbol: XOR.symbol });
  }
  if (isBorrowZero.value) {
    return t('kensetsu.error.enterBorrow');
  }
  if (isBorrowMoreThanAvailable.value) {
    return t('kensetsu.error.borrowMoreThanAvailable');
  }
  return '';
});

const handleMaxBorrowValue = () => {
  borrowValue.value = availableOrTotal.value.toString();
};

const handleBorrowPercentChange = (percent: number) => {
  borrowValue.value = availableOrTotal.value.mul(percent / HundredNumber).toString();
};

const handleBorrowMore = async () => {
  if (disabled.value) {
    if (errorMessage.value) {
      showAlert(errorMessage.value);
    }
    return;
  }

  try {
    const result = await withNotifications(async () => {
      if (!(props.vault && props.debtAsset)) {
        throw new Error('[api.kensetsu.borrow]: vault is null');
      }
      await api.kensetsu.borrow(props.vault, borrowValue.value, props.debtAsset, slippageTolerance.value);
    });

    if (!result.submitted) return;

    isVisible.value = false;
    emit('confirm');
  } catch (error) {
    console.error(error);
  }
};

watch(
  isVisible,
  async (value) => {
    if (value) {
      await nextTick();
      borrowValue.value = '';
      debtInput.value?.focus();
    }
  },
  { immediate: true }
);
</script>

<style lang="scss" scoped>
.borrow-more {
  @include full-width-button('action-button');

  &__button,
  &__slippage {
    margin-bottom: $inner-spacing-medium;
  }
  &__token-input {
    margin-bottom: $inner-spacing-mini;
  }
  .ltv-badge-status {
    margin-left: $inner-spacing-mini;
  }
}
</style>
