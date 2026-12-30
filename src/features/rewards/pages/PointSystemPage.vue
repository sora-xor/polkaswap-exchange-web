<template>
  <div class="points__container">
    <s-card border-radius="small" shadow="always" size="medium" pressed class="points">
      <template #header>
        <h3 class="points__header">{{ t('points.title') }}</h3>
      </template>
      <div class="points__main s-flex-column">
        <div v-if="!isLoggedIn" class="points__connect s-flex-column">
          <span class="points__connect-title d2">{{ t('points.historyRequirement') }}</span>
          <s-button
            class="points__connect-action s-typography-button--medium"
            type="primary"
            @click="connectSoraWallet"
          >
            {{ t('connectWalletText') }}
          </s-button>
        </div>
        <p v-else-if="!stats" :data-testid="loading ? 'points-loading' : 'points-unavailable'" role="status">
          {{ t(loading ? 'mst.loading' : 'points.personalUnavailable') }}
        </p>
        <div v-else>
          <div class="points__card points__card-bridge" :style="bridgeCardStyles">
            <div class="points__card-header s-flex-column">
              <span class="points__card-title">{{ t('points.bridgeVolume') }}</span>
              <formatted-amount
                class="points__card-value"
                :font-weight-rate="FontWeightRate.MEDIUM"
                :font-size-rate="FontSizeRate.MEDIUM"
                :value="totalBridgeVolume.amount"
                :asset-symbol="totalBridgeVolume.suffix"
                symbol-as-decimal
              >
                <template #prefix>{{ walletStore.currencySymbol }}</template>
              </formatted-amount>
            </div>
          </div>
          <div class="points__card points__card-xor">
            <PointXorAmount :label="t('points.feesSpent')" :amount="totalFees" />
            <s-divider class="points__card-divider"></s-divider>
            <PointXorAmount :label="t('points.xorBurned')" :amount="stats.burned" />
          </div>
          <div class="points__txs s-flex">
            <div class="points__block swap s-flex-column">
              <span class="points__block-header">SWAP TXNS</span>
              <span class="points__block-value">{{ stats.swaps }}</span>
            </div>
            <div class="points__block bridge s-flex-column">
              <span class="points__block-header">BRIDGE TXNS</span>
              <span class="points__block-value">{{ stats.bridges.length }}</span>
            </div>
            <div class="points__block pool s-flex-column">
              <span class="points__block-header">POOL TXNS</span>
              <span class="points__block-value">{{ stats.deposits + stats.withdrawals }}</span>
            </div>
          </div>
          <div class="points__card points__card-referrals" :style="referralsCardStyles">
            <div class="points__card-header s-flex-column">
              <span class="points__card-title">{{ t('points.yourReferrals') }}</span>
              <span class="points__card-value s-flex">
                <span class="account-icon"></span>
                {{ t('points.accountsText', { amount: totalReferrals }) }}
              </span>
            </div>
            <s-divider class="points__card-divider"></s-divider>
            <PointXorAmount :label="t('points.yourRewards')" :amount="referralRewards?.rewards ?? Zero" />
          </div>
        </div>
        <a
          class="points__soratopia s-flex"
          rel="nofollow noopener"
          target="_blank"
          href="https://t.me/soratopia_bot/app"
        >
          <div class="points__soratopia-container s-flex">
            <span class="points__soratopia-action">{{ t('points.openTelegram') }}</span>
            <span class="points__soratopia-text">Soratopia</span>
          </div>
        </a>
      </div>
    </s-card>
  </div>
</template>

<script lang="ts" setup>
import { computed, shallowRef } from 'vue';

import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { useTranslation } from '@/composables/useTranslation';
import { Theme } from '@/consts/theme';
import PointXorAmount from '@/features/rewards/components/point-system/PointXorAmount.vue';
import { useRewardAccount } from '@/features/rewards/composables/useRewardAccount';
import { fetchData as fetchBurnXorData } from '@/indexer/queries/burnXor';
import { requireEntitlements } from '@/indexer/queries/capabilities';
import { canShowPoints, fetchPointOwnership } from '@/indexer/queries/pointOwnership';
import { CountType, type BridgeData, fetchBridgeData, fetchCount } from '@/indexer/queries/pointSystem';
import type { ReferrerRewards } from '@/indexer/queries/referrals';
import FormattedAmount from '@/lib/soraneo-wallet/src/components/FormattedAmount.vue';
import { FontSizeRate, FontWeightRate } from '@/lib/soraneo-wallet/src/consts';
import type { FPNumber } from '@/lib/substrate/sdk';
import type { Asset } from '@/lib/substrate/sdk/assets/types';
import { useReferralsStore } from '@/stores/referrals';
import { useSettingsStore } from '@/stores/settings';
import type { Nullable } from '@/types/common';
import { formatAmountWithSuffix } from '@/utils';
import { resolveStaticAssetUrl } from '@/utils/staticAssets';

const { t } = useTranslation();
const { Zero, getFPNumberFromCodec, getFPNumberFiatAmountByFPNumber } = useFormattedAmount();
const settingsStore = useSettingsStore();
const referralsStore = useReferralsStore();

interface PointStats {
  burned: FPNumber;
  bridges: BridgeData[];
  swaps: number;
  deposits: number;
  withdrawals: number;
}

const stats = shallowRef<PointStats | null>(null);
const referralRewards = computed(() =>
  stats.value ? (referralsStore.referralRewards as Nullable<ReferrerRewards>) : null
);
const libraryTheme = computed(() => settingsStore.libraryTheme ?? Theme.LIGHT);

const referralsCardStyles = computed(() => ({
  backgroundImage: `url('${resolveStaticAssetUrl(`points/${libraryTheme.value}/referrals.png`)}')`,
}));

const bridgeCardStyles = computed(() => ({
  backgroundImage: `url('${resolveStaticAssetUrl(`points/${libraryTheme.value}/bridge.png`)}')`,
}));

const totalReferrals = computed(() =>
  referralRewards.value ? Object.keys(referralRewards.value.invitedUserRewards).length : 0
);

const totalBridgeVolume = computed(() => {
  const volume = stats.value?.bridges.reduce((sum, { amount, assetId }) => {
    const fiat = getFPNumberFiatAmountByFPNumber(amount, { address: assetId } as Asset);
    return fiat ? sum.add(fiat) : sum;
  }, Zero);
  return formatAmountWithSuffix(volume ?? Zero);
});

const totalFees = computed(() => {
  const fees = settingsStore.networkFees;
  if (!fees || !stats.value) return Zero;
  const { bridges, swaps, deposits, withdrawals } = stats.value;
  const charges = [
    [fees.Swap, swaps],
    [fees.EthBridgeOutgoing, bridges.filter(({ type }) => type === 'outgoing').length],
    [fees.AddLiquidity, deposits],
    [fees.RemoveLiquidity, withdrawals],
  ] as const;
  return charges.reduce(
    (sum, [fee, count]) => (fee && count ? sum.add(getFPNumberFromCodec(fee).mul(count)) : sum),
    Zero
  );
});

const { loading, isLoggedIn, connectSoraWallet, walletStore } = useRewardAccount({
  /** Discard the entire previous snapshot on an account or indexer change. */
  reset() {
    stats.value = null;
  },
  load: loadStats,
});

/** Read legacy metrics only for an admitted account and one indexer. */
async function loadStats(accountAddress: string, isCurrent: () => boolean) {
  const endBlock = settingsStore.blockNumber;
  if (!endBlock) return;

  // V1 raw history/RPC reads are allowed only before recovery ownership is installed.
  const session = await requireEntitlements().catch(() => null);
  if (!session || !isCurrent()) return;
  const ownership = await fetchPointOwnership(accountAddress, session.indexer);
  if (!isCurrent() || !canShowPoints(ownership, 1)) return;

  await referralsStore.getAccountReferralRewards(session.indexer);
  if (!isCurrent()) return;

  const data = await Promise.all([
    fetchBurnXorData(0, endBlock, accountAddress, session.indexer),
    fetchBridgeData(0, endBlock, accountAddress, session.indexer),
    fetchCount(0, endBlock, accountAddress, CountType.Swap, session.indexer),
    fetchCount(0, endBlock, accountAddress, CountType.PoolDeposit, session.indexer),
    fetchCount(0, endBlock, accountAddress, CountType.PoolWithdraw, session.indexer),
  ]).catch(() => null);
  if (!data || !isCurrent()) return;
  const [burnEntries, bridges, swaps, deposits, withdrawals] = data;
  try {
    await requireEntitlements(session.indexer);
  } catch {
    return;
  }
  if (!isCurrent()) return;

  stats.value = {
    burned: burnEntries.reduce((sum, { amount }) => sum.add(amount), Zero),
    bridges,
    swaps,
    deposits,
    withdrawals,
  };
}
</script>

<style lang="scss" scoped>
.points {
  padding: $inner-spacing-small;
  background-image: url('@/assets/img/points/header.png');
  background-size: contain;
  background-repeat: no-repeat;
  background-position: top;
  :deep(.el-card__header),
  :deep(.el-card__body) {
    padding: 0;
  }
  &__header {
    color: white;
    margin: 0;
    font-size: var(--s-heading3-font-size);
    line-height: 1.3;
    font-weight: 300;
    letter-spacing: -0.48px;
  }
  &__main {
    padding-top: $inner-spacing-small;
  }
  &__connect {
    height: 350px;
    padding-top: $inner-spacing-big * 2;
    justify-content: center;
    &-title {
      font-size: var(--s-font-size-large);
      font-weight: 300;
      text-align: center;
      padding: 0 15%;
      margin-bottom: $inner-spacing-medium;
    }
    &-action {
      margin: 0 $basic-spacing-medium;
    }
  }
  &__card {
    background-color: var(--s-color-utility-surface);
    box-shadow: var(--s-shadow-element-pressed);
    border-radius: var(--s-border-radius-mini);
    padding: $inner-spacing-medium;
    margin-bottom: $inner-spacing-mini;
    background-size: contain;
    background-repeat: no-repeat;
    background-position: top right;
    text-transform: uppercase;
    &-title {
      color: var(--s-color-base-content-secondary);
      font-size: var(--s-font-size-small);
      font-weight: 800;
      margin-bottom: $inner-spacing-mini;
    }
    &-value {
      align-items: center;
      font-size: var(--s-font-size-medium);
      font-weight: 800;
    }
    &-divider {
      margin: $inner-spacing-mini 0;
    }
    &-referrals {
      background-size: 90px;
      .account-icon {
        background: var(--s-color-base-content-tertiary) url('@/assets/img/invited-users.svg') 50% 50% no-repeat;
        border-radius: 50%;
        width: var(--s-size-small);
        height: var(--s-size-small);
        margin-right: $inner-spacing-mini;
      }
    }
  }
  &__txs {
    justify-content: space-between;
    margin-bottom: $inner-spacing-mini;
    gap: $inner-spacing-mini;
  }
  &__block {
    background-color: var(--s-color-utility-surface);
    box-shadow: var(--s-shadow-element-pressed);
    border-radius: var(--s-border-radius-mini);
    padding: $inner-spacing-medium;
    font-weight: 800;
    &-header {
      color: var(--s-color-base-content-secondary);
      font-size: var(--s-font-size-small);
      margin-bottom: $inner-spacing-mini;
    }
    &-value {
      font-size: var(--s-font-size-medium);
    }
  }
  &__soratopia {
    min-height: 102px;
    box-shadow: var(--s-shadow-element-pressed);
    background-image: url('@/assets/img/points/soratopia.png');
    background-repeat: no-repeat;
    background-size: cover;
    text-decoration: none;
    color: var(--s-color-base-on-accent);
    border-radius: var(--s-border-radius-mini);
    align-items: flex-end;
    @include focus-outline;
    &-container {
      align-items: center;
      gap: $inner-spacing-medium;
      margin: $inner-spacing-medium;
    }
    &-action {
      background-color: #52a1e3;
      border-radius: var(--s-border-radius-small);
      color: var(--s-color-base-on-accent);
      font-size: var(--s-font-size-small);
      font-weight: 500;
      white-space: nowrap;
      padding: $inner-spacing-mini $inner-spacing-medium;
      cursor: pointer;
      @include focus-outline;
    }
    &-text {
      flex: 1;
      text-transform: uppercase;
      opacity: 0.8;
      color: white;
      font-size: var(--s-font-size-mini);
      font-weight: 700;
    }
    @include large-mobile(true) {
      background-repeat: round;
      &-container {
        margin: $inner-spacing-small;
      }
      &-action {
        font-size: var(--s-font-size-mini);
      }
    }
  }
}
</style>
