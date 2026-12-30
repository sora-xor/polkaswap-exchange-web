<template>
  <div>
    <s-form class="el-form--actions" :show-message="false">
      <template v-for="({ token, amount, setAmount }, index) in deposits" :key="index">
        <s-icon v-if="index" class="icon-divider" name="plus-16"></s-icon>
        <token-input
          :balance="getAssetBalance(token)"
          is-select-available
          :is-max-available="canUseMax(token, amount)"
          :title="t('createPair.deposit')"
          :token="token"
          :model-value="amount"
          :disabled="!areTokensSelected"
          @update:model-value="setAmount"
          @max="handleAddLiquidityMaxValue($event, setAmount)"
          @select="openSelectTokenDialog(index === 0)"
        ></token-input>
      </template>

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
          v-if="poolStore.addLiquidityReady && !poolStore.addLiquidityIsNotFirstLiquidityProvider && emptyAssets"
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
          v-if="poolStore.addLiquidityReady && (!emptyAssets || poolStore.addLiquidityLiquidityInfo?.balance)"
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
const isLoggedIn = computed(() => walletStore.isLoggedIn);
const xor = computed(() => assetsStore.xor as AccountAsset);
const slippageToleranceValue = computed(() => settingsStore.slippageTolerance as string);
const nodeIsConnected = computed(() => settingsStore.nodeIsConnected as boolean);

const showSelectTokenDialog = ref(false);
const isFirstTokenSelected = ref(false);
const confirmDialogVisible = ref(false);

const InfoLine = WalletComponentInfoLine;

const {
  firstToken,
  secondToken,
  firstTokenValue,
  secondTokenValue,
  networkFee,
  hasNetworkFee,
  emptyAssets,
  isAvailable,
  price,
  priceReversed,
} = poolTokenPair;
const deposits = computed(() => [
  { token: firstToken.value, amount: firstTokenValue.value, setAmount: poolStore.setAddLiquidityFirstTokenValue },
  { token: secondToken.value, amount: secondTokenValue.value, setAmount: poolStore.setAddLiquiditySecondTokenValue },
]);

const areTokensSelected = computed(() => Boolean(firstToken.value && secondToken.value));

const nextOperationFormattedFee = poolTokenPair.formattedFee;

const isXorSufficientForNextOperation = () => {
  const params: NetworkFeeWarningOptions = {
    type: isAvailable.value ? Operation.AddLiquidity : Operation.CreatePair,
  };

  const xorDeposit = deposits.value.find(({ token }) => token?.address === XOR.address);
  if (xorDeposit) {
    params.amount = getFPNumber(xorDeposit.amount);
    params.isXor = true;
  }

  return isXorSufficientForNextTx(params);
};

/** Both deposit sides require a connected wallet and a quoted operation fee for Max. */
function canUseMax(token: Nullable<AccountAsset>, amount: string) {
  return (
    !!token &&
    isLoggedIn.value &&
    hasNetworkFee.value &&
    isMaxButtonAvailable(token, amount, networkFee.value, xor.value)
  );
}

const insufficientBalanceTokenSymbol = computed(() => {
  if (!isLoggedIn.value || !hasNetworkFee.value || emptyAssets.value) return '';
  for (const { token, amount } of deposits.value) {
    if (token && hasInsufficientBalance(token, amount, networkFee.value)) return token.symbol;
  }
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
    void poolStore.resetAddLiquiditySubscriptions();
    invalidateReview();
    if (connected) void poolStore.updateAddLiquiditySubscriptions();
  },
  { immediate: true, flush: 'sync' }
);

onBeforeUnmount(() => {
  invalidateReview();
  poolStore.resetAddLiquiditySubscriptions();
});

const handleAddLiquidityMaxValue = async (token: Nullable<AccountAsset>, setter: (val: string) => Promise<void>) => {
  if (!token || !hasNetworkFee.value) return;
  await setter(getMaxValue(token, networkFee.value));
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
    if (walletStore.isConfirmTxDialogDisabled) await depositLiquidity();
    else confirmDialogVisible.value = true;
  } finally {
    reviewing = false;
  }
};

const openSelectTokenDialog = (isFirst: boolean) => {
  isFirstTokenSelected.value = isFirst;
  showSelectTokenDialog.value = true;
};

const handleSelectToken = async (token: AccountAsset) => {
  const address = token?.address;
  if (!address) return;

  await withSelectAssetLoading(async () => {
    if (isFirstTokenSelected.value) {
      await poolStore.setAddLiquidityFirstTokenAddress(address);
    } else {
      await poolStore.setAddLiquiditySecondTokenAddress(address);
    }

    if (firstToken.value?.address === XSTUSD.address && secondToken.value?.address === XOR.address) {
      await poolStore.setAddLiquidityFirstTokenAddress(XOR.address);
      await poolStore.setAddLiquiditySecondTokenAddress(XSTUSD.address);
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
      await poolStore.submitAddLiquidity();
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
