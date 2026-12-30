<template>
  <s-card :class="['demeter-pool-card', { border }]">
    <pool-info>
      <template #prepend>
        <div class="demeter-pool-card-status">
          <s-icon
            v-if="hasStake"
            name="basic-placeholder-24"
            size="12"
            :class="['demeter-pool-card-status-icon', { active: activeStatus }]"
          ></s-icon>
          <span class="demeter-pool-card-status-title">{{ title }}</span>
        </div>
      </template>

      <info-line
        v-if="isLoggedIn && showBalance"
        value-can-be-hidden
        :label="t('demeterFarming.info.owned', { symbol: poolAssetSymbol })"
        :value="poolAssetBalanceFormatted"
        :fiat-value="poolAssetBalanceFiat"
      ></info-line>
      <info-line v-if="pricesAvailable" :value="apr">
        <template #info-line-prefix>
          <div class="apr">
            <span class="apr-label">{{ TranslationConsts.APR }}</span>
            <calculator-button @click="calculator">
              <span>{{ t('demeterFarming.calculator') }}</span>
            </calculator-button>
          </div>
        </template>
      </info-line>
      <info-line v-if="pricesAvailable" :label="t('demeterFarming.info.totalLiquidityLocked')" :value="tvl"></info-line>
      <info-line :label="t('demeterFarming.info.rewardToken')" :value="rewardAssetSymbol"></info-line>

      <info-line
        v-if="hasStake || hasRewards"
        value-can-be-hidden
        :label="t('demeterFarming.info.earned', { symbol: rewardAssetSymbol })"
        :value="rewardsFormatted"
        :fiat-value="rewardsFiat"
      ></info-line>
      <info-line
        v-if="hasStake"
        key="has-stake"
        value-can-be-hidden
        :label="poolShareText"
        :value="poolShareFormatted"
        :fiat-value="poolShareFiat"
      ></info-line>
      <info-line
        v-else
        key="no-stake"
        :label="t('demeterFarming.info.fee')"
        :label-tooltip="t('demeterFarming.info.feeTooltip')"
        :value="depositFeeFormatted"
      ></info-line>

      <template #buttons v-if="hasStake || hasRewards">
        <s-button type="secondary" class="s-typography-button--medium" @click="claim" :disabled="!hasRewards">{{
          t('demeterFarming.actions.claim')
        }}</s-button>
        <s-button type="secondary" class="s-typography-button--medium" @click="remove" :disabled="!hasStake">{{
          t('demeterFarming.actions.remove')
        }}</s-button>
      </template>

      <template #append>
        <s-button
          v-if="pool && activeStatus"
          type="primary"
          class="s-typography-button--large action-button"
          :disabled="isLoggedIn && depositDisabled"
          @click="isLoggedIn ? add() : connectSoraWallet()"
        >
          {{ isLoggedIn ? primaryButtonText : t('connectWalletText') }}
        </s-button>

        <a :href="link" target="_blank" rel="nofollow noopener" class="demeter-pool-card-copyright">
          {{ t('demeterFarming.poweredBy') }}
        </a>
      </template>
    </pool-info>
  </s-card>
</template>

<script lang="ts" setup>
import { computed, toRefs } from 'vue';

import PoolInfo from '@/components/shared/PoolInfo.vue';
import { Links, ZeroStringValue } from '@/consts';
import { useInternalConnect } from '@/composables/useInternalConnect';
import { useTranslation } from '@/composables/useTranslation';
import CalculatorButton from '@/modules/staking/demeter/components/CalculatorButton.vue';

import { useDemeterPoolStatus } from '../composables/useDemeterPoolStatus';
import { useDemeterPoolCard } from '../composables/useDemeterPoolCard';

import InfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';
import { demeterDialogProps } from './dialogProps';

defineOptions({ inheritAttrs: false });

const props = defineProps({
  ...demeterDialogProps,
  border: Boolean,
  showBalance: Boolean,
  apr: { type: String, default: ZeroStringValue },
  tvl: { type: String, default: ZeroStringValue },
});

const { border, showBalance, apr, tvl } = toRefs(props);
const { t, TranslationConsts } = useTranslation();
const { connectSoraWallet, isLoggedIn } = useInternalConnect();
const statusApi = useDemeterPoolStatus(props);
const { activeStatus, pricesAvailable, hasStake, depositDisabled, poolAssetBalance, emitParams } = statusApi;
const cardApi = useDemeterPoolCard(statusApi);
const {
  hasRewards,
  rewardAssetSymbol,
  poolAssetSymbol,
  rewardsFormatted,
  rewardsFiat,
  poolShareFormatted,
  poolShareFiat,
  depositFeeFormatted,
  poolShareTextArgs,
} = cardApi;
const link = Links.demeterFarmingPlatform;

const title = computed(() => {
  const key = activeStatus.value ? (hasStake.value ? 'active' : 'inactive') : 'stopped';
  return t(`demeterFarming.staking.${key}`);
});
const primaryButtonText = computed(() => t(`demeterFarming.actions.${hasStake.value ? 'add' : 'start'}`));
const poolAssetBalanceFormatted = computed(() => poolAssetBalance.value.toLocaleString());
const poolAssetBalanceFiat = computed(() =>
  props.poolAsset ? statusApi.getFiatAmountByFPNumber(poolAssetBalance.value, props.poolAsset) : null
);
const poolShareText = computed(() => t('demeterFarming.info.poolShare', poolShareTextArgs.value));

const emit = defineEmits<{
  (event: 'add' | 'remove' | 'claim' | 'calculator', payload: typeof emitParams.value): void;
}>();

const add = () => emit('add', emitParams.value);
const remove = () => emit('remove', emitParams.value);
const claim = () => emit('claim', emitParams.value);
const calculator = () => emit('calculator', emitParams.value);

defineExpose({
  border,
  showBalance,
  title,
  primaryButtonText,
  poolAssetBalanceFormatted,
  poolAssetBalanceFiat,
  connectSoraWallet,
  isLoggedIn,
  pricesAvailable,
  hasStake,
  hasRewards,
  depositDisabled,
  rewardAssetSymbol,
  poolAssetSymbol,
  rewardsFormatted,
  rewardsFiat,
  poolShareFormatted,
  poolShareFiat,
  depositFeeFormatted,
  poolShareText,
  add,
  remove,
  claim,
  calculator,
  statusApi,
  cardApi,
  link,
  apr,
  tvl,
});
</script>

<style lang="scss">
.demeter-pool-card.s-card.neumorphic {
  background: var(--s-color-base-on-accent);

  @include full-width-button('action-button', 0);

  &.border {
    border: 1px solid var(--s-color-theme-accent);
  }
}
</style>

<style lang="scss" scoped>
.demeter-pool-card {
  &-status {
    &-icon {
      margin-right: $inner-spacing-small;
      color: var(--s-color-status-error);

      &.active {
        color: var(--s-color-status-success);
      }
    }

    &-title {
      font-size: var(--s-font-size-medium);
      font-weight: 600;
      line-height: var(--s-line-height-reset);
      text-transform: uppercase;
    }
  }

  &-copyright {
    font-size: var(--s-font-size-mini);
    font-weight: 400;
    line-height: var(--s-line-height-reset);
    text-transform: uppercase;
    opacity: 0.75;
    color: var(--s-color-base-content-primary);
    text-decoration: none;

    @include focus-outline;
  }
}

.apr {
  display: flex;
  align-items: center;

  &-label {
    margin-right: $inner-spacing-mini;
  }
}
</style>
