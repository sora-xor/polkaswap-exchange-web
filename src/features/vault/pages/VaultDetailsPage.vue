<template>
  <div v-if="vault" class="vault-details-container">
    <s-button
      class="vault-details-back"
      type="action"
      size="small"
      alternative
      :tooltip="t('backText')"
      :aria-label="t('backText')"
      @click="handleBack"
    >
      <s-icon name="arrows-chevron-left-rounded-24" size="24"></s-icon>
    </s-button>
    <s-row class="vault-details-main" :gutter="20">
      <s-col :xs="12" :sm="12" :md="6" :lg="6">
        <s-card class="vault details-card" border-radius="small" size="big" primary>
          <div class="vault-title s-flex">
            <pair-token-logo
              class="vault-icon"
              size="medium"
              :first-token="debtAsset"
              :second-token="lockedAsset"
            ></pair-token-logo>
            <div class="vault-title__container s-flex-column">
              <h3>{{ vaultTitle }}</h3>
              <position-status :status="status"></position-status>
            </div>
          </div>
          <s-divider></s-divider>
          <template v-if="activeVault">
            <div class="vault-collateral s-flex-column">
              <h4>{{ t('kensetsu.collateralDetails') }}</h4>
              <div class="vault-collateral__details s-flex">
                <div class="vault-collateral__item s-flex-column">
                  <p class="vault-label p3">
                    {{ t('kensetsu.yourCollateral') }}
                    <s-tooltip
                      slot="suffix"
                      border-radius="mini"
                      :content="t('kensetsu.yourCollateralDescription')"
                      placement="top"
                      tabindex="-1"
                    >
                      <s-icon name="info-16" size="12px"></s-icon>
                    </s-tooltip>
                  </p>
                  <formatted-amount
                    value-can-be-hidden
                    :integer-only="isAmountValueIntegerOnly(formattedLockedAmount)"
                    :value="formattedLockedAmount"
                    :asset-symbol="lockedSymbol"
                  ></formatted-amount>
                  <formatted-amount value-can-be-hidden is-fiat-value :value="fiatLockedAmount"></formatted-amount>
                </div>
              </div>
              <div class="vault-collateral__actions s-flex">
                <s-button
                  class="s-typography-button--small"
                  size="small"
                  :disabled="isAddCollateralUnavailable"
                  @click="addCollateral"
                >
                  {{ t('kensetsu.addCollateral') }}
                </s-button>
              </div>
            </div>
            <s-divider></s-divider>
            <div class="vault-debt s-flex-column">
              <h4>{{ t('kensetsu.debtDetails') }}</h4>
              <div class="vault-debt__details s-flex">
                <div class="vault-debt__item s-flex-column">
                  <p class="vault-label p3">
                    {{ t('kensetsu.yourDebt') }}
                    <s-tooltip
                      slot="suffix"
                      border-radius="mini"
                      :content="t('kensetsu.yourDebtDescription')"
                      placement="top"
                      tabindex="-1"
                    >
                      <s-icon name="info-16" size="12px"></s-icon>
                    </s-tooltip>
                  </p>
                  <formatted-amount
                    value-can-be-hidden
                    :integer-only="isAmountValueIntegerOnly(formattedDebtAmount)"
                    :value="formattedDebtAmount"
                    :asset-symbol="debtSymbol"
                  ></formatted-amount>
                  <formatted-amount value-can-be-hidden is-fiat-value :value="fiatDebt"></formatted-amount>
                </div>
                <div class="vault-debt__item s-flex-column">
                  <p class="vault-label p3">
                    {{ t('kensetsu.availableToBorrow') }}
                    <s-tooltip
                      slot="suffix"
                      border-radius="mini"
                      :content="t('kensetsu.availableToBorrowDescription')"
                      placement="top"
                      tabindex="-1"
                    >
                      <s-icon name="info-16" size="12px"></s-icon>
                    </s-tooltip>
                  </p>
                  <formatted-amount
                    value-can-be-hidden
                    :integer-only="isAmountValueIntegerOnly(formattedAvailableToBorrow)"
                    :value="formattedAvailableToBorrow"
                    :asset-symbol="debtSymbol"
                  ></formatted-amount>
                  <formatted-amount value-can-be-hidden is-fiat-value :value="fiatAvailableToBorrow"></formatted-amount>
                </div>
              </div>
              <div class="vault-debt__actions s-flex">
                <s-button
                  class="s-typography-button--small"
                  size="small"
                  :disabled="isRepayDebtUnavailable"
                  @click="repayDebt"
                >
                  {{ t('kensetsu.repayDebt') }}
                </s-button>
                <s-button
                  class="s-typography-button--small"
                  type="primary"
                  size="small"
                  :disabled="isBorrowMoreUnavailable"
                  @click="borrowMore"
                >
                  {{ t('kensetsu.borrowMore') }}
                </s-button>
              </div>
            </div>
          </template>
          <div v-else class="vault-returned s-flex-column">
            <p class="vault-label p3">
              {{ t('kensetsu.totalCollateralReturned') }}
              <s-tooltip
                slot="suffix"
                border-radius="mini"
                :content="t('kensetsu.totalCollateralReturnedDescription')"
                placement="top"
                tabindex="-1"
              >
                <s-icon name="info-16" size="12px"></s-icon>
              </s-tooltip>
            </p>
            <formatted-amount
              value-can-be-hidden
              :integer-only="isAmountValueIntegerOnly(formattedReturnedAmount)"
              :value="formattedReturnedAmount"
              :asset-symbol="lockedSymbol"
            ></formatted-amount>
            <formatted-amount value-can-be-hidden is-fiat-value :value="fiatReturnedAmount"></formatted-amount>
          </div>
        </s-card>
        <s-button v-if="activeVault" class="close-vault-button" type="link" @click="closePosition">
          {{ t('kensetsu.closeVault') }}
        </s-button>
      </s-col>
      <s-col :xs="12" :sm="12" :md="6" :lg="6">
        <s-card class="details-card" border-radius="small" size="big" primary>
          <div class="position-info s-flex-column">
            <h4>{{ t('kensetsu.positionInfo') }}</h4>
            <div class="position-info__details s-flex">
              <div class="position-info__item s-flex-column">
                <p class="vault-label p3">
                  {{ t('kensetsu.liquidationPenalty') }}
                  <s-tooltip
                    slot="suffix"
                    border-radius="mini"
                    :content="t('kensetsu.liquidationPenaltyDescription')"
                    placement="top"
                    tabindex="-1"
                  >
                    <s-icon name="info-16" size="12px"></s-icon>
                  </s-tooltip>
                </p>
                <p class="p3">{{ formattedLiquidationPenalty }}</p>
              </div>
              <div class="position-info__item s-flex-column">
                <p class="vault-label p3">
                  {{ t('kensetsu.interest') }}
                  <s-tooltip
                    slot="suffix"
                    border-radius="mini"
                    :content="t('kensetsu.interestDescription')"
                    placement="top"
                    tabindex="-1"
                  >
                    <s-icon name="info-16" size="12px"></s-icon>
                  </s-tooltip>
                </p>
                <p class="p3">{{ formattedStabilityFee }}</p>
              </div>
              <div class="position-info__item s-flex-column">
                <p class="vault-label p3">
                  MAX LTV
                  <s-tooltip
                    slot="suffix"
                    border-radius="mini"
                    :content="t('kensetsu.ltvMaxTooltip')"
                    placement="top"
                    tabindex="-1"
                  >
                    <s-icon name="info-16" size="12px"></s-icon>
                  </s-tooltip>
                </p>
                <p class="p3">{{ formattedMaxLtv }}</p>
              </div>
            </div>
          </div>
          <template v-if="ltv">
            <s-divider></s-divider>
            <div class="ltv s-flex-column">
              <h4 class="ltv__title">
                {{ t('kensetsu.ltv') }}
                <s-tooltip
                  slot="suffix"
                  border-radius="mini"
                  :content="t('kensetsu.ltvDescription')"
                  placement="top"
                  tabindex="-1"
                >
                  <s-icon name="info-16" size="12px"></s-icon>
                </s-tooltip>
              </h4>
              <div class="ltv__value s-flex">
                <h2>{{ formattedLtv }}</h2>
                <value-status
                  class="ltv__badge"
                  badge
                  error-icon-size="15"
                  :value="ltvNumber"
                  :get-status="getLtvStatus"
                >
                  {{ ltvText }}
                </value-status>
              </div>
              <ltv-progress-bar :percentage="ltvNumber"></ltv-progress-bar>
              <div class="ltv__legend s-flex">
                <div class="ltv__legend-item">
                  <span class="ltv__legend-icon success"></span>
                  {{ t('kensetsu.positionSafe') }}
                </div>
                <div class="ltv__legend-item">
                  <span class="ltv__legend-icon warning"></span>
                  {{ t('kensetsu.liquidationClose') }}
                </div>
                <div class="ltv__legend-item">
                  <span class="ltv__legend-icon error"></span>
                  {{ t('kensetsu.highLiquidationRisk') }}
                </div>
              </div>
            </div>
          </template>
        </s-card>
        <vault-details-history
          :id="vault.id"
          :locked-asset="lockedAsset"
          :debt-asset="debtAsset"
        ></vault-details-history>
      </s-col>
    </s-row>
    <template v-if="activeVault && ltv">
      <add-collateral-dialog
        v-model:visible="showAddCollateralDialog"
        :vault="vault"
        :locked-asset="lockedAsset"
        :debt-asset="debtAsset"
        :prev-ltv="adjustedLtv"
        :prev-available="availableToBorrow"
        :collateral="collateral"
        :max-ltv="maxLtv"
        :average-collateral-price="averageCollateralPrice"
        :borrow-tax="borrowTax"
      ></add-collateral-dialog>
      <borrow-more-dialog
        v-model:visible="showBorrowMoreDialog"
        :vault="vault"
        :debt-asset="debtAsset"
        :prev-ltv="adjustedLtv"
        :available="availableToBorrow"
        :collateral="collateral"
        :max-safe-debt="maxSafeDebt"
        :max-ltv="maxLtv"
        :borrow-tax="borrowTax"
      ></borrow-more-dialog>
      <repay-debt-dialog
        v-model:visible="showRepayDebtDialog"
        :vault="vault"
        :debt-asset="debtAsset"
        :prev-ltv="adjustedLtv"
        :max-safe-debt="maxSafeDebt"
        :max-ltv="maxLtv"
      ></repay-debt-dialog>
      <close-vault-dialog
        v-model:visible="showCloseVaultDialog"
        :vault="vault"
        :locked-asset="lockedAsset"
        :debt-asset="debtAsset"
        @confirm="goToVaults"
      ></close-vault-dialog>
    </template>
  </div>
  <div v-else class="vault-details-container empty"></div>
</template>

<script setup lang="ts">
import { FPNumber } from '@/lib/substrate/math';
import { XOR, KUSD } from '@/lib/substrate/sdk/assets/consts';
import { VaultTypes } from '@/lib/substrate/sdk/kensetsu/consts';
import { api } from '@/lib/soraneo-wallet/src/api';
import { computed, onMounted, shallowReactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import { HundredNumber, ZeroStringValue } from '@/consts';
import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { useLoading } from '@/composables/useLoading';
import { useTranslation } from '@/composables/useTranslation';
import { useAssetsStore } from '@/stores/assets';
import { useSettingsStore } from '@/stores/settings';
import { useVaultStore } from '@/stores/vault';
import { calculateVaultMetrics } from '@/modules/vault/utils/metrics';
import { useWalletStore } from '@/stores/wallet';
import { asZeroValue, getAssetBalance, isAmountValueIntegerOnly } from '@/utils';

import type { Vault } from '@/lib/substrate/sdk/kensetsu/types';
import type { VaultState } from '@/stores/vault/types';
import type { Nullable } from '@/types/common';
import FormattedAmount from '@/lib/soraneo-wallet/src/components/FormattedAmount.vue';
import AddCollateralDialog from '@/modules/vault/components/AddCollateralDialog.vue';
import BorrowMoreDialog from '@/modules/vault/components/BorrowMoreDialog.vue';
import CloseVaultDialog from '@/modules/vault/components/CloseVaultDialog.vue';
import LtvProgressBar from '@/modules/vault/components/LtvProgressBar.vue';
import PairTokenLogo from '@/components/shared/PairTokenLogo.vue';
import PositionStatus from '@/modules/vault/components/PositionStatus.vue';
import RepayDebtDialog from '@/modules/vault/components/RepayDebtDialog.vue';
import ValueStatus from '@/components/shared/ValueStatusWrapper.vue';
import VaultDetailsHistory from '@/modules/vault/components/VaultDetailsHistory.vue';
import { LtvTranslations, VaultStatuses } from '@/modules/vault/consts';
import type { ClosedVault, VaultStatus } from '@/modules/vault/types';
import { getLtvStatus } from '@/modules/vault/util';

type AnyVault = Vault | ClosedVault;

defineOptions({
  name: 'VaultDetailsPage',
  inheritAttrs: false,
});

const { t } = useTranslation();
const { Zero, getFiatAmountByFPNumber, getFPNumberFiatAmountByFPNumber } = useFormattedAmount();
const { withApi } = useLoading();
const walletStore = useWalletStore();
const assetsStore = useAssetsStore();
const settingsStore = useSettingsStore();
// Pinia's deeply unwrapped type omits private fields from SDK numbers.
const vaultStore = useVaultStore() as VaultState & ReturnType<typeof useVaultStore>;

const route = useRoute();
const routerInstance = useRouter();

const showCloseVaultDialog = ref(false);
const showAddCollateralDialog = ref(false);
const showBorrowMoreDialog = ref(false);
const showRepayDebtDialog = ref(false);

const vaultSkeleton = shallowReactive<ClosedVault>({
  id: 0,
  lockedAssetId: XOR.address,
  debtAssetId: KUSD.address,
  vaultType: VaultTypes.V2,
  status: VaultStatuses.Closed,
  returned: Zero,
});

const isLoggedIn = computed(() => walletStore.isLoggedIn);
const percentFormat = computed(() => settingsStore.percentFormat as Nullable<Intl.NumberFormat>);

const routeVaultId = computed(() => {
  const id = route.params.vault;
  if (id === undefined || id === null) return null;
  const numeric = Number(id);
  return Number.isFinite(numeric) ? numeric : null;
});

const foundVault = computed<Nullable<AnyVault>>(() => {
  const vaultId = routeVaultId.value;
  if (vaultId === null) return null;

  const opened = vaultStore.accountVaults.find(({ id }) => id === vaultId);
  if (opened) return opened;

  return vaultStore.closedAccountVaults.find(({ id }) => id === vaultId) ?? null;
});
const hasVaultLookupSettled = computed(() => vaultStore.accountVaultsLoaded && vaultStore.closedAccountVaultsLoaded);

const vault = computed<AnyVault>(() => foundVault.value ?? vaultSkeleton);

/** Historical records retain their status even if the payload includes a locked amount. */
const isOpenedVault = (value: AnyVault): value is Vault => !('status' in value) && value.lockedAmount !== undefined;
const activeVault = computed(() => (isOpenedVault(vault.value) ? vault.value : null));
const status = computed<VaultStatus>(() => (isOpenedVault(vault.value) ? VaultStatuses.Opened : vault.value.status));

const lockedAsset = computed(() => assetsStore.assetDataByAddress(vault.value.lockedAssetId));
const debtAsset = computed(() => assetsStore.assetDataByAddress(vault.value.debtAssetId));

const debtSymbol = computed(() => debtAsset.value?.symbol ?? '');
const lockedSymbol = computed(() => lockedAsset.value?.symbol ?? '');

const vaultTitle = computed(() => {
  if (!(debtSymbol.value && lockedSymbol.value)) return '';
  return `${debtSymbol.value} / ${lockedSymbol.value}`;
});

const collateralId = computed(() => api.kensetsu.serializeKey(vault.value.lockedAssetId, vault.value.debtAssetId));
const borrowTax = computed(() => vaultStore.getBorrowTax(vault.value.debtAssetId));
const collateral = computed(() => (collateralId.value ? (vaultStore.collaterals[collateralId.value] ?? null) : null));
const averageCollateralPrice = computed(() =>
  collateralId.value ? (vaultStore.averageCollateralPrices[collateralId.value] ?? Zero) : Zero
);
const maxLtv = computed(() => collateral.value?.riskParams.liquidationRatioReversed ?? HundredNumber);

const metrics = computed(() => {
  if (!activeVault.value) return null;
  return calculateVaultMetrics({
    vault: activeVault.value,
    collateral: collateral.value,
    averageCollateralPrice: averageCollateralPrice.value,
    borrowTax: borrowTax.value,
    borrowTaxBasis: 'remainingCapacity',
  });
});

const maxSafeDebt = computed(() => metrics.value?.maxSafeDebt ?? null);
const availableToBorrow = computed(() => metrics.value?.available ?? null);
const adjustedLtv = computed(() => metrics.value?.adjustedLtv ?? null);
const ltv = computed(() => metrics.value?.ltv ?? null);
const ltvNumber = computed(() => ltv.value?.toNumber() ?? 0);
const ltvText = computed(() => LtvTranslations[getLtvStatus(ltvNumber.value)]);

/** Render percentage points using the current locale when available. */
function formatPercent(percent: number): string {
  return percentFormat.value?.format?.(percent / HundredNumber) ?? `${percent}%`;
}

const formattedLtv = computed(() => formatPercent(adjustedLtv.value?.toNumber() ?? 0));
const formattedMaxLtv = computed(() => formatPercent(maxLtv.value));
const formattedLiquidationPenalty = computed(() => formatPercent(vaultStore.liquidationPenalty));
const formattedStabilityFee = computed(() =>
  formatPercent(collateral.value?.riskParams.stabilityFeeAnnual?.toNumber() ?? 0)
);

const isAddCollateralUnavailable = computed(() => {
  const asset = lockedAsset.value;
  if (!asset) return true;
  return asZeroValue(getAssetBalance(asset));
});

const isBorrowMoreUnavailable = computed(() => {
  if (!(debtAsset.value && availableToBorrow.value)) return true;
  const availableUsd = getFPNumberFiatAmountByFPNumber(availableToBorrow.value, debtAsset.value);
  return availableUsd?.isLessThan(FPNumber.ONE) ?? false;
});

const isRepayDebtUnavailable = computed(() => {
  if (!activeVault.value || !debtAsset.value) return true;
  const debtUsd = getFPNumberFiatAmountByFPNumber(activeVault.value.debt, debtAsset.value);
  return debtUsd?.isLessThan(FPNumber.ONE) ?? false;
});

/** Keep unavailable amounts and missing quotes on the same display fallback. */
function formatFiat(amount: Nullable<FPNumber>, asset: ReturnType<typeof assetsStore.assetDataByAddress>): string {
  if (!amount || !asset) return ZeroStringValue;
  return getFiatAmountByFPNumber(amount, asset) ?? ZeroStringValue;
}

const returned = computed(() => (isOpenedVault(vault.value) ? null : vault.value.returned));
const formattedLockedAmount = computed(() => activeVault.value?.lockedAmount.toLocaleString(2) ?? ZeroStringValue);
const formattedDebtAmount = computed(() => activeVault.value?.debt.toLocaleString(2) ?? ZeroStringValue);
const formattedAvailableToBorrow = computed(() => availableToBorrow.value?.toLocaleString(2) ?? ZeroStringValue);
const formattedReturnedAmount = computed(() => returned.value?.toLocaleString(2) ?? ZeroStringValue);
const fiatLockedAmount = computed(() => formatFiat(activeVault.value?.lockedAmount, lockedAsset.value));
const fiatDebt = computed(() => formatFiat(activeVault.value?.debt, debtAsset.value));
const fiatAvailableToBorrow = computed(() => formatFiat(availableToBorrow.value, debtAsset.value));
const fiatReturnedAmount = computed(() => formatFiat(returned.value, lockedAsset.value));

const goToVaults = () => {
  routerInstance.push({ path: '/kensetsu/' });
};

const handleBack = () => {
  routerInstance.back();
};

const closePosition = () => {
  showCloseVaultDialog.value = true;
};

const addCollateral = () => {
  showAddCollateralDialog.value = true;
};

const borrowMore = () => {
  showBorrowMoreDialog.value = true;
};

const repayDebt = () => {
  showRepayDebtDialog.value = true;
};

const updateVaultSkeleton = (value: AnyVault) => {
  vaultSkeleton.id = value.id;
  vaultSkeleton.lockedAssetId = value.lockedAssetId;
  vaultSkeleton.debtAssetId = value.debtAssetId;
  vaultSkeleton.vaultType = value.vaultType;
  vaultSkeleton.status = isOpenedVault(value) ? VaultStatuses.Opened : value.status;
  vaultSkeleton.returned = isOpenedVault(value) ? Zero : (value.returned ?? Zero);
};

watch(
  [foundVault, hasVaultLookupSettled],
  ([value, settled]) => {
    if (value) {
      updateVaultSkeleton(value);
      return;
    }

    if (settled) {
      goToVaults();
    }
  },
  { immediate: true }
);

onMounted(async () => {
  await withApi(async () => {
    if (!isLoggedIn.value) {
      goToVaults();
      return;
    }
  });
});
</script>

<style lang="scss" scoped>
.vault-details-container {
  display: flex;
  gap: $inner-spacing-medium;

  &.empty {
    height: calc(100dvh - #{$header-height} - #{$footer-height});
  }

  .details-card {
    margin-bottom: $inner-spacing-big;
    box-shadow: var(--s-shadow-element-pressed);
  }
}

.vault-details-main {
  flex: 1;
  .close-vault-button {
    text-transform: none;
    color: var(--s-color-theme-accent);
    margin-bottom: $inner-spacing-big;
  }
}

.vault {
  &-title {
    align-items: center;

    &__container {
      flex: 1;
      align-items: flex-start;
      margin: 0 $inner-spacing-mini;
    }
  }
  &-label {
    color: var(--s-color-base-content-secondary);
  }
}

.position-info,
.vault-collateral,
.vault-debt {
  &__details {
    margin-bottom: $inner-spacing-medium;
    justify-content: space-between;
    flex-wrap: wrap;
  }

  &__item {
    flex: 1 1 50%;
    margin-top: $inner-spacing-mini;

    @include text-ellipsis;

    > * {
      line-height: var(--s-line-height-big);
    }
  }
}

.vault-returned {
  align-items: center;

  > * {
    line-height: var(--s-line-height-big);
  }
}

.position-info__details {
  margin-bottom: 0;
}

@mixin ltv-status($status: 'success', $property: 'background-color') {
  &.#{$status} {
    #{$property}: var(--s-color-status-#{$status});
  }
}

.ltv {
  &__value {
    align-items: center;
    font-size: var(--s-font-size-big);
    margin-bottom: $inner-spacing-medium;
  }
  &__badge {
    margin-left: $inner-spacing-mini;
  }
  &__legend {
    margin-top: $inner-spacing-medium;
    flex-wrap: wrap;

    &-item {
      flex: 1 1 50%;
      display: flex;
      align-items: baseline;
      line-height: var(--s-line-height-big);
    }

    &-icon {
      $icon-size: 12px;

      border-radius: 50%;
      height: $icon-size;
      width: $icon-size;
      margin-right: 2px;

      @include ltv-status('success');
      @include ltv-status('warning');
      @include ltv-status('error');
    }
  }
}
</style>
