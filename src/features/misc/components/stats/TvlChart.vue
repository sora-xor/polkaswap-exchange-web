<template>
  <base-widget v-bind="$attrs" :title="TranslationConsts.TVL" :tooltip="t('tooltips.tvl')">
    <template #filters>
      <stats-filter is-dropdown :filters="filters" v-model="filter"></stats-filter>
    </template>

    <chart-skeleton
      :loading="loadingState"
      :is-empty="data.length === 0"
      :is-error="isFetchingError"
      @retry="updateData"
    >
      <stats-plot
        :key="chartKey"
        :option="chartSpec"
        :label="TranslationConsts.TVL"
        :color="statsColors.tvl[1]"
        :points="points"
        :step-ms="SECONDS_IN_TYPE[filter.type] * 1000"
        :unit="unit"
      >
        <formatted-amount v-if="amount" class="chart-price" :value="amount.amount">
          <template #prefix>{{ currencySymbol }}</template>
          {{ amount.suffix }}
        </formatted-amount>
        <span v-else class="stats-unavailable">{{ t('footer.statistics.title.unavailable') }}</span>
        <PriceChange v-if="priceChange !== null" :value="priceChange" statistics />
      </stats-plot>
    </chart-skeleton>
  </base-widget>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';

import ChartSkeleton from '@/components/shared/Chart/ChartSkeleton.vue';
import { useRelationshipSource } from '@/components/shared/Chart/relationshipSources';
import StatsPlot from '@/components/shared/Chart/StatsPlot.vue';
import { statsValueAxis } from '@/components/shared/Chart/statsAxis';
import { statsColors, traceStyle, tvlArea } from '@/components/shared/Chart/statsMotion';
import PriceChange from '@/components/shared/PriceChange.vue';
import StatsFilter from '@/components/shared/Stats/StatsFilter.vue';
import BaseWidget from '@/components/shared/Widget/Base.vue';
import { SECONDS_IN_TYPE, NETWORK_STATS_FILTERS } from '@/consts/snapshots';
import { useChartSpec } from '@/composables/useChartSpec';
import { useStatsChart } from '@/composables/useStatsChart';
import { chartChange, formatChartCurrency } from '@/components/shared/Chart/statsValues';
import { useTranslation } from '@/composables/useTranslation';
import { fetchData, type ChartData } from '@/indexer/queries/network/tvl';
import FormattedAmount from '@/lib/soraneo-wallet/src/components/FormattedAmount.vue';
import { useSettingsStore } from '@/stores/settings';
import { createStatsRange } from '@/features/misc/components/stats/range';
import type { SnapshotFilter } from '@/types/filters';
import type { AmountWithSuffix } from '@/types/formats';
import { formatAmountWithSuffix } from '@/utils';

const props = withDefaults(
  defineProps<{
    parentLoading?: boolean;
  }>(),
  {
    parentLoading: false,
  }
);

const filters = NETWORK_STATS_FILTERS;
const filter = ref<SnapshotFilter>(filters[0]);
const settingsStore = useSettingsStore();
const { exchangeRate, currencySymbol } = storeToRefs(settingsStore);
const nodeIsConnected = computed(() => settingsStore.nodeIsConnected);
const { data, requestedAt, loading, isFetchingError, updateData } = useStatsChart<ChartData>({
  parentLoading: () => props.parentLoading,
  sources: [filter],
  load: (_signal, _publish, nowMs) => {
    const { type, count } = filter.value;
    const { from, to } = createStatsRange(nowMs, SECONDS_IN_TYPE[type], count);
    return fetchData(from, to, type);
  },
});

watch(nodeIsConnected, (connected) => {
  if (connected && !loading.value && !data.value.length) void updateData();
});

const { t, TranslationConsts } = useTranslation();
const { gridSpec, xAxisSpec, yAxisSpec, tooltipSpec, lineSeriesSpec } = useChartSpec();
const loadingState = computed(
  () => loading.value || (!nodeIsConnected.value && !data.value.length && !isFetchingError.value)
);
const chartKey = computed(() => `tvl-chart-${currencySymbol.value}-rate-${exchangeRate.value}`);
const unit = computed(() => ({ currency: currencySymbol.value, rate: exchangeRate.value }));

const amount = computed<AmountWithSuffix | null>(() => {
  const current = data.value[0]?.value;
  return current ? formatAmountWithSuffix(current.mul(exchangeRate.value)) : null;
});
const priceChange = computed(() =>
  data.value.length > 1 ? chartChange(data.value[0].value, data.value.at(-1)?.value) : null
);

/** Traverse the newest-first indexer readings in time order for both drawing and inspection. */
const points = computed(() => [...data.value].reverse());
const valueAxis = computed(() => statsValueAxis(points.value, exchangeRate.value));
useRelationshipSource(
  () => 'tvl',
  () => ({
    filter,
    points: points.value,
    step: SECONDS_IN_TYPE[filter.value.type] * 1000,
    unit: unit.value,
    requestedAt: requestedAt.value,
    loading: loading.value,
  })
);

const chartSpec = computed(() => ({
  dataset: {
    source: points.value.map((item) => [item.timestamp, item.value?.toNumber(item.value.precision) ?? null]),
    dimensions: ['timestamp', 'value'],
  },
  grid: gridSpec({
    top: 20,
    left: Math.max(45, valueAxis.value.width),
    right: 12,
  }),
  xAxis: xAxisSpec(),
  yAxis: yAxisSpec({
    splitLine: { lineStyle: { type: 'dashed', opacity: 0.18 } },
    axisLabel: {
      formatter: valueAxis.value.formatter,
    },
  }),
  tooltip: tooltipSpec({
    formatter: (params: Array<{ dataIndex: number }>) => {
      const value = points.value[params[0]?.dataIndex]?.value;
      if (!value) return t('footer.statistics.title.unavailable');
      return `${currencySymbol.value} ${formatChartCurrency(value.mul(exchangeRate.value))}`;
    },
  }),
  series: [lineSeriesSpec({ ...traceStyle(statsColors.tvl, points.value), areaStyle: tvlArea })],
}));
</script>
