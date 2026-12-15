<template>
  <wallet-base :title="headerTitle" show-back :reset-focus="hasResetFocus" @back="handleBack">
    <template v-if="!selectedTransaction">
      <s-card class="asset-details" primary>
        <div class="asset-details-container s-flex">
          <nft-details
            v-if="isNft"
            is-asset-details
            :content-link="nftContentLink"
            :token-name="asset.name"
            :token-symbol="asset.symbol"
            :token-description="asset.description"
            @click-details="handleClickNftDetails"
          ></nft-details>
          <template v-else>
            <token-logo :token="asset" size="bigger"></token-logo>
            <span class="asset-details-balance-label p4">{{ t('assets.balance.total') }}</span>
            <div
              v-button
              :style="balanceStyles"
              :class="balanceDetailsClasses"
              tabindex="0"
              :aria-label="t('assets.balance.breakdown')"
              :aria-expanded="wasBalanceDetailsClicked"
              aria-controls="asset-balance-breakdown"
              @click="handleClickDetailedBalance()"
            >
              <formatted-amount
                value-can-be-hidden
                symbol-as-decimal
                :value="balance"
                :font-size-rate="FontSizeRate.SMALL"
                :asset-symbol="asset.symbol"
              >
                <s-icon name="chevron-down-rounded-16" size="18"></s-icon>
              </formatted-amount>
            </div>
          </template>
          <formatted-amount
            v-if="price && !isNft"
            value-can-be-hidden
            is-fiat-value
            :value="getSafeFiatBalance(BalanceType.Total)"
            :font-size-rate="FontSizeRate.MEDIUM"
          ></formatted-amount>
          <div
            v-if="!isNft"
            :class="['asset-details-availability', { 'asset-details-availability--restricted': hasRestrictedBalance }]"
            role="group"
            :aria-label="t('assets.balance.transferable')"
          >
            <span class="asset-details-availability__label p4">{{ t('assets.balance.transferable') }}</span>
            <formatted-amount
              value-can-be-hidden
              symbol-as-decimal
              :value="spendableBalance"
              :font-size-rate="FontSizeRate.MEDIUM"
              :font-weight-rate="FontWeightRate.SMALL"
              :asset-symbol="asset.symbol"
            ></formatted-amount>
          </div>
          <div v-if="isXorFullyRestricted" class="asset-details-restriction-note p4" role="note">
            <s-icon name="lock-16" size="16px"></s-icon>
            <span>{{ t('assets.balance.xorFullyRestricted', { symbol: asset.symbol }) }}</span>
          </div>
          <div class="asset-details-actions">
            <wallet-asset-action
              v-for="operation in operations"
              :key="operation.type"
              :class="['asset-details-action', operation.type]"
              :icon="operation.icon"
              :disabled="isOperationDisabled(operation.type)"
              :aria-label="getOperationTooltip(operation)"
              @click="handleOperation(operation.type)"
            />

            <qr-code-scan-button @change="parseQrCodeValue">
              <template #trigger="{ expanded }">
                <wallet-asset-action
                  icon="basic-scan-24"
                  :aria-label="t('code.upload')"
                  aria-haspopup="menu"
                  :aria-expanded="expanded"
                />
              </template>
            </qr-code-scan-button>

            <wallet-asset-action
              icon="finance-receive-show-QR-24"
              :aria-label="t('code.receive')"
              @click="receiveByQrCode(asset)"
            />
          </div>
          <s-button
            v-if="canHideAsset(asset.address)"
            class="asset-details-hide"
            type="link"
            size="small"
            @click="handleHideAsset"
          >
            <template #icon><icon-eye-off aria-hidden="true" width="18" height="18" /></template>
            {{ t('asset.hide') }}
          </s-button>
          <transition v-if="!isNft" name="fadeHeight">
            <div v-show="wasBalanceDetailsClicked" id="asset-balance-breakdown" class="asset-details-breakdown">
              <div class="asset-details-balance-info">
                <template v-for="balanceGroup in balanceTypes">
                  <div
                    v-for="balanceType in Array.isArray(balanceGroup) ? balanceGroup : [balanceGroup]"
                    :key="balanceType"
                    class="balance s-flex p4"
                  >
                    <div :class="['balance-label', { 'balance-label--total': balanceType === BalanceType.Total }]">
                      <template v-if="Array.isArray(balanceGroup)"> - </template>
                      {{ t(`assets.balance.${balanceType}`) }}
                    </div>
                    <formatted-amount-with-fiat-value
                      value-can-be-hidden
                      value-class="balance-value"
                      :value="formatBalance(balanceType)"
                      :font-size-rate="FontSizeRate.MEDIUM"
                      :font-weight-rate="FontWeightRate.SMALL"
                      :asset-symbol="asset.symbol"
                      :fiat-value="getSafeFiatBalance(balanceType)"
                      fiat-format-as-value
                      with-left-shift
                    ></formatted-amount-with-fiat-value>
                  </div>
                </template>
              </div>
            </div>
          </transition>
        </div>
      </s-card>
      <transition v-if="isNft" name="fadeHeight">
        <div v-show="wasNftDetailsClicked" class="asset-details-nft-container">
          <div class="info-line-container">
            <info-line :label="t('createToken.nft.supply.quantity')" :value="balance"></info-line>
            <info-line
              v-button
              class="external-link"
              :label="t('createToken.nft.source.label')"
              :value="displayedNftContentLink"
              :value-tooltip="nftLinkTooltipText"
              @click.stop="handleCopyNftLink"
            ></info-line>
          </div>
        </div>
      </transition>
    </template>
    <wallet-transaction-details v-else></wallet-transaction-details>
    <wallet-history v-show="!selectedTransaction" :asset="asset"></wallet-history>
  </wallet-base>
</template>

<script lang="ts">
import { XOR, BalanceType } from '@/lib/substrate/sdk/assets/consts';
import { computed, onMounted, ref } from 'vue';

import { getWalletCurrentParams, type WalletNavigationTarget } from '@/platform/wallet/navigation';
import { normalizeCodecBalanceValue } from '@/utils/asset-formatting';
import { useCopyAddress } from '../composables/useCopyAddress';
import { useFormattedAmount } from '../composables/useFormattedAmount';
import { useOperations } from '../composables/useOperations';
import { useQrCodeParser } from '../composables/useQrCodeParser';
import { api } from '../api';
import { useWalletStore } from '@/stores/wallet';
import { IconEyeOff } from '@/lib/soramitsu-ui/components/icons';
import { canHideAsset } from '@/stores/wallet/assetVisibility';

import { RouteNames } from '../consts';
import { Operations } from '../types/common';
import { copyToClipboard, delay, shortenValue } from '../util';
import { IpfsStorage } from '../util/ipfsStorage';

import FormattedAmount from './FormattedAmount.vue';
import FormattedAmountWithFiatValue from './FormattedAmountWithFiatValue.vue';
import InfoLine from './InfoLine.vue';
import NftDetails from './NftDetails.vue';
import QrCodeScanButton from './QrCode/QrCodeScanButton.vue';
import TokenLogo from './TokenLogo.vue';
import WalletAssetAction from './WalletAssetAction.vue';
import WalletBase from './WalletBase.vue';
import WalletHistory from './WalletHistory.vue';
import WalletTransactionDetails from './WalletTransactionDetails.vue';

import type { WalletPermissions } from '../consts';
import type { CodecString, AccountHistory, HistoryItem } from '@/lib/substrate/sdk';
import type { AccountAsset } from '@/lib/substrate/sdk/assets/types';

interface Operation {
  type: Operations;
  icon: string;
}

export default {
  components: {
    IconEyeOff,
    WalletAssetAction,
    WalletBase,
    FormattedAmount,
    FormattedAmountWithFiatValue,
    WalletHistory,
    WalletTransactionDetails,
    QrCodeScanButton,
    NftDetails,
    InfoLine,
    TokenLogo,
  },
  emits: Object.values(Operations),
  setup(_props, { emit }) {
    const walletStore = useWalletStore();
    const { t, getTitle } = useOperations();
    const {
      getAssetFiatPrice,
      formatCodecNumber,
      isCodecZero,
      getFiatAmountByCodecString,
      FontSizeRate,
      FontWeightRate,
    } = useFormattedAmount();
    const { parseQrCodeValue, receiveByQrCode } = useQrCodeParser();

    const balanceTypes: Array<BalanceType | BalanceType[]> = [
      BalanceType.Total,
      BalanceType.Transferable,
      [BalanceType.Free, BalanceType.Frozen, BalanceType.Reserved, BalanceType.Bonded],
    ];
    const wasBalanceDetailsClicked = ref(false);
    const wasNftLinkCopied = ref(false);
    const wasNftDetailsClicked = ref(false);
    const nftContentLink = ref('');

    const permissions = computed(() => walletStore.permissions);
    const accountAssets = computed(() => walletStore.accountAssets);
    const history = computed(() => walletStore.history);
    const selectedTransaction = computed(() => walletStore.selectedTransaction);
    const currentRouteParams = computed<Record<string, AccountAsset>>(() => {
      return getWalletCurrentParams<Record<string, AccountAsset>>();
    });
    const asset = computed<AccountAsset>(() => {
      return (
        accountAssets.value.find(({ address }) => address === currentRouteParams.value.asset.address) ||
        currentRouteParams.value.asset
      );
    });
    /** Returns a nonnegative codec balance even while a legacy negative snapshot is still in memory. */
    function getBalanceValue(balanceType: BalanceType): CodecString {
      return (normalizeCodecBalanceValue(asset.value.balance?.[balanceType]) ?? '0') as CodecString;
    }

    const hasResetFocus = computed(() =>
      selectedTransaction.value && selectedTransaction.value.id
        ? selectedTransaction.value.id.toString()
        : wasBalanceDetailsClicked.value.toString()
    );
    const isNft = computed(() => api.assets.isNft(asset.value));
    const headerTitle = computed(() => {
      if (!selectedTransaction.value) return asset.value.name;

      return getTitle(selectedTransaction.value as HistoryItem);
    });
    const nftLinkTooltipText = computed(() =>
      wasNftLinkCopied.value ? t('copiedText') : t('createToken.nft.link.copyLink')
    );
    const displayedNftContentLink = computed(() => {
      if (!nftContentLink.value) return '';
      const hostname = IpfsStorage.getStorageHostname(nftContentLink.value);
      const path = IpfsStorage.getIpfsPath(nftContentLink.value);
      return shortenValue(hostname + '/ipfs/' + path, 25);
    });
    const operations = computed<Array<Operation>>(() => {
      const list: Array<Operation> = [];
      const divisible = !!asset.value.decimals;

      if ((permissions.value as WalletPermissions).sendAssets) {
        list.push({ type: Operations.Send, icon: 'finance-send-24' });
      }
      if ((permissions.value as WalletPermissions).swapAssets && divisible) {
        list.push({ type: Operations.Swap, icon: 'arrows-swap-24' });
      }
      if ((permissions.value as WalletPermissions).addLiquidity && divisible) {
        list.push({ type: Operations.Liquidity, icon: 'basic-drop-24' });
      }
      if ((permissions.value as WalletPermissions).bridgeAssets && divisible) {
        list.push({ type: Operations.Bridge, icon: 'grid-block-distribute-vertically-24' });
      }

      return list;
    });
    const price = computed<Nullable<CodecString>>(() => getAssetFiatPrice(asset.value));
    const balance = computed(() => formatCodecNumber(getBalanceValue(BalanceType.Total), asset.value.decimals));
    const spendableBalance = computed(() =>
      formatCodecNumber(getBalanceValue(BalanceType.Transferable), asset.value.decimals)
    );
    const isEmptyBalance = computed(() => isCodecZero(getBalanceValue(BalanceType.Transferable), asset.value.decimals));
    const hasRestrictedBalance = computed(
      () => !isCodecZero(getBalanceValue(BalanceType.Locked), asset.value.decimals)
    );
    const balanceStyles = computed(() => {
      const balanceLength = balance.value.length;
      let fontSize = 30;
      if (balanceLength > 35) {
        fontSize = 14;
      } else if (balanceLength > 24 && balanceLength <= 35) {
        fontSize = 16;
      } else if (balanceLength > 17 && balanceLength <= 24) {
        fontSize = 20;
      }
      return { fontSize: `${fontSize}px` };
    });
    const isXor = computed(() => asset.value.address === XOR.address);
    const isXorFullyRestricted = computed(
      () =>
        isXor.value &&
        !isCodecZero(getBalanceValue(BalanceType.Total), asset.value.decimals) &&
        isCodecZero(getBalanceValue(BalanceType.Transferable), asset.value.decimals) &&
        !isCodecZero(getBalanceValue(BalanceType.Frozen), asset.value.decimals)
    );
    const balanceDetailsClasses = computed<Array<string>>(() => {
      const cssClasses: Array<string> = ['asset-details-balance', 'asset-details-balance--clickable', 'd2'];
      if (wasBalanceDetailsClicked.value) {
        cssClasses.push('asset-details-balance--clicked');
      }
      return cssClasses;
    });

    const resetTxDetailsId = (): void => {
      walletStore.resetTxDetailsId();
    };

    const navigate = (options: WalletNavigationTarget): void => {
      walletStore.navigate(options);
    };

    const setNftMeta = async (): Promise<void> => {
      const ipfsPath = asset.value.content as string;
      nftContentLink.value = IpfsStorage.constructFullIpfsUrl(ipfsPath);
    };

    const handleClickNftDetails = (): void => {
      wasNftDetailsClicked.value = !wasNftDetailsClicked.value;
    };

    const handleCopyNftLink = async (): Promise<void> => {
      await copyToClipboard(nftContentLink.value);
      wasNftLinkCopied.value = true;
      await delay(1000);
      wasNftLinkCopied.value = false;
    };

    /** Formats one safe balance field for the expanded breakdown. */
    const formatBalance = (balanceType: BalanceType): string =>
      formatCodecNumber(getBalanceValue(balanceType), asset.value.decimals);

    /** Values each breakdown row from the same safe codec amount displayed beside it. */
    const getSafeFiatBalance = (balanceType: BalanceType): Nullable<string> =>
      getFiatAmountByCodecString(getBalanceValue(balanceType), asset.value);

    const handleBack = (): void => {
      if (selectedTransaction.value) {
        resetTxDetailsId();
      } else {
        navigate({ name: RouteNames.Wallet });
      }
    };

    const getOperationTooltip = (operation: Operation): string => t(`assets.${operation.type}`);
    const isOperationDisabled = (operation: Operations): boolean =>
      operation === Operations.Send && isEmptyBalance.value;
    const handleOperation = (operation: Operations): void => {
      switch (operation) {
        case Operations.Send:
          navigate({ name: RouteNames.WalletSend, params: { asset: asset.value } });
          break;
        default:
          emit(operation, asset.value);
          break;
      }
    };
    const handleClickDetailedBalance = (): void => {
      wasBalanceDetailsClicked.value = !wasBalanceDetailsClicked.value;
    };
    /** Hide only the selected row. Its balance must still contribute to total ownership. */
    const handleHideAsset = (): void => {
      if (!canHideAsset(asset.value.address)) return;
      walletStore.setAssetHidden(asset.value.address, true);
      handleBack();
    };

    onMounted(() => {
      if (isNft.value) {
        void setNftMeta();
      }
    });

    return {
      t,
      FontSizeRate,
      FontWeightRate,
      BalanceType,
      balanceTypes,
      wasBalanceDetailsClicked,
      wasNftDetailsClicked,
      hasResetFocus,
      selectedTransaction,
      isXor,
      isNft,
      nftContentLink,
      headerTitle,
      nftLinkTooltipText,
      displayedNftContentLink,
      operations,
      price,
      asset,
      balance,
      spendableBalance,
      hasRestrictedBalance,
      isXorFullyRestricted,
      balanceStyles,
      balanceDetailsClasses,
      handleClickDetailedBalance,
      getBalanceValue,
      getSafeFiatBalance,
      getOperationTooltip,
      isOperationDisabled,
      handleOperation,
      parseQrCodeValue,
      receiveByQrCode,
      handleClickNftDetails,
      handleCopyNftLink,
      formatBalance,
      handleBack,
      canHideAsset,
      handleHideAsset,
    };
  },
};
</script>

<style scoped lang="scss">
.asset-details {
  padding: 0 !important;
  margin-bottom: 0;
  border-radius: 0;
  &.s-card.neumorphic {
    padding-top: 0;
    padding-bottom: 0;
  }
  &-container {
    flex-direction: column;
    align-items: center;
    container-type: inline-size;
    .formatted-amount--fiat-value {
      + .asset-details-actions {
        margin-top: #{$basic-spacing-small};
        margin-bottom: #{$basic-spacing-medium};
      }
    }
  }
  &-breakdown {
    width: 100%;
    @include fadeHeight;
  }
  &-nft-container {
    @include fadeHeight(0.1s);
  }
  &-balance-label {
    margin-top: var(--s-basic-spacing);
    color: var(--s-color-base-content-secondary);
    font-weight: 600;
    letter-spacing: var(--s-letter-spacing-small);
    text-transform: uppercase;
  }
  &-balance {
    width: 100%;
    margin-top: #{$basic-spacing-mini};
    position: relative;
    text-align: center;
    &--clickable {
      cursor: pointer;
      @include focus-outline($withOffset: true);
    }
    & + .formatted-amount--fiat-value {
      width: 100%;
      text-align: center;
      font-size: var(--s-font-size-medium);
      font-weight: 600;
    }
    .s-icon-chevron-down-rounded-16 {
      display: inline-block;
      margin-left: var(--s-basic-spacing);
      height: var(--s-icon-font-size-small);
      width: var(--s-icon-font-size-small);
      transition: transform 0.3s;
      background-color: var(--s-color-base-content-secondary);
      color: var(--s-color-base-on-accent);
      border-radius: 50%;
      text-align: left;
    }
    &--clicked .s-icon-chevron-down-rounded-16 {
      padding-right: #{$basic-spacing-small};
      transform: rotate(180deg);
    }
    &-info {
      width: 100%;
      margin-top: #{$basic-spacing-medium};
      .balance {
        justify-content: space-between;
        align-items: baseline;
        margin-bottom: $basic-spacing-mini;
        border-bottom: 1px solid var(--s-color-base-border-secondary);
        font-size: var(--s-font-size-extra-small);
        &-label {
          text-transform: uppercase;
          margin-right: var(--s-basic-spacing);
          font-weight: 300;
          white-space: nowrap;
          &--total {
            font-weight: 600;
          }
        }
      }
    }
  }
  &-availability {
    display: inline-flex;
    align-items: baseline;
    justify-content: center;
    gap: $basic-spacing;
    margin-top: $basic-spacing;
    padding: $basic-spacing-mini $basic-spacing;
    border-radius: var(--s-border-radius-mini);
    background-color: var(--s-color-utility-body);

    // Noir defines the warning fill and warning text as the same orange, so pair the outline with the
    // contrast-checked warning text token instead.
    &--restricted {
      box-shadow: inset 0 0 0 1px var(--s-color-status-warning);
      color: var(--s-color-status-warning-text);
    }

    &__label {
      font-weight: 600;
      letter-spacing: var(--s-letter-spacing-small);
      text-transform: uppercase;
    }
  }
  &-restriction-note {
    display: flex;
    align-items: flex-start;
    gap: $basic-spacing;
    box-sizing: border-box;
    width: 100%;
    margin-top: $basic-spacing;
    padding: $basic-spacing $basic-spacing-medium;
    border-radius: var(--s-border-radius-mini);
    background-color: var(--s-color-utility-body);
    box-shadow: inset 0 0 0 1px var(--s-color-status-warning);
    color: var(--s-color-status-warning-text);
    line-height: var(--s-line-height-medium);

    .s-icon-lock-16 {
      flex: 0 0 auto;
      margin-top: 1px;
      color: currentColor;
    }
  }
  &-hide {
    margin-top: $basic-spacing-medium;
  }
  &-actions {
    display: flex;
    align-items: flex-start;
    justify-content: center;
    gap: 16px 8px;
    width: 100%;
    margin-top: $basic-spacing-medium;

    & > * {
      flex: 1 1 auto;
      min-width: 44px;
      max-width: 96px;
    }

    @container (max-width: 383px) {
      flex-wrap: wrap;

      & > * {
        flex: 0 0 calc((100% - 16px) / 3);
      }
    }

    :deep(.qr-code-dropdown) {
      width: 100%;
      justify-content: center;
    }
  }
}
</style>

<style lang="scss">
.external-link {
  .info-line-value {
    cursor: pointer;
  }
}
</style>
