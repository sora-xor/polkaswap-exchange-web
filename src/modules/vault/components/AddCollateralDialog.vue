<template>
  <dialog-base :title="title" v-model:visible="isVisible" :tooltip="t('kensetsu.addCollateralDescription')">
    <div class="add-collateral">
      <token-input
        ref="collateralInput"
        class="add-collateral__collateral-input add-collateral__token-input"
        with-slider
        :title="t('kensetsu.depositCollateral')"
        v-model="collateralValue"
        is-fiat-editable
        :is-max-available="isMaxCollateralAvailable"
        :token="lockedAsset"
        :balance="collateralAssetBalance"
        :slider-value="collateralValuePercent"
        :disabled="loading"
        @max="handleMaxCollateralValue"
        @slide="handleCollateralPercentChange"
      ></token-input>
      <prev-next-info-line
        :label="t('kensetsu.totalCollateral')"
        :tooltip="t('kensetsu.totalCollateralDescription')"
        :symbol="lockedSymbol"
        :prev="formattedPrevDeposit"
        :next="formattedNextDeposit"
      ></prev-next-info-line>
      <prev-next-info-line
        :label="t('kensetsu.debtAvailable')"
        :tooltip="t('kensetsu.debtAvailableDescription')"
        :symbol="debtSymbol"
        :prev="formattedPrevAvailable"
        :next="formattedNextAvailable"
      ></prev-next-info-line>
      <prev-next-info-line
        :label="t('kensetsu.ltv')"
        :tooltip="t('kensetsu.ltvDescription')"
        symbol="%"
        :prev="formattedPrevLtv"
        :next="formattedLtv"
      >
        <value-status v-if="ltv" class="ltv-badge-status" badge :value="ltvNumber" :get-status="getLtvStatus">
          {{ ltvText }}
        </value-status>
      </prev-next-info-line>
      <s-button
        type="primary"
        class="s-typography-button--large action-button add-collateral__button"
        :disabled="disabled"
        @click="handleAddCollateral"
      >
        <template v-if="disabled">{{ errorMessage }}</template>
        <template v-else>{{ title }}</template>
      </s-button>
      <NetworkFeeLine :fee="networkFee" />
    </div>
  </dialog-base>
</template>

<script lang="ts" setup>
import { Operation, FPNumber } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { api } from '@/lib/soraneo-wallet/src/api';
import { computed, nextTick, ref, watch } from 'vue';

import TokenInput from '@/components/shared/Input/TokenInput.vue';
import ValueStatus from '@/components/shared/ValueStatusWrapper.vue';
import { HundredNumber, ZeroStringValue } from '@/consts';
import NetworkFeeLine from '@/components/shared/NetworkFeeLine.vue';
import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { useDialogError } from '@/composables/useDialogError';
import { useTransaction } from '@/composables/useTransaction';
import { useTranslation } from '@/composables/useTranslation';
import { LtvTranslations } from '@/modules/vault/consts';
import PrevNextInfoLine from '@/modules/vault/components/PrevNextInfoLine.vue';
import { getLtvStatus, parseVaultAmount, subtractWithFloor } from '@/modules/vault/util';
import { useVaultNetworkFee } from '@/modules/vault/useVaultNetworkFee';
import { useWalletStore } from '@/stores/wallet';
import { getAssetBalance, hasInsufficientBalance } from '@/utils';

import type { CodecString } from '@/lib/substrate/sdk';
import type { RegisteredAccountAsset } from '@/lib/substrate/sdk/assets/types';
import type { Collateral, Vault } from '@/lib/substrate/sdk/kensetsu/types';
import DialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';

const props = withDefaults(
  defineProps<{
    collateral?: Nullable<Collateral>;
    vault?: Nullable<Vault>;
    lockedAsset?: Nullable<RegisteredAccountAsset>;
    debtAsset?: Nullable<RegisteredAccountAsset>;
    prevLtv?: Nullable<FPNumber>;
    prevAvailable?: FPNumber;
    averageCollateralPrice?: FPNumber;
    maxLtv?: number;
    borrowTax?: number;
  }>(),
  {
    collateral: null,
    vault: null,
    lockedAsset: null,
    debtAsset: null,
    prevLtv: () => FPNumber.ZERO,
    prevAvailable: () => FPNumber.ZERO,
    averageCollateralPrice: () => FPNumber.ZERO,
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
const { Zero, getFPNumberFromCodec, getFPNumberFiatAmountByFPNumber } = useFormattedAmount();
const walletStore = useWalletStore();

const isVisible = defineModel<boolean>('visible', { default: false });
const collateralValue = ref('');
const collateralInput = ref<InstanceType<typeof TokenInput> | null>(null);

const shouldBalanceBeHidden = computed(() => walletStore.shouldBalanceBeHidden);

const { networkFee, fpNetworkFee, isInsufficientXorForFee } = useVaultNetworkFee(Operation.DepositCollateral);

const collateralFp = computed(() => parseVaultAmount(collateralValue.value, props.lockedAsset?.decimals));
const isCollateralZero = computed(() => collateralFp.value.isZero());

const collateralAssetBalance = computed<CodecString>(() =>
  props.lockedAsset ? getAssetBalance(props.lockedAsset) : ZeroStringValue
);

const availableCollateralBalanceFp = computed(() => {
  const balance = getFPNumberFromCodec(collateralAssetBalance.value);
  return props.lockedAsset?.address === XOR.address ? subtractWithFloor(balance, fpNetworkFee.value) : balance;
});

const collateralValuePercent = computed(() => {
  if (!collateralValue.value) return 0;
  const denominator = availableCollateralBalanceFp.value;
  if (denominator.isZero()) return 0;
  const percent = collateralFp.value.div(denominator).mul(HundredNumber).toNumber(0);
  return percent > HundredNumber ? HundredNumber : percent;
});

const debtSymbol = computed(() => props.debtAsset?.symbol ?? '');
const lockedSymbol = computed(() => props.lockedAsset?.symbol ?? '');

const isInsufficientBalance = computed(() => {
  if (!props.lockedAsset) return true;
  return hasInsufficientBalance(props.lockedAsset, collateralValue.value, networkFee.value);
});

const disabled = computed(
  () => loading.value || isInsufficientXorForFee.value || isCollateralZero.value || isInsufficientBalance.value
);

const title = computed(() => t('kensetsu.addCollateral'));

const totalCollateralValue = computed(() => {
  if (!props.vault) return null;
  return props.vault.lockedAmount.add(collateralFp.value);
});

const formattedPrevDeposit = computed(() =>
  props.vault ? props.vault.lockedAmount.toLocaleString() : ZeroStringValue
);
const formattedNextDeposit = computed(() => totalCollateralValue.value?.toLocaleString() ?? ZeroStringValue);
const formattedPrevLtv = computed(() => props.prevLtv?.toLocaleString(2) ?? ZeroStringValue);

const maxBorrowPerCollateralValue = computed(() => {
  if (isCollateralZero.value) return Zero;
  const collateralVolume = props.averageCollateralPrice.mul(collateralFp.value);
  const maxSafeDebt = collateralVolume
    .mul(props.collateral?.riskParams.liquidationRatioReversed ?? 0)
    .div(HundredNumber);

  let available = maxSafeDebt.sub(maxSafeDebt.mul(props.borrowTax));

  let totalAvailable = props.collateral?.riskParams.hardCap.sub(props.collateral.debtSupply) ?? Zero;
  totalAvailable = totalAvailable.sub(totalAvailable.mul(props.borrowTax));

  available = available.gt(totalAvailable) ? totalAvailable : available;
  return !available.isFinity() || available.isLteZero() ? Zero : available;
});

const formattedPrevAvailable = computed(() => props.prevAvailable.toLocaleString());
const nextAvailable = computed(() => props.prevAvailable.add(maxBorrowPerCollateralValue.value));
const formattedNextAvailable = computed(() => nextAvailable.value.toLocaleString());

const maxSafeDebt = computed(() => {
  if (!totalCollateralValue.value) return null;
  const collateralVolume = props.averageCollateralPrice.mul(totalCollateralValue.value);
  return collateralVolume.mul(props.collateral?.riskParams.liquidationRatioReversed ?? 0).div(HundredNumber);
});

const ltvCoeff = computed(() => {
  if (!(maxSafeDebt.value && props.vault)) return null;
  return props.vault.debt.div(maxSafeDebt.value);
});

const ltv = computed(() => (ltvCoeff.value?.isFinity() ? ltvCoeff.value.mul(HundredNumber) : null));
const ltvNumber = computed(() => ltv.value?.toNumber() ?? 0);
const formattedLtv = computed(() =>
  ltvCoeff.value ? ltvCoeff.value.mul(props.maxLtv).toLocaleString(2) : ZeroStringValue
);
const ltvText = computed(() => LtvTranslations[getLtvStatus(ltvNumber.value)]);

const isMaxCollateralAvailable = computed(() => {
  if (shouldBalanceBeHidden.value || isCollateralZero.value) return true;
  if (availableCollateralBalanceFp.value.isLteZero()) return false;
  return !collateralFp.value.isEqualTo(availableCollateralBalanceFp.value);
});

const errorMessage = computed(() => {
  if (isInsufficientXorForFee.value) {
    return t('insufficientBalanceText', { tokenSymbol: XOR.symbol });
  }
  if (isCollateralZero.value) {
    return t('kensetsu.error.enterCollateral');
  }
  if (isInsufficientBalance.value) {
    return t('insufficientBalanceText', { tokenSymbol: lockedSymbol.value });
  }
  return '';
});

const handleCollateralPercentChange = (percent: number) => {
  const amount = availableCollateralBalanceFp.value.mul(percent / HundredNumber);
  collateralValue.value = amount.toString();
};

const handleMaxCollateralValue = () => {
  collateralValue.value = availableCollateralBalanceFp.value.toString();
};

const handleAddCollateral = async () => {
  if (disabled.value) {
    if (errorMessage.value) {
      showAlert(errorMessage.value);
    }
    return;
  }

  try {
    const result = await withNotifications(async () => {
      if (!(props.vault && props.lockedAsset)) {
        throw new Error('[api.kensetsu.depositCollateral]: vault or asset is null');
      }
      await api.kensetsu.depositCollateral(props.vault, collateralValue.value, props.lockedAsset);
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
      collateralValue.value = '';
      collateralInput.value?.focus();
    }
  },
  { immediate: true }
);
</script>

<style lang="scss" scoped>
.add-collateral {
  @include full-width-button('action-button');

  &__button,
  &__token-input {
    margin-bottom: $inner-spacing-medium;
  }
  .ltv-badge-status {
    margin-left: $inner-spacing-mini;
  }
}
</style>
