<template>
  <div v-loading="parentLoading" class="container staking-overview" :aria-busy="parentLoading">
    <header class="overview-header">
      <BackButton :page="StakingPageNames.Staking" />
      <h1>{{ t('soraStaking.overview.title') }}</h1>
      <button
        class="refresh"
        type="button"
        :aria-label="t('connection.action.refresh')"
        :title="t('connection.action.refresh')"
        :disabled="parentLoading"
        @click="emit('refresh-staking')"
      >
        <svg
          aria-hidden="true"
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M20 11a8 8 0 1 0-1.4 5.5M20 5v6h-6" />
        </svg>
      </button>
    </header>

    <div class="position" role="status" aria-atomic="true">
      <template v-if="balance">
        <div class="position-label" :class="{ waiting: status === 'unstaking' }">
          {{ balance.label }}
        </div>
        <div class="position-balance" :class="{ compact: balance.amount.length > 12 }">
          <TokenLogo :token="stakingAsset" size="medium" aria-hidden="true" />
          <FormattedAmountWithFiatValue
            class="position-amount"
            :asset-symbol="TranslationConsts.XOR"
            symbol-as-decimal
            value-can-be-hidden
            :value="balance.amount"
            :fiat-value="balance.fiat ?? undefined"
          />
        </div>
      </template>
      <template v-else>
        <div v-if="isIntro" class="token-pair" aria-hidden="true">
          <TokenLogo :token="stakingAsset" :token-symbol="TranslationConsts.XOR" size="bigger" />
          <TokenLogo :token="rewardAsset" :token-symbol="TranslationConsts.VAL" size="big" />
        </div>
        <h2 v-if="status === 'loading'">{{ t('mst.loading') }}</h2>
        <h2 v-else-if="status === 'submitted'">{{ t('transactionSubmittedText') }}</h2>
        <h2 v-else>{{ t(`soraStaking.overview.${status}`) }}</h2>
        <p v-if="isIntro">{{ t('soraStaking.overview.description') }}</p>
      </template>
    </div>

    <template v-if="status !== 'loading'">
      <div v-if="isIntro && (spendable || minNominatorBondAvailable || period || needsValidators)" class="terms">
        <InfoLine
          v-if="spendable"
          :label="t('assets.balance.transferable')"
          :value="spendable"
          :asset-symbol="TranslationConsts.XOR"
          value-can-be-hidden
        />
        <InfoLine
          v-if="minNominatorBondAvailable"
          :label="t('soraStaking.info.minimumStake')"
          :value="minNominatorBondFormatted"
          :asset-symbol="TranslationConsts.XOR"
        />
        <InfoLine v-if="period" :label="t('soraStaking.info.unstakingPeriod')" :value="period" />
        <InfoLine v-if="needsValidators" :label="t('soraStaking.info.validators')" :value="t('noDataText')" />
      </div>

      <div class="actions">
        <button v-if="status === 'disconnected'" type="button" class="primary" @click="connectSoraWallet">
          {{ t('connectWalletText') }}
        </button>
        <button
          v-else-if="status === 'unavailable' || needsValidators"
          type="button"
          class="primary"
          @click="emit('refresh-staking')"
        >
          {{ t('retryText') }}
        </button>
        <button v-else-if="status === 'submitted'" type="button" class="secondary" @click="emit('refresh-staking')">
          {{ t('connection.action.refresh') }}
        </button>
        <button v-else-if="status === 'empty'" type="button" class="primary" @click="startStaking">
          {{ t('soraStaking.newStake.title') }}
        </button>
        <template v-else>
          <button v-if="status === 'ready'" type="button" class="primary" @click="dialog = 'withdraw'">
            {{ t('soraStaking.actions.withdraw') }}
          </button>
          <button type="button" :class="status === 'staked' ? 'primary' : 'secondary'" @click="dialog = 'add'">
            {{ t('soraStaking.actions.more') }}
          </button>
          <button v-if="status === 'staked'" type="button" class="secondary" @click="dialog = 'remove'">
            {{ t('soraStaking.actions.remove') }}
          </button>
        </template>
      </div>

      <template v-if="isLoggedIn">
        <div v-if="status === 'staked' && hasReady" class="account-row">
          <div class="row-content">
            <span class="row-label">{{ t('soraStaking.overview.ready') }}</span>
            <FormattedAmountWithFiatValue
              :asset-symbol="TranslationConsts.XOR"
              :value="withdrawableFundsFormatted"
              :fiat-value="withdrawableFundsFiat ?? undefined"
              value-can-be-hidden
            />
          </div>
          <button type="button" class="secondary" @click="dialog = 'withdraw'">
            {{ t('soraStaking.actions.withdraw') }}
          </button>
        </div>

        <div v-if="balance && hasUnlocking" class="account-row">
          <div class="row-content">
            <template v-if="status !== 'unstaking'">
              <span class="row-label">{{ t('soraStaking.info.unstaking') }}</span>
              <FormattedAmountWithFiatValue
                :asset-symbol="TranslationConsts.XOR"
                :value="unlockingFunds.toLocaleString()"
                :fiat-value="unlockingFundsFiat ?? undefined"
                value-can-be-hidden
              />
            </template>
            <span v-if="nextWithdrawalEra && activeEra && activeEraStart" class="next-withdrawal">
              {{ t('soraStaking.withdraw.nextWithdrawal') }}
              <EraCountdown :target-era="nextWithdrawalEra" />
            </span>
            <span v-else-if="status === 'unstaking'" class="row-label">
              {{ t('soraStaking.allWithdrawsDialog.information') }}
            </span>
          </div>
          <button
            type="button"
            class="text-button"
            :aria-label="t('soraStaking.allWithdrawsDialog.title')"
            @click="dialog = 'schedule'"
          >
            {{ t('soraStaking.withdraw.seeAll') }}
          </button>
        </div>
        <InfoLine
          v-if="balance && !withdrawalsAvailable"
          :label="t('soraStaking.info.unstaking')"
          :value="t('noDataText')"
        />

        <div v-if="hasRewards" class="account-row">
          <div class="row-content">
            <button class="text-button" type="button" @click="dialog = 'rewards'">
              {{ t('soraStaking.pendingRewardsDialog.title') }}
              <s-icon class="chevron" name="arrows-chevron-right-rounded-24" size="16" />
            </button>
            <FormattedAmountWithFiatValue
              :asset-symbol="TranslationConsts.VAL"
              :value="rewardedFundsFormatted"
              :fiat-value="rewardedFundsFiat ?? undefined"
              value-can-be-hidden
            />
          </div>
          <button type="button" class="secondary" @click="dialog = 'claim'">
            {{ t('soraStaking.actions.claim') }}
          </button>
        </div>

        <InfoLine
          v-else-if="balance || (status === 'empty' && !rewardsAvailable)"
          :label="t('soraStaking.pendingRewardsDialog.title')"
          :value="rewardsAvailable ? rewardedFundsFormatted : t('noDataText')"
          :asset-symbol="rewardsAvailable ? TranslationConsts.VAL : undefined"
          :value-can-be-hidden="rewardsAvailable"
        />

        <button
          v-if="balance && stakingInfo && validators.length"
          class="validators"
          type="button"
          @click="dialog = 'validators'"
        >
          {{ t('soraStaking.info.selectedValidators') }}
          <span class="text-button">
            {{ stakingInfo.myValidators.length || t('soraStaking.validators.select') }}
            <s-icon class="chevron" name="arrows-chevron-right-rounded-24" size="18" />
          </span>
        </button>
        <InfoLine v-else-if="balance" :label="t('soraStaking.info.selectedValidators')" :value="t('noDataText')" />
        <InfoLine v-if="balance && period" :label="t('soraStaking.info.unstakingPeriod')" :value="period" />
      </template>

      <details v-if="status !== 'unavailable'" class="staking-statistics">
        <summary>
          {{ t('networkStatisticsText') }}
          <s-icon name="arrows-chevron-bottom-24" size="18" />
        </summary>
        <div class="overview-info">
          <InfoLine :label="t('soraStaking.info.rewardToken')" :value="TranslationConsts.VAL">
            <template #info-line-value-prefix>
              <TokenLogo :token="rewardAsset" :token-symbol="TranslationConsts.VAL" size="mini" aria-hidden="true" />
            </template>
          </InfoLine>
          <InfoLine
            v-if="!isIntro && minNominatorBondAvailable"
            :label="t('soraStaking.info.minimumStake')"
            :value="minNominatorBondFormatted"
            :asset-symbol="TranslationConsts.XOR"
          />
          <InfoLine
            v-if="totalStakedAvailable"
            :label="t('soraStaking.info.totalLiquidityStaked')"
            :value="totalStakedFormatted"
          />
          <InfoLine
            v-if="Number.isFinite(maxApy) && maxApy > 0"
            :label="`${TranslationConsts.Max} ${TranslationConsts.APY}`"
            :value="`${maxApy}%`"
          />
          <InfoLine v-if="totalNominators != null" :label="t('soraStaking.info.nominators')" :value="totalNominators" />
          <InfoLine v-if="validators.length" :label="t('soraStaking.info.validators')" :value="validators.length" />
        </div>
      </details>
    </template>

    <template v-if="isLoggedIn && !parentLoading">
      <StakeDialog
        :visible="dialog === 'add' || dialog === 'remove'"
        :mode="dialog === 'remove' ? StakeDialogMode.REMOVE : StakeDialogMode.ADD"
        @update:visible="dialog = null"
        @confirm="dialog = null"
      />
      <ClaimRewardsDialog
        :visible="dialog === 'claim'"
        @update:visible="dialog = null"
        @show-rewards="dialog = 'rewards'"
      />
      <PendingRewardsDialog :visible="dialog === 'rewards'" @update:visible="dialog = null" />
      <WithdrawDialog
        :visible="dialog === 'withdraw'"
        @update:visible="dialog = null"
        @show-all-withdraws="dialog = 'schedule'"
      />
      <AllWithdrawsDialog :visible="dialog === 'schedule'" @update:visible="dialog = null" />
      <ValidatorsDialog :visible="dialog === 'validators'" @update:visible="dialog = null" @confirm="dialog = null" />
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';

import { useInternalConnect } from '@/composables/useInternalConnect';
import { useTranslation } from '@/composables/useTranslation';
import { TranslationConsts } from '@/consts';
import { fetchData } from '@/indexer/queries/staking/nominators';
import FormattedAmountWithFiatValue from '@/lib/soraneo-wallet/src/components/FormattedAmountWithFiatValue.vue';
import InfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';
import TokenLogo from '@/lib/soraneo-wallet/src/components/TokenLogo.vue';
import { formatAssetBalance } from '@/utils/asset-formatting';
import { StakingPageNames } from '@/modules/staking/consts';
import AllWithdrawsDialog from '@/modules/staking/sora/components/AllWithdrawsDialog.vue';
import BackButton from '@/modules/staking/sora/components/BackButton.vue';
import ClaimRewardsDialog from '@/modules/staking/sora/components/ClaimRewardsDialog.vue';
import EraCountdown from '@/modules/staking/sora/components/EraCountdown.vue';
import PendingRewardsDialog from '@/modules/staking/sora/components/PendingRewardsDialog.vue';
import StakeDialog from '@/modules/staking/sora/components/StakeDialog.vue';
import ValidatorsDialog from '@/modules/staking/sora/components/ValidatorsDialog.vue';
import WithdrawDialog from '@/modules/staking/sora/components/WithdrawDialog.vue';
import { useSoraStaking } from '@/modules/staking/sora/composables/useSoraStaking';
import { SoraStakingPageNames, StakeDialogMode } from '@/modules/staking/sora/consts';

defineOptions({ name: 'SoraOverviewPage' });
const props = defineProps<{ parentLoading?: boolean }>();
const emit = defineEmits<{ 'refresh-staking': [] }>();
const router = useRouter();
const { t } = useTranslation();
const { isLoggedIn, connectSoraWallet } = useInternalConnect();
const {
  stash,
  stakingInfo,
  bondSubmitted,
  stakingInitialized,
  positionAvailable,
  stakingAsset,
  rewardAsset,
  lockedFunds,
  lockedFundsFiat,
  unlockingFunds,
  unlockingFundsFiat,
  withdrawalsAvailable,
  withdrawableFunds,
  withdrawableFundsFiat,
  withdrawableFundsFormatted,
  nextWithdrawalEra,
  pendingRewards,
  rewardedFunds,
  rewardedFundsFormatted,
  rewardedFundsFiat,
  unbondPeriodFormatted: period,
  minNominatorBondAvailable,
  minNominatorBondFormatted,
  totalStakedAvailable,
  totalStakedFormatted,
  validators,
  currentEra,
  activeEra,
  activeEraStart,
  maxApy,
  totalNominators,
  setTotalNominators,
} = useSoraStaking();

type Dialog = 'add' | 'remove' | 'withdraw' | 'schedule' | 'claim' | 'rewards' | 'validators';
const dialog = ref<Dialog | null>(null);

const hasReady = computed(() => withdrawalsAvailable.value && withdrawableFunds.value.isGtZero());
const hasUnlocking = computed(() => withdrawalsAvailable.value && unlockingFunds.value.isGtZero());
const rewardsAvailable = computed(
  () => pendingRewards.value != null && rewardedFunds.value.isFinity() && Boolean(rewardAsset.value)
);
const hasRewards = computed(() => rewardsAvailable.value && rewardedFunds.value.isGtZero());

/** A fully unbonding account still has a bond and must use the existing bond flow. */
const status = computed(() => {
  if (props.parentLoading) return 'loading';
  if (!isLoggedIn.value) return 'disconnected';
  if (bondSubmitted.value) return 'submitted';
  if (!positionAvailable.value || !stakingAsset.value) return 'unavailable';
  if (!stakingInitialized.value) return 'empty';
  if (lockedFunds.value.isGtZero()) return 'staked';
  if (hasReady.value) return 'ready';
  return hasUnlocking.value ? 'unstaking' : 'unavailable';
});
const isIntro = computed(() => status.value === 'empty' || status.value === 'disconnected');
const needsValidators = computed(() => status.value === 'empty' && !validators.value.length);

/** Lead with the remaining XOR when the entire position has been unstaked. */
const balance = computed(() => {
  switch (status.value) {
    case 'staked':
      return {
        label: t('soraStaking.validatorsList.staked'),
        amount: lockedFunds.value.toLocaleString(),
        fiat: lockedFundsFiat.value,
      };
    case 'ready':
      return {
        label: t('soraStaking.overview.ready'),
        amount: withdrawableFundsFormatted.value,
        fiat: withdrawableFundsFiat.value,
      };
    case 'unstaking':
      return {
        label: t('soraStaking.info.unstaking'),
        amount: unlockingFunds.value.toLocaleString(),
        fiat: unlockingFundsFiat.value,
      };
    default:
      return null;
  }
});

/** Spendable is a wallet balance before fees. A missing wallet read never becomes a zero. */
const spendable = computed(() => (status.value === 'empty' ? formatAssetBalance(stakingAsset.value) : ''));

/** Only a confirmed empty account enters the validator selection wizard. */
function startStaking(): void {
  void router.push({ name: SoraStakingPageNames.ValidatorsType });
}

watch([stash, isLoggedIn, () => props.parentLoading], () => {
  dialog.value = null;
});

watch(
  [currentEra, activeEra],
  async ([era, active], _, onCleanup) => {
    if (era == null || active == null) return;
    let current = true;
    onCleanup(() => {
      current = false;
    });
    // Network statistics are optional and must never block an account action.
    const count = await fetchData().catch(() => null);
    if (current && count != null) setTotalNominators(count);
  },
  { immediate: true }
);
</script>

<style scoped lang="scss">
.staking-overview {
  position: relative;
  width: 100%;
  margin: clamp(0px, 5vh, 48px) auto;
  padding: 18px clamp(18px, 4vw, 28px) 10px;
  border-radius: 24px;
  font-size: 14px;
  line-height: 1.45;
  overflow-wrap: anywhere;
  font-variant-numeric: tabular-nums;

  @media (max-width: 520px) {
    margin-block: 0;
  }

  :where(button:not(.back-button), summary) {
    padding: 0;
    border: none;
    background: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
    overflow-wrap: anywhere;
    transition:
      background-color 150ms ease,
      color 150ms ease;
  }

  :is(button, summary):focus-visible {
    outline: 2px solid var(--s-color-focus-ring);
    outline-offset: 3px;
  }

  .primary,
  .secondary {
    min-height: 46px;
    padding: 10px 16px;
    border-radius: 16px;
    font-size: 15px;
    font-weight: 600;
    text-wrap: balance;
  }

  button.primary {
    background: var(--s-color-action-fill);
    color: var(--s-color-on-action);
    &:hover {
      background: var(--s-color-action-fill-hover);
    }
  }

  button.secondary {
    background: var(--s-color-base-border-primary);
    &:hover {
      background: color-mix(in srgb, currentColor 15%, transparent);
    }
  }

  .text-button,
  button.text-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    color: var(--s-color-action-text);
    font-weight: 600;
  }

  button.text-button:hover,
  .validators:hover .text-button {
    text-decoration: underline;
  }

  :deep(.info-line) {
    gap: 6px;
    padding: 6px 0;
    margin: 0;
    font-size: 14px;
    line-height: 1.45;
    border: 0;
  }

  :deep(.info-line-label) {
    text-transform: none;
    word-break: normal;
    color: var(--s-color-base-content-secondary);
  }

  :deep(.info-line-content) {
    min-width: 0;
    margin: 0;
    word-break: normal;
  }
}

.overview-header {
  display: grid;
  grid-template-columns: 42px 1fr 42px;
  align-items: center;
  gap: 8px;
  margin-inline: -6px;

  h1 {
    min-width: 0;
    margin: 0;
    text-align: center;
    font-size: 19px;
    line-height: 1.3;
    font-weight: 600;
    letter-spacing: -0.03em;
  }

  button.refresh,
  button.back-button.el-button.neumorphic.s-action {
    display: grid;
    place-items: center;
    width: 42px;
    height: 42px;
    border-radius: 50%;
    background: transparent;
    box-shadow: none;
    color: var(--s-color-base-content-secondary);
    &:hover {
      background: var(--s-color-base-border-primary);
    }
  }
}

.position {
  display: grid;
  justify-items: center;
  align-content: center;
  padding-block: 26px 18px;
  text-align: center;
  gap: 8px;
  min-width: 0;

  h2 {
    font-size: clamp(22px, 5vw, 26px);
    letter-spacing: -0.035em;
    font-weight: 600;
    line-height: 1.25;
    margin: 0;
    text-wrap: balance;
  }

  p {
    color: var(--s-color-base-content-secondary);
    max-width: 34ch;
    line-height: 1.55;
    margin: 0;
    text-wrap: balance;
  }
}

.token-pair {
  display: flex;
  align-items: flex-end;
  direction: ltr;
  margin-bottom: 8px;

  .logo + .logo {
    margin-left: -10px;
    margin-bottom: -3px;
    outline: 4px solid var(--s-color-utility-surface);
    border-radius: 50%;
  }
}

.position-label {
  display: inline-flex;
  align-items: center;
  color: var(--s-color-status-success-text);
  gap: 8px;
  font-weight: 600;
  &.waiting {
    color: var(--s-color-status-warning-text);
  }
  &::before {
    content: '';
    width: 8px;
    height: 8px;
    background: currentColor;
    border-radius: 50%;
  }
}

.position-balance {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-width: 0;
  max-width: 100%;
  &.compact .position-amount {
    font-size: clamp(18px, 4.7vw, 23px);
  }
  .logo {
    margin-top: 3px;
  }
}

.position-amount {
  flex-direction: column;
  align-items: flex-start;
  min-width: 0;
  text-align: start;
  font-size: clamp(26px, 6vw, 34px);
  font-weight: 600;
  letter-spacing: -0.035em;
  line-height: 1.2;
  :deep(.formatted-amount) {
    max-width: 100%;
  }
  :deep(.formatted-amount__symbol) {
    font-size: 0.7em;
  }
  :deep(.formatted-amount--fiat-value) {
    margin-top: 4px;
    font-size: 15px;
    letter-spacing: normal;
  }
}

.terms {
  padding-block: 10px;
  border-block: 1px solid var(--s-color-base-border-secondary);
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-block: 8px 20px;

  .terms + & {
    margin-block-start: 20px;
  }
  button {
    flex: 1 1 120px;
  }
}

.account-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding-block: 14px;
  border-top: 1px solid var(--s-color-base-border-secondary);

  .row-content {
    flex: 1 1 130px;
    min-width: 0;
    .text-button {
      text-align: start;
    }
  }
  .row-label,
  .next-withdrawal {
    display: block;
    color: var(--s-color-base-content-secondary);
  }
  .next-withdrawal {
    display: flex;
    flex-wrap: wrap;
    column-gap: 4px;
    font-size: 13px;
  }
  .formatted-amount__container {
    justify-content: flex-start;
    text-align: start;
    gap: 0 8px;
    font-size: 17px;
    font-weight: 600;
  }
  :deep(.formatted-amount--fiat-value) {
    font-size: 13px;
  }
  > button {
    min-height: 42px;
  }
}

@media (max-width: 375px) {
  .staking-overview .secondary,
  .staking-overview .primary {
    font-size: 14px;
    padding-inline: 9px;
  }
  .account-row {
    column-gap: 8px;
    .row-content {
      flex-basis: 120px;
    }
  }
}

.staking-overview .validators,
.staking-statistics summary {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  text-align: start;
  min-height: 46px;
}

.staking-overview button.validators {
  border-top: 1px solid var(--s-color-base-border-secondary);
  color: var(--s-color-base-content-secondary);
}

.staking-statistics {
  display: block;
  border-top: 1px solid var(--s-color-base-border-secondary);
  margin-top: 10px;
  .actions + & {
    margin-top: 0;
  }
  summary {
    list-style: none;
    font-weight: 600;
    &::-webkit-details-marker {
      display: none;
    }
    &:hover {
      color: var(--s-color-action-text);
    }
  }
  summary > * {
    transition: transform 180ms ease;
  }
  &[open] summary > * {
    transform: rotate(180deg);
  }
}

.overview-info {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding-bottom: 10px;
}

.chevron:dir(rtl),
.back-button:dir(rtl) {
  transform: scaleX(-1);
}

@media (prefers-reduced-motion: reduce) {
  .staking-overview :is(button, summary, summary > *) {
    transition: none;
  }
}
</style>
