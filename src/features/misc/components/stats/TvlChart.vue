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
      <formatted-amount v-if="amount" class="chart-price" :value="amount.amount">
        <template #prefix>{{ currencySymbol }}</template>
        {{ amount.suffix }}
      </formatted-amount>
      <span v-else class="chart-price">{{ t('footer.statistics.title.unavailable') }}</span>
      <PriceChange v-if="priceChange !== null" :value="priceChange"></PriceChange>
      <v-chart class="chart" :key="chartKey" :option="chartSpec" autoresize></v-chart>
    </chart-skeleton>
  </base-widget>
</template>

<script setup lang="ts">
import { FPNumber } from '@/lib/substrate/math';
import { graphic } from 'echarts';
import { computed, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';

import ChartSkeleton from '@/components/shared/Chart/ChartSkeleton.vue';
import PriceChange from '@/components/shared/PriceChange.vue';
import StatsFilter from '@/components/shared/Stats/StatsFilter.vue';
import BaseWidget from '@/components/shared/Widget/Base.vue';
import { SECONDS_IN_TYPE, NETWORK_STATS_FILTERS } from '@/consts/snapshots';
import { useChartSpec } from '@/composables/useChartSpec';
import { useStatsChart } from '@/composables/useStatsChart';
import { chartChange, formatChartCurrency } from '@/components/shared/Chart/statsValues';
import { useTranslation } from '@/composables/useTranslation';
import { fetchData, type ChartData } from '@/indexer/queries/network/tvl';
import VChart from '@/lib/echarts/component';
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
const { data, loading, isFetchingError, updateData } = useStatsChart<ChartData>({
  parentLoading: () => props.parentLoading,
  sources: [filter],
  load: () => {
    const { type, count } = filter.value;
    const { from, to } = createStatsRange(Date.now(), SECONDS_IN_TYPE[type], count);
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

const amount = computed<AmountWithSuffix | null>(() => {
  const current = data.value[0]?.value;
  return current ? formatAmountWithSuffix(current.mul(exchangeRate.value)) : null;
});
const priceChange = computed(() =>
  data.value.length > 1 ? chartChange(data.value[0].value, data.value.at(-1)?.value) : null
);

const chartSpec = computed(() => ({
  dataset: {
    source: data.value.map((item) => [item.timestamp, item.value?.toNumber(item.value.precision) ?? null]),
    dimensions: ['timestamp', 'value'],
  },
  grid: gridSpec({
    top: 20,
    left: 45,
  }),
  xAxis: xAxisSpec(),
  yAxis: yAxisSpec({
    axisLabel: {
      formatter: (value: number) => {
        const val = new FPNumber(value).mul(exchangeRate.value);
        const formatted = formatAmountWithSuffix(val);
        return `${formatted.amount} ${formatted.suffix}`;
      },
    },
  }),
  tooltip: tooltipSpec({
    formatter: (params: Array<{ dataIndex: number }>) => {
      const value = data.value[params[0]?.dataIndex]?.value;
      if (!value) return t('footer.statistics.title.unavailable');
      return `${currencySymbol.value} ${formatChartCurrency(value.mul(exchangeRate.value))}`;
    },
  }),
  series: [
    lineSeriesSpec({
      areaStyle: {
        opacity: 0.8,
        color: new graphic.LinearGradient(0, 0, 0, 1, [
          { offset: 0, color: 'rgba(248, 8, 123, 0.25)' },
          { offset: 1, color: 'rgba(255, 49, 148, 0.03)' },
        ]),
      },
    }),
  ],
}));
</script>
