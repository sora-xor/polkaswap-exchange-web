<template>
  <div :class="['rewards', `rewards--${heroState}`, libraryTheme]">
    <div class="rewards-content" v-loading="viewLoading">
      <rewards-gradient-box class="rewards-hero" :symbol="gradientSymbol" :state="heroState">
        <div class="rewards-hero__layout">
          <div class="rewards-hero__main">
            <span :class="['rewards-status', `rewards-status--${heroState}`]" role="status">
              <i class="rewards-status__dot" aria-hidden="true"></i>
              {{ statusText }}
            </span>
            <template v-if="heroState === 'connect'">
              <h2 class="rewards-hero__title">{{ t('rewards.hero.connectTitle') }}</h2>
              <p class="rewards-hero__hint">{{ t('rewards.hint.connectAccounts') }}</p>
              <s-button
                v-if="showActionButton"
                class="rewards-action-button rewards-action-button--hero s-typography-button--large"
                data-test-name="LoginAndGet"
                type="primary"
                @click="handleAction"
                :loading="actionButtonLoading"
                :disabled="actionButtonDisabled"
              >
                {{ actionButtonText }}
              </s-button>
            </template>
            <template v-else>
              <rewards-amount-header :items="rewardsAmountHeaderItems"></rewards-amount-header>
              <dl v-if="showStats" class="rewards-stats">
                <div class="rewards-stat">
                  <dt>{{ t('rewards.stats.unlocked') }}</dt>
                  <dd>{{ formatShare(unlocked.share) }}</dd>
                </div>
                <div v-if="unlocked.lockedFiat?.isGtZero()" class="rewards-stat">
                  <dt>{{ t('rewards.stats.locked') }}</dt>
                  <dd>
                    <formatted-amount
                      is-fiat-value
                      value-can-be-hidden
                      :value="unlocked.lockedFiat.toLocaleString()"
                    ></formatted-amount>
                  </dd>
                </div>
              </dl>
              <div v-if="stepsStatus" class="rewards-progress" aria-live="polite">
                <rewards-claim-steps
                  :total="transactionStepsCount"
                  :current="rewardsStore.transactionStep"
                  :status="stepsStatus"
                  :label="t('rewards.action.signAndClaim')"
                ></rewards-claim-steps>
                <div v-if="stepsStatus !== 'error'" class="rewards-claiming-text">
                  {{ statusText }}
                </div>
                <div class="rewards-claiming-text--transaction">
                  {{ transactionStatusMessage }}
                </div>
              </div>
            </template>
          </div>
          <rewards-reactor
            class="rewards-hero__reactor"
            :tokens="rankedAssets"
            :progress="unlocked.share"
            :active="heroState === 'ready'"
            :label="`${t('rewards.stats.unlocked')} ${formatShare(unlocked.share)}`"
          ></rewards-reactor>
        </div>
        <rewards-burst :active="rewardsReceived"></rewards-burst>
      </rewards-gradient-box>

      <div :class="['rewards-grid', { 'rewards-grid--solo': !hasClaimColumn }]">
        <section
          v-if="hasClaimColumn"
          class="rw-card rewards-claim"
          :class="{ 'rewards-claim--retry': stepsStatus }"
          :style="{ '--rw-i': 0 }"
        >
          <template v-if="!stepsStatus">
            <header class="rw-card__head">
              <h3 class="rw-card__title">
                {{ isLoggedIn ? t('rewards.claimSection.title') : t('rewards.howTo.title') }}
              </h3>
            </header>
            <ol v-if="!isLoggedIn" class="rewards-howto">
              <li>{{ t('rewards.howTo.connect') }}</li>
              <li>{{ t('rewards.howTo.choose') }}</li>
              <li>{{ t('rewards.action.signAndClaim') }}</li>
            </ol>
            <div v-else class="rewards-amount">
              <rewards-amount-table
                class="rewards-table"
                v-if="rewardsStore.internalRewards"
                v-model="selectedInternalRewardsModel"
                source="liquidity"
                :title="t('rewards.events.LiquidityProvision')"
                :items="[rewardsStore.internalRewards]"
                :theme="libraryTheme"
                is-codec-string
              ></rewards-amount-table>
              <rewards-amount-table
                class="rewards-table"
                v-model="selectedVestedRewardsModel"
                source="strategic"
                :title="t('rewards.groups.strategic')"
                :items="vestedRewardsGroupItems"
                :theme="libraryTheme"
                is-codec-string
              ></rewards-amount-table>
              <rewards-amount-table
                class="rewards-table"
                v-if="crowdloanRewardsGroupItems.length"
                v-model="selectedCrowdloanRewardsModel"
                source="crowdloan"
                :title="t('rewards.groups.crowdloan')"
                :items="crowdloanRewardsGroupItems"
                :theme="libraryTheme"
                is-codec-string
              ></rewards-amount-table>
              <rewards-amount-table
                class="rewards-table"
                v-model="selectedExternalRewardsModel"
                source="external"
                :title="t('rewards.groups.external')"
                :items="externalRewardsGroupItems"
                :show-table="!!rewardsStore.externalRewards.length"
                :theme="libraryTheme"
                simple-group
              >
                <div class="rewards-footer">
                  <s-divider></s-divider>
                  <div v-if="evmAddress" class="rewards-account">
                    <div class="rewards-account-group">
                      <img
                        v-if="evmProvider"
                        :src="getEvmProviderIcon(evmProvider)"
                        :alt="evmProvider"
                        class="rewards-account-logo"
                      />
                      <formatted-address :value="evmAddress" :symbols="8"></formatted-address>
                    </div>
                    <div class="rewards-account-group">
                      <span v-if="evmProvider" v-button class="rewards-account-btn" @click="connectEvmWallet()">
                        {{ t('changeAccountText') }}
                      </span>
                      <span v-else>{{ t('connectedText') }}</span>
                      <span
                        v-if="evmProvider"
                        v-button
                        class="rewards-account-btn disconnect"
                        @click="disconnectEvmWallet"
                      >
                        {{ t('disconnectWalletText') }}
                      </span>
                    </div>
                  </div>
                  <s-button v-else class="rewards-connect-button" type="tertiary" @click="connectEvmWallet()">
                    {{ t('rewards.action.connectExternalWallet') }}
                  </s-button>
                  <div v-if="externalRewardsHintText" class="rewards-footer-hint">{{ externalRewardsHintText }}</div>
                </div>
              </rewards-amount-table>
              <div v-if="rewardsStore.fee && rewardsStore.rewardsAvailable" class="rewards-fee-block">
                <info-line
                  v-bind="feeInfo"
                  :class="['rewards-fee', libraryTheme]"
                  :fiat-value="getFiatAmountByCodecString(rewardsStore.fee)"
                  is-formatted
                ></info-line>
                <p v-if="feePercent" class="rewards-fee-share">
                  {{ t('rewards.analytics.feeShare', { percent: formatPercent(feePercent) }) }}
                </p>
              </div>
            </div>
            <div v-if="isLoggedIn && hintText" class="rewards-hint">
              {{ hintText }}
            </div>
          </template>
          <s-button
            v-if="showActionButton && (isLoggedIn || stepsStatus)"
            class="rewards-action-button s-typography-button--large"
            data-test-name="LoginAndGet"
            type="primary"
            @click="handleAction"
            :loading="actionButtonLoading"
            :disabled="actionButtonDisabled"
          >
            {{ actionButtonText }}
          </s-button>
        </section>
        <div class="rewards-insights">
          <rewards-breakdown :breakdown="breakdown" :connected="isLoggedIn" :index="1"></rewards-breakdown>
          <rewards-vesting :vesting="vesting" :connected="isLoggedIn" :index="2"></rewards-vesting>
          <rewards-market :assets="marketAssets" :index="3"></rewards-market>
        </div>
      </div>
    </div>
    <select-provider-dialog></select-provider-dialog>
  </div>
</template>

<script lang="ts" setup>
import { FPNumber } from '@/lib/substrate/sdk';
import { KnownAssets, KnownSymbols } from '@/lib/substrate/sdk/assets/consts';
import { RewardType } from '@/lib/substrate/sdk/rewards/consts';
import { computed, onBeforeUnmount, toRef, watch } from 'vue';

import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { useInternalConnect } from '@/composables/useInternalConnect';
import { useSubscriptions } from '@/composables/useSubscriptions';
import { useTransaction } from '@/composables/useTransaction';
import { useTranslation } from '@/composables/useTranslation';
import { useWalletConnect } from '@/composables/useWalletConnect';
import { groupRewardsByAssetsList } from '@/lib/soraneo-wallet/src/util';
import { Theme } from '@/consts/theme';
import { useAssetsStore } from '@/stores/assets';
import { useRewardsStore } from '@/stores/rewards';
import { useSettingsStore } from '@/stores/settings';
import { useWalletStore } from '@/stores/wallet';
import type { RewardInfoGroup } from '@/types/rewards';
import { useRewardsAnalytics } from '@/features/rewards/composables/useRewardsAnalytics';
import { formatPercent, formatShare } from '@/features/rewards/utils/analytics';
import { getMissingRewardFiatPriceAssets } from '@/features/rewards/utils/fiat';
import { hasInsufficientXorForFee } from '@/utils';
import ethersUtil from '@/utils/ethers-util';

import type { Asset } from '@/lib/substrate/sdk/assets/types';
import InfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';
import FormattedAddress from '@/lib/soraneo-wallet/src/components/shared/FormattedAddress.vue';
import FormattedAmount from '@/lib/soraneo-wallet/src/components/FormattedAmount.vue';
import RewardsAmountHeader from '@/features/rewards/components/rewards/AmountHeader.vue';
import RewardsAmountTable from '@/features/rewards/components/rewards/AmountTable.vue';
import RewardsBreakdown from '@/features/rewards/components/rewards/RewardsBreakdown.vue';
import RewardsBurst from '@/features/rewards/components/rewards/RewardsBurst.vue';
import RewardsClaimSteps from '@/features/rewards/components/rewards/RewardsClaimSteps.vue';
import RewardsGradientBox from '@/features/rewards/components/rewards/GradientBox.vue';
import RewardsMarket from '@/features/rewards/components/rewards/RewardsMarket.vue';
import RewardsReactor from '@/features/rewards/components/rewards/RewardsReactor.vue';
import RewardsVesting from '@/features/rewards/components/rewards/RewardsVesting.vue';
import SelectProviderDialog from '@/components/shared/Dialog/SelectProvider.vue';

import '@/features/rewards/styles/rewards.scss';

defineOptions({ name: 'RewardsPage' });

const props = defineProps<{ parentLoading?: boolean }>();
const parentLoadingRef = toRef(props, 'parentLoading', false);

const { t, tc, tOrdinal } = useTranslation();
const { formatCodecNumber, getFiatAmountByCodecString } = useFormattedAmount();
const { connectSoraWallet, isLoggedIn, soraAddress } = useInternalConnect();
const {
  evmProvider,
  evmAddress,
  connectEvmWallet,
  disconnectEvmWallet,
  disconnectExternalNetwork,
  getEvmProviderIcon,
} = useWalletConnect();
const { loading, withNotifications } = useTransaction({ parentLoading: parentLoadingRef });
const assetsStore = useAssetsStore();
const rewardsStore = useRewardsStore();
const settingsStore = useSettingsStore();
const walletStore = useWalletStore();

/** Restart external reads too when the SORA v2 account or connection changes. */
const subscribeOnRewardsAction = () => {
  const subscriptions = rewardsStore.subscribeOnRewards();
  if (isLoggedIn.value && evmAddress.value) void rewardsStore.getExternalRewards(evmAddress.value);
  return subscriptions;
};

const { subscriptionsDataLoading } = useSubscriptions({
  parentLoading: parentLoadingRef,
  startSubscriptions: [subscribeOnRewardsAction],
  resetSubscriptions: [rewardsStore.unsubscribeFromRewards],
});

const libraryTheme = computed(() => settingsStore.libraryTheme ?? Theme.LIGHT);
const transactionStepsCount = computed(() => (rewardsStore.externalRewardsSelected ? 2 : 1));
const rewardsReceived = computed(() => rewardsStore.receivedRewards.length > 0);
const rewardsAmountHeaderItems = computed(() =>
  rewardsReceived.value ? rewardsStore.receivedRewards : rewardsStore.rewardsByAssetsList
);
const rewardTokenSymbols = computed(() =>
  rewardsAmountHeaderItems.value.map(({ asset }) => asset.symbol as KnownSymbols)
);
const gradientSymbol = computed(() => (rewardTokenSymbols.value.length === 1 ? rewardTokenSymbols.value[0] : ''));

const { sources, breakdown, vesting, unlocked, rankedAssets, feePercent } =
  useRewardsAnalytics(rewardsAmountHeaderItems);

const externalRewardsGroupItems = computed<RewardInfoGroup[]>(() => [
  {
    type: [RewardType.External, t('rewards.groups.external')],
    limit: groupRewardsByAssetsList(rewardsStore.externalRewards),
    rewards: rewardsStore.externalRewards,
  },
]);

const vestedRewardsGroupItems = computed<RewardInfoGroup[]>(() => {
  const rewards = rewardsStore.vestedRewards?.rewards ?? [];
  const pswap = KnownAssets.get(KnownSymbols.PSWAP);

  return [
    {
      type: [RewardType.Strategic, t('rewards.groups.strategic')],
      title: t('rewards.claimableAmountDoneVesting'),
      limit: [
        {
          amount: FPNumber.fromCodecValue(rewardsStore.vestedRewards?.limit ?? 0, pswap.decimals).toCodecString(),
          asset: pswap,
        },
      ],
      total: {
        amount: FPNumber.fromCodecValue(rewardsStore.vestedRewards?.total ?? 0, pswap.decimals).toLocaleString(),
        asset: pswap,
      },
      rewards,
    },
  ];
});

const crowdloanRewardsGroupItems = computed<RewardInfoGroup[]>(() =>
  Object.entries(rewardsStore.crowdloanRewards).map(([tag, rewards]) => ({
    type: [RewardType.Crowdloan, tag],
    title: tag,
    limit: rewards.map((item) => ({
      ...item,
      total: {
        amount: FPNumber.fromCodecValue(item.total ?? 0, item.asset.decimals).toLocaleString(),
        asset: item.asset,
      },
    })),
  }))
);

const selectedInternalRewardsModel = computed<boolean>({
  get: () => rewardsStore.internalRewardsAvailable && rewardsStore.selectedInternal !== null,
  set: (enabled) =>
    void rewardsStore.setSelectedRewards({ selectedInternal: enabled ? rewardsStore.internalRewards : null }),
});

const selectedExternalRewardsModel = computed<boolean>({
  get: () => rewardsStore.externalRewardsSelected,
  set: (enabled) =>
    void rewardsStore.setSelectedRewards({ selectedExternal: enabled ? rewardsStore.externalRewards : [] }),
});

const selectedVestedRewardsModel = computed<boolean>({
  get: () => rewardsStore.vestedRewardsAvailable && rewardsStore.selectedVested !== null,
  set: (enabled) =>
    void rewardsStore.setSelectedRewards({ selectedVested: enabled ? rewardsStore.vestedRewards : null }),
});

const selectedCrowdloanRewardsModel = computed<string[]>({
  get: () => Object.keys(rewardsStore.selectedCrowdloan),
  set(tags) {
    // Read fresh amounts for each selected tag and drop groups that disappeared.
    const groups = rewardsStore.crowdloanRewards;
    const selectedCrowdloan = Object.fromEntries(
      tags.filter((tag) => Object.hasOwn(groups, tag)).map((tag) => [tag, groups[tag]])
    );
    void rewardsStore.setSelectedRewards({ selectedCrowdloan });
  },
});

const isInsufficientBalance = computed(() => hasInsufficientXorForFee(assetsStore.xor, rewardsStore.fee));

const feeInfo = computed(() => ({
  label: t('networkFeeText'),
  labelTooltip: t('networkFeeTooltipText'),
  value: formatCodecNumber(rewardsStore.fee),
  assetSymbol: KnownSymbols.XOR,
}));

const statusKeys = {
  success: 'rewards.claiming.success',
  claiming: 'rewards.claiming.pending',
  error: 'rewards.status.failed',
  connect: 'rewards.status.connect',
  ready: 'rewards.status.ready',
  empty: 'rewards.status.empty',
} as const;

const heroState = computed<keyof typeof statusKeys>(() => {
  if (rewardsReceived.value) return 'success';
  if (rewardsStore.rewardsClaiming) return 'claiming';
  if (rewardsStore.transactionError) return 'error';
  if (!isLoggedIn.value) return 'connect';
  return rewardsStore.rewardsAvailable ? 'ready' : 'empty';
});
const statusText = computed(() => t(statusKeys[heroState.value]));

// A failed step suppresses the pending headline even before the transaction finishes unwinding.
const stepsStatus = computed(() => {
  if (rewardsReceived.value) return 'done';
  if (rewardsStore.transactionError) return 'error';
  return rewardsStore.rewardsClaiming ? 'pending' : null;
});

const showStats = computed(() => isLoggedIn.value && !stepsStatus.value && unlocked.value.share !== null);
const showActionButton = computed(() => !rewardsStore.rewardsClaiming && !rewardsReceived.value && !loading.value);
const hasClaimColumn = computed(() => !stepsStatus.value || showActionButton.value);

/** Tokens in the price card: everything claimable, then PSWAP and VAL so the card is useful without rewards too. */
const marketAssets = computed<Asset[]>(() => {
  const owned = sources.value.flatMap((source) => source.claimable.map(({ asset }) => asset));
  const defaults = [KnownAssets.get(KnownSymbols.PSWAP), KnownAssets.get(KnownSymbols.VAL)];
  const seen = new Set<string>();

  return [...owned, ...defaults].filter((asset) => {
    if (!asset?.address || seen.has(asset.address)) return false;

    seen.add(asset.address);
    return true;
  });
});

const transactionStatusMessage = computed(() => {
  if (rewardsReceived.value) return t('rewards.transactions.success');

  const key = rewardsStore.transactionError ? 'rewards.transactions.failed' : 'rewards.transactions.confimation';
  return t(key, { order: tOrdinal(rewardsStore.transactionStep), total: transactionStepsCount.value });
});

const hintText = computed(() => {
  if (!rewardsStore.rewardsAvailable) return '';
  const total = transactionStepsCount.value;
  return t('rewards.hint.howToClaimRewards', {
    symbols: rewardTokenSymbols.value.join(` ${t('rewards.andText')} `),
    transactions: tc('transactionText', total),
    count: total > 1 ? total : '',
    destination: t(total > 1 ? 'rewards.signing.accounts' : 'rewards.signing.extension'),
  });
});

const externalRewardsHintText = computed(() => {
  if (!evmAddress.value) return t('rewards.hint.connectExternalAccount');
  if (!rewardsStore.externalRewardsAvailable) return t('rewards.hint.connectAnotherAccount');
  return '';
});

const actionButtonLoading = computed(() => rewardsStore.rewardsFetching || rewardsStore.feeFetching);

const actionButtonText = computed(() => {
  if (actionButtonLoading.value) return '';
  if (!isLoggedIn.value) return t('connectWalletText');
  if (rewardsStore.transactionError) return t('retryText');
  if (isInsufficientBalance.value) {
    return t('insufficientBalanceText', { tokenSymbol: KnownSymbols.XOR });
  }
  return t('rewards.action.signAndClaim');
});

const actionButtonDisabled = computed(
  () =>
    rewardsStore.rewardsClaiming ||
    (isLoggedIn.value &&
      (actionButtonLoading.value || !rewardsStore.rewardsAvailable || !rewardsStore.fee || isInsufficientBalance.value))
);

const viewLoading = computed(() => parentLoadingRef.value || subscriptionsDataLoading.value || loading.value);

/** Keep both wallet identities stable through the provider check before claiming. */
async function handleAction() {
  if (!isLoggedIn.value) {
    connectSoraWallet();
    return;
  }
  if (!rewardsStore.rewardsAvailable) return;
  const internalAddress = soraAddress.value;
  const externalAddress = evmAddress.value;

  if (!internalAddress) return;

  if (externalAddress && rewardsStore.externalRewardsSelected) {
    const isConnected = await ethersUtil.checkAccountIsConnected(externalAddress);

    if (!isConnected || internalAddress !== soraAddress.value || externalAddress !== evmAddress.value) return;
  }
  if (actionButtonDisabled.value) return;

  await withNotifications(() => rewardsStore.claimRewards({ internalAddress, externalAddress }));
}

watch(
  evmAddress,
  (address) => {
    if (isLoggedIn.value) void rewardsStore.getExternalRewards(address);
  },
  { flush: 'sync' }
);

const missingPriceKey = computed(() =>
  getMissingRewardFiatPriceAssets(rewardsAmountHeaderItems.value, walletStore.fiatPriceObject)
    .map(({ address }) => address)
    .join('|')
);
const indexerEndpoint = computed(() => {
  const type = walletStore.indexerType;
  return type && walletStore.indexers?.[type]?.endpoint;
});

let requestedPriceKey = '';
watch(
  [isLoggedIn, missingPriceKey, indexerEndpoint],
  async ([loggedIn, key, endpoint]) => {
    if (!loggedIn || !endpoint || !key || key === requestedPriceKey) return;
    requestedPriceKey = key;
    try {
      await walletStore.subscribeOnFiatPrice();
    } catch (error) {
      requestedPriceKey = '';
      console.error(error);
    }
  },
  { flush: 'post', immediate: true }
);

onBeforeUnmount(disconnectExternalNetwork);
</script>

<style lang="scss">
// Layout and hero details of the rewards page. The shared tokens and card look live in `styles/rewards.scss`.
.rewards {
  width: 100%;
}

// The query container is the content wrapper, not the page root: the root also holds the provider dialog, and a
// container would become the containing block of anything fixed inside it.
.rewards-content {
  position: relative;
  display: grid;
  gap: 20px;
  width: 100%;
  container-type: inline-size;
  container-name: rewards;

  .el-loading-mask {
    border-radius: var(--s-border-radius-medium);
  }
}

.rewards-hero {
  &__layout {
    display: flex;
    flex-direction: column-reverse;
    align-items: center;
    gap: 28px;
    text-align: center;
  }

  &__main {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 18px;
    width: 100%;
    min-width: 0;
  }
}

@container rw-hero (min-width: 620px) {
  .rewards-hero {
    &__layout {
      flex-direction: row;
      justify-content: space-between;
      gap: 32px;
      padding-block: 8px;
      text-align: start;
    }

    &__main {
      flex: 1 1 auto;
      align-items: flex-start;
      width: auto;
    }
  }

  .rewards-progress {
    justify-items: start;

    .rw-steps {
      justify-content: flex-start;
    }
  }
}

.rewards-hero {
  &__title {
    margin: 0;
    color: var(--rw-hero-ink, #fff);
    font-size: clamp(1.6rem, 4.2vw, 2.4rem);
    font-weight: 700;
    letter-spacing: -0.025em;
    line-height: 1.12;
    text-wrap: balance;
  }

  &__hint {
    max-width: 46ch;
    margin: 0;
    color: var(--rw-hero-muted, #cdb9e8);
    font-size: var(--s-font-size-small);
    line-height: 1.6;
  }
}

// Status pill. The dot pulses with a ring that only changes transform and opacity.
.rewards-status {
  --rw-dot: #a78bfa;

  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px;
  padding-inline: 12px 14px;
  border: 1px solid var(--rw-hero-line, rgba(255, 255, 255, 0.16));
  border-radius: 999px;
  background: var(--rw-hero-glass, rgba(255, 255, 255, 0.07));
  color: var(--rw-hero-ink, #fff);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.02em;
  line-height: 1.3;

  &__dot {
    position: relative;
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--rw-dot);

    &::after {
      content: '';
      position: absolute;
      inset: 0;
      border-radius: 50%;
      background: var(--rw-dot);
      opacity: 0;
      animation: rw-dot-pulse 2.2s ease-out infinite;
      will-change: transform, opacity;
    }
  }

  &--ready {
    --rw-dot: #34d399;
  }

  &--claiming {
    --rw-dot: #fbbf24;

    .rewards-status__dot::after {
      animation-duration: 1.1s;
    }
  }

  &--success {
    --rw-dot: #34d399;
  }

  &--error {
    --rw-dot: #ff8a8a;
  }

  &--success &__dot::after,
  &--error &__dot::after,
  &--empty &__dot::after {
    animation: none;
  }
}

.rewards-stats {
  display: flex;
  flex-wrap: wrap;
  justify-content: inherit;
  gap: 10px;
  margin: 0;
}

// Stat tiles: label, then a value in proportional figures.
.rewards-stat {
  min-width: 112px;
  padding: 10px 16px 11px;
  border: 1px solid var(--rw-hero-line, rgba(255, 255, 255, 0.16));
  border-radius: 16px;
  background: var(--rw-hero-glass, rgba(255, 255, 255, 0.07));
  text-align: start;

  dt {
    color: var(--rw-hero-muted, #cdb9e8);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.1em;
    line-height: 1.4;
    text-transform: uppercase;
  }

  dd {
    margin: 2px 0 0;
    color: var(--rw-hero-ink, #fff);
    font-size: 20px;
    font-weight: 700;
    letter-spacing: -0.01em;
    line-height: 1.25;
  }

  dd .formatted-amount--fiat-value {
    color: inherit;
    font-weight: inherit;
    line-height: inherit;
  }
}

.rewards-progress {
  display: grid;
  justify-items: center;
  gap: 12px;
  width: 100%;
  margin-top: 4px;
}

.rewards-claiming-text {
  font-size: var(--s-heading5-font-size);
  font-weight: 600;
  line-height: var(--s-line-height-big);

  &--transaction {
    color: var(--rw-hero-muted, #cdb9e8);
    font-size: var(--s-font-size-mini);
    line-height: var(--s-line-height-big);
  }
}

.rewards-grid {
  display: grid;
  grid-template-columns: #{'minmax(0, 1fr)'};
  gap: 20px;
  align-items: start;
}

@container rewards (min-width: 860px) {
  .rewards-grid {
    grid-template-columns: #{'minmax(0, 1.1fr) minmax(0, 1fr)'};
  }

  // Without the claim column the analytics use the full width: two cards side by side, the price card below them.
  .rewards-grid--solo .rewards-insights {
    grid-column: 1 / -1;
    grid-template-columns: #{'minmax(0, 1fr) minmax(0, 1fr)'};

    > :last-child {
      grid-column: 1 / -1;
    }
  }
}

.rewards-insights {
  display: grid;
  grid-template-columns: #{'minmax(0, 1fr)'};
  gap: 20px;
  min-width: 0;
}

.rewards-claim {
  display: grid;
  grid-template-columns: #{'minmax(0, 1fr)'};
  gap: 14px;
  align-content: start;

  .rw-card__head {
    margin-bottom: 0;
  }

  &--retry {
    padding: 14px;
  }
}

.rewards-howto {
  display: grid;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
  counter-reset: rewards-step;

  li {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 14px;
    border: 1px solid var(--rw-line, #ede4e7);
    border-radius: 16px;
    background: color-mix(in srgb, var(--rw-ink, #2a171f) 3%, transparent);
    color: var(--rw-ink, #2a171f);
    font-size: var(--s-font-size-small);
    font-weight: 600;
    counter-increment: rewards-step;

    &::before {
      content: counter(rewards-step);
      flex: none;
      display: grid;
      place-items: center;
      width: 26px;
      height: 26px;
      border-radius: 50%;
      background: var(--rw-accent, #d8267a);
      color: var(--rw-on-accent, #fff);
      font-size: 12px;
      font-weight: 700;
    }
  }
}

.rewards-amount {
  display: grid;
  grid-template-columns: #{'minmax(0, 1fr)'};
  gap: 12px;
  width: 100%;

  .el-divider {
    margin: 0;
    opacity: 0.5;
  }
}

.rewards-footer {
  display: grid;
  gap: $inner-spacing-small;
  margin-top: $inner-spacing-mini;

  &-hint {
    padding: 0;
    color: var(--rw-muted, var(--s-color-base-content-secondary));
    font-size: var(--s-font-size-extra-small);
    font-weight: 400;
    line-height: var(--s-line-height-base);
  }
}

.rewards-account {
  display: flex;
  flex-flow: row wrap;
  justify-content: space-between;
  gap: $inner-spacing-mini;
  padding: 0 $inner-spacing-tiny;
  font-size: var(--s-font-size-mini);
  line-height: var(--s-line-height-big);

  &-group {
    display: flex;
    align-items: center;
    gap: $inner-spacing-mini;
  }

  &-logo {
    width: 16px;
    height: 16px;
  }

  &-btn {
    @include copy-address;

    &.disconnect {
      color: var(--s-color-status-error-text, var(--s-color-status-error));
    }
  }
}

.rewards-fee-block {
  padding: 0 $inner-spacing-tiny;
}

.rewards-fee-share {
  margin: 6px 0 0;
  color: var(--rw-muted, var(--s-color-base-content-secondary));
  font-size: var(--s-font-size-extra-small);
  line-height: 1.5;
}

.rewards-hint {
  margin: 0;
  padding: 0 $inner-spacing-tiny;
  color: var(--rw-muted, var(--s-color-base-content-secondary));
  font-size: var(--s-font-size-extra-small);
  font-weight: 400;
  line-height: 1.55;
  text-align: start;
}

.rewards-action-button i {
  top: $inner-spacing-mini;
}

.rewards-action-button {
  width: 100%;

  // In the hero the button is as wide as its text needs (but never narrower than a comfortable target).
  &--hero {
    width: auto;
    min-width: min(100%, 260px);
    margin-top: 6px;
  }
}

// The main button gets a slow highlight that sweeps across it. The sweep is a transform animation, so it is cheap,
// and it stops while the button is disabled or loading.
.rewards-action-button.el-button.s-primary:not(.is-disabled):not(.is-loading) {
  position: relative;
  overflow: hidden;
  isolation: isolate;

  &::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: 1;
    background: linear-gradient(105deg, transparent 38%, rgba(255, 255, 255, 0.38) 50%, transparent 62%);
    transform: translate3d(-120%, 0, 0);
    animation: rw-shine 5s ease-in-out 1.5s infinite;
    pointer-events: none;
    will-change: transform;
  }
}

// The app-wide large CTA never wraps and is 42px high. Here the label can be long ("Insufficient XOR balance", longer
// translations), so it wraps onto a second line instead of being cut off, and steps down a size in a narrow column.
button.el-button.s-typography-button--large.rewards-action-button {
  height: auto !important;
  min-height: 42px;
  padding-block: 8px !important;
  white-space: normal !important;
  text-wrap: balance;

  > span,
  .s-button__text {
    justify-content: center;
    overflow: visible !important;
    line-height: 1.15 !important;
    text-align: center;
    text-overflow: clip !important;
    white-space: normal !important;
  }
}

@container rewards (max-width: 480px) {
  button.el-button.s-typography-button--large.rewards-action-button {
    font-size: 20px !important;

    > span,
    .s-button__text {
      font-size: 20px !important;
    }
  }
}

.rewards-connect-button {
  width: 100%;
}

.rewards-connect-button.el-button.neumorphic.s-tertiary {
  [design-system-theme='light'] & {
    box-shadow: none;
  }
}

@keyframes rw-dot-pulse {
  from {
    opacity: 0.7;
    transform: scale(1);
  }
  to {
    opacity: 0;
    transform: scale(2.8);
  }
}

@keyframes rw-shine {
  0%,
  55% {
    transform: translate3d(-120%, 0, 0);
  }
  100% {
    transform: translate3d(120%, 0, 0);
  }
}

@media (prefers-reduced-motion: reduce) {
  .rewards-status__dot::after,
  .rewards-action-button.el-button.s-primary::after {
    animation: none;
  }
}
</style>
