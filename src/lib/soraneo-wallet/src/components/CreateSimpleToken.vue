<template>
  <div class="wallet-settings-create-token">
    <template v-if="step === Step.CreateSimpleToken">
      <s-input
        v-model="tokenSymbol"
        v-maska="tokenSymbolMask"
        :placeholder="t('createToken.tokenSymbol.placeholder')"
        :minlength="1"
        :maxlength="7"
        :disabled="loading"
      ></s-input>
      <p class="wallet-settings-create-token_desc">{{ t('createToken.tokenSymbol.desc') }}</p>
      <s-input
        v-model="tokenName"
        v-maska="tokenNameMask"
        :placeholder="t('createToken.tokenName.placeholder')"
        :minlength="1"
        :maxlength="33"
        :disabled="loading"
      ></s-input>
      <p class="wallet-settings-create-token_desc">{{ t('createToken.tokenName.desc') }}</p>
      <s-float-input
        v-model="tokenSupply"
        :placeholder="t('createToken.tokenSupply.placeholder')"
        :decimals="decimals"
        has-locale-string
        format-on-blur
        :delimiters="delimiters"
        :max="maxTotalSupply"
        :disabled="loading"
      ></s-float-input>
      <p class="wallet-settings-create-token_desc">{{ t('createToken.tokenSupply.desc') }}</p>
      <div class="wallet-settings-create-token_supply-block">
        <s-switch v-model="extensibleSupply" :disabled="loading"></s-switch>
        <span>{{ t('createToken.extensibleSupply.placeholder') }}</span>
      </div>
      <p class="wallet-settings-create-token_desc">{{ t('createToken.extensibleSupply.desc') }}</p>
      <s-button
        class="wallet-settings-create-token_action s-typography-button--large"
        type="primary"
        :loading="loading"
        :disabled="isCreateDisabled || unavailable || submitting"
        @click="onCreate"
      >
        <template v-if="!tokenSymbol">{{ t('createToken.enterSymbol') }}</template>
        <template v-else-if="!tokenName.trim()">{{ t('createToken.enterName') }}</template>
        <template v-else-if="!supply">{{ t('createToken.enterSupply') }}</template>
        <template v-else-if="!fee">{{ t('noDataText') }}</template>
        <template v-else-if="isInsufficientXorForFee">{{
          t('insufficientBalanceText', { tokenSymbol: XOR.symbol })
        }}</template>
        <template v-else>{{ t('createTokenText') }}</template>
      </s-button>
    </template>
    <template v-else-if="step === Step.Warn">
      <network-fee-warning-dialog :fee="formattedFee" @confirm="confirmNextTxFailure"></network-fee-warning-dialog>
    </template>
    <template v-else-if="step === Step.ConfirmSimpleToken">
      <info-line :label="t('createToken.tokenSymbol.placeholder')" :value="tokenSymbol"></info-line>
      <info-line :label="t('createToken.tokenName.placeholder')" :value="tokenName.trim()"></info-line>
      <info-line :label="t('createToken.tokenSupply.placeholder')" :value="formattedTokenSupply"></info-line>
      <info-line
        :label="t('createToken.extensibleSupply.placeholder')"
        :value="extensibleSupply ? 'Yes' : 'No'"
      ></info-line>
      <account-confirmation-option with-hint class="wallet-settings-create-token_action"></account-confirmation-option>
      <s-button
        class="wallet-settings-create-token_action s-typography-button--large"
        type="primary"
        :disabled="isCreateDisabled || unavailable || submitting || reviewChanged"
        :loading="loading"
        @click="onConfirm"
      >
        <template v-if="reviewChanged">{{ t('ux.swap.status.reviewChanged') }}</template>
        <template v-else-if="!fee">{{ t('noDataText') }}</template>
        <template v-else-if="isInsufficientXorForFee">{{
          t('insufficientBalanceText', { tokenSymbol: XOR.symbol })
        }}</template>
        <template v-else>{{ t('confirmText') }}</template>
      </s-button>
    </template>
    <wallet-fee v-if="fee && !isCreateDisabled && showFee" :value="fee"></wallet-fee>
  </div>
</template>

<script setup lang="ts">
import { FPNumber, Operation } from '@/lib/substrate/sdk';
import { MaxTotalSupply, XOR } from '@/lib/substrate/sdk/assets/consts';
import { computed, ref } from 'vue';

import type { WalletNavigationTarget } from '@/platform/wallet/navigation';
import { useWalletStore } from '@/stores/wallet';

import { useAssetSubmission } from '../composables/useAssetSubmission';
import { parseTokenSupply } from '../util/assetAmount';
import { useNetworkFeeWarning } from '../composables/useNetworkFeeWarning';
import { useNumberFormatter } from '../composables/useNumberFormatter';
import { useTransaction } from '../composables/useTransaction';
import { api } from '../api';
import { RouteNames, Step } from '../consts';

import AccountConfirmationOption from './Account/Settings/ConfirmationOption.vue';
import InfoLine from './InfoLine.vue';
import NetworkFeeWarningDialog from './NetworkFeeWarning.vue';
import WalletFee from './WalletFee.vue';

const props = withDefaults(
  defineProps<{
    step?: Step;
  }>(),
  {
    step: Step.CreateSimpleToken,
  }
);

const emit = defineEmits<{
  showTabs: [];
  showHeader: [];
  stepChange: [step: Step];
}>();

const walletStore = useWalletStore();
const { t, withNotifications, loading } = useTransaction();
const { getCorrectSupply } = useNumberFormatter();
const { allowFeePopup, isXorSufficientForNextTx } = useNetworkFeeWarning();

const decimals = FPNumber.DEFAULT_PRECISION;
const delimiters = FPNumber.DELIMITERS_CONFIG;
const maxTotalSupply = MaxTotalSupply;
const tokenSymbolMask = 'AAAAAAA';
const tokenNameMask = { mask: 'Z*', tokens: { Z: { pattern: /[0-9a-zA-Z ]/ } } };
const tokenSymbol = ref('');
const tokenName = ref('');
const tokenSupply = ref('');
const extensibleSupply = ref(false);
const showFee = ref(true);

const isConfirmTxDisabled = computed(() => walletStore.isConfirmTxDialogDisabled);
const supply = computed(() => parseTokenSupply(tokenSupply.value, decimals));
const { fee, isInsufficientXorForFee, unavailable, submitting, submitAsset, beginReview, reviewChanged } =
  useAssetSubmission(Operation.RegisterAsset, () => [
    props.step,
    tokenSymbol.value,
    tokenName.value,
    tokenSupply.value,
    extensibleSupply.value,
  ]);
const formattedFee = computed(() => fee.value?.toLocaleString(XOR.decimals) ?? t('noDataText'));
const isCreateDisabled = computed(() => !(tokenSymbol.value.trim() && tokenName.value.trim() && supply.value));
const formattedTokenSupply = computed(() => supply.value?.toLocaleString(decimals) ?? '');

function navigate(options: WalletNavigationTarget): void {
  walletStore.navigate(options);
}

/** Forward the validated natural supply to the asset SDK. */
async function registerAsset(): Promise<void> {
  return api.assets.register(
    tokenSymbol.value.trim(),
    tokenName.value.trim(),
    tokenSupply.value,
    extensibleSupply.value
  );
}

/** Review only a representable supply with a known, affordable fee. */
async function onCreate(): Promise<void> {
  if (
    props.step !== Step.CreateSimpleToken ||
    isCreateDisabled.value ||
    unavailable.value ||
    submitting.value ||
    loading.value
  )
    return;
  tokenSupply.value = getCorrectSupply(tokenSupply.value, decimals);
  beginReview();

  if (allowFeePopup.value && !isXorSufficientForNextTx({ type: Operation.RegisterAsset })) {
    emit('showTabs');
    emit('showHeader');
    showFee.value = false;
    emit('stepChange', Step.Warn);
    return;
  }

  if (isConfirmTxDisabled.value) {
    await onConfirm();
  } else {
    emit('showTabs');
    showFee.value = true;
    emit('stepChange', Step.ConfirmSimpleToken);
  }
}

/** Submit once and avoid navigating away from a newer form after asynchronous work. */
async function onConfirm(): Promise<void> {
  if (loading.value) return;
  const submitted = await submitAsset(
    withNotifications,
    () =>
      !isCreateDisabled.value &&
      (props.step === Step.ConfirmSimpleToken || (props.step === Step.CreateSimpleToken && isConfirmTxDisabled.value)),
    registerAsset
  );
  if (submitted) navigate({ name: RouteNames.Wallet });
}

function confirmNextTxFailure(): void {
  emit('showHeader');
  showFee.value = true;
  emit('stepChange', Step.ConfirmSimpleToken);
}
</script>

<style scoped lang="scss">
.wallet-settings-create-token {
  &_desc {
    color: var(--s-color-base-content-primary);
    font-size: var(--s-font-size-extra-small);
    font-weight: 300;
    line-height: var(--s-line-height-base);
    padding: var(--s-basic-spacing) #{$basic-spacing-small} #{$basic-spacing-medium};
  }
  &_supply-block {
    @include switch-block;
    & {
      padding: 0 #{$basic-spacing-small};
    }
  }
  &_action {
    margin-top: #{$basic-spacing-medium};
    width: 100%;
  }
  &_divider {
    margin: unset;
  }
}
</style>
