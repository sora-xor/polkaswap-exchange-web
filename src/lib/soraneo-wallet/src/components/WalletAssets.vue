<template>
  <div v-loading="assetsLoading" :class="computedClasses">
    <wallet-assets-headline :assets-fiat-amount="assetsFiatAmount"></wallet-assets-headline>
    <s-scrollbar class="wallet-assets-scrollbar">
      <draggable
        v-if="visibleAssetList.length"
        v-model="visibleAssetList"
        class="wallet-assets__draggable"
        handle=".wallet-assets-dashes"
        item-key="address"
        :move="onMove"
      >
        <template #item="{ element: asset, index }">
          <div class="wallet-assets-item s-flex">
            <div class="wallet-assets-dashes" aria-hidden="true"><div class="wallet-assets-three-dash"></div></div>
            <asset-list-item
              :asset="asset"
              :pinned="isAssetPinned(asset)"
              with-fiat
              :with-tabindex="permissions.showAssetDetails"
              @click="handleOpenAssetDetails(asset)"
              @pin="handlePin"
            >
              <template #value="slotAsset">
                <formatted-amount-with-fiat-value
                  value-can-be-hidden
                  value-class="asset-value"
                  :value="getBalance(slotAsset)"
                  :font-size-rate="FontSizeRate.SMALL"
                  :asset-symbol="slotAsset.symbol"
                  symbol-as-decimal
                  :fiat-value="getTotalFiatBalance(slotAsset)"
                  :fiat-font-size-rate="FontSizeRate.SMALL"
                  :fiat-font-weight-rate="FontWeightRate.SMALL"
                >
                  <s-tooltip
                    v-if="hasRestrictedBalance(slotAsset)"
                    popper-class="wallet-assets-locked-tooltip"
                    wrapper-tag="span"
                    placement="top"
                    tabindex="0"
                    @click.stop
                  >
                    <span class="asset-value-locked p4" :aria-label="getLockedBalanceTooltipLabel(slotAsset)">
                      <s-icon name="lock-16" size="12px"></s-icon>
                      <span> {{ formatSpendableBalance(slotAsset) }} {{ t('assets.balance.transferable') }} </span>
                    </span>
                    <template #content>
                      <div class="asset-value-locked-tooltip" role="tooltip">
                        <div
                          v-for="row in getLockedBalanceTooltipRows(slotAsset)"
                          :key="row.key"
                          class="asset-value-locked-tooltip__row"
                        >
                          <span class="asset-value-locked-tooltip__label">{{ row.label }}</span>
                          <span class="asset-value-locked-tooltip__value">{{ row.value }} {{ slotAsset.symbol }}</span>
                        </div>
                      </div>
                    </template>
                  </s-tooltip>
                </formatted-amount-with-fiat-value>
              </template>
              <template #default="slotAsset">
                <s-button
                  v-if="permissions.sendAssets && !isZeroBalance(slotAsset)"
                  class="wallet-assets__button send"
                  type="action"
                  size="small"
                  alternative
                  :tooltip="t('assets.send')"
                  :aria-label="t('assets.send')"
                  @click.stop="handleAssetSend(slotAsset)"
                >
                  <s-icon name="finance-send-24" size="24"></s-icon>
                </s-button>
                <s-button
                  v-if="permissions.swapAssets && slotAsset.decimals"
                  class="wallet-assets__button swap"
                  type="action"
                  size="small"
                  alternative
                  :tooltip="t('assets.swap')"
                  :aria-label="t('assets.swap')"
                  @click.stop="handleAssetSwap(slotAsset)"
                >
                  <s-icon name="arrows-swap-24" size="24"></s-icon>
                </s-button>
                <s-button
                  v-if="permissions.showAssetDetails"
                  class="wallet-assets__button el-button--details"
                  type="action"
                  size="small"
                  alternative
                  :tooltip="t('assets.details')"
                  :aria-label="t('assets.details')"
                  @click.stop="handleOpenAssetDetails(slotAsset)"
                >
                  <s-icon name="arrows-chevron-right-rounded-24" size="24"></s-icon>
                </s-button>
                <s-tooltip
                  v-if="canHideAsset(asset.address)"
                  wrapper-tag="span"
                  placement="top"
                  show-on-focus
                  :content="t('asset.hide')"
                >
                  <s-button
                    class="wallet-assets__button hide-asset"
                    type="action"
                    size="small"
                    alternative
                    :aria-label="`${t('asset.hide')} ${asset.symbol}`"
                    @click.stop="setAssetHidden(asset.address, true)"
                  >
                    <icon-eye-off aria-hidden="true" width="20" height="20" />
                  </s-button>
                </s-tooltip>
              </template>
            </asset-list-item>
            <s-divider :key="`${index}-divider`" class="wallet-assets-divider"></s-divider>
          </div>
        </template>
        <template #footer>
          <div v-if="showEmptyAssets" class="wallet-assets--empty">{{ t('addAsset.empty') }}</div>
        </template>
      </draggable>
      <div v-else class="wallet-assets__draggable">
        <div v-if="showEmptyAssets" class="wallet-assets--empty">{{ t('addAsset.empty') }}</div>
      </div>
    </s-scrollbar>

    <details v-if="hiddenAssets.length" class="wallet-assets-hidden">
      <summary>{{ t('asset.hidden') }} ({{ hiddenAssets.length }})</summary>
      <ul>
        <li v-for="asset in hiddenAssets" :key="asset.address">
          <strong>{{ asset.symbol }}</strong>
          <token-address :address="asset.address" :show-name="false" />
          <s-button
            type="link"
            size="small"
            :aria-label="`${t('filter.show')} ${asset.symbol}`"
            @click="setAssetHidden(asset.address, false)"
          >
            {{ t('filter.show') }}
          </s-button>
        </li>
      </ul>
    </details>

    <s-button
      v-if="permissions.addAssets"
      class="wallet-assets-add s-typography-button--medium"
      @click="handleOpenAddAsset"
    >
      {{ t('addAssetText') }}
    </s-button>
  </div>
</template>

<script lang="ts">
import { api, FPNumber } from '@/lib/substrate/sdk';
import { BalanceType } from '@/lib/substrate/sdk/assets/consts';
import isEmpty from 'lodash/fp/isEmpty';
import { computed } from 'vue';
import draggable from 'vuedraggable';

import type { WalletNavigationTarget } from '@/platform/wallet/navigation';
import { normalizeCodecBalanceValue } from '@/utils/asset-formatting';
import { useFormattedAmount } from '../composables/useFormattedAmount';
import { useLoading } from '../composables/useLoading';
import { useWalletTranslation } from '../composables/useWalletTranslation';
import { useWalletStore } from '@/stores/wallet';
import { IconEyeOff } from '@/lib/soramitsu-ui/components/icons';
import { canHideAsset } from '@/stores/wallet/assetVisibility';

import { RouteNames, HiddenValue, WalletFilteringOptions } from '../consts';
import { mergeVisibleAssetOrder } from './walletAssetsOrder';

import AssetListItem from './AssetListItem.vue';
import FormattedAmountWithFiatValue from './FormattedAmountWithFiatValue.vue';
import TokenAddress from './TokenAddress.vue';
import WalletAssetsHeadline from './WalletAssetsHeadline.vue';

import type { WalletAssetFilters, WalletPermissions } from '../consts';
import type { AccountAsset, AccountBalance, Whitelist } from '@/lib/substrate/sdk/assets/types';

type AccountBalanceKey = keyof Pick<
  AccountBalance,
  'bonded' | 'free' | 'frozen' | 'locked' | 'reserved' | 'total' | 'transferable'
>;
type LockedBalanceTooltipRow = {
  key: AccountBalanceKey;
  label: string;
  value: string;
};

type DraggableMoveEvent<T> = {
  draggedContext: { element: T };
  relatedContext: { element: T };
};

export default {
  components: {
    AssetListItem,
    IconEyeOff,
    FormattedAmountWithFiatValue,
    TokenAddress,
    WalletAssetsHeadline,
    draggable,
  },
  emits: ['swap'],
  setup(_props, { emit }) {
    const walletStore = useWalletStore();
    const { loading } = useLoading();
    const {
      getAssetFiatPrice,
      getFPNumberFromCodec,
      formatCodecNumber,
      isCodecZero,
      getFiatBalance,
      FontSizeRate,
      FontWeightRate,
    } = useFormattedAmount();
    const fiatPriceObject = computed(() => walletStore.fiatPriceObject);
    const { t } = useWalletTranslation();

    const accountAssets = computed(() => walletStore.accountAssets);
    const shouldBalanceBeHidden = computed(() => Boolean(walletStore.shouldBalanceBeHidden));
    const permissions = computed(() => walletStore.permissions);
    const filters = computed(() => walletStore.filters);
    const whitelist = computed(() => walletStore.whitelist);
    const accountAssetsLoading = computed(() => walletStore.accountAssetsLoading);
    const accountAssetsLoaded = computed(() => walletStore.accountAssetsLoaded);
    const waitingForAccountAssets = computed(() => Boolean(walletStore.isLoggedIn) && !accountAssetsLoaded.value);
    const assetsLoading = computed(() => loading.value || accountAssetsLoading.value || waitingForAccountAssets.value);
    const isAssetPinned = computed(() => walletStore.isAssetPinned);
    const assetList = computed<Array<AccountAsset>>({
      get: () => {
        return [...accountAssets.value].sort((a, b) => {
          const aPinned = Number(isAssetPinned.value(a));
          const bPinned = Number(isAssetPinned.value(b));

          return bPinned - aPinned;
        });
      },
      set: (sortedAccountAssets: Array<AccountAsset>) => {
        if (!sortedAccountAssets.length) return;

        const pinnedAssetAddresses = sortedAccountAssets.reduce<string[]>((acc, asset) => {
          if (isAssetPinned.value(asset)) acc.push(asset.address);
          return acc;
        }, []);
        setMultiplePinnedAssets(pinnedAssetAddresses);

        const assetsAddresses = sortedAccountAssets.map((asset) => asset.address);
        api.assets.accountAssetsAddresses = assetsAddresses;
        setAccountAssets(sortedAccountAssets);
        void walletStore.subscribeOnAccountAssets();
      },
    });
    const visibleAssetList = computed<Array<AccountAsset>>({
      get: () => assetList.value.filter((asset: AccountAsset) => showAsset(asset)),
      set: (sortedVisibleAssets: Array<AccountAsset>) => {
        assetList.value = mergeVisibleAssetOrder(assetList.value, sortedVisibleAssets, showAsset);
      },
    });
    const hiddenAssets = computed(() =>
      assetList.value.filter((asset) => walletStore.hiddenAssetAddresses.has(asset.address))
    );
    const assetsAreHidden = computed(() => visibleAssetList.value.length === 0);
    const showEmptyAssets = computed(() => assetsAreHidden.value && !assetsLoading.value);
    const formattedAccountAssets = computed(() =>
      accountAssets.value.filter((asset) => asset.balance && hasCodecBalanceValue(asset.balance.total))
    );
    const assetsFiatAmount = computed<Nullable<string>>(() => {
      // An empty account is only worth zero after its first balance fetch settles.
      if (assetsLoading.value && !formattedAccountAssets.value.length) {
        return null;
      }
      if (isEmpty(fiatPriceObject.value)) {
        return null;
      }
      if (!formattedAccountAssets.value.length) {
        return '0';
      }
      const fiatAmount = formattedAccountAssets.value.reduce((sum: FPNumber, asset: AccountAsset) => {
        const price = getAssetFiatPrice(asset);
        const totalBalance = getCodecBalanceValue(asset, 'total');
        return price
          ? sum.add(getFPNumberFromCodec(totalBalance, asset.decimals).mul(FPNumber.fromCodecValue(price)))
          : sum;
      }, new FPNumber(0));
      return fiatAmount ? fiatAmount.toLocaleString() : null;
    });
    const computedClasses = computed(() => {
      const baseClass = 'wallet-assets';
      const classes = [baseClass];

      if (assetsFiatAmount.value) {
        classes.push(`${baseClass}--fiat`);
      }

      return classes.concat('s-flex').join(' ');
    });

    function setAccountAssets(assets: AccountAsset[]): void {
      walletStore.setAccountAssets(assets);
    }

    function setPinnedAsset(asset: AccountAsset): void {
      walletStore.setPinnedAsset(asset);
    }

    function removePinnedAsset(asset: AccountAsset): void {
      walletStore.removePinnedAsset(asset);
    }

    function setMultiplePinnedAssets(assetAddresses: string[]): void {
      walletStore.setMultiplePinnedAssets(assetAddresses);
    }

    function navigate(options: WalletNavigationTarget): void {
      walletStore.navigate(options);
    }

    function onMove(event: DraggableMoveEvent<AccountAsset>): boolean {
      const draggedItem = event.draggedContext.element;
      const targetItem = event.relatedContext.element;

      const draggedIsPinned = isAssetPinned.value(draggedItem);
      const targetIsPinned = isAssetPinned.value(targetItem);

      if (draggedIsPinned && !targetIsPinned) {
        return false;
      }
      if (!draggedIsPinned && targetIsPinned) {
        return false;
      }
      return true;
    }

    /**
     * Validates codec balance values without coercing them through native numbers.
     */
    function hasCodecBalanceValue(value: unknown): value is AccountBalance[AccountBalanceKey] {
      return normalizeCodecBalanceValue(value) !== null;
    }

    /**
     * Returns a safe codec balance so incomplete SDK records still render a token amount.
     */
    function getCodecBalanceValue(
      asset: AccountAsset,
      balanceKey: AccountBalanceKey
    ): AccountBalance[AccountBalanceKey] {
      const value = asset.balance?.[balanceKey];

      return (normalizeCodecBalanceValue(value) ?? '0') as AccountBalance[AccountBalanceKey];
    }

    /** Formats the total amount owned so incoming funds remain visible even while restricted. */
    function getBalance(asset: AccountAsset): string {
      return formatCodecNumber(getCodecBalanceValue(asset, 'total'), asset.decimals);
    }

    /** Keeps transfer actions tied to the safe, spendable portion of the balance. */
    function isZeroBalance(asset: AccountAsset): boolean {
      return isCodecZero(getCodecBalanceValue(asset, 'transferable'), asset.decimals);
    }

    /** Returns whether the asset has any owned funds that are currently unavailable. */
    function hasRestrictedBalance(asset: AccountAsset): boolean {
      return !isCodecZero(getCodecBalanceValue(asset, 'locked'), asset.decimals);
    }

    /** Formats spendable funds for the lock chip while respecting privacy mode. */
    function formatSpendableBalance(asset: AccountAsset): string {
      if (shouldBalanceBeHidden.value) {
        return HiddenValue;
      }
      return formatCodecNumber(getCodecBalanceValue(asset, 'transferable'), asset.decimals);
    }

    /** Returns fiat value for the same total-owned amount shown as the row's primary balance. */
    function getTotalFiatBalance(asset: AccountAsset): Nullable<string> {
      return getFiatBalance(asset, BalanceType.Total);
    }

    /** Formats a tooltip balance while respecting hidden-balance privacy mode. */
    function formatTooltipBalance(asset: AccountAsset, balanceKey: AccountBalanceKey): string {
      if (shouldBalanceBeHidden.value) {
        return HiddenValue;
      }
      return formatCodecNumber(getCodecBalanceValue(asset, balanceKey), asset.decimals);
    }

    /**
     * Returns the display label for a balance type in the locked-balance tooltip. The wallet catalog
     * cannot resolve app-only keys, so the governance/staking hint lives on the asset details page.
     */
    function getTooltipBalanceLabel(balanceKey: AccountBalanceKey): string {
      return t(`assets.balance.${balanceKey}`);
    }

    /** Omits zero component rows while keeping summary rows stable. */
    function shouldShowTooltipBalance(asset: AccountAsset, balanceKey: AccountBalanceKey): boolean {
      if (['total', 'transferable', 'free'].includes(balanceKey)) {
        return true;
      }
      return !isCodecZero(getCodecBalanceValue(asset, balanceKey), asset.decimals);
    }

    /** Builds the hover/focus breakdown for locked balances in the asset row. */
    function getLockedBalanceTooltipRows(asset: AccountAsset): LockedBalanceTooltipRow[] {
      const balanceKeys: AccountBalanceKey[] = ['total', 'transferable', 'free', 'frozen', 'reserved', 'bonded'];

      return balanceKeys.reduce<LockedBalanceTooltipRow[]>((rows, balanceKey) => {
        if (!shouldShowTooltipBalance(asset, balanceKey)) {
          return rows;
        }

        rows.push({
          key: balanceKey,
          label: getTooltipBalanceLabel(balanceKey),
          value: formatTooltipBalance(asset, balanceKey),
        });
        return rows;
      }, []);
    }

    /** Provides an accessible text equivalent for the locked-balance breakdown. */
    function getLockedBalanceTooltipLabel(asset: AccountAsset): string {
      return getLockedBalanceTooltipRows(asset)
        .map((row) => `${row.label}: ${row.value} ${asset.symbol}`)
        .join('; ');
    }

    function handleAssetSwap(asset: AccountAsset): void {
      emit('swap', asset);
    }

    function handleAssetSend(asset: AccountAsset): void {
      navigate({ name: RouteNames.WalletSend, params: { asset } });
    }

    /** Let the logo, amounts, name and empty row space use the same navigation as the chevron. */
    function handleOpenAssetDetails(asset: AccountAsset): void {
      if (!permissions.value.showAssetDetails) return;
      navigate({ name: RouteNames.WalletAssetDetails, params: { asset } });
    }

    function handleOpenAddAsset(): void {
      navigate({ name: RouteNames.AddAsset });
    }

    function handlePin(asset: AccountAsset): void {
      if (isAssetPinned.value(asset)) {
        removePinnedAsset(asset);
      } else {
        setPinnedAsset(asset);
      }
    }

    function showAsset(asset: AccountAsset): boolean {
      if (walletStore.hiddenAssetAddresses.has(asset.address)) return false;

      const tokenType = (filters.value as WalletAssetFilters).option;
      const showWhitelistedOnly = (filters.value as WalletAssetFilters).verifiedOnly;
      const hideZeroBalance = (filters.value as WalletAssetFilters).zeroBalance;

      const isNft = api.assets.isNft(asset);
      const isWhitelisted = api.assets.isWhitelist(asset, whitelist.value as Whitelist);
      const hasZeroBalance = isCodecZero(getCodecBalanceValue(asset, 'total'), asset.decimals);

      if (tokenType === WalletFilteringOptions.Currencies && isNft) {
        return false;
      }

      if (tokenType === WalletFilteringOptions.NFT && !isNft) {
        return false;
      }

      if (!isWhitelisted && showWhitelistedOnly) {
        return false;
      }

      if (hideZeroBalance && hasZeroBalance) {
        return false;
      }

      return true;
    }

    return {
      draggable,
      assetsLoading,
      t,
      FontSizeRate,
      FontWeightRate,
      shouldBalanceBeHidden,
      permissions,
      filters,
      whitelist,
      isAssetPinned: isAssetPinned.value,
      assetList,
      visibleAssetList,
      hiddenAssets,
      canHideAsset,
      setAssetHidden: walletStore.setAssetHidden,
      assetsAreHidden,
      showEmptyAssets,
      computedClasses,
      assetsFiatAmount,
      getBalance,
      isZeroBalance,
      hasRestrictedBalance,
      formatSpendableBalance,
      getTotalFiatBalance,
      getLockedBalanceTooltipRows,
      getLockedBalanceTooltipLabel,
      handleAssetSwap,
      handleAssetSend,
      handleOpenAssetDetails,
      handleOpenAddAsset,
      handlePin,
      showAsset,
      onMove,
    };
  },
};
</script>

<style lang="scss">
$padding: 5px;

.sortable {
  &-ghost {
    opacity: 0.5;
  }
  &-drag {
    .wallet-assets-divider {
      display: none;
    }
  }
}

.wallet-assets {
  --s-asset-item-height--fiat: 76px;

  &-item {
    position: relative;
    background-color: var(--s-color-utility-surface);
    border: 1px solid transparent;
    border-radius: 8px;
    transition:
      background-color 150ms ease,
      border-color 150ms ease,
      transform 150ms ease;

    &:hover,
    &:focus-within {
      border-color: var(--s-color-base-border-primary);
      background-color: var(--s-color-utility-body);
      transform: translateY(-1px);
    }
  }

  &-dashes {
    position: absolute;
    top: 25%;
    left: 12px;
    height: 50%;
    width: 10px;
    cursor: grab;
    z-index: 1;
    opacity: 0.65;
  }

  &-three-dash {
    @include three-dashes(50%);

    &::before {
      content: '';
      @include three-dashes($padding);
    }

    &::after {
      content: '';
      @include three-dashes(calc(#{$padding} * -1));
    }
  }

  &-list {
    @include asset-list($basic-spacing-big, $basic-spacing-big);
  }

  &-scrollbar {
    $dirty-hack-for-users: 32px; // Who doesn't understand that this list is scrollable

    @include scrollbar(
      $basic-spacing-big,
      $height: calc(var(--s-asset-item-height--fiat) * 3 + #{$dirty-hack-for-users})
    );
  }

  &--empty {
    margin-top: calc(var(--s-basic-spacing) * 2);
    text-align: center;
    color: var(--s-color-base-content-secondary);
    font-size: var(--s-font-size-mini);
    font-weight: 300;
    line-height: var(--s-line-height-medium);
    letter-spacing: var(--s-letter-spacing-small);
  }

  .asset {
    gap: 6px;
    box-sizing: border-box;
    height: auto;
    min-height: var(--s-asset-item-height--fiat);
    padding: 8px 12px 8px 34px;

    .logo {
      flex: 0 0 auto;
      margin-left: 0;
    }

    .formatted-amount {
      display: block;
      width: 100%;
      line-height: var(--s-line-height-reset);
      &__container {
        justify-content: flex-start;
        max-width: 100%;
        min-width: 0;
        text-align: left;
      }
      &--fiat-value {
        margin-top: $basic-spacing-extra-mini;
        color: var(--s-color-fiat-value);
        font-size: var(--s-font-size-extra-small);
        font-weight: 400;
        letter-spacing: 0;
        line-height: var(--s-line-height-mini);
      }
    }

    &-description {
      min-width: 0;
      flex: 1 1 auto;
      width: auto;
      padding: 0 10px 0 0;
    }

    &-value {
      height: auto;
      max-width: 100%;
      overflow: visible;
      overflow-wrap: anywhere;
      font-size: var(--s-font-size-small);
      font-weight: 700;
      letter-spacing: 0;
      line-height: var(--s-line-height-small);
      text-overflow: clip;
      white-space: normal;
      word-break: normal;

      .formatted-amount__value {
        display: inline;
        overflow: visible;
        overflow-wrap: anywhere;
        text-overflow: clip;
        white-space: normal;
        word-break: normal;
      }

      &-locked {
        margin-left: $basic-spacing-tiny;
      }
      .formatted-amount__decimal {
        display: inline-block;
        font-weight: 500;
        white-space: nowrap;
      }
    }

    &-info {
      display: flex;
      align-items: baseline;
      min-width: 0;
      max-width: 100%;
      overflow: hidden;
      margin-top: $basic-spacing-extra-mini;
      color: var(--s-color-base-content-primary);
      font-size: var(--s-font-size-mini);
      line-height: var(--s-line-height-reset);
      text-overflow: ellipsis;
      white-space: nowrap;

      .token-address__name {
        flex: 1 1 auto;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .token-address__value {
        flex: 0 0 auto;
        min-width: max-content;
      }
    }
  }
}

@media (max-width: 640px) {
  .wallet-assets {
    --s-asset-item-height--fiat: 74px;

    &-dashes {
      display: none;
    }

    .asset {
      gap: 8px;
      padding: 8px 10px;

      .logo .asset-logo--big {
        width: 42px;
        min-width: 42px;
        height: 42px;
        min-height: 42px;
        font-size: 28px;
        line-height: 42px;
      }

      &-description {
        padding-right: 2px;
      }

      &-value {
        font-size: var(--s-font-size-mini);
        line-height: var(--s-line-height-mini);
      }

      &-info {
        font-size: var(--s-font-size-extra-small);
      }
    }
  }
}

@media (max-width: 360px) {
  .wallet-assets .asset {
    gap: 4px;
    padding-inline: 6px;

    &-info {
      flex-wrap: wrap;
    }
  }
}

.wallet-assets-locked-tooltip {
  .asset-value-locked-tooltip {
    min-width: 190px;

    &__row {
      display: flex;
      justify-content: space-between;
      gap: 16px;

      & + & {
        margin-top: 4px;
      }
    }

    &__label {
      // The tooltip body is an inverted surface (light in Noir), so theme text tokens are unreadable here.
      color: inherit;
      opacity: 0.75;
      white-space: nowrap;
    }

    &__value {
      font-weight: 600;
      text-align: right;
      white-space: nowrap;
    }
  }
}
</style>

<style scoped lang="scss">
.wallet-assets {
  flex-direction: column;
  margin-top: 16px;

  .asset {
    &-value-locked {
      display: inline-flex;
      align-items: center;
      background-color: var(--s-color-base-content-secondary);
      color: var(--s-color-base-on-accent);
      padding: 2px 7px;
      line-height: 1.2;
      border-radius: var(--s-border-radius-mini);
      max-width: 100%;
      > .s-icon-lock-16 {
        flex: 0 0 auto;
        color: var(--s-color-base-on-accent);
      }
      > span {
        min-width: 0;
        margin-left: #{$basic-spacing-mini};
        // Wrap "Spendable" under the amount in narrow rows instead of spilling past the pill.
        white-space: normal;
      }
    }
  }

  &-add {
    align-self: center;
    width: min(320px, 100%);
    margin-top: 14px;
    margin-bottom: max(8px, env(safe-area-inset-bottom, 0px));
    border-radius: 8px;

    :deep(.s-button__text) {
      letter-spacing: 0 !important;
    }
  }

  &-hidden {
    margin-top: 8px;
    font-size: var(--s-font-size-small);

    summary {
      padding: 8px 0;
      color: var(--s-color-action-text);
      cursor: pointer;
    }

    ul {
      max-height: 160px;
      overflow-y: auto;
      margin: 0;
      padding: 0;
    }

    li {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 4px 0;
    }

    strong {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    button {
      margin-inline-start: auto;
    }
  }

  &__draggable {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 10px;
    padding-bottom: 10px;
  }

  &__button {
    width: 32px;
    min-width: 32px;
    height: 32px;
    min-height: 32px;
    border-color: var(--s-color-base-border-primary);
    background: var(--s-color-utility-surface);
    box-shadow: none;
    color: var(--s-color-base-content-secondary);
    transition:
      background-color 150ms ease,
      border-color 150ms ease,
      color 150ms ease,
      transform 150ms ease;

    & + & {
      margin-left: 0;
    }

    &:hover,
    &:focus {
      border-color: var(--s-color-theme-accent);
      background: var(--s-color-utility-body);
      color: var(--s-color-theme-accent);
      transform: translateY(-1px);
    }
  }

  &-divider {
    display: none;
  }

  &-item {
    display: flex;
    flex-direction: column;
  }
}

@media (max-width: 640px) {
  .wallet-assets {
    &__button {
      width: 30px;
      min-width: 30px;
      height: 30px;
      min-height: 30px;
    }

    &-add {
      align-self: stretch;
      width: auto;
      margin-top: 12px;
    }
  }

  .wallet-assets__button.send,
  .wallet-assets__button.swap {
    display: none;
  }

  .wallet-assets :deep(.pin) {
    display: none;
  }
}
</style>
