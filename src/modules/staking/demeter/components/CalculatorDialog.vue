<template>
  <dialog-base v-model:visible="isVisible" :title="`${TranslationConsts.APR} ${t('demeterFarming.calculator')}`">
    <div class="calculator-dialog">
      <dialog-title :base-asset="baseAsset" :pool-asset="poolAsset" :is-farm="isFarm"></dialog-title>

      <s-form class="el-form--actions" :show-message="false">
        <template v-if="isFarm && baseAsset">
          <token-input
            :balance="baseAssetBalance.toCodecString()"
            :is-max-available="isBaseAssetMaxButtonAvailable"
            :title="t('demeterFarming.amountAdd')"
            :token="baseAsset"
            :model-value="baseAssetValue"
            @update:model-value="handleAssetValue('base', $event)"
            @max="handleMax('base')"
          ></token-input>

          <s-icon v-if="poolAsset" class="icon-divider" name="plus-16"></s-icon>
        </template>

        <token-input
          v-if="poolAsset"
          :balance="poolAssetBalance.toCodecString()"
          :is-max-available="isPoolAssetMaxButtonAvailable"
          :title="t('demeterFarming.amountAdd')"
          :token="poolAsset"
          :model-value="poolAssetValue"
          @update:model-value="handleAssetValue('pool', $event)"
          @max="handleMax('pool')"
        ></token-input>
      </s-form>

      <div class="duration">
        <info-line label="Duration" class="duration-title"></info-line>
        <s-tabs type="rounded" :value="selectedPeriod" @update:model-value="selectPeriod" class="duration-tabs">
          <s-tab v-for="period in intervals" :key="period" :name="String(period)" :label="`${period}D`"></s-tab>
        </s-tabs>
      </div>

      <div class="results">
        <div class="results-title">{{ TranslationConsts.APR }} {{ t('demeterFarming.results') }}</div>

        <info-line
          :label="TranslationConsts.ROI"
          :label-tooltip="t('tooltips.roi')"
          :value="calculatedRoiPercentFormatted"
        ></info-line>
        <info-line
          :label="rewardsText"
          :value="calculatedRewardsFormatted"
          :fiat-value="calculatedRewardsFiat"
        ></info-line>
      </div>

      <a :href="link" target="_blank" rel="nofollow noopener" class="demeter-copyright">
        {{ t('demeterFarming.poweredBy') }}
      </a>
    </div>
  </dialog-base>
</template>

<script lang="ts" setup>
import { FPNumber, Operation, type CodecString } from '@/lib/substrate/sdk';
import { computed, ref, watch, type PropType } from 'vue';

import TokenInput from '@/components/shared/Input/TokenInput.vue';
import { useTranslation } from '@/composables/useTranslation';
import { Links } from '@/consts';
import DialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';
import InfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';
import { useSettingsStore } from '@/stores/settings';
import { formatDecimalPlaces, getAssetBalance, getMaxValue, isMaxButtonAvailable } from '@/utils';

import { useDemeterPoolCard } from '../composables/useDemeterPoolCard';
import { useDemeterPoolStatus } from '../composables/useDemeterPoolStatus';
import { demeterAmountDialogProps } from './dialogProps';
import DialogTitle from './DialogTitle.vue';

const props = defineProps({
  ...demeterAmountDialogProps,
  emission: { type: Object as PropType<FPNumber>, default: () => FPNumber.ZERO },
});

defineEmits<{ close: [] }>();

const isVisible = defineModel<boolean>('visible', { default: false });
const settingsStore = useSettingsStore();
const { t, TranslationConsts } = useTranslation();
const statusApi = useDemeterPoolStatus(props);
const { isFarm, lpBalance, poolAssetBalance, poolAsset, rewardAsset, liquidity } = statusApi;
const { xor, rewardAssetSymbol, depositFee, poolAssetPrice, rewardAssetPrice } = useDemeterPoolCard(statusApi);

const baseAssetValue = ref('');
const poolAssetValue = ref('');

watch(isVisible, () => {
  baseAssetValue.value = '';
  poolAssetValue.value = '';
});

const intervals = [1, 7, 30, 90];
const interval = ref(1);
const link = Links.demeterFarmingPlatform;

const networkFee = computed<CodecString>(
  () => settingsStore.networkFees?.[Operation.DemeterFarmingDepositLiquidity] ?? '0'
);
const selectedPeriod = computed(() => String(interval.value));
const rewardsText = computed(() => t('demeterFarming.rewards', { symbol: rewardAssetSymbol.value }));

const baseAssetBalance = computed(() =>
  FPNumber.fromCodecValue(getAssetBalance(props.baseAsset), props.baseAsset?.decimals ?? FPNumber.DEFAULT_PRECISION)
);

const isBaseAssetMaxButtonAvailable = computed(() =>
  Boolean(
    props.baseAsset &&
    xor.value &&
    isMaxButtonAvailable(props.baseAsset, baseAssetValue.value, networkFee.value, xor.value)
  )
);

const isPoolAssetMaxButtonAvailable = computed(() =>
  Boolean(
    poolAsset.value &&
    xor.value &&
    isMaxButtonAvailable(poolAsset.value, poolAssetValue.value, networkFee.value, xor.value)
  )
);

const userTokensDeposit = computed(() => {
  if (!poolAsset.value) return FPNumber.ZERO;
  const poolValue = new FPNumber(poolAssetValue.value || 0);
  if (!isFarm.value) return poolValue;

  const secondBalance = FPNumber.fromCodecValue(liquidity.value?.secondBalance ?? 0);
  if (secondBalance.isZero()) return FPNumber.ZERO;

  return lpBalance.value.mul(poolValue).div(secondBalance);
});

const userTokensDepositWithFee = computed(() =>
  userTokensDeposit.value.mul(FPNumber.ONE.sub(new FPNumber(depositFee.value)))
);

const calculatedRewards = computed(() => {
  const currentPool = statusApi.pool.value;
  if (!currentPool) return FPNumber.ZERO;

  const totalDeposit = currentPool.totalTokensInPool.add(userTokensDepositWithFee.value);
  if (totalDeposit.isZero()) return FPNumber.ZERO;

  const period = new FPNumber(interval.value);
  const blocksPerDay = new FPNumber(14_400);
  const blocksProduced = period.mul(blocksPerDay);

  return props.emission.mul(blocksProduced).mul(userTokensDepositWithFee.value).div(totalDeposit);
});

const calculatedRewardsFormatted = computed(() => calculatedRewards.value.toLocaleString());
const calculatedRewardsFiat = computed(() => {
  if (!rewardAsset.value) return null;
  return statusApi.getFiatAmountByFPNumber(calculatedRewards.value, rewardAsset.value);
});

const calculatedRoiPercent = computed(() => {
  if (!poolAsset.value) return FPNumber.ZERO;
  const deposit = new FPNumber(poolAssetValue.value || 0);
  if (deposit.isZero() || poolAssetPrice.value.isZero()) return FPNumber.ZERO;

  const multiplier = isFarm.value ? 2 : 1;
  const valueOfDepositUSD = deposit.mul(new FPNumber(multiplier)).mul(poolAssetPrice.value);
  const costOfDepositFeeUSD = valueOfDepositUSD.mul(new FPNumber(depositFee.value));
  const costOfNetworkFeeUSD = FPNumber.fromCodecValue(networkFee.value).mul(
    FPNumber.fromCodecValue(statusApi.getAssetFiatPrice(xor.value) ?? 0)
  );

  const costOfInvestmentUSD = costOfDepositFeeUSD.add(costOfNetworkFeeUSD);
  const valueOfInvestmentUSD = calculatedRewards.value.mul(rewardAssetPrice.value);

  return valueOfInvestmentUSD.sub(costOfInvestmentUSD).div(valueOfDepositUSD).mul(FPNumber.HUNDRED);
});

const calculatedRoiPercentFormatted = computed(() => formatDecimalPlaces(calculatedRoiPercent.value, true));

const selectPeriod = (name: string) => {
  interval.value = Number(name);
};

type InputSide = 'base' | 'pool';

/** Keep the typed amount intact and convert only the opposite side of the pair. */
const handleAssetValue = (side: InputSide, value: string) => {
  const fromBase = side === 'base';
  const input = fromBase ? baseAssetValue : poolAssetValue;
  const paired = fromBase ? poolAssetValue : baseAssetValue;
  input.value = value;
  if (!value) {
    paired.value = '';
    return;
  }
  if (!liquidity.value) return;

  const { firstBalance, secondBalance } = liquidity.value;
  const source = FPNumber.fromCodecValue((fromBase ? firstBalance : secondBalance) ?? 0);
  if (source.isZero()) return;
  const target = FPNumber.fromCodecValue((fromBase ? secondBalance : firstBalance) ?? 0);
  paired.value = new FPNumber(value).mul(target).div(source).toString();
};

/** Apply the same pair conversion for fee-adjusted maximums and manual edits. */
const handleMax = (side: InputSide) => {
  const asset = side === 'base' ? props.baseAsset : poolAsset.value;
  if (asset) handleAssetValue(side, getMaxValue(asset, networkFee.value));
};
</script>

<style lang="scss">
.duration-title.info-line {
  border-bottom: none;
}
.duration-tabs.s-tabs {
  .el-tabs__header,
  .el-tabs__nav {
    width: 100%;
  }

  .el-tabs__item {
    flex: 1;
    text-align: center;
  }
}
</style>

<style lang="scss" scoped>
.calculator-dialog {
  & > *:not(:first-child) {
    margin-top: $inner-spacing-medium;
  }

  @include vertical-divider('icon-divider', $inner-spacing-medium);
}

.duration {
  &-title + &-tabs {
    margin-top: $inner-spacing-small;
  }
}

.results {
  &-title {
    font-size: var(--s-heading3-font-size);
    font-weight: 500;
    line-height: var(--s-line-height-small);
    letter-spacing: var(--s-letter-spacing-mini);
    margin-bottom: $inner-spacing-big;
  }
}

.demeter-copyright {
  color: var(--s-color-base-content-tertiary);
  display: block;
  font-size: var(--s-font-size-mini);
  font-weight: 400;
  text-align: center;
  text-decoration: none;
  text-transform: uppercase;

  @include focus-outline;
}
</style>
