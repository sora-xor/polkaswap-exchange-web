<template>
  <DialogBase :title="title" v-model:visible="isVisible" tooltip="COMING SOON..." @after-open="handleAfterOpen">
    <div class="dashboard-send">
      <AddressBookInput
        class="dashboard-send__address"
        exclude-connected
        v-model="address"
        :is-valid="validAddress"
        :disabled="loading"
      ></AddressBookInput>
      <TokenInput
        ref="tokenInput"
        class="dashboard-send__token-input"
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
      <s-input
        class="dashboard-send__comment"
        type="textarea"
        placeholder="Comment (Optional)"
        v-model="comment"
        :rows="4"
        :maxlength="128"
        :aria-invalid="!validComment"
        :disabled="loading"
        @keypress="handleCommentInput"
      ></s-input>
      <s-button
        type="primary"
        class="s-typography-button--large action-button dashboard-send__button"
        :disabled="disabled"
        @click="handleSend"
      >
        <template v-if="isInsufficientXorForFee">
          {{ t('insufficientBalanceText', { tokenSymbol: xorSymbol }) }}
        </template>
        <template v-else-if="emptyAddress">
          {{ t('walletSend.enterAddress') }}
        </template>
        <template v-else-if="!validAddress">
          {{ t('walletSend.badAddress') }}
        </template>
        <template v-else-if="invalidValue">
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
      >
        <template v-if="networkFee === null">{{ t('noDataText') }}</template>
      </InfoLine>
    </div>
  </DialogBase>
</template>

<script lang="ts" setup>
import { FPNumber } from '@/lib/substrate/math';
import { Operation } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { isTransferRecipient, transferUnits } from '@/lib/substrate/sdk/assets/transfer';
import { api } from '@/lib/soraneo-wallet/src/api';
import { useAssetSubmission } from '@/lib/soraneo-wallet/src/composables/useAssetSubmission';
import { isBalanceCodec } from '@/lib/soraneo-wallet/src/util/assetAmount';
import { computed, getCurrentInstance, nextTick, ref, watch } from 'vue';

import TokenInput from '@/components/shared/Input/TokenInput.vue';
import { HundredNumber, ZeroStringValue } from '@/consts';
import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { useTransaction } from '@/composables/useTransaction';
import { useTranslation } from '@/composables/useTranslation';
import type { OwnedAsset } from '@/modules/dashboard/types';
import { useAssetsStore } from '@/stores/assets';
import { useSettingsStore } from '@/stores/settings';
import { useWalletStore } from '@/stores/wallet';
import { getMaxBalance, isMaxButtonAvailable } from '@/utils';

import type TokenInputComponent from '@/components/shared/Input/TokenInput.vue';
import type { CodecString } from '@/lib/substrate/sdk';
import type { AccountAsset } from '@/lib/substrate/sdk/assets/types';
import WalletComponentDialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';
import WalletComponentInfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';
import WalletComponentAddressBookInput from '@/lib/soraneo-wallet/src/components/AddressBook/Input.vue';

const DialogBase = WalletComponentDialogBase;
const InfoLine = WalletComponentInfoLine;
const AddressBookInput = WalletComponentAddressBookInput;

const props = withDefaults(
  defineProps<{
    balance?: Nullable<CodecString>;
    editableFiat?: boolean;
    asset?: Nullable<OwnedAsset>;
  }>(),
  {
    balance: ZeroStringValue,
    editableFiat: false,
    asset: null,
  }
);

const { t } = useTranslation();
const { loading: transactionLoading, withNotifications } = useTransaction();
const { formatCodecNumber, getFiatAmountByCodecString } = useFormattedAmount();
const settingsStore = useSettingsStore();
const assetsStore = useAssetsStore();
const wallet = useWalletStore();

const isVisible = defineModel<boolean>('visible', { default: false });
const value = ref('');
const address = ref('');
const comment = ref('');
const tokenInput = ref<InstanceType<typeof TokenInputComponent> | null>(null);

const xorSymbol = XOR.symbol;
const asset = computed(() => props.asset);
const balance = computed(() => (isBalanceCodec(props.balance) ? props.balance : null));
const editableFiat = computed(() => props.editableFiat);

const accountXor = computed(() => assetsStore.xor as Nullable<AccountAsset>);
const { networkFee, isInsufficientXorForFee, unavailable, submitting, submitAsset } = useAssetSubmission(
  Operation.XorlessTransfer,
  () => [
    isVisible.value,
    settingsStore.nodeIsConnected,
    wallet.isLoggedIn,
    wallet.source,
    asset.value?.address,
    asset.value?.decimals,
    asset.value?.symbol,
    value.value,
    address.value,
    comment.value,
  ]
);
const loading = computed(() => transactionLoading.value || submitting.value);

const tokenSymbol = computed(() => asset.value?.symbol ?? '');
const title = computed(() => `Send ${tokenSymbol.value}`);
const networkFeeFormatted = computed(() =>
  networkFee.value === null ? undefined : formatCodecNumber(networkFee.value)
);

const assetWithBalance = computed<Nullable<AccountAsset>>(() => {
  if (!asset.value?.address || balance.value === null) return null;
  const { decimals } = asset.value;
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > FPNumber.DEFAULT_PRECISION) return null;
  let transferable = balance.value;
  if (asset.value.address === XOR.address) {
    const current = wallet.accountAssetsAddressTable?.[XOR.address]?.balance?.transferable;
    if (!isBalanceCodec(current)) return null;
    if (BigInt(current) < BigInt(transferable)) transferable = current;
  }
  return { ...asset.value, balance: { transferable } } as unknown as AccountAsset;
});
/** Keep the native fee and margin available for manual input, MAX and the slider. */
const maxUnits = computed(() => {
  if (!assetWithBalance.value || networkFee.value === null) return 0n;
  return BigInt(getMaxBalance(assetWithBalance.value, networkFee.value).toCodecString());
});
const units = computed(() => (asset.value?.address ? transferUnits(value.value, asset.value.decimals) : 0n));

const trimmedAddress = computed(() => address.value.trim());
const emptyAddress = computed(() => trimmedAddress.value.length === 0);
const validAddress = computed(
  () =>
    !emptyAddress.value &&
    api.validateAddress(trimmedAddress.value) &&
    isTransferRecipient(trimmedAddress.value, wallet.address)
);
const invalidCommentCharacter = /[^A-Za-z0-9 _',.#]/;
const validComment = computed(() => comment.value.length <= 128 && !invalidCommentCharacter.test(comment.value));
const invalidValue = computed(() => !units.value);
const isInsufficientBalance = computed(() => units.value > maxUnits.value);

const isMaxAvailable = computed(() => {
  if (!assetWithBalance.value || !accountXor.value || networkFee.value === null || !maxUnits.value) return false;
  return isMaxButtonAvailable(assetWithBalance.value, value.value ?? '', networkFee.value, accountXor.value);
});

const valuePercent = computed(() => {
  if (!units.value || !maxUnits.value) return 0;
  if (units.value >= maxUnits.value) return HundredNumber;
  return Number((units.value * 100n) / maxUnits.value);
});

const validDraft = computed(
  () =>
    isVisible.value &&
    settingsStore.nodeIsConnected &&
    wallet.isLoggedIn &&
    validAddress.value &&
    validComment.value &&
    !invalidValue.value &&
    !isInsufficientBalance.value
);
const disabled = computed(() => loading.value || unavailable.value || !validDraft.value);

const instance = getCurrentInstance();
const showAlert = (message: string) => {
  const proxy = instance?.proxy as { $alert?: (msg: string, options?: Record<string, unknown>) => void } | null;
  proxy?.$alert?.(message, { title: t('errorText') });
};

const resetForm = () => {
  value.value = '';
  address.value = '';
  comment.value = '';
};

/** Restores amount focus after the modal focus trap finishes opening. */
const focusTokenInput = async () => {
  await nextTick();
  tokenInput.value?.focus?.();
};

const handleAfterOpen = () => {
  void focusTokenInput();
};

/** Native slider events carry strings. Floor the result only after scaling the exact base units. */
const handlePercentChange = (percent: string | number) => {
  if (loading.value || !assetWithBalance.value || !/^(?:100|[1-9]?\d)$/.test(String(percent))) return;
  const selected = (maxUnits.value * BigInt(percent)) / 100n;
  value.value = FPNumber.fromCodecValue(selected.toString(), assetWithBalance.value.decimals).toString();
};

const handleMaxValue = () => {
  handlePercentChange(HundredNumber);
};

const handleCommentInput = (event: KeyboardEvent) => {
  if (event.key === 'Enter' || invalidCommentCharacter.test(event.key)) {
    event.preventDefault();
  }
};

/** Submit only the reviewed draft and leave a replacement form open if the receipt arrives late. */
const handleSend = async () => {
  const selectedAsset = asset.value;
  if (!selectedAsset || disabled.value || api.address !== wallet.address) {
    if (!unavailable.value && isInsufficientBalance.value) {
      showAlert(t('insufficientBalanceText', { tokenSymbol: tokenSymbol.value }));
    }
    return;
  }

  const to = trimmedAddress.value;
  const amount = value.value;
  const memo = comment.value.trim() || undefined;
  const submitted = await submitAsset(
    withNotifications,
    () => validDraft.value,
    async () => {
      await api.assets.transfer(selectedAsset, to, amount, {
        feeType: 'xor',
        comment: memo,
      });
    }
  );
  if (submitted) isVisible.value = false;
};

watch(
  [
    isVisible,
    () => wallet.address,
    () => wallet.source,
    () => wallet.soraNetwork,
    () => asset.value?.address,
    () => asset.value?.decimals,
  ],
  async ([visible]) => {
    if (visible) {
      resetForm();
      await focusTokenInput();
    }
  },
  { immediate: true }
);

defineExpose({
  isVisible,
  value,
  address,
  comment,
  disabled,
  invalidValue,
  isInsufficientBalance,
  isInsufficientXorForFee,
  handleSend,
  handleMaxValue,
  handlePercentChange,
  handleCommentInput,
  handleAfterOpen,
  resetForm,
});
</script>

<style lang="scss">
.dashboard-send__comment .el-textarea__inner {
  max-height: 84px; // rows: 4 (21px*4)

  &[aria-invalid='true'] {
    border-color: var(--s-color-status-error-text);
  }
}

.s-input__input .el-textarea.is-disabled .el-textarea__inner {
  background-color: var(--s-color-base-background); // TODO: fix in UI lib
}
</style>

<style lang="scss" scoped>
.dashboard-send {
  @include full-width-button('action-button');

  &__address,
  &__button,
  &__token-input {
    margin-bottom: 16px;
  }
}
</style>
