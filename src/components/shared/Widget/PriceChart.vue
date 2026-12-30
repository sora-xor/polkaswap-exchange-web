<template>
  <base-widget v-bind="$attrs" class="price-chart-widget">
    <template #title>
      <slot name="title">
        <tokens-row border :assets="tokens" size="medium"></tokens-row>
        <div v-if="tokenA" class="token-title">
          <span>{{ tokenA.symbol }}</span>
          <span v-if="tokenB">/{{ tokenB.symbol }}</span>
        </div>
        <s-button
          v-if="reversible"
          :class="{ 's-pressed': isReversedChart }"
          :disabled="chartIsLoading"
          size="small"
          type="action"
          alternative
          icon="arrows-swap-90-24"
          :aria-label="t('exchange.Swap')"
          @click="revertChart"
        ></s-button>
      </slot>
    </template>

    <template #filters>
      <stats-filter
        is-dropdown
        :filters="filters"
        :model-value="selectedFilter"
        :disabled="chartIsLoading"
        @update:model-value="changeFilter"
      ></stats-filter>
      <svg-icon-button
        v-for="{ type, icon } in chartTypeButtons"
        :key="type"
        :icon="icon"
        :active="chartType === type"
        :disabled="chartIsLoading"
        :aria-label="t('priceChartText')"
        size="small"
        @click="selectChartType(type)"
      ></svg-icon-button>
    </template>

    <template #types>
      <slot name="types"></slot>
    </template>

    <chart-skeleton
      :loading="chartIsLoading"
      :is-empty="chartData.length === 0"
      :is-error="isFetchingError"
      @retry="updatePrices"
    >
      <div class="price-chart-quote">
        <span v-if="bookQuoteUnavailable" class="charts-price">— {{ symbol }}</span>
        <formatted-amount
          v-else
          class="charts-price"
          :value="currentPriceFormatted"
          :font-weight-rate="FontWeightRate.MEDIUM"
          :font-size-rate="FontWeightRate.MEDIUM"
          :asset-symbol="symbol"
          symbol-as-decimal
        ></formatted-amount>
        <PriceChange v-if="!bookQuoteUnavailable" :value="priceChange" />
        <div v-if="history" class="price-chart-swaps">
          <button type="button" :aria-pressed="showTrades" @click="showTrades = !showTrades">
            <svg
              width="16"
              height="16"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              aria-hidden="true"
            >
              <path d="M1 10 Q10 -3 19 10 Q10 23 1 10Z" />
              <circle cx="10" cy="10" r="2.6" />
              <path v-if="!showTrades" d="M2 2L18 18" />
            </svg>
            {{ t('tradeChart.mySwaps') }}
          </button>
          <s-tooltip trigger="click" :content="t('tradeChart.scope')">
            <button type="button" :aria-label="t('tradeChart.scope')">
              <s-icon name="info-16" size="14px" />
            </button>
          </s-tooltip>
        </div>
      </div>
      <div v-if="levels.length" class="price-chart-levels">
        <button
          v-for="level in levels"
          :key="level.key"
          type="button"
          :aria-pressed="!hiddenLevels.has(level.key)"
          :title="level.key === 'avgClose' ? t('tradeChart.closeHint') : t('tradeChart.scope')"
          :style="{ '--level-color': level.color }"
          @click="toggleLevel(level.key)"
        >
          <span>{{ level.label }}</span>
          <bdi dir="ltr">{{ level.formatted }}</bdi>
        </button>
      </div>
      <v-chart
        ref="chart"
        class="chart"
        :key="chartKey"
        :option="chartSpec"
        autoresize
        @zr:mousewheel="handleZoom"
        @datazoom="changeZoomLevel"
      ></v-chart>
    </chart-skeleton>
  </base-widget>
</template>

<script setup lang="ts">
import { FPNumber } from '@/lib/substrate/sdk';
import { graphic } from 'echarts';
import escape from 'lodash/escape';
import { computed, nextTick, reactive, ref, watch } from 'vue';

import VChart from '@/lib/echarts/component';
import SvgIconButton from '@/components/shared/Button/SvgIconButton/SvgIconButton.vue';
import ChartSkeleton from '@/components/shared/Chart/ChartSkeleton.vue';
import StatsFilter from '@/components/shared/Stats/StatsFilter.vue';
import TokensRow from '@/components/shared/TokensRow.vue';
import BaseWidget from '@/components/shared/Widget/Base.vue';
import { SvgIcons } from '@/components/shared/Button/SvgIconButton/icons';
import PriceChange from '@/components/shared/PriceChange.vue';
import { useChartSpec } from '@/composables/useChartSpec';
import { createThemePalette, useThemePalette } from '@/composables/useThemePalette';
import { useTradeChartHistory } from '@/composables/useTradeChartHistory';
import { useTranslation } from '@/composables/useTranslation';
import { FontWeightRate } from '@/consts';
import {
  aggregateSnapshotsByInterval,
  getPrecision,
  formatAmount,
  signific,
} from '@/components/shared/Widget/priceChart.utils';
import { averageClose, bucketTrades, visiblePrices, type ChartDataItem } from '@/components/shared/Widget/tradeChart';
import { usePriceChartData, type PriceChartSource } from './usePriceChartData';
import FormattedAmount from '@/lib/soraneo-wallet/src/components/FormattedAmount.vue';
import { SnapshotTypes } from '@/lib/soraneo-wallet/src/services/indexer/types';
import { useSettingsStore } from '@/stores/settings';
import { calcPriceChange, formatAmountWithSuffix, formatDecimalPlaces, getTextWidth } from '@/utils';
import { CHART_PRICE_PRECISION } from '@/utils/fp';

import type { AccountAsset } from '@/lib/substrate/sdk/assets/types';
import { Timeframes } from '@/types/filters';
import type { SnapshotFilter } from '@/types/filters';
import type { Nullable } from '@/types/common';

const USD_SYMBOL = 'USD';

type LevelKey = 'avgClose' | 'entry' | 'avgBuy' | 'avgSell';

enum CHART_TYPES {
  LINE = 'line',
  CANDLE = 'candlestick',
}

const chartTypeButtons = [
  { type: CHART_TYPES.LINE, icon: SvgIcons.LineIcon },
  { type: CHART_TYPES.CANDLE, icon: SvgIcons.CandleIcon },
];

const filters: SnapshotFilter[] = [
  { name: Timeframes.FIVE_MINUTES, label: '5M', type: SnapshotTypes.DEFAULT, count: 48 },
  {
    name: Timeframes.FIFTEEN_MINUTES,
    label: '15M',
    type: SnapshotTypes.DEFAULT,
    count: 48 * 3,
    group: 3,
  },
  {
    name: Timeframes.THIRTY_MINUTES,
    label: '30M',
    type: SnapshotTypes.DEFAULT,
    count: 48 * 6,
    group: 6,
  },
  { name: Timeframes.HOUR, label: '1H', type: SnapshotTypes.HOUR, count: 48 },
  { name: Timeframes.FOUR_HOURS, label: '4H', type: SnapshotTypes.HOUR, count: 48 * 4, group: 4 },
  { name: Timeframes.DAY, label: '1D', type: SnapshotTypes.DAY, count: 90 },
  { name: Timeframes.YEAR, label: '1Y', type: SnapshotTypes.DAY, count: 365 },
  { name: Timeframes.ALL, label: 'ALL', type: SnapshotTypes.DAY, count: Infinity },
];

const LABEL_PADDING = 4;
const AXIS_OFFSET = 8;
const AXIS_LABEL_CSS = {
  fontFamily: 'Sora',
  fontSize: 10,
  fontWeight: 300,
  lineHeight: 1.5,
};

const ZOOM_ID = 'chartZoom';

defineOptions({
  name: 'PriceChartWidget',
});

const props = defineProps<
  PriceChartSource & {
    baseAsset?: Nullable<AccountAsset>;
    quoteAsset?: Nullable<AccountAsset>;
    isAvailable?: boolean;
    parentLoading?: boolean;
  }
>();

const { t } = useTranslation();
const { theme } = useThemePalette();
const settingsStore = useSettingsStore();
const palette = computed(() => theme.value ?? createThemePalette());
const { gridSpec, xAxisSpec, yAxisSpec, tooltipSpec, lineSeriesSpec, barSeriesSpec, candlestickSeriesSpec } =
  useChartSpec();

const exchangeRate = computed(() => settingsStore.exchangeRate ?? 1);
const chart = ref<{
  dispatchAction: (action: { type: string; batch: { dataZoomId: string; start: number; end: number }[] }) => void;
}>();
const chartType = ref(CHART_TYPES.LINE);
const selectedFilter = ref<SnapshotFilter>(filters[0]);
const isReversedChart = ref(false);
watch([() => props.baseAsset?.address, () => props.quoteAsset?.address], () => {
  isReversedChart.value = false;
});

const tokenA = computed(() => (isReversedChart.value ? props.quoteAsset : props.baseAsset) ?? null);
const tokenB = computed(() => (isReversedChart.value ? props.baseAsset : props.quoteAsset) ?? null);
const tokens = computed(() => [tokenA.value, tokenB.value].filter((token): token is AccountAsset => Boolean(token)));
const isTokensPair = computed(() => tokens.value.length === 2);
const chartRequestAvailable = computed(() => !isTokensPair.value || !!props.isAvailable);
const history = useTradeChartHistory(tokenA, tokenB, chartRequestAvailable);
const showTrades = ref(true);
const hiddenLevels = reactive(new Set<LevelKey>());
const reversible = computed(() => isTokensPair.value && !props.requestEntityId);
const entities = computed(() =>
  props.requestEntityId ? [props.requestEntityId] : tokens.value.map(({ address }) => address)
);
const { dataset, isFetchingError, loading, timeDifference, bookQuoteUnavailable, zoomStart, zoomEnd, updatePrices } =
  usePriceChartData(props, entities, chartRequestAvailable, selectedFilter);

const symbol = computed(
  () =>
    tokenB.value?.symbol ??
    settingsStore.currencies?.find(({ key }) => key === settingsStore.currency)?.key.toUpperCase() ??
    USD_SYMBOL
);
const chartIsLoading = computed(() => props.parentLoading || loading.value);
const currentPriceFormatted = computed(() => toAmount(chartData.value.at(-1)?.[2] ?? 0, precision.value));

const chartData = computed<ChartDataItem[]>(() => {
  const items = selectedFilter.value.group
    ? aggregateSnapshotsByInterval(dataset.value, bucketMs.value)
    : dataset.value;
  return items.map(({ timestamp, price, volume }) => [timestamp, ...price, volume]);
});

const chartKey = computed(() =>
  isTokensPair.value ? undefined : `price-chart-${symbol.value}-rate-${exchangeRate.value}`
);

const visibleItems = computed(() => visiblePrices(chartData.value, zoomStart.value, zoomEnd.value));
const marketAverage = computed(() => averageClose(visibleItems.value));
const bucketMs = computed(() => timeDifference.value * (selectedFilter.value.group ?? 1));
const tradesByBucket = computed(() =>
  bucketTrades(showTrades.value ? (history.value?.trades ?? []) : [], bucketMs.value)
);

/** Toggle just the guide while keeping the number readable outside the current price range. */
function toggleLevel(key: LevelKey) {
  if (hiddenLevels.has(key)) hiddenLevels.delete(key);
  else hiddenLevels.add(key);
}

/** Keep tiny positive prices intact through formatting and the final ECharts conversion. */
function levelPrecision(price: FPNumber): number {
  return Math.min(price.precision, Math.max(precision.value, getPrecision(price.value.toNumber()) + 2));
}

const levels = computed(() => {
  const swaps = showTrades.value ? history.value : null;
  const { base, status } = palette.value.color;
  const values: [LevelKey, FPNumber | null | undefined, string][] = [
    ['avgClose', marketAverage.value, base.content.secondary],
    ['entry', swaps?.entry, status.info],
    ['avgBuy', swaps?.avgBuy, status.success],
    ['avgSell', swaps?.avgSell, status.error],
  ];
  return values.flatMap(([key, price, color]) =>
    price
      ? [
          {
            key,
            color,
            label: t(`tradeChart.${key}`),
            formatted: toAmount(price, levelPrecision(price)),
            yAxis: price.value.toNumber(),
          },
        ]
      : []
  );
});

const priceChange = computed(() => {
  const rangeStartPrice = new FPNumber(visibleItems.value[0]?.[2] ?? 0, CHART_PRICE_PRECISION);
  const rangeClosePrice = new FPNumber(visibleItems.value.at(-1)?.[2] ?? 0, CHART_PRICE_PRECISION);
  return calcPriceChange(rangeClosePrice, rangeStartPrice);
});

// Derive the scale from observed values so replacing a candle also removes its old extrema.
const limits = computed(() => {
  let min = Infinity;
  let max = 0;
  for (const { price } of dataset.value) {
    min = Math.min(min, ...price);
    max = Math.max(max, ...price);
  }
  return { min, max };
});
const precision = computed(() => {
  const { min, max } = limits.value;
  return Math.max(getPrecision(min), getPrecision(max), getPrecision(max - min));
});
const gridLeftOffset = computed(() => {
  const maxLabel = limits.value.max * 10;
  const axisLabelWidth = getTextWidth(
    toAmount(maxLabel, precision.value),
    AXIS_LABEL_CSS.fontFamily,
    AXIS_LABEL_CSS.fontSize
  );

  return AXIS_OFFSET + 2 * LABEL_PADDING + axisLabelWidth;
});

const chartSpec = computed(() => {
  const withVolume = entities.value.length === 1;
  const priceGrid = gridSpec({ top: 12, left: gridLeftOffset.value, right: 6, ...(withVolume && { bottom: 88 }) });
  const volumeGrid = gridSpec({ height: 40, left: gridLeftOffset.value, right: 6 });

  const priceXAxis = xAxisSpec({
    boundaryGap: chartType.value === CHART_TYPES.LINE ? false : [0.005, 0.005],
    axisLabel: { show: !withVolume },
    axisLine: {
      show: true,
      lineStyle: { color: palette.value.color.base.content.tertiary },
    },
    axisPointer: { label: { show: !withVolume } },
  });

  const volumeXAxis = xAxisSpec({
    gridIndex: 1,
    boundaryGap: false,
    axisLabel: { show: true },
    axisPointer: { type: 'none' },
  });

  const priceYAxis = yAxisSpec({
    axisLabel: {
      formatter: (value: number) => toAmount(value, precision.value),
      showMaxLabel: false,
      showMinLabel: false,
    },
    axisPointer: {
      label: {
        precision: precision.value,
        formatter: ({ value }: { value: number }) => toAmount(value, precision.value),
      },
    },
    boundaryGap: tradesByBucket.value.size ? ['14%', '14%'] : ['3%', '3%'],
  });

  const volumeYAxis = yAxisSpec({
    gridIndex: 1,
    splitNumber: 2,
    axisLabel: {
      formatter: (value: number) => {
        const val = new FPNumber(value).mul(exchangeRate.value);
        const { amount, suffix } = formatAmountWithSuffix(val);
        return `${amount} ${suffix}`;
      },
      showMaxLabel: true,
    },
  });

  const dataZoom = {
    id: ZOOM_ID,
    type: 'inside',
    xAxisIndex: withVolume ? [0, 1] : [0],
    start: zoomStart.value,
    end: zoomEnd.value,
    minValueSpan: timeDifference.value * 11,
  };

  const tooltip = tooltipSpec({
    confine: true,
    axisPointer: { type: 'cross' },
    formatter: (params: { data?: ChartDataItem; seriesType: string }[]) => {
      if (!params[0]?.data) return '';
      const { data, seriesType } = params[0];
      const [timestamp, open, close, low, high, volume] = data;
      const rows: Array<{ title: string; data: string; color?: string }> = [];
      const closeFp = new FPNumber(close, CHART_PRICE_PRECISION);

      if (seriesType === CHART_TYPES.CANDLE) {
        const openFp = new FPNumber(open, CHART_PRICE_PRECISION);
        const change = calcPriceChange(closeFp, openFp);
        const changeColor = signific(change)(
          palette.value.color.status.success,
          palette.value.color.status.error,
          palette.value.color.base.content.primary
        );

        rows.push(
          { title: 'Open', data: toPrice(openFp, precision.value) },
          { title: 'High', data: toPrice(high, precision.value) },
          { title: 'Low', data: toPrice(low, precision.value) },
          { title: 'Close', data: toPrice(closeFp, precision.value) },
          {
            title: 'Change',
            data: (change.isGtZero() ? '+' : '') + formatDecimalPlaces(change, true),
            color: changeColor,
          }
        );
      } else {
        rows.push({ title: 'Price', data: toPrice(closeFp, precision.value) });
      }

      if (withVolume) {
        rows.push({ title: 'Volume', data: `${settingsStore.currencySymbol ?? USD_SYMBOL} ${toAmount(volume, 2)}` });
      }

      for (const { side, count, amount, price } of tradesByBucket.value.get(Math.floor(timestamp / bucketMs.value)) ??
        []) {
        rows.push({
          title: t(`tradeChart.${side}`) + (count > 1 ? ` ×${count}` : ''),
          data: `${amount.toLocaleString()} ${tokenA.value?.symbol} @ ${toPrice(price, levelPrecision(price))}`,
          color: side === 'buy' ? palette.value.color.status.success : palette.value.color.status.error,
        });
      }

      return `
        <table class="price-chart-tooltip">
          ${rows
            .map(
              (row) => `
            <tr>
              <td align="right" style="color:${palette.value.color.base.content.secondary}">${escape(row.title)}</td>
              <td style="color:${row.color ?? palette.value.color.base.content.primary}">${escape(row.data)}</td>
            </tr>
          `
            )
            .join('')}
        </table>
      `;
    },
  });

  const priceStyle =
    chartType.value === CHART_TYPES.LINE
      ? lineSeriesSpec({
          encode: { y: 'close' },
          areaStyle: {
            opacity: 0.8,
            color: new graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: 'rgba(248, 8, 123, 0.25)' },
              { offset: 1, color: 'rgba(255, 49, 148, 0.03)' },
            ]),
          },
        })
      : candlestickSeriesSpec();

  const priceSeries = {
    ...priceStyle,
    markLine: {
      silent: true,
      symbol: 'none',
      precision: -1,
      label: { show: false },
      data: levels.value
        .filter(({ key }) => !hiddenLevels.has(key))
        .map(({ key, color, label, yAxis }) => ({
          name: label,
          yAxis,
          lineStyle: { color, width: 1.25, type: key === 'avgClose' ? 'dotted' : 'dashed' },
        })),
    },
    markPoint: {
      silent: true,
      symbol: 'triangle',
      symbolSize: 11,
      label: { show: false },
      data: tradesByBucket.value.size
        ? chartData.value.flatMap(([timestamp, , close, low, high]) => {
            const markers = tradesByBucket.value.get(Math.floor(timestamp / bucketMs.value)) ?? [];
            return markers.map(({ side }) => {
              const buy = side === 'buy';
              return {
                name: t(`tradeChart.${side}`),
                coord: [timestamp, chartType.value === CHART_TYPES.LINE ? close : buy ? low : high],
                symbolOffset: [0, buy ? 10 : -10],
                symbolRotate: buy ? 0 : 180,
                itemStyle: {
                  color: buy ? palette.value.color.status.success : palette.value.color.status.error,
                  borderColor: palette.value.color.utility.body,
                  borderWidth: 1,
                },
              };
            });
          })
        : [],
    },
  };

  const volumeSeries = {
    ...barSeriesSpec({}),
    barMaxWidth: 10,
    xAxisIndex: 1,
    yAxisIndex: 1,
    itemStyle: {
      color: ({ data }: { data: [number, number, number] }) => {
        const [, open, close] = data;
        if (open > close) return palette.value.color.status.error;
        if (open < close) return palette.value.color.status.success;
        return palette.value.color.base.content.secondary;
      },
      opacity: 0.7,
    },
    encode: { y: 'volume' },
  };

  return {
    animation: false,
    axisPointer: { link: [{ xAxisIndex: 'all' }] },
    color: [palette.value.color.theme.accent, palette.value.color.status.success],
    dataset: {
      source: chartData.value,
      dimensions: ['timestamp', 'open', 'close', 'low', 'high', 'volume'],
    },
    dataZoom: [dataZoom],
    grid: withVolume ? [priceGrid, volumeGrid] : [priceGrid],
    xAxis: withVolume ? [priceXAxis, volumeXAxis] : [priceXAxis],
    yAxis: withVolume ? [priceYAxis, volumeYAxis] : [priceYAxis],
    tooltip,
    series: withVolume ? [priceSeries, volumeSeries] : [priceSeries],
  };
});

const toAmount = (amount: FPNumber | number, digits: number): string => {
  const fp = amount instanceof FPNumber ? amount : new FPNumber(amount, CHART_PRICE_PRECISION);
  const value = isTokensPair.value ? fp : fp.mul(exchangeRate.value);
  return formatAmount(value, digits);
};

const toPrice = (price: FPNumber | number, digits: number): string => `${toAmount(price, digits)} ${symbol.value}`;

const changeFilter = async (filter: SnapshotFilter): Promise<void> => {
  const prevType = selectedFilter.value.type;
  const { count, type } = filter;
  selectedFilter.value = filter;

  if (prevType !== type) return;
  if (dataset.value.length < count) updatePrices();
  else await resetChartTypeZoom();
};

const resetChartTypeZoom = async (): Promise<void> => {
  const { count, group } = selectedFilter.value;
  const items = chartData.value.length;
  const visible = count / (group ?? 1);
  const start = items > visible ? ((items - visible) * 100) / items : 0;
  await setChartZoomLevel(start, 100);
};

const selectChartType = async (type: CHART_TYPES): Promise<void> => {
  chartType.value = type;
  await setChartZoomLevel(zoomStart.value, zoomEnd.value);
};

const handleZoom = (event: { stop?: VoidFunction; wheelDelta: number }): void => {
  event?.stop?.();
  if (event?.wheelDelta < 0 && zoomStart.value === 0 && zoomEnd.value === 100) {
    updatePrices();
  }
};

type Zoom = { start?: number; end?: number };
const changeZoomLevel = (event: Zoom & { batch?: Zoom[] }): void => {
  const data = event?.batch?.[0] ?? event;
  zoomStart.value = data?.start ?? 0;
  zoomEnd.value = data?.end ?? 0;
};

const setChartZoomLevel = async (start: number, end: number): Promise<void> => {
  await nextTick();
  chart.value?.dispatchAction({
    type: 'dataZoom',
    batch: [
      {
        dataZoomId: ZOOM_ID,
        start,
        end,
      },
    ],
  });
};

const revertChart = (): void => {
  isReversedChart.value = !isReversedChart.value;
};
</script>

<style lang="scss">
.price-chart-tooltip td + td {
  padding-inline-start: 8px;
  max-width: min(55vw, 250px);
  white-space: normal;
  overflow-wrap: anywhere;
  font-variant-numeric: tabular-nums;
}

.price-chart-widget {
  container: price-chart / inline-size;

  // WebKit needs a definite height for the inner canvas when the card sizes itself to its content.
  &:not(.full) .charts-container .chart {
    height: 260px;
    flex: none;
  }

  &.full .charts-container .chart {
    min-height: 148px;
  }

  .price-chart-quote,
  .price-chart-swaps,
  .price-chart-levels {
    display: flex;
    align-items: center;
    gap: 4px 12px;
    flex-wrap: wrap;
  }

  .price-chart-quote .charts-price {
    margin: 0;
    min-width: 0;
  }

  .price-chart-levels button,
  .price-chart-swaps button {
    cursor: pointer;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--s-color-base-content-secondary);
    font: inherit;
    font-size: 12px;
    display: flex;
    align-items: center;
    gap: 5px;
    min-height: 28px;
    text-align: start;

    &:hover,
    &:focus-visible {
      color: var(--s-color-base-content-primary);
    }
  }

  .price-chart-swaps {
    margin-inline-start: auto;
    gap: 0;
    button[aria-label] {
      justify-content: center;
      width: 26px;
    }
  }

  .price-chart-levels {
    margin-top: 8px;
    column-gap: clamp(10px, 4cqi, 32px);
    font-variant-numeric: tabular-nums;

    button {
      flex-flow: column;
      align-items: flex-start;
      gap: 2px;
      line-height: 16px;
      min-width: 0;
      overflow-wrap: anywhere;
      transition: opacity 0.15s;

      &:only-child {
        flex-flow: row wrap;
        align-items: center;
        gap: 8px;
      }

      span::before {
        content: '';
        display: inline-block;
        width: 12px;
        border-top: 2px dashed var(--level-color);
        vertical-align: middle;
        margin-inline-end: 5px;
      }

      &:first-child span::before {
        border-top-style: dotted;
      }

      bdi {
        color: var(--s-color-base-content-primary);
        font-weight: 600;
        font-size: 13px;
      }

      &[aria-pressed='false'] {
        opacity: 0.65;
        span::before {
          border-color: var(--s-color-base-content-tertiary);
        }
      }
    }
  }

  @container price-chart (max-width: 440px) {
    .base-widget-content,
    .base-widget-header {
      padding-inline: 14px;
    }
    .price-chart-levels {
      column-gap: 10px;
      button {
        font-size: 11px;
        bdi {
          font-size: 12px;
        }
      }
    }
    .price-chart-quote {
      column-gap: 8px;
      .charts-price {
        font-size: 18px;
      }
    }
  }
  @container price-chart (max-width: 395px) {
    .base-widget-title .tokens-row {
      display: none;
    }
    .base-widget-header {
      gap: 4px;
    }
    .base-widget-title {
      font-size: 14px;
    }
  }
}

.charts {
  &-price {
    display: flex;
    margin-bottom: $inner-spacing-tiny;
    font-weight: 800;
    font-size: var(--s-heading3-font-size);
    line-height: var(--s-line-height-extra-small);

    .formatted-amount {
      &__integer {
        font-weight: inherit;
      }
      &__decimal,
      &__symbol {
        font-weight: 600;
      }
      &__symbol {
        color: var(--s-color-base-content-secondary);
      }
    }
  }
}

@include desktop {
  .container--charts {
    position: relative;
    z-index: $app-content-layer;
  }
}
</style>
