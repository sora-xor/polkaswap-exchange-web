<template>
  <div class="points__container">
    <s-card
      border-radius="small"
      shadow="always"
      size="medium"
      pressed
      :class="['points', { 'points-loading': loading }]"
    >
      <template #header>
        <div class="points__header">
          <div class="points__header-heading">
            <h2>{{ t('points.title') }}</h2>
            <h3 v-if="showPoints">{{ formattedTotalPoints }}</h3>
          </div>
        </div>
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
        <p
          v-else-if="!showPoints"
          :data-testid="checkingPoints ? 'points-loading' : 'points-unavailable'"
          role="status"
        >
          {{ t(checkingPoints ? 'mst.loading' : 'points.personalUnavailable') }}
        </p>
        <a
          v-if="!showPoints || categoryPoints === pointSystemCategory.tasks"
          class="points__soratopia s-flex"
          rel="nofollow noopener"
          target="_blank"
          href="https://t.me/soratopia_bot/app"
        >
          <span class="points__soratopia-container s-flex">
            <span class="points__soratopia-action">{{ t('points.openTelegram') }}</span>
            <span class="points__soratopia-text">Soratopia</span>
          </span>
        </a>
        <section v-if="!showPoints" aria-labelledby="points-activities">
          <h3 id="points-activities">{{ t('points.activityGuide') }}</h3>
          <ul class="points__activity-list">
            <li v-for="(activity, name) in categoriesPointSystem" :key="name">
              <router-link v-if="activity.activityPath" :to="activity.activityPath">
                {{ t(`points.${name}.titleProgress`) }}
              </router-link>
              <strong v-else>{{ t(`points.${name}.titleProgress`) }}</strong>
              <p>{{ t(`points.${name}.${name === 'firstTxAccount' ? 'titleTask' : 'descriptionTask'}`) }}</p>
            </li>
          </ul>
        </section>
        <div v-else class="points__content">
          <s-tabs v-model="categoryPoints" type="rounded" class="points__tabs">
            <s-tab :label="t('points.yourTasks').toUpperCase()" name="tasks">
              <s-scrollbar
                class="points__cards-scrollbar"
                :wrap-style="{ padding: '0', margin: '0', overflowY: 'auto' }"
              >
                <div class="points__task-list">
                  <task-card
                    v-for="(pointsForCategory, categoryName) in pointsForCards"
                    :key="categoryName"
                    :points-for-category="pointsForCategory"
                    :category-name="categoryName"
                    class="points__card-task"
                  ></task-card>
                </div>
              </s-scrollbar>
            </s-tab>
            <s-tab :label="t('points.progress').toUpperCase()" name="progress">
              <s-scrollbar
                class="points__cards-scrollbar"
                :wrap-style="{ padding: '0', margin: '0', overflowY: 'auto' }"
              >
                <div class="points__card-grid">
                  <point-card
                    v-for="[categoryName, pointsForCategory] in Object.entries(pointsForCards ?? {}).slice(0, -1)"
                    :key="categoryName"
                    :points-for-category="pointsForCategory"
                    :category-name="categoryName"
                    class="points__card"
                  ></point-card>
                  <first-tx-card
                    v-if="firstTxTimestamp"
                    class="points__first-tx-card"
                    :date="firstTxTimestamp"
                  ></first-tx-card>
                </div>
              </s-scrollbar>
            </s-tab>
          </s-tabs>
        </div>
      </div>
    </s-card>
  </div>
</template>

<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';

import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { useTranslation } from '@/composables/useTranslation';
import { categoriesPointSystem, pointSystemCategory } from '@/consts/pointSystem';
import FirstTxCard from '@/features/rewards/components/point-system/FirstTxCard.vue';
import PointCard from '@/features/rewards/components/point-system/PointCard.vue';
import TaskCard from '@/features/rewards/components/point-system/TaskCard.vue';
import { useRewardAccount } from '@/features/rewards/composables/useRewardAccount';
import { requireEntitlements } from '@/indexer/queries/capabilities';
import { fetchOwnedPointMetadata } from '@/indexer/queries/pointOwnership';
import type { ReferrerRewards } from '@/indexer/queries/referrals';
import type { PolkaswapIndexer } from '@/lib/soraneo-wallet/src/services/indexer';
import { BalanceType, XOR, KUSD, VXOR } from '@/lib/substrate/sdk/assets/consts';
import type { AccountAsset } from '@/lib/substrate/sdk/assets/types';
import { useAssetsStore } from '@/stores/assets';
import { usePoolStore } from '@/stores/pool';
import { useReferralsStore } from '@/stores/referrals';
import type { Nullable } from '@/types/common';
import type { AccountPointSystems, CalculateCategoryPointResult, CategoryPoints } from '@/types/pointSystem';
import { convertFPNumberToNumber } from '@/utils';
import { pointsService } from '@/utils/pointSystem';

defineOptions({ name: 'PointSystemV2Page' });

const categoryPoints = ref(pointSystemCategory.tasks);
const pointsForCards = ref<Record<string, CalculateCategoryPointResult> | null>(null);
// Keep the metadata paired with the exact indexer and wallet request that admitted it.
const snapshot = shallowRef<{
  metadata: AccountPointSystems;
  indexer: PolkaswapIndexer;
  isCurrent: () => boolean;
} | null>(null);

const { t } = useTranslation();
const { getFPNumberFromCodec, getFPNumberFiatAmountByFPNumber } = useFormattedAmount();
const poolStore = usePoolStore();
const referralsStore = useReferralsStore();
const assetsStore = useAssetsStore();

const { loading, isLoggedIn, connectSoraWallet, walletStore } = useRewardAccount({
  load: loadPoints,
  reset: resetAccount,
});
const referralRewards = computed(() => referralsStore.referralRewards as Nullable<ReferrerRewards>);
const accountAssets = computed(() => walletStore.accountAssets);
const accountLiquidity = computed(() => poolStore.accountLiquidity);

/** Only show totals and cards together, after the current account passes verification. */
const showPoints = computed(() => isLoggedIn.value && snapshot.value !== null && pointsForCards.value !== null);
/** Rechecking an account after a balance change clears the cards but retains its metadata. */
const checkingPoints = computed(() => loading.value || (snapshot.value !== null && pointsForCards.value === null));

const totalPoints = computed(() => {
  if (!pointsForCards.value) return 0;
  return Object.values(pointsForCards.value).reduce((sum, category) => sum + (category.points || 0), 0);
});
const firstTxTimestamp = computed(() => pointsForCards.value?.firstTxAccount?.currentProgress || null);
const formattedTotalPoints = computed(() =>
  new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(totalPoints.value)
);

const getFiatNumberByCodec = (amount: Nullable<string>, asset: Nullable<AccountAsset>): number => {
  if (!amount || !asset) return 0;

  const amountValue = getFPNumberFromCodec(amount, asset.decimals);
  return getFPNumberFiatAmountByFPNumber(amountValue, asset)?.toNumber() ?? 0;
};

const getTotalLiquidityFiatValue = (): number =>
  accountLiquidity.value.reduce((total, liquidity) => {
    const firstAsset = assetsStore.assetDataByAddress(liquidity.firstAddress);
    const secondAsset = assetsStore.assetDataByAddress(liquidity.secondAddress);

    const firstValue = getFiatNumberByCodec(liquidity.firstBalance, firstAsset);
    const secondValue = getFiatNumberByCodec(liquidity.secondBalance, secondAsset);

    return total + firstValue + secondValue;
  }, 0);

const getCurrentFiatBalanceForToken = (assetSymbol: string): number => {
  const asset = accountAssets.value.find((value) => value.symbol === assetSymbol);
  return getFiatNumberByCodec(asset?.balance?.[BalanceType.Transferable] ?? null, asset ?? null);
};

/**
 * Builds the numeric snapshot used to calculate category points.
 */
const getPointsForCategories = (pointSystems: AccountPointSystems): CategoryPoints => {
  const totals: CategoryPoints = {
    firstTxAccount: pointSystems.createdAt.timestamp ?? 0,
    liquidityProvision: getTotalLiquidityFiatValue(),
    XORHoldings: getCurrentFiatBalanceForToken(XOR.symbol),
    VXORHoldings: getCurrentFiatBalanceForToken(VXOR.symbol),
    KUSDHoldings: getCurrentFiatBalanceForToken(KUSD.symbol),
    referralRewards: convertFPNumberToNumber(pointSystems.recoveryReferralRewards ?? referralRewards.value?.rewards),
    depositVolumeBridges: 0,
    networkFeeSpent: 0,
    XORBurned: 0,
    kensetsuVolumeRepaid: 0,
    orderbookVolume: 0,
    governanceLockedXOR: 0,
    nativeXorStaking: 0,
  };

  for (const era of pointSystems.points) {
    const weight = pointsService.getEraCoefficient(era.version);
    totals.depositVolumeBridges +=
      (convertFPNumberToNumber(era.bridge.incomingUSD) + convertFPNumberToNumber(era.bridge.outgoingUSD)) * weight;
    totals.networkFeeSpent += convertFPNumberToNumber(era.fees.amountUSD) * weight;
    totals.XORBurned += convertFPNumberToNumber(era.burned.amountUSD) * weight;
    totals.kensetsuVolumeRepaid += convertFPNumberToNumber(era.kensetsu.amountUSD) * weight;
    totals.orderbookVolume += convertFPNumberToNumber(era.orderBook.amountUSD) * weight;
    totals.governanceLockedXOR += convertFPNumberToNumber(era.governance.amountUSD) * weight;
    totals.nativeXorStaking += convertFPNumberToNumber(era.staking.amountUSD) * weight;
  }
  return totals;
};

let scoringGeneration = 0;

/** Recheck the selected indexer before scoring each new wallet snapshot. */
async function updatePointsForCards() {
  const run = ++scoringGeneration;
  const current = snapshot.value;
  pointsForCards.value = null;
  if (!current || !current.isCurrent()) return;

  const isCurrent = () => run === scoringGeneration && current.isCurrent() && current === snapshot.value;
  try {
    await requireEntitlements(current.indexer);
  } catch {
    if (isCurrent()) snapshot.value = null;
    return;
  }
  if (isCurrent())
    pointsForCards.value = pointsService.calculateCategoryPoints(getPointsForCategories(current.metadata));
}

/** Load metadata for the selected account before starting any scoring. */
async function loadPoints(accountAddress: string, isCurrent: () => boolean) {
  const session = await requireEntitlements().catch(() => null);
  if (!session || !isCurrent()) return;
  const metadata = await fetchOwnedPointMetadata(accountAddress, session.indexer);
  if (!isCurrent() || !metadata) return;

  // Recovery referral history is already bound to the admitted owner and policy.
  if (metadata.recoveryReferralRewards === undefined) await referralsStore.getAccountReferralRewards(session.indexer);
  if (!isCurrent()) return;

  snapshot.value = { metadata, indexer: session.indexer, isCurrent };
  await updatePointsForCards();
}

let liquidityGeneration = 0;

/** Subscribe separately so a long-lived stream never blocks the points read. */
async function subscribeAccountLiquidity() {
  const generation = ++liquidityGeneration;
  await poolStore.subscribeOnAccountLiquidityList();
  if (generation !== liquidityGeneration) return;
  await poolStore.subscribeOnAccountLiquidityUpdates();
}

/** Cancel any unfinished subscription before discarding its account. */
function stopLiquidity() {
  liquidityGeneration += 1;
  void poolStore.unsubscribeAccountLiquidityListAndUpdates();
}

/** Drop personal data synchronously before subscribing for the next wallet. */
function resetAccount() {
  snapshot.value = null;
  pointsForCards.value = null;
  stopLiquidity();
  if (isLoggedIn.value) void subscribeAccountLiquidity().catch(console.error);
}

onMounted(() => void subscribeAccountLiquidity().catch(console.error));
onBeforeUnmount(stopLiquidity);

watch([accountLiquidity, accountAssets, referralRewards, () => walletStore.fiatPriceObject], updatePointsForCards, {
  deep: true,
});
</script>

<style lang="scss">
.points__tabs {
  .el-tabs__header {
    margin-bottom: $inner-spacing-small;
    width: 100% !important;
  }
  .el-tabs__nav {
    background-color: var(--s-color-utility-surface);
    border: 1px solid var(--s-color-base-border-secondary);
    border-radius: var(--s-border-radius-small);
    box-sizing: border-box;
    box-shadow: var(--s-shadow-element-pressed);
    display: flex;
    gap: $inner-spacing-tiny;
    justify-content: center;
    padding: $inner-spacing-tiny;
    width: 100%;
  }
  .el-tabs__item {
    border: 1px solid transparent;
    border-radius: var(--s-border-radius-mini) !important;
    color: var(--s-color-base-content-secondary);
    flex: 1 1 0;
    height: 40px;
    line-height: 40px;
    min-width: 0;
    overflow: hidden;
    padding: 0 $inner-spacing-medium !important;
    text-align: center;
    text-overflow: ellipsis;
    transition: var(--s-transition-default);
    white-space: nowrap;

    &:hover,
    &:focus {
      color: var(--s-color-theme-accent);
    }

    &.is-active {
      background-color: var(--s-color-theme-accent) !important;
      border-color: var(--s-color-theme-accent) !important;
      box-shadow: var(--s-shadow-element);
      color: var(--s-color-base-on-accent) !important;
    }

    @include mobile(true) {
      padding: 0 $inner-spacing-small !important;
    }
  }
}
.points__tabs.s-tabs .el-tabs__header .el-tabs__item {
  font-size: var(--s-font-size-small);
  font-weight: 700 !important;
}

.points__cards-scrollbar {
  scrollbar-width: none;
  padding: 0;
}
</style>

<style lang="scss" scoped>
$card-height: calc($sidebar-max-width - $inner-spacing-mini);
$scrollbar-loader-height: calc($card-height * 2.6);
$max-asset-size: calc($select-asset-item-height * 2);
$points-card-min-width: 258px;

.points.s-card {
  overflow: hidden;
  padding: 0 !important;
}

.points {
  &.points-loading {
    background-color: var(--s-color-base-background);
    min-height: calc(214px + $scrollbar-loader-height);
  }
  background-image: url('@/assets/img/points/header.png');
  background-repeat: no-repeat;
  background-position: top right;
  background-size: auto 214px;
  background-color: var(--s-color-base-background);
  border: 1px solid var(--s-color-base-border-secondary);
  width: 100%;
  &__cards-scrollbar {
    max-height: $scrollbar-loader-height;
    overflow-y: auto;
    padding-right: $inner-spacing-mini;
  }
  &__activity-list {
    display: grid;
    gap: $inner-spacing-small;
    grid-template-columns: #{'repeat(auto-fit, minmax(min(100%, 16rem), 1fr))'};
    list-style: none;
    margin: $inner-spacing-small 0 0;
    padding: 0;

    li {
      border-top: 1px solid var(--s-color-base-border-secondary);
      padding-top: $inner-spacing-small;
    }
    a {
      color: var(--s-color-theme-accent);
      text-decoration: underline;
    }
    p {
      color: var(--s-color-base-content-secondary);
      margin: $inner-spacing-mini 0 0;
    }
  }
  &__main {
    gap: $inner-spacing-medium;
    margin-top: 0;
    padding: 0 $inner-spacing-medium $inner-spacing-medium;
  }
  &__row {
    display: flex;
    flex-direction: row;
    flex-wrap: wrap;
  }
  &__container {
    display: flex;
    flex-wrap: wrap;
    gap: $inner-spacing-medium;
  }
  &__first-cards {
    display: flex;
    flex-direction: column;
  }
  &__header {
    display: flex;
    flex-direction: column;
    gap: $inner-spacing-medium;
    justify-content: center;
    margin: 0;
    min-height: 214px;
    padding: $inner-spacing-big $inner-spacing-medium calc($inner-spacing-big + $inner-spacing-mini);
    &-heading {
      align-items: center;
      width: 100%;
      display: flex;
      flex-direction: row;
      justify-content: space-between;
      color: #230735;
      gap: $inner-spacing-medium;
      h3 {
        font-variant-numeric: tabular-nums;
        font-size: var(--s-heading0-font-size);
        font-weight: 300;
        line-height: 1;
        overflow-wrap: anywhere;
        text-align: right;
      }
      h2 {
        color: #230735;
        font-size: 18px;
        font-weight: 800;
        line-height: 1.15;
        text-align: left;
        max-width: $max-asset-size;
      }
    }
  }
  &__content {
    min-width: 0;
    width: 100%;
  }
  &__task-list {
    display: flex;
    flex-direction: column;
    gap: $inner-spacing-small;
    padding-bottom: $inner-spacing-mini;
  }
  &__card-grid {
    display: grid;
    gap: $inner-spacing-small;
    grid-template-columns: #{'repeat(auto-fit, minmax(#{$points-card-min-width}, 1fr))'};
    padding-bottom: $inner-spacing-mini;
    width: 100%;
  }
  &__card-grid,
  &__task-list {
    box-sizing: border-box;
  }
  &_main {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: flex-start;
  }
  &__connect {
    align-items: center;
    background-color: var(--s-color-utility-surface);
    border: 1px solid var(--s-color-base-border-secondary);
    border-radius: var(--s-border-radius-small);
    box-sizing: border-box;
    box-shadow: var(--s-shadow-element-pressed);
    gap: $inner-spacing-medium;
    padding: $inner-spacing-big $inner-spacing-medium;
    justify-content: center;
    width: 100%;
    &-title {
      color: var(--s-color-base-content-primary);
      font-size: 22px;
      font-weight: 300;
      line-height: 1.18;
      max-width: calc($select-asset-item-height * 4);
      text-align: center;
    }
    &-action {
      box-shadow: 0 12px 28px rgba(239, 3, 126, 0.24);
      min-width: calc($select-asset-item-height * 3);
      margin: 0;
    }
  }

  &__card,
  &__card-task,
  &__first-tx-card {
    background-color: var(--s-color-utility-surface);
    background-position: top right;
    background-repeat: no-repeat;
    background-size: contain;
    border: 1px solid var(--s-color-base-border-secondary);
    border-radius: var(--s-border-radius-small);
    box-shadow: var(--s-shadow-element-pressed);
    box-sizing: border-box;
    height: auto;
    margin-bottom: 0;
    min-height: $card-height;
    padding: $inner-spacing-medium;
    width: 100%;
  }
  &__first-tx-card {
    min-height: calc($basic-spacing * 3);
    padding: $basic-spacing-small $basic-spacing;
  }
  &__card-task {
    min-height: unset;
    padding: $basic-spacing;
  }

  @include mobile(true) {
    background-size: auto 196px;

    &__main {
      padding: 0 $inner-spacing-small $inner-spacing-small;
    }

    &__header {
      min-height: 196px;
      padding: $inner-spacing-medium $inner-spacing-small;

      &-heading {
        align-items: center;
        flex-direction: row;
        gap: $inner-spacing-small;

        h2 {
          max-width: calc(100% - $inner-spacing-large * 2);
        }

        h3 {
          font-size: var(--s-heading1-font-size);
          text-align: right;
        }
      }

      p {
        max-width: 100%;
      }
    }

    &__card-grid {
      grid-template-columns: 1fr;
    }

    &__connect {
      padding: $inner-spacing-big $inner-spacing-small;

      &-title {
        font-size: 20px;
        max-width: calc($select-asset-item-height * 3.4);
      }

      &-action {
        min-width: calc($select-asset-item-height * 2.6);
      }
    }
  }

  &__soratopia {
    min-height: 102px;
    background-image: url('@/assets/img/points/soratopia.png');
    background-repeat: no-repeat;
    background-size: cover;
    text-decoration: none;
    color: var(--s-color-base-on-accent);
    border: 1px solid var(--s-color-base-border-secondary);
    border-radius: var(--s-border-radius-small);
    box-shadow: var(--s-shadow-element-pressed);
    align-items: flex-end;
    @include focus-outline;
    &-container {
      align-items: center;
      flex-wrap: wrap;
      gap: $inner-spacing-medium;
      margin: $inner-spacing-medium;
    }
    &-action {
      background-color: var(--s-color-status-info);
      border-radius: var(--s-border-radius-small);
      color: var(--s-color-base-on-accent);
      font-size: var(--s-font-size-small);
      font-weight: 500;
      white-space: nowrap;
      padding: $inner-spacing-mini $inner-spacing-medium;
      cursor: pointer;
      transition:
        box-shadow 0.2s ease,
        transform 0.2s ease;
      @include focus-outline;

      &:hover,
      &:focus {
        box-shadow: 0 8px 18px rgba(82, 185, 255, 0.24);
        transform: translateY(-1px);
      }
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
