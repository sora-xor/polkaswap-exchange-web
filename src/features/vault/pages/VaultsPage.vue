<template>
  <div class="vaults-container">
    <s-row class="vaults-header">
      <s-col :xs="12" :sm="6" :md="6" :lg="6">
        <h2 class="vaults-header__title s-flex">
          Kensetsu
          <s-tooltip
            slot="suffix"
            border-radius="mini"
            :content="t('kensetsu.introDescription')"
            placement="top"
            tabindex="-1"
          >
            <s-icon class="vaults-header__title-icon" name="info-16" size="16px"></s-icon>
          </s-tooltip>
        </h2>
      </s-col>
      <s-col class="s-flex vaults-header__action-container" :xs="12" :sm="6" :md="6" :lg="6">
        <s-button
          v-if="isLoggedIn"
          class="vaults-header__action s-typography-button--large"
          icon="various-atom-24"
          type="primary"
          @click="handleCreateVault"
        >
          {{ t('kensetsu.createVaultAction') }}
        </s-button>
        <s-button
          v-else
          class="vaults-header__action s-typography-button--large"
          type="primary"
          @click="connectSoraWallet"
        >
          {{ t('connectWalletText') }}
        </s-button>
      </s-col>
      <s-col v-if="hasVaults" :xs="12" :sm="12" :md="12" :lg="12">
        <responsive-tabs
          class="vaults-header__tabs"
          :is-mobile="showDropdown"
          :tabs="tabs"
          :model-value="selectedTab"
          @update:model-value="handleTabChange"
        ></responsive-tabs>
      </s-col>
    </s-row>
    <template v-if="hasVaults">
      <s-row class="vaults-content" :gutter="24">
        <s-col v-for="vault in filteredVaultsData" :key="'vault_' + vault.id" :xs="12" :sm="6" :md="6" :lg="4" :xl="3">
          <s-card
            class="vault"
            border-radius="mini"
            size="medium"
            primary
            clickable
            @click="handleOpenVaultDetails(vault)"
          >
            <div class="vault-title s-flex">
              <pair-token-logo
                :first-token="vault.debtAsset"
                :second-token="vault.lockedAsset"
                size="medium"
                class="vault-title__icon"
              ></pair-token-logo>
              <div class="vault-title__container s-flex-column">
                <h4 class="vault-title__name">{{ getVaultTitle(vault.lockedAsset, vault.debtAsset) }}</h4>
                <position-status :status="selectedTab"></position-status>
              </div>
              <s-button
                type="action"
                size="small"
                alternative
                :tooltip="t('assets.details')"
                :aria-label="t('assets.details')"
              >
                <template #icon>
                  <s-icon name="arrows-chevron-right-rounded-24" size="24"></s-icon>
                </template>
              </s-button>
            </div>
            <s-divider class="vault-title__divider"></s-divider>
            <template v-if="isOpenedVault(vault)">
              <div class="vault-details s-flex">
                <div class="vault-details__item s-flex-column">
                  <p class="p4 vault__label">
                    {{ t('kensetsu.yourCollateral') }}
                    <s-tooltip
                      slot="suffix"
                      border-radius="mini"
                      :content="t('kensetsu.yourCollateralDescription')"
                      placement="top"
                      tabindex="-1"
                    >
                      <s-icon name="info-16" size="11px"></s-icon>
                    </s-tooltip>
                  </p>
                  <template v-if="vault.lockedAsset">
                    <formatted-amount
                      value-can-be-hidden
                      :integer-only="isIntegerAmount(vault.lockedAmount)"
                      :value="format(vault.lockedAmount)"
                      :asset-symbol="vault.lockedAsset.symbol ?? ''"
                    ></formatted-amount>
                    <formatted-amount
                      value-can-be-hidden
                      is-fiat-value
                      :value="formatFiat(vault.lockedAmount, vault.lockedAsset)"
                    ></formatted-amount>
                  </template>
                </div>
                <div class="vault-details__item s-flex-column">
                  <p class="p4 vault__label">
                    {{ t('kensetsu.yourDebt') }}
                    <s-tooltip
                      slot="suffix"
                      border-radius="mini"
                      :content="t('kensetsu.yourDebtDescription')"
                      placement="top"
                      tabindex="-1"
                    >
                      <s-icon name="info-16" size="11px"></s-icon>
                    </s-tooltip>
                  </p>
                  <template v-if="vault.debtAsset">
                    <formatted-amount
                      value-can-be-hidden
                      :integer-only="isIntegerAmount(vault.debt)"
                      :value="format(vault.debt)"
                      :asset-symbol="vault.debtAsset.symbol ?? ''"
                    ></formatted-amount>
                    <formatted-amount
                      value-can-be-hidden
                      is-fiat-value
                      :value="formatFiat(vault.debt, vault.debtAsset)"
                    ></formatted-amount>
                  </template>
                </div>
                <div class="vault-details__item s-flex-column">
                  <p class="p4 vault__label">
                    {{ t('kensetsu.availableToBorrow') }}
                    <s-tooltip
                      slot="suffix"
                      border-radius="mini"
                      :content="t('kensetsu.availableToBorrowDescription')"
                      placement="top"
                      tabindex="-1"
                    >
                      <s-icon name="info-16" size="11px"></s-icon>
                    </s-tooltip>
                  </p>
                  <template v-if="vault.debtAsset">
                    <formatted-amount
                      value-can-be-hidden
                      :integer-only="isIntegerAmount(vault.available)"
                      :value="format(vault.available)"
                      :asset-symbol="vault.debtAsset.symbol ?? ''"
                    ></formatted-amount>
                    <formatted-amount
                      value-can-be-hidden
                      is-fiat-value
                      :value="formatFiat(vault.available, vault.debtAsset)"
                    ></formatted-amount>
                  </template>
                </div>
              </div>
              <s-divider class="vault__divider"></s-divider>
              <div class="vault__ltv s-flex">
                <p class="p4 vault__label">
                  {{ TranslationConsts.LTV }}
                  <s-tooltip
                    slot="suffix"
                    border-radius="mini"
                    :content="t('kensetsu.ltvDescription')"
                    placement="top"
                    tabindex="-1"
                  >
                    <s-icon name="info-16" size="11px"></s-icon>
                  </s-tooltip>
                </p>
                <span class="vault__ltv-value s-flex">
                  <template v-if="vault.ltv && vault.adjustedLtv">
                    {{ format(vault.adjustedLtv) }}%
                    <value-status
                      class="vault__ltv-badge"
                      badge
                      :value="toNumber(vault.ltv)"
                      :get-status="getLtvStatus"
                    >
                      {{ getLtvText(vault.ltv) }}
                    </value-status>
                  </template>
                  <template v-else>n/a</template>
                </span>
              </div>
            </template>
            <div v-else class="vault-details s-flex">
              <div class="vault-details__item centered s-flex-column">
                <p class="p4 vault__label">
                  {{ t('kensetsu.totalCollateralReturned') }}
                  <s-tooltip
                    slot="suffix"
                    border-radius="mini"
                    :content="t('kensetsu.totalCollateralReturnedDescription')"
                    placement="top"
                    tabindex="-1"
                  >
                    <s-icon name="info-16" size="11px"></s-icon>
                  </s-tooltip>
                </p>
                <template v-if="vault.lockedAsset && vault.debtAsset">
                  <formatted-amount
                    value-can-be-hidden
                    :integer-only="isIntegerAmount(vault.returned)"
                    :value="format(vault.returned)"
                    :asset-symbol="vault.lockedAsset.symbol ?? ''"
                  ></formatted-amount>
                  <formatted-amount
                    value-can-be-hidden
                    is-fiat-value
                    :value="formatFiat(vault.returned, vault.lockedAsset)"
                  ></formatted-amount>
                  <s-button
                    class="vault-details__action"
                    size="small"
                    @click.stop="handleCreateSelectedVault(vault.lockedAsset, vault.debtAsset)"
                  >
                    {{ t('kensetsu.reopen') }}
                  </s-button>
                </template>
              </div>
            </div>
          </s-card>
        </s-col>
      </s-row>
      <history-pagination
        class="vaults-pagination"
        :current-page="currentPage"
        :page-amount="pageAmount"
        :total="total"
        :last-page="lastPage"
        @pagination-click="handlePaginationClick"
      ></history-pagination>
      <s-divider class="vaults-divider"></s-divider>
    </template>
    <explore-overall-stats></explore-overall-stats>
    <explore-collaterals
      class="vaults-stats"
      :explore-query="exploreQuery"
      @update-search="exploreQuery = $event"
      @open="handleCreateSelectedVault"
    ></explore-collaterals>
    <div class="vaults-disclaimer s-flex">
      <div class="disclaimer s-flex-column">
        <div class="disclaimer__title s-flex">
          <div class="disclaimer__badge">
            <s-icon class="disclaimer__icon" name="notifications-alert-triangle-24" size="14"></s-icon>
          </div>
          <h4>{{ t('disclaimerTitle') }}</h4>
        </div>
        <p class="disclaimer__description p4">{{ t('kensetsu.disclaimerDescription') }}</p>
        <external-link class="disclaimer__link p4" :title="t('kensetsu.readMore')" :href="link"></external-link>
      </div>
    </div>
    <create-vault-dialog v-model:visible="showCreateVaultDialog"></create-vault-dialog>
  </div>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '@/lib/soraneo-wallet/src/api';

import { ZeroStringValue } from '@/consts';
import { DsBreakpoints, BreakpointClass } from '@/consts/layout';
import { useInternalConnect } from '@/composables/useInternalConnect';
import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { useTablePagination } from '@/composables/useTablePagination';
import { useTranslation } from '@/composables/useTranslation';
import { useAssetsStore } from '@/stores/assets';
import { useSettingsStore } from '@/stores/settings';
import { useVaultStore } from '@/stores/vault';
import { calculateVaultMetrics, type VaultMetrics } from '@/modules/vault/utils/metrics';
import { isAmountValueIntegerOnly } from '@/utils';

import type { VaultState } from '@/stores/vault/types';
import type { Nullable } from '@/types/common';
import type { ResponsiveTab } from '@/types/tabs';
import type { FPNumber } from '@/lib/substrate/math';
import type { RegisteredAccountAsset } from '@/lib/substrate/sdk/assets/types';
import type { Vault } from '@/lib/substrate/sdk/kensetsu/types';
import FormattedAmount from '@/lib/soraneo-wallet/src/components/FormattedAmount.vue';
import ExternalLink from '@/lib/soraneo-wallet/src/components/shared/ExternalLink.vue';
import HistoryPagination from '@/lib/soraneo-wallet/src/components/HistoryPagination.vue';
import CreateVaultDialog from '@/modules/vault/components/CreateVaultDialog.vue';
import ExploreCollaterals from '@/modules/vault/components/ExploreCollaterals.vue';
import ExploreOverallStats from '@/modules/vault/components/ExploreOverallStats.vue';
import PairTokenLogo from '@/components/shared/PairTokenLogo.vue';
import PositionStatus from '@/modules/vault/components/PositionStatus.vue';
import ResponsiveTabs from '@/components/shared/ResponsiveTabs.vue';
import ValueStatus from '@/components/shared/ValueStatusWrapper.vue';
import { LtvTranslations, VaultPageNames, VaultStatuses } from '@/modules/vault/consts';
import { getLtvStatus } from '@/modules/vault/util';
import type { ClosedVault, VaultStatus } from '@/modules/vault/types';

defineOptions({ name: 'VaultsPage' });

type VaultAssets = {
  lockedAsset: Nullable<RegisteredAccountAsset>;
  debtAsset: Nullable<RegisteredAccountAsset>;
};

type OpenedVaultData = Vault & VaultAssets & Pick<VaultMetrics, 'ltv' | 'adjustedLtv' | 'available'>;
type ClosedVaultData = ClosedVault & VaultAssets;
type VaultData = OpenedVaultData | ClosedVaultData;

const link = 'https://medium.com/@shibarimoto/kensetsu-ken-356077ebee78';

const { t, TranslationConsts } = useTranslation();
const { connectSoraWallet, isLoggedIn } = useInternalConnect();
const { getFiatAmountByFPNumber, Zero } = useFormattedAmount();
const router = useRouter();
const settingsStore = useSettingsStore();
const assetsStore = useAssetsStore();

// Pinia's deeply unwrapped type omits private fields from SDK numbers.
const vaultStore = useVaultStore() as VaultState & ReturnType<typeof useVaultStore>;
const showCreateVaultDialog = ref(false);
const selectedTab = ref<VaultStatus>(VaultStatuses.Opened);
const exploreQuery = ref('');

const hasVaults = computed(
  () => isLoggedIn.value && Boolean(vaultStore.accountVaults.length || vaultStore.closedAccountVaults.length)
);
const showDropdown = computed(() =>
  [BreakpointClass.Mobile, BreakpointClass.LargeMobile].includes(settingsStore.screenBreakpointClass as BreakpointClass)
);

/** Resolve both symbols from the same asset catalog for active and historical cards. */
function vaultAssets(vault: Vault | ClosedVault): VaultAssets {
  return {
    lockedAsset: assetsStore.assetDataByAddress(vault.lockedAssetId),
    debtAsset: assetsStore.assetDataByAddress(vault.debtAssetId),
  };
}

const closedVaultsData = computed<ClosedVaultData[]>(() =>
  vaultStore.closedAccountVaults.map((vault) => ({ ...vault, ...vaultAssets(vault) }))
);
const openedVaultsData = computed<OpenedVaultData[]>(() =>
  vaultStore.accountVaults.map((vault) => {
    const id = api.kensetsu.serializeKey(vault.lockedAssetId, vault.debtAssetId);
    const { ltv, adjustedLtv, available } = calculateVaultMetrics({
      vault,
      collateral: vaultStore.collaterals[id],
      averageCollateralPrice: vaultStore.averageCollateralPrices[id] ?? Zero,
      borrowTax: vaultStore.getBorrowTax(vault.debtAssetId),
    });
    return { ...vault, ...vaultAssets(vault), ltv, adjustedLtv, available };
  })
);

const byStatus = {
  [VaultStatuses.Opened]: openedVaultsData,
  [VaultStatuses.Closed]: computed(() =>
    closedVaultsData.value.filter((vault) => vault.status === VaultStatuses.Closed)
  ),
  [VaultStatuses.Liquidated]: computed(() =>
    closedVaultsData.value.filter((vault) => vault.status === VaultStatuses.Liquidated)
  ),
};
const tabs = computed<ResponsiveTab[]>(() =>
  Object.values(VaultStatuses).map((status) => ({
    name: status,
    label: `${t(`kensetsu.status.${status}`)} (${byStatus[status].value.length})`,
  }))
);
const vaultsData = computed<VaultData[]>(() => byStatus[selectedTab.value]?.value ?? openedVaultsData.value);
const total = computed(() => vaultsData.value.length);
const { currentPage, pageAmount, lastPage, startIndex, handlePaginationClick } = useTablePagination(total, 6);
const filteredVaultsData = computed(() =>
  vaultsData.value.slice(startIndex.value, startIndex.value + pageAmount.value)
);

/** Keep two card rows per page and reset only on a size boundary or a change in count. */
const pageSize = computed(() => {
  const width = settingsStore.windowWidth;
  if (width <= DsBreakpoints.sm) return 2;
  if (width <= DsBreakpoints.lg) return 4;
  if (width <= DsBreakpoints.xl) return 6;
  return 8;
});

watch(
  [pageSize, total],
  ([size]) => {
    pageAmount.value = size;
    currentPage.value = 1;
  },
  { immediate: true }
);

/** Even tabs with the same number of vaults start at the first card. */
function handleTabChange(tab: VaultStatus): void {
  selectedTab.value = tab;
  currentPage.value = 1;
}

/** Identifies active Kensetsu vaults that still expose live collateral and debt amounts. */
const isOpenedVault = (vault: VaultData): vault is OpenedVaultData =>
  !('status' in vault) && (vault as OpenedVaultData).lockedAmount !== undefined;

const getVaultTitle = (
  lockedAsset?: Nullable<RegisteredAccountAsset>,
  debtAsset?: Nullable<RegisteredAccountAsset>
): string => {
  if (!(debtAsset && lockedAsset)) return '';
  return `${debtAsset.symbol} / ${lockedAsset.symbol}`;
};

const format = (value?: FPNumber): string => value?.toLocaleString(2) ?? ZeroStringValue;
const isIntegerAmount = (value?: FPNumber): boolean => isAmountValueIntegerOnly(format(value));

const formatFiat = (amount: Nullable<FPNumber>, asset: Nullable<RegisteredAccountAsset>): string => {
  if (!(amount && asset)) return ZeroStringValue;
  return getFiatAmountByFPNumber(amount, asset) ?? ZeroStringValue;
};

const getLtvText = (ltv: FPNumber): string => LtvTranslations[getLtvStatus(ltv.toNumber())];
const toNumber = (value?: FPNumber): number => value?.toNumber() ?? 0;

const handleCreateVault = () => {
  showCreateVaultDialog.value = true;
};

const handleCreateSelectedVault = async (lockedAsset: RegisteredAccountAsset, debtAsset: RegisteredAccountAsset) => {
  await vaultStore.setCollateralTokenAddress(lockedAsset.address);
  await vaultStore.setDebtTokenAddress(debtAsset.address);
  showCreateVaultDialog.value = true;
};

const handleOpenVaultDetails = (vault: VaultData) => {
  router.push({ name: VaultPageNames.VaultDetails, params: { vault: `${vault.id}` } });
};

defineExpose({
  connectSoraWallet,
  handleCreateVault,
  handleCreateSelectedVault,
  handleOpenVaultDetails,
  filteredVaultsData,
  tabs,
  showCreateVaultDialog,
});
</script>

<style lang="scss">
.no-vaults__page-header > .page-header-title.bold {
  line-height: var(--s-size-small);
}
</style>

<style lang="scss" scoped>
.vaults {
  &-container {
    margin-left: 0;
    margin-right: $inner-spacing-big;

    @include tablet(true) {
      margin-right: $inner-spacing-mini;
      margin-left: $inner-spacing-mini;
    }
  }

  &-header {
    @media (max-width: 639px) {
      // responsive breakpoint from DS
      &__action-container {
        flex-direction: column;
      }
    }

    &__action-container {
      justify-content: flex-end;
    }

    &__title,
    &__action {
      margin-bottom: $inner-spacing-medium;
    }

    &__tabs {
      margin-bottom: $inner-spacing-big;
    }

    &__title {
      align-items: center;
      font-size: var(--s-heading2-font-size);
      line-height: 39px;
      font-weight: 400;

      &-icon {
        margin-left: 4px;
      }
    }
  }

  &-stats {
    margin-bottom: $inner-spacing-big;
  }

  &-pagination {
    margin-top: 0;
  }

  &-divider {
    margin-top: $inner-spacing-mini;
  }

  &-disclaimer {
    justify-content: center;
    .disclaimer {
      max-width: $inner-window-width;
      align-items: center;
      &__title {
        align-items: center;
        gap: $inner-spacing-mini;
        margin-bottom: $inner-spacing-medium;

        h4 {
          margin: 0;
          font-size: var(--s-heading4-font-size);
          line-height: 27px;
        }
      }
      &__icon {
        color: white;
      }
      &__badge {
        border-radius: 50%;
        background-color: var(--s-color-status-info);
        padding: 6px $inner-spacing-mini;
        box-shadow: var(--s-shadow-element-pressed);
      }
      &__description {
        font-size: var(--s-font-size-mini);
        line-height: 1.8;
        text-align: center;
      }
      &__link {
        font-size: var(--s-heading6-font-size);
        line-height: 25.2px;
        margin-top: $inner-spacing-mini;
        color: var(--s-color-status-info);
        @include focus-outline;
      }
    }
  }
}

.vault {
  margin-bottom: $inner-spacing-big;
  box-shadow: var(--s-shadow-element-pressed);

  &-title {
    align-items: center;
    justify-content: space-between;

    &__container {
      flex: 1;
      align-items: flex-start;
      margin: 0 $inner-spacing-mini;
    }

    &__name {
      @include text-ellipsis;
    }

    &__divider {
      margin-bottom: 0;
      margin-top: $basic-spacing-small;
    }
  }

  &__label {
    color: var(--s-color-base-content-secondary);
    font-size: var(--s-font-size-extra-small);
  }

  &__divider {
    margin-top: $inner-spacing-small;
    margin-bottom: $inner-spacing-small;
  }

  &__ltv {
    align-items: center;
    justify-content: space-between;

    &-value {
      font-weight: 500;
    }

    &-badge {
      margin-left: $inner-spacing-mini;
    }
  }

  &-details {
    justify-content: space-between;
    flex-wrap: wrap;

    &__item {
      flex: 1 1 50%;
      margin-top: $inner-spacing-small;

      &.centered {
        align-items: center;
      }

      > * {
        line-height: var(--s-line-height-big);
      }
    }

    &__fiat {
      color: var(--s-color-fiat-value);
    }

    &__fiat,
    &__item {
      @include text-ellipsis;
    }

    &__action {
      margin: $inner-spacing-small 0;
    }
  }
}
</style>
