<template>
  <base-widget v-bind="$attrs" :title="t('createToken.tokenSupply.placeholder')" :tooltip="t('tooltips.supply')">
    <template #filters>
      <stats-filter is-dropdown :filters="filters" v-model="filter"></stats-filter>
    </template>

    <template v-if="!predefinedToken" #types>
      <token-select-button
        :icon="selectTokenIcon"
        :token="selectedToken"
        :tabindex="tokenTabIndex"
        @click.stop="handleSelectToken"
      ></token-select-button>
    </template>

    <chart-skeleton
      :loading="areActionsDisabled"
      :is-empty="data.length === 0"
      :is-error="isFetchingError"
      @retry="updateData"
    >
      <stats-plot
        v-if="statistics"
        :key="chartKey"
        :label="t('createToken.tokenSupply.placeholder')"
        :option="chartSpec"
        :color="statsColors.supply[1]"
        :points="points"
        :step-ms="SECONDS_IN_TYPE[filter.type] * 1000"
        :unit="{ token: selectedToken.symbol }"
      >
        <formatted-amount class="chart-price" :value="amount.amount">{{ amount.suffix }}</formatted-amount>
        <PriceChange v-if="priceChange !== null" :value="priceChange" statistics />
      </stats-plot>
      <template v-else>
        <formatted-amount class="chart-price" :value="amount.amount">
          {{ amount.suffix }}
        </formatted-amount>
        <PriceChange v-if="priceChange !== null" :value="priceChange"></PriceChange>
        <v-chart :key="chartKey" class="chart" :option="chartSpec" autoresize></v-chart>
      </template>
    </chart-skeleton>
    <select-token
      v-if="!predefinedToken"
      disabled-custom
      v-model:visible="showSelectTokenDialog"
      :asset="selectedToken"
      @select="onTokenChange"
    ></select-token>
  </base-widget>
</template>

<script setup lang="ts">
import { FPNumber } from '@/lib/substrate/math';
import ChartSkeleton from '@/components/shared/Chart/ChartSkeleton.vue';
import { useRelationshipSource } from '@/components/shared/Chart/relationshipSources';
import StatsPlot from '@/components/shared/Chart/StatsPlot.vue';
import { statsValueAxis } from '@/components/shared/Chart/statsAxis';
import { barWave, statsColors, traceStyle } from '@/components/shared/Chart/statsMotion';
import TokenSelectButton from '@/components/shared/Input/TokenSelectButton.vue';
import PriceChange from '@/components/shared/PriceChange.vue';
import SelectToken from '@/components/shared/SelectAsset/SelectToken.vue';
import StatsFilter from '@/components/shared/Stats/StatsFilter.vue';
import BaseWidget from '@/components/shared/Widget/Base.vue';
import { getMintBurnRange, getSupplyRange } from '@/components/shared/Widget/supplyChart.utils';
import { computed, ref } from 'vue';
import { chartChange } from '@/components/shared/Chart/statsValues';

import { SECONDS_IN_TYPE, ASSET_SUPPLY_FILTERS } from '@/consts/snapshots';
import { useChartSpec } from '@/composables/useChartSpec';
import { useStatsChart } from '@/composables/useStatsChart';
import { useThemePalette, createThemePalette } from '@/composables/useThemePalette';
import { useTranslation } from '@/composables/useTranslation';
import { useWidgetTokenSelect } from '@/composables/useWidgetTokenSelect';
import { fetchAssetSupplyData, type ChartData } from '@/indexer/queries/asset/supply';
import VChart from '@/lib/echarts/component';
import FormattedAmount from '@/lib/soraneo-wallet/src/components/FormattedAmount.vue';
import type { SnapshotFilter } from '@/types/filters';
import type { AmountWithSuffix } from '@/types/formats';
import type { Nullable } from '@/types/common';
import { formatAmountWithSuffix } from '@/utils';

import type { Asset } from '@/lib/substrate/sdk/assets/types';

const props = withDefaults(
  defineProps<{
    parentLoading?: boolean;
    /** Opt in to the Statistics page timeline. Dashboard widgets retain their original presentation. */
    statistics?: boolean;
    predefinedToken?: Nullable<Asset>;
    defaultAsset?: Asset;
  }>(),
  {
    parentLoading: false,
    statistics: false,
    predefinedToken: null,
    defaultAsset: undefined,
  }
);

const predefinedToken = computed<Nullable<Asset>>(() => props.predefinedToken);
const filters = ASSET_SUPPLY_FILTERS;
const filter = ref<SnapshotFilter>(filters[0]);
const { t } = useTranslation();
const { theme } = useThemePalette();
const { gridSpec, xAxisSpec, yAxisSpec, tooltipSpec, seriesSpec, lineSeriesSpec } = useChartSpec();

const {
  selectedToken,
  areActionsDisabled,
  selectTokenIcon,
  tokenTabIndex,
  showSelectTokenDialog,
  handleSelectToken,
  changeToken,
  closeTokenDialog,
} = useWidgetTokenSelect({
  defaultAsset: props.defaultAsset,
  predefinedToken,
  parentLoading: () => props.parentLoading,
  loading: () => loading.value,
});

const { data, requestedAt, loading, isFetchingError, updateData } = useStatsChart<ChartData>({
  parentLoading: () => props.parentLoading,
  sources: [filter, () => selectedToken.value.address, () => selectedToken.value.decimals],
  load: (_signal, _publish, nowMs) => {
    const { address, decimals } = selectedToken.value;
    const { type, count } = filter.value;
    // Snapshots can land a few seconds after the bucket boundary.
    const now = Math.floor(nowMs / 1000);
    return fetchAssetSupplyData(address, now, now - SECONDS_IN_TYPE[type] * count, type, decimals);
  },
});

const palette = computed(() => theme.value ?? createThemePalette());
const chartKey = computed(() => `supply-chart-${selectedToken.value.address}`);
const points = computed(() => (props.statistics ? [...data.value].reverse() : data.value));
useRelationshipSource(
  () => 'supply',
  () => ({
    filter,
    points: points.value,
    step: SECONDS_IN_TYPE[filter.value.type] * 1000,
    unit: { token: selectedToken.value.symbol },
    requestedAt: requestedAt.value,
    loading: loading.value,
  })
);

const plot = computed(() =>
  points.value.map(({ timestamp, value, mint, burn }) => ({
    timestamp,
    value: value.toNumber(value.precision),
    mint: mint.toNumber(mint.precision),
    burn: burn.toNumber(burn.precision),
  }))
);
const supplyRange = computed(() => getSupplyRange(plot.value));
const supplyAxis = computed(() => (props.statistics ? statsValueAxis(points.value) : null));
const mintBurnRange = computed(() => getMintBurnRange(plot.value));

const amount = computed<AmountWithSuffix>(() => formatAmountWithSuffix(data.value[0]?.value ?? FPNumber.ZERO));
const priceChange = computed(() =>
  data.value.length > 1 ? chartChange(data.value[0].value, data.value.at(-1)?.value, props.statistics) : null
);

/** Look up the precise amount, independent of the rounded coordinates ECharts uses to draw it. */
const tooltipAmount = (index: number, series: number): string => {
  const point = points.value[index];
  const amount = point && [point.value, point.mint, point.burn][series];
  return amount?.toLocaleString(amount.precision) ?? t('footer.statistics.title.unavailable');
};

const chartSpec = computed(() => {
  const formatter = (value: number | string): string => {
    const val = new FPNumber(value);
    const formatted = formatAmountWithSuffix(val);
    return `${formatted.amount} ${formatted.suffix}`;
  };

  const paletteValue = palette.value;

  return {
    dataset: {
      source: plot.value.map((item) => [item.timestamp, item.value, item.mint, item.burn]),
      dimensions: ['timestamp', 'supply', 'mint', 'burn'],
    },
    grid: gridSpec({
      // Give the replay legend its own row above the two axis titles on narrow screens.
      top: props.statistics ? 62 : 40,
      left: 50,
      right: Math.max(50, supplyAxis.value?.width ?? 0),
    }),
    xAxis: xAxisSpec(),
    yAxis: [
      yAxisSpec({
        name: 'Remint\nBurn',
        nameGap: 12,
        nameTextStyle: {
          align: 'right',
        },
        type: 'log',
        min: 1,
        ...(mintBurnRange.value ?? {}),
        axisLabel: {
          formatter,
        },
        splitLine: false,
      }),
      yAxisSpec({
        name: 'Supply',
        nameGap: 22,
        ...(supplyRange.value ?? {}),
        nameTextStyle: {
          align: 'left',
        },
        axisLabel: {
          formatter: supplyAxis.value?.formatter ?? formatter,
        },
      }),
    ],
    tooltip: tooltipSpec({
      formatter: (params: Array<{ marker: string; seriesName: string; seriesIndex: number; dataIndex: number }>) => `
          <table>
            ${params
              .map(
                (param) => `
              <tr>
                <td>${param.marker} ${param.seriesName}</td>
                <td align="right">${tooltipAmount(param.dataIndex, param.seriesIndex)}</td>
              </tr>
            `
              )
              .join('')}
          </table>
        `,
    }),
    series: [
      lineSeriesSpec({
        encode: { y: 'supply' },
        itemStyle: {
          color: paletteValue.color.status.info,
        },
        ...(props.statistics ? traceStyle(statsColors.supply, points.value) : {}),
        name: 'Supply',
        yAxisIndex: 1,
        areaStyle: undefined,
      }),
      seriesSpec({
        type: 'bar',
        encode: { y: 'mint' },
        itemStyle: {
          color: paletteValue.color.status.success,
          opacity: 0.5,
        },
        ...(props.statistics ? barWave(points.value.length, 0) : {}),
        name: 'Remint',
        yAxisIndex: 0,
        areaStyle: undefined,
      }),
      seriesSpec({
        type: 'bar',
        encode: { y: 'burn' },
        itemStyle: {
          color: paletteValue.color.status.error,
          opacity: 0.5,
        },
        ...(props.statistics ? barWave(points.value.length, 80) : {}),
        name: 'Burn',
        yAxisIndex: 0,
        areaStyle: undefined,
      }),
    ],
    legend: {
      orient: 'horizontal' as const,
      top: 0,
      left: 'center',
      icon: 'circle',
      ...(props.statistics ? { itemWidth: 12, itemHeight: 10, itemGap: 14 } : {}),
      textStyle: {
        color: paletteValue.color.base.content.primary,
        fontSize: 12,
        fontWeight: 400,
        lineHeight: 1.5,
      },
      selectedMode: false,
    },
  };
});

const onTokenChange = (token: Asset) => {
  changeToken(token);
  closeTokenDialog();
};
</script>
