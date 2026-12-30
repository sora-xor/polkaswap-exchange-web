<template>
  <div v-loading="parentLoading" class="container">
    <generic-page-header
      has-button-back
      :title="t(isBond ? 'referralProgram.bondTitle' : 'referralProgram.unbondTitle')"
      @back="handleBack"
    />
    <s-form class="el-form--actions" :show-message="false">
      <token-input
        :balance="balance"
        :is-max-available="isMaxButtonAvailable"
        :title="t(isBond ? 'referralProgram.action.bond' : 'referralProgram.action.unbond')"
        :token="xor"
        :model-value="amount"
        @update:model-value="handleInputXor"
        @max="handleMaxValue"
      />

      <s-button
        class="action-button s-typography-button--large"
        type="primary"
        :disabled="isConfirmBondDisabled"
        :loading="loading"
        @click="handleConfirmBond"
      >
        <template v-if="invalidAmount">
          {{ t('buttons.enterAmount') }}
        </template>
        <template v-else-if="isInsufficientXorForFee">
          {{ t('insufficientBalanceText', { tokenSymbol: xorSymbol }) }}
        </template>
        <template v-else-if="isBondedBalance && isInsufficientBondedXor">
          {{ t('referralProgram.insufficientBondedBalance') }}
        </template>
        <template v-else>
          {{ t(isBond ? 'referralProgram.action.bond' : 'referralProgram.action.unbond') }}
        </template>
      </s-button>

      <info-line
        :label="t('networkFeeText')"
        :label-tooltip="t('networkFeeTooltipText')"
        :value="networkFeeFormatted"
        :asset-symbol="xorSymbol"
        :fiat-value="formattedNetworkFeeFiat"
        is-formatted
      >
        <template v-if="networkFee === null">{{ t('noDataText') }}</template>
      </info-line>

      <referrals-confirm-bonding v-model:visible="confirmDialogVisible" @confirm="confirmBond" />
    </s-form>
  </div>
</template>

<script setup lang="ts">
import { FPNumber, Operation } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { api } from '@/lib/soraneo-wallet/src/api';
import { computed, onBeforeUnmount, ref, toRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { useTransaction } from '@/composables/useTransaction';
import { useTranslation } from '@/composables/useTranslation';
import { PageNames } from '@/consts';
import { useAssetsStore } from '@/stores/assets';
import { useReferralsStore } from '@/stores/referrals';
import { useSettingsStore } from '@/stores/settings';
import { useWalletStore } from '@/stores/wallet';
import { getMaxBalance, hasInsufficientXorForFee, getAssetBalance } from '@/utils';

import type { CodecString, NetworkFeesObject } from '@/lib/substrate/sdk';
import type { AccountAsset } from '@/lib/substrate/sdk/assets/types';
import WalletComponentInfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';
import GenericPageHeader from '@/components/shared/GenericPageHeader.vue';
import ReferralsConfirmBonding from '@/features/referrals/components/ConfirmBonding.vue';
import TokenInput from '@/components/shared/Input/TokenInput.vue';

const props = withDefaults(defineProps<{ parentLoading?: boolean }>(), {
  parentLoading: false,
});
const parentLoading = toRef(props, 'parentLoading');

defineOptions({
  name: 'ReferralBondingPage',
  components: {
    GenericPageHeader,
    TokenInput,
    ReferralsConfirmBonding,
    InfoLine: WalletComponentInfoLine,
  },
});

const { t } = useTranslation();
const { getFiatAmountByCodecString, getFPNumber, getFPNumberFromCodec } = useFormattedAmount();
const { withNotifications, loading } = useTransaction();
const route = useRoute();
const router = useRouter();
const referralsStore = useReferralsStore();
const settingsStore = useSettingsStore();
const assetsStore = useAssetsStore();
const walletStore = useWalletStore();

const networkFees = computed<NetworkFeesObject>(
  () => (settingsStore.networkFees as NetworkFeesObject | undefined) ?? ({} as NetworkFeesObject)
);
const amount = computed(() => referralsStore.amount as string);
const xor = computed<Nullable<AccountAsset>>(() => assetsStore.xor as Nullable<AccountAsset>);
const shouldBalanceBeHidden = computed(() => settingsStore.shouldBalanceBeHidden);

const xorSymbol = computed(() => XOR.symbol);
const xorDecimals = computed(() => xor.value?.decimals ?? XOR.decimals);

const isBond = computed(() => route.name === PageNames.ReferralBonding);
const isBondedBalance = computed(() => route.name === PageNames.ReferralUnbonding);

const balance = computed<CodecString>(() => getAssetBalance(xor.value, { isBondedBalance: isBondedBalance.value }));
const amountValue = computed(() => getFPNumber(amount.value, xorDecimals.value));
const invalidAmount = computed(() => !amountValue.value.isFinity() || !amountValue.value.isGtZero());
const networkFee = computed<CodecString | null>(
  () => networkFees.value[isBond.value ? Operation.ReferralReserveXor : Operation.ReferralUnreserveXor] ?? null
);
const formattedNetworkFeeFiat = computed(() =>
  networkFee.value === null ? null : getFiatAmountByCodecString(networkFee.value, XOR)
);
const networkFeeFormatted = computed(() =>
  networkFee.value === null
    ? null
    : getFPNumberFromCodec(networkFee.value, xorDecimals.value).toLocaleString(xorDecimals.value)
);

/** The unbond amount comes from the bonded balance, while its fee comes from transferable XOR. */
const maxAmount = computed(() => {
  if (!xor.value || networkFee.value === null) return FPNumber.ZERO;
  return getMaxBalance(xor.value, networkFee.value, { isBondedBalance: isBondedBalance.value });
});
const isInsufficientXorForFee = computed(() => {
  if (networkFee.value === null) return false;
  return isBondedBalance.value
    ? hasInsufficientXorForFee(xor.value, networkFee.value)
    : FPNumber.gt(amountValue.value, maxAmount.value);
});
const isInsufficientBondedXor = computed(
  () => networkFee.value !== null && isBondedBalance.value && FPNumber.gt(amountValue.value, maxAmount.value)
);
const isMaxButtonAvailable = computed(
  () =>
    !shouldBalanceBeHidden.value &&
    maxAmount.value.isGtZero() &&
    !(isBondedBalance.value && isInsufficientXorForFee.value) &&
    !FPNumber.eq(maxAmount.value, amountValue.value)
);

/** Keep the reviewed amount, action, account and fee together across the asynchronous signing prompt. */
const bondRequest = computed(() => ({
  address: walletStore.address,
  source: walletStore.accountSource,
  network: walletStore.soraNetwork,
  isBond: isBond.value,
  amount: amount.value,
  fee: networkFee.value,
}));
const isConfirmBondDisabled = computed(
  () =>
    !walletStore.isLoggedIn ||
    !bondRequest.value.address ||
    (!isBond.value && !isBondedBalance.value) ||
    networkFee.value === null ||
    invalidAmount.value ||
    isInsufficientXorForFee.value ||
    isInsufficientBondedXor.value
);

const confirmDialogVisible = ref(false);
watch(
  [bondRequest, isConfirmBondDisabled],
  () => {
    confirmDialogVisible.value = false;
  },
  { flush: 'sync' }
);

const setAmount = (value: string) => {
  referralsStore.setAmount(value);
};

const resetAmount = () => {
  referralsStore.resetAmount();
};

const handleInputXor = (value: string) => {
  if (value === amount.value) return;
  setAmount(value);
};

const handleMaxValue = () => {
  if (isMaxButtonAvailable.value) handleInputXor(maxAmount.value.toString());
};

/** Submits through the SDK instance so reserve/unreserve retain their wallet and chain context. */
const confirmBond = async () => {
  if (!confirmDialogVisible.value || isConfirmBondDisabled.value) return;
  const reviewed = bondRequest.value;
  confirmDialogVisible.value = false;
  await withNotifications(async () => {
    if (reviewed !== bondRequest.value || api.address !== reviewed.address || isConfirmBondDisabled.value)
      throw new Error('transaction.statuses.failed');
    if (reviewed.isBond) {
      await api.referralSystem.reserveXor(reviewed.amount);
    } else {
      await api.referralSystem.unreserveXor(reviewed.amount);
    }
    if (reviewed !== bondRequest.value) return;
    resetAmount();
    handleBack();
  });
};

const handleConfirmBond = () => {
  if (!isConfirmBondDisabled.value) confirmDialogVisible.value = true;
};

/** Returns to the dashboard URL so reloading it cannot reopen the bonding form. */
const handleBack = () => router.push({ name: PageNames.ReferralProgram });

onBeforeUnmount(() => {
  resetAmount();
});
</script>

<style lang="scss">
.bonding-preview {
  margin-bottom: $inner-spacing-medium;
  font-size: var(--s-font-size-extra-small);
  line-height: var(--s-line-height-medium);
  text-align: center;

  a {
    color: var(--s-color-theme-accent);
  }
}
</style>

<style lang="scss" scoped>
.el-form--actions {
  @include full-width-button('action-button');

  .action-button {
    margin-bottom: $inner-spacing-medium;
  }
}
</style>
