<template>
  <base-widget v-bind="$attrs" :title="title" :tooltip="tooltip">
    <template #filters>
      <stats-filter is-dropdown :filters="filters" v-model="filter"></stats-filter>
    </template>

    <chart-skeleton :loading="loading" :is-empty="data.length === 0" :is-error="isFetchingError" @retry="updateData">
      <stats-plot
        :key="chartKey"
        :option="chartSpec"
        :label="title"
        :color="ink[1]"
        :points="data"
        :step-ms="SECONDS_IN_TYPE[filter.type] * 1000"
        :unit="unit"
        average-by-default
      >
        <formatted-amount v-if="amount" class="chart-price" :value="amount.amount">
          <template #prefix>{{ symbol }}</template>
          {{ amount.suffix }}
        </formatted-amount>
        <span v-else class="stats-unavailable" data-testid="network-flow-unavailable">{{
          t('footer.statistics.title.unavailable')
        }}</span>
        <PriceChange v-if="priceChange !== null" :value="priceChange" statistics />
      </stats-plot>
    </chart-skeleton>
  </base-widget>
</template>

<script setup lang="ts">
import { FPNumber } from '@/lib/substrate/math';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { computed, ref, shallowRef, watch } from 'vue';
import { storeToRefs } from 'pinia';

import ChartSkeleton from '@/components/shared/Chart/ChartSkeleton.vue';
import { useRelationshipSource } from '@/components/shared/Chart/relationshipSources';
import StatsPlot from '@/components/shared/Chart/StatsPlot.vue';
import { firstFlowSlot, statsValueAxis } from '@/components/shared/Chart/statsAxis';
import { columnStyle, statsColors } from '@/components/shared/Chart/statsMotion';
import PriceChange from '@/components/shared/PriceChange.vue';
import StatsFilter from '@/components/shared/Stats/StatsFilter.vue';
import BaseWidget from '@/components/shared/Widget/Base.vue';
import { SECONDS_IN_TYPE, NETWORK_STATS_FILTERS } from '@/consts/snapshots';
import { useChartSpec } from '@/composables/useChartSpec';
import { useStatsChart } from '@/composables/useStatsChart';
import { chartChange, formatChartCurrency } from '@/components/shared/Chart/statsValues';
import { useTranslation } from '@/composables/useTranslation';
import { fetchData, type FlowPoint } from '@/indexer/queries/network/volume';
import FormattedAmount from '@/lib/soraneo-wallet/src/components/FormattedAmount.vue';
import { useSettingsStore } from '@/stores/settings';
import { createStatsRange } from '@/features/misc/components/stats/range';
import type { SnapshotFilter } from '@/types/filters';
import type { AmountWithSuffix } from '@/types/formats';
import { formatAmountWithSuffix } from '@/utils';

/** A missing observation makes the selected period's total and percentage change unknown. */
const getTotalValue = (points: readonly FlowPoint[]): FPNumber | null => {
  if (!points.length) return null;
  let total = FPNumber.ZERO;
  for (const point of points) {
    if (point.value === null) return null;
    total = total.add(point.value);
  }
  return total;
};

const props = withDefaults(
  defineProps<{
    fees?: boolean;
    parentLoading?: boolean;
  }>(),
  {
    fees: false,
    parentLoading: false,
  }
);

const filters = NETWORK_STATS_FILTERS;
const filter = ref<SnapshotFilter>(filters[0]);

const settingsStore = useSettingsStore();
const { exchangeRate, currencySymbol } = storeToRefs(settingsStore);
const nodeIsConnected = computed(() => settingsStore.nodeIsConnected);
const { t, formatDate } = useTranslation();
const { gridSpec, xAxisSpec, yAxisSpec, tooltipSpec, barSeriesSpec } = useChartSpec();
const prevData = shallowRef<readonly FlowPoint[]>([]);
const { data, requestedAt, loading, isFetchingError, updateData } = useStatsChart<FlowPoint>({
  parentLoading: () => props.parentLoading,
  sources: [filter, () => props.fees],
  resetComparison: () => {
    prevData.value = [];
  },
  load: (signal, publish, nowMs) => {
    const { type, count } = filter.value;
    const { from, to, previousFrom, previousTo } = createStatsRange(nowMs, SECONDS_IN_TYPE[type], count);
    const current = fetchData(props.fees, from, to, type, publish, signal);
    // A slow comparison must never delay the current period.
    void fetchData(props.fees, previousFrom, previousTo, type, undefined, signal)
      .then((points) => {
        if (!signal.aborted) prevData.value = Object.freeze(points);
      })
      .catch(() => {
        /* Hide percentage changes when comparison data is unavailable. */
      });
    return current;
  },
});

watch(nodeIsConnected, (connected) => {
  if (connected && isFetchingError.value) void updateData();
});

const chartKey = computed(() =>
  props.fees ? undefined : `bar-chart-${currencySymbol.value}-rate-${exchangeRate.value}`
);

const ink = computed(() => (props.fees ? statsColors.fees : statsColors.volume));
const symbol = computed(() => (props.fees ? XOR.symbol : currencySymbol.value));
const unit = computed(() =>
  props.fees ? { token: XOR.symbol } : { currency: currencySymbol.value, rate: exchangeRate.value }
);
const title = computed(() => t(props.fees ? 'chartStatistics.fees' : 'chartStatistics.volume'));
const tooltip = computed(() => t(props.fees ? 'tooltips.fees' : 'tooltips.volume'));

const total = computed(() => getTotalValue(data.value));

const amount = computed<AmountWithSuffix | null>(() => {
  if (total.value === null) return null;
  return formatAmountWithSuffix(props.fees ? total.value : total.value.mul(exchangeRate.value));
});

const priceChange = computed(() => chartChange(total.value, getTotalValue(prevData.value)));
const valueAxis = computed(() => statsValueAxis(data.value, props.fees ? 1 : exchangeRate.value, true));
const firstSlot = computed(() => firstFlowSlot(data.value, SECONDS_IN_TYPE[filter.value.type] * 1000));

useRelationshipSource(
  () => (props.fees ? 'fees' : 'volume'),
  () => ({
    filter,
    points: data.value,
    step: SECONDS_IN_TYPE[filter.value.type] * 1000,
    unit: unit.value,
    requestedAt: requestedAt.value,
    loading: loading.value,
  })
);

const chartSpec = computed(() => ({
  dataset: {
    source: data.value.map((item, index) => [
      index === 0 ? (firstSlot.value ?? item.timestamp) : item.timestamp,
      item.value?.toNumber(item.value.precision) ?? null,
    ]),
    dimensions: ['timestamp', 'value'],
  },
  grid: gridSpec({
    top: 20,
    left: Math.max(45, valueAxis.value.width),
  }),
  xAxis: xAxisSpec({
    axisPointer: {
      label: {
        // The first column occupies its full slot but its tooltip keeps the actual clipped start.
        formatter: ({ value }: { value: number }) =>
          formatDate(value === firstSlot.value ? data.value[0].timestamp : value, 'LLL'),
      },
    },
  }),
  yAxis: yAxisSpec({
    min: 0,
    splitLine: { lineStyle: { type: 'dashed', opacity: 0.18 } },
    axisLabel: {
      formatter: valueAxis.value.formatter,
    },
  }),
  tooltip: tooltipSpec({
    formatter: (params: Array<{ dataIndex: number }>) => {
      const value = data.value[params[0]?.dataIndex]?.value;
      if (!value) return t('footer.statistics.title.unavailable');
      if (props.fees) return `${value.toLocaleString(value.precision)} ${XOR.symbol}`;
      return `${currencySymbol.value} ${formatChartCurrency(value.mul(exchangeRate.value))}`;
    },
  }),
  series: [barSeriesSpec(columnStyle(ink.value, data.value.length))],
}));
</script>
