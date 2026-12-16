<template>
  <div>
    <s-form class="el-form--actions" :show-message="false">
      <token-input
        :balance="getTokenBalance(firstToken)"
        is-select-available
        :is-max-available="isFirstMaxButtonAvailable"
        :title="t('createPair.deposit')"
        :token="firstToken"
        :model-value="firstTokenValue"
        :disabled="!areTokensSelected"
        @update:model-value="handleTokenChange($event, setFirstTokenValue)"
        @max="handleAddLiquidityMaxValue($event, setFirstTokenValue)"
        @select="openSelectTokenDialog(true)"
      ></token-input>

      <s-icon class="icon-divider" name="plus-16"></s-icon>

      <token-input
        :balance="getTokenBalance(secondToken)"
        is-select-available
        :is-max-available="isSecondMaxButtonAvailable"
        :title="t('createPair.deposit')"
        :token="secondToken"
        :model-value="secondTokenValue"
        :disabled="!areTokensSelected"
        @update:model-value="handleTokenChange($event, setSecondTokenValue)"
        @max="handleAddLiquidityMaxValue($event, setSecondTokenValue)"
        @select="openSelectTokenDialog(false)"
      ></token-input>

      <slippage-tolerance class="slippage-tolerance-settings"></slippage-tolerance>

      <s-button
        type="primary"
        class="action-button s-typography-button--large"
        :disabled="!canSubmit || loading || isSelectAssetLoading"
        :loading="loading || isSelectAssetLoading"
        @click="handleAddLiquidity"
      >
        <template v-if="!areTokensSelected">
          {{ t('buttons.chooseTokens') }}
        </template>
        <template v-else-if="emptyAssets">
          {{ t('buttons.enterAmount') }}
        </template>
        <template v-else-if="!hasNetworkFee || poolStore.addLiquidityMinted === '0'">
          {{ t('polkamarkt.ticket.quoteUnavailable') }}
        </template>
        <template v-else-if="isInsufficientBalance">
          {{ t('insufficientBalanceText', { tokenSymbol: insufficientBalanceTokenSymbol }) }}
        </template>
        <template v-else>
          {{ t('createPair.supply') }}
        </template>
      </s-button>

      <template v-if="areTokensSelected">
        <div
          v-if="poolStore.addLiquidityReady && !isNotFirstLiquidityProvider && emptyAssets"
          class="info-line-container"
        >
          <p class="info-line-container__title">{{ t('createPair.firstLiquidityProvider') }}</p>
          <info-line>
            <template #info-line-prefix>
              <p class="info-line--first-liquidity" v-html="firstLiquidityProviderInfo"></p>
            </template>
          </info-line>
        </div>

        <add-liquidity-transaction-details
          v-if="poolStore.addLiquidityReady && (!emptyAssets || liquidityInfo?.balance)"
          :info-only="false"
          class="info-line-container"
        ></add-liquidity-transaction-details>
      </template>
    </s-form>

    <SelectToken
      is-add-liquidity
      append-to-body
      v-model:visible="showSelectTokenDialog"
      :connected="isLoggedIn"
      :asset="isFirstTokenSelected ? secondToken : firstToken"
      :is-first-token-selected="isFirstTokenSelected"
      :disabled-custom="isFirstTokenSelected"
      @select="handleSelectToken"
    ></SelectToken>

    <add-liquidity-confirm
      v-model:visible="confirmDialogVisible"
      :parent-loading="loading"
      :share-of-pool="shareOfPool"
      :formatted-fee="nextOperationFormattedFee"
      :first-token="firstToken"
      :second-token="secondToken"
      :first-token-value="firstTokenValue"
      :second-token-value="secondTokenValue"
      :price="price"
      :price-reversed="priceReversed"
      :slippage-tolerance="slippageToleranceValue"
      :insufficient-balance-token-symbol="insufficientBalanceTokenSymbol"
      @confirm="depositLiquidity"
    ></add-liquidity-confirm>

    <network-fee-warning-dialog
      v-model:visible="showWarningFeeDialog"
      :fee="nextOperationFormattedFee"
      @confirm="confirmNetworkFeeWariningDialog"
    ></network-fee-warning-dialog>
  </div>
</template>

<script setup lang="ts">
import { Operation } from '@/lib/substrate/sdk';
import { XOR, XSTUSD } from '@/lib/substrate/sdk/assets/consts';
import { computed, onBeforeUnmount, ref, watch } from 'vue';

import NetworkFeeWarningDialog from '@/components/shared/Dialog/NetworkFeeWarning.vue';
import TokenInput from '@/components/shared/Input/TokenInput.vue';
import SelectToken from '@/components/shared/SelectAsset/SelectToken.vue';
import SlippageTolerance from '@/components/shared/Settings/SlippageTolerance.vue';
import { useTransaction } from '@/composables/useTransaction';
import { useNetworkFeeWarning } from '@/composables/useNetworkFeeWarning';
import { useNetworkFeeDialog } from '@/composables/useNetworkFeeDialog';
import { useTokenSelect } from '@/composables/useTokenSelect';
import type { NetworkFeeWarningOptions } from '@/consts';
import { usePoolTokenPair } from '@/modules/pool/composables/usePoolTokenPair';
import AddLiquidityConfirm from '@/modules/pool/components/AddLiquidity/Confirm.vue';
import AddLiquidityTransactionDetails from '@/modules/pool/components/AddLiquidity/TransactionDetails.vue';
import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { useTranslation } from '@/composables/useTranslation';
import { useAssetsStore } from '@/stores/assets';
import { usePoolStore } from '@/stores/pool';
import { useSettingsStore } from '@/stores/settings';
import { useWalletStore } from '@/stores/wallet';
import {
  getMaxValue,
  isMaxButtonAvailable,
  hasInsufficientBalance,
  hasInsufficientXorForFee,
  getAssetBalance,
} from '@/utils';
import { sanitizeHtml } from '@/utils/sanitize';

import type { AccountAsset } from '@/lib/substrate/sdk/assets/types';
import type { CodecString } from '@/lib/substrate/sdk';
import type { AccountLiquidity } from '@/lib/substrate/sdk/poolXyk/types';
import WalletComponentInfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';

const emit = defineEmits<{ (event: 'back'): void }>();

const { t } = useTranslation();
const poolTokenPair = usePoolTokenPair();
const { getFPNumber } = useFormattedAmount();
const { isSelectAssetLoading, withSelectAssetLoading } = useTokenSelect();
const { allowFeePopup, isXorSufficientForNextTx } = useNetworkFeeWarning();
const {
  showWarningFeeDialog,
  isWarningFeeDialogConfirmed,
  openWarningFeeDialog,
  closeWarningFeeDialog,
  confirmNetworkFeeWariningDialog,
  waitOnFeeWarningConfirmation,
} = useNetworkFeeDialog();
const { loading, withNotifications } = useTransaction();
const assetsStore = useAssetsStore();
const poolStore = usePoolStore();
const settingsStore = useSettingsStore();
const walletStore = useWalletStore();

const shareOfPool = computed(() => poolStore.addLiquidityShareOfPool);
const liquidityInfo = computed(() => poolStore.addLiquidityLiquidityInfo as Nullable<AccountLiquidity>);
const isNotFirstLiquidityProvider = computed(() => poolStore.addLiquidityIsNotFirstLiquidityProvider);
const isLoggedIn = computed(() => walletStore.isLoggedIn);
const xor = computed(() => assetsStore.xor as AccountAsset);
const slippageToleranceValue = computed(() => settingsStore.slippageTolerance as string);
const isConfirmTxDisabled = computed(() => walletStore.isConfirmTxDialogDisabled as boolean);
const nodeIsConnected = computed(() => settingsStore.nodeIsConnected as boolean);

const showSelectTokenDialog = ref(false);
const isFirstTokenSelected = ref(false);
const confirmDialogVisible = ref(false);

const InfoLine = WalletComponentInfoLine;

const firstToken = poolTokenPair.firstToken;
const secondToken = poolTokenPair.secondToken;
const firstTokenValue = poolTokenPair.firstTokenValue;
const secondTokenValue = poolTokenPair.secondTokenValue;
const networkFee = poolTokenPair.networkFee;
const hasNetworkFee = poolTokenPair.hasNetworkFee;
const emptyAssets = poolTokenPair.emptyAssets;
const isAvailable = poolTokenPair.isAvailable;
const price = poolTokenPair.price;
const priceReversed = poolTokenPair.priceReversed;

const areTokensSelected = computed(() => Boolean(firstToken.value && secondToken.value));

const nextOperationFormattedFee = poolTokenPair.formattedFee;

const isXorSufficientForNextOperation = () => {
  const params: NetworkFeeWarningOptions = {
    type: isAvailable.value ? Operation.AddLiquidity : Operation.CreatePair,
  };

  if (firstToken.value?.address === XOR.address || secondToken.value?.address === XOR.address) {
    params.amount = getFPNumber(
      firstToken.value?.address === XOR.address ? firstTokenValue.value : secondTokenValue.value
    );
    params.isXor = true;
  }

  return isXorSufficientForNextTx(params);
};

const isFirstMaxButtonAvailable = computed(() => {
  const token = firstToken.value;
  if (!(token && isLoggedIn.value && hasNetworkFee.value)) return false;

  return isMaxButtonAvailable(token, firstTokenValue.value, networkFee.value, xor.value);
});

const isSecondMaxButtonAvailable = computed(() => {
  const token = secondToken.value;
  if (!(token && isLoggedIn.value && hasNetworkFee.value)) return false;

  return isMaxButtonAvailable(token, secondTokenValue.value, networkFee.value, xor.value);
});

const insufficientBalanceTokenSymbol = computed(() => {
  if (!isLoggedIn.value || !hasNetworkFee.value || emptyAssets.value) return '';
  if (firstToken.value && hasInsufficientBalance(firstToken.value, firstTokenValue.value, networkFee.value))
    return firstToken.value.symbol;
  if (secondToken.value && hasInsufficientBalance(secondToken.value, secondTokenValue.value, networkFee.value))
    return secondToken.value.symbol;
  return hasInsufficientXorForFee(xor.value, networkFee.value) ? XOR.symbol : '';
});
const isInsufficientBalance = computed(() => Boolean(insufficientBalanceTokenSymbol.value));
const canSubmit = computed(() =>
  Boolean(
    nodeIsConnected.value &&
    isLoggedIn.value &&
    walletStore.address &&
    hasNetworkFee.value &&
    !emptyAssets.value &&
    !isInsufficientBalance.value &&
    poolStore.addLiquidityMinted !== '0'
  )
);

const firstLiquidityProviderInfo = computed(() =>
  sanitizeHtml(t('createPair.firstLiquidityProviderInfo'), {
    allowedTags: ['strong', 'em', 'span', 'p', 'br'],
    allowedAttributes: {
      '*': ['class'],
    },
  })
);

const setFirstTokenAddress = (address: string) => poolStore.setAddLiquidityFirstTokenAddress(address);
const setSecondTokenAddress = (address: string) => poolStore.setAddLiquiditySecondTokenAddress(address);
const setFirstTokenValue = (value: string) => poolStore.setAddLiquidityFirstTokenValue(value);
const setSecondTokenValue = (value: string) => poolStore.setAddLiquiditySecondTokenValue(value);
const addLiquidity = () => poolStore.submitAddLiquidity();
const updateSubscriptions = () => poolStore.updateAddLiquiditySubscriptions();
const resetSubscriptions = () => poolStore.resetAddLiquiditySubscriptions();
let reviewing = false;
let submitting = false;
let reviewed = false;

/** Even a temporary change during wallet preparation revokes approval of the original quote. */
const invalidateReview = () => {
  reviewed = false;
  confirmDialogVisible.value = false;
  isWarningFeeDialogConfirmed.value = false;
  closeWarningFeeDialog();
};
watch(
  [
    canSubmit,
    firstTokenValue,
    secondTokenValue,
    networkFee,
    isAvailable,
    slippageToleranceValue,
    () => firstToken.value?.address,
    () => secondToken.value?.address,
    () => firstToken.value?.decimals,
    () => secondToken.value?.decimals,
    () => poolStore.addLiquidityReserveA,
    () => poolStore.addLiquidityReserveB,
    () => poolStore.addLiquidityTotalSupply,
    () => poolStore.addLiquidityMinted,
    shareOfPool,
  ],
  invalidateReview,
  { flush: 'sync' }
);
watch(
  confirmDialogVisible,
  (visible) => {
    if (!visible) reviewed = false;
  },
  { flush: 'sync' }
);

// Reset account-owned balances before the new identity can render or reuse a confirmation.
watch(
  [
    nodeIsConnected,
    isLoggedIn,
    () => walletStore.accountSource,
    () => walletStore.address,
    () => walletStore.soraNetwork,
  ],
  ([connected]) => {
    void resetSubscriptions();
    invalidateReview();
    if (connected) void updateSubscriptions();
  },
  { immediate: true, flush: 'sync' }
);

onBeforeUnmount(() => {
  invalidateReview();
  resetSubscriptions();
});

const handleTokenChange = async (value: string, setter: (val: string) => Promise<void>) => {
  await setter(value);
};

const handleAddLiquidityMaxValue = async (token: Nullable<AccountAsset>, setter: (val: string) => Promise<void>) => {
  if (!token || !hasNetworkFee.value) return;
  await handleTokenChange(getMaxValue(token, networkFee.value), setter);
};

/** Bind the optional fee warning and confirmation to one valid deposit. */
const handleAddLiquidity = async () => {
  if (
    reviewing ||
    submitting ||
    confirmDialogVisible.value ||
    loading.value ||
    isSelectAssetLoading.value ||
    !canSubmit.value
  )
    return;
  reviewing = true;
  reviewed = true;
  try {
    if (allowFeePopup.value && !isXorSufficientForNextOperation()) {
      isWarningFeeDialogConfirmed.value = false;
      openWarningFeeDialog();
      await waitOnFeeWarningConfirmation();
      const approved = isWarningFeeDialogConfirmed.value;
      isWarningFeeDialogConfirmed.value = false;
      closeWarningFeeDialog();
      if (!approved) reviewed = false;
    }
    if (!reviewed || !canSubmit.value) return;
    if (isConfirmTxDisabled.value) await depositLiquidity();
    else confirmDialogVisible.value = true;
  } finally {
    reviewing = false;
  }
};

const getTokenBalance = (token: Nullable<AccountAsset>): CodecString => getAssetBalance(token);

const openSelectTokenDialog = (isFirst: boolean) => {
  isFirstTokenSelected.value = isFirst;
  showSelectTokenDialog.value = true;
};

const handleSelectToken = async (token: AccountAsset) => {
  const address = token?.address;
  if (!address) return;

  await withSelectAssetLoading(async () => {
    if (isFirstTokenSelected.value) {
      await setFirstTokenAddress(address);
    } else {
      await setSecondTokenAddress(address);
    }

    if (firstToken.value?.address === XSTUSD.address && secondToken.value?.address === XOR.address) {
      await setFirstTokenAddress(XOR.address);
      await setSecondTokenAddress(XSTUSD.address);
    }
  });
};

/** Recheck after wallet preparation. Cancellation leaves a still-current review available to retry. */
const depositLiquidity = async () => {
  if (submitting || !reviewed || !canSubmit.value || showWarningFeeDialog.value) return;
  submitting = true;
  try {
    const result = await withNotifications(async () => {
      if (!reviewed || !canSubmit.value) throw new Error('Liquidity review changed');
      await addLiquidity();
    });

    if (result.submitted) {
      confirmDialogVisible.value = false;
      reviewed = false;
      emit('back');
    }
  } finally {
    submitting = false;
  }
};

defineExpose({
  handleAddLiquidity,
  confirmDialogVisible,
  showWarningFeeDialog,
  depositLiquidity,
});
</script>

<style lang="scss" scoped>
.info-line--first-liquidity {
  color: var(--s-color-base-content-secondary);
  font-size: var(--s-font-size-mini);
}

.el-form--actions {
  @include full-width-button('action-button');
}

@include vertical-divider('icon-divider', $inner-spacing-medium);
@include vertical-divider('el-divider');
</style>
