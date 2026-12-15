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
        v-for="{ type, icon, active } in chartTypeButtons"
        :key="type"
        :icon="icon"
        :active="active"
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
import isEqual from 'lodash/fp/isEqual';
import pick from 'lodash/fp/pick';
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';

import VChart from '@/lib/echarts/component';
import SvgIconButton from '@/components/shared/Button/SvgIconButton/SvgIconButton.vue';
import ChartSkeleton from '@/components/shared/Chart/ChartSkeleton.vue';
import StatsFilter from '@/components/shared/Stats/StatsFilter.vue';
import TokensRow from '@/components/shared/TokensRow.vue';
import BaseWidget from '@/components/shared/Widget/Base.vue';
import { SvgIcons } from '@/components/shared/Button/SvgIconButton/icons';
import PriceChange from '@/components/shared/PriceChange.vue';
import { useChartSpec } from '@/composables/useChartSpec';
import { useLoading } from '@/composables/useLoading';
import { createThemePalette, useThemePalette } from '@/composables/useThemePalette';
import { useTradeChartHistory } from '@/composables/useTradeChartHistory';
import { useTranslation } from '@/composables/useTranslation';
import { FontWeightRate } from '@/consts';
import { SECONDS_IN_TYPE } from '@/consts/snapshots';
import {
  aggregateSnapshotsByInterval,
  getPrecision,
  mergeSnapshots,
} from '@/components/shared/Widget/priceChart.utils';
import { averageClose, bucketTrades, visiblePrices, type ChartDataItem } from '@/components/shared/Widget/tradeChart';
import { fetchAssetPriceData } from '@/indexer/queries/asset/price';
import FormattedAmount from '@/lib/soraneo-wallet/src/components/FormattedAmount.vue';
import * as POLKASWAP_TYPES from '@/lib/soraneo-wallet/src/services/indexer/polkaswap/types';
import { useSettingsStore } from '@/stores/settings';
import {
  calcPriceChange,
  debouncedInputHandler,
  formatAmountWithSuffix,
  formatDecimalPlaces,
  getCurrency,
  getTextWidth,
} from '@/utils';
import { createCoalescedAsyncTask } from '@/utils/asyncTask';
import { CHART_PRICE_PRECISION } from '@/utils/fp';

import type { AccountAsset } from '@/lib/substrate/sdk/assets/types';
import type { PageInfo } from '@/lib/soraneo-wallet/src/services/indexer/types';
import type { Currency, CurrencyFields } from '@/lib/soraneo-wallet/src/types/currency';
import type { RequestMethod, RequestSubscription, SnapshotItem } from '@/types/chart';
import { Timeframes } from '@/types/filters';
import type { SnapshotFilter } from '@/types/filters';
import type { FnWithoutArgs, Nullable } from '@/types/common';

const USD_SYMBOL = 'USD';

type LevelKey = 'avgClose' | 'entry' | 'avgBuy' | 'avgSell';
type LastUpdates = Record<string, SnapshotItem>;
type Snapshot = {
  nodes: SnapshotItem[];
  hasNextPage: boolean;
  endCursor: string | undefined;
};

enum CHART_TYPES {
  LINE = 'line',
  CANDLE = 'candlestick',
}

const CHART_TYPE_ICONS = {
  [CHART_TYPES.LINE]: SvgIcons.LineIcon,
  [CHART_TYPES.CANDLE]: SvgIcons.CandleIcon,
};

const SNAPSHOT_TYPES = (POLKASWAP_TYPES?.SnapshotTypes ??
  ({
    DEFAULT: 'default',
    HOUR: 'hour',
    DAY: 'day',
    MONTH: 'month',
  } as const)) as Record<'DEFAULT' | 'HOUR' | 'DAY' | 'MONTH', SnapshotFilter['type']>;

const LINE_CHART_FILTERS: SnapshotFilter[] = [
  { name: Timeframes.FIVE_MINUTES, label: '5M', type: SNAPSHOT_TYPES.DEFAULT, count: 48 },
  {
    name: Timeframes.FIFTEEN_MINUTES,
    label: '15M',
    type: SNAPSHOT_TYPES.DEFAULT,
    count: 48 * 3,
    group: 3,
  },
  {
    name: Timeframes.THIRTY_MINUTES,
    label: '30M',
    type: SNAPSHOT_TYPES.DEFAULT,
    count: 48 * 6,
    group: 6,
  },
  { name: Timeframes.HOUR, label: '1H', type: SNAPSHOT_TYPES.HOUR, count: 48 },
  { name: Timeframes.FOUR_HOURS, label: '4H', type: SNAPSHOT_TYPES.HOUR, count: 48 * 4, group: 4 },
  { name: Timeframes.DAY, label: '1D', type: SNAPSHOT_TYPES.DAY, count: 90 },
  { name: Timeframes.YEAR, label: '1Y', type: SNAPSHOT_TYPES.DAY, count: 365 },
  { name: Timeframes.ALL, label: 'ALL', type: SNAPSHOT_TYPES.DAY, count: Infinity },
];

const LABEL_PADDING = 4;
const AXIS_OFFSET = 8;
const AXIS_LABEL_CSS = {
  fontFamily: 'Sora',
  fontSize: 10,
  fontWeight: 300,
  lineHeight: 1.5,
};

const SYNC_INTERVAL = 6 * 1000;
const ZOOM_ID = 'chartZoom';

const defaultRequestSubscription = (callback: VoidFunction): VoidFunction => {
  const sub = setInterval(callback, SYNC_INTERVAL * 5);
  const unsub = () => clearInterval(sub);
  return unsub;
};

const signific =
  (value: FPNumber) =>
  (positive: string, negative: string, zero: string): string =>
    FPNumber.gt(value, FPNumber.ZERO) ? positive : FPNumber.lt(value, FPNumber.ZERO) ? negative : zero;

const formatChange = (value: FPNumber): string => {
  const sign = signific(value)('+', '', '');
  const priceChange = formatDecimalPlaces(value, true);
  return `${sign}${priceChange}`;
};

/** Keep extremely small or large ratios readable in the narrow axis gutter and the price legend. */
const formatAmount = (value: FPNumber, precision: number) => {
  const exponent = value.value.e ?? 0;
  if (exponent < -10 || exponent >= 12) {
    return value.value.toExponential(4).replace('.', FPNumber.DELIMITERS_CONFIG.decimal);
  }
  return value.toLocaleString(precision);
};
const formatPrice = (value: FPNumber, precision: number, symbol: string) =>
  `${formatAmount(value, precision)} ${symbol}`;

defineOptions({
  name: 'PriceChartWidget',
});

const props = defineProps<{
  baseAsset?: Nullable<AccountAsset>;
  quoteAsset?: Nullable<AccountAsset>;
  requestEntityId?: Nullable<string>;
  requestMethod?: RequestMethod;
  requestSubscription?: RequestSubscription;
  isAvailable?: boolean;
  parentLoading?: boolean;
}>();

const parentLoading = computed(() => props.parentLoading ?? false);
const { loading, withApi } = useLoading({ parentLoading });
const { t } = useTranslation();
const { theme } = useThemePalette();
const settingsStore = useSettingsStore();
const palette = computed(() => theme.value ?? createThemePalette());
const { gridSpec, xAxisSpec, yAxisSpec, tooltipSpec, lineSeriesSpec, barSeriesSpec, candlestickSeriesSpec } =
  useChartSpec();

const currency = computed<Nullable<Currency>>(() => settingsStore.currency);
const currencies = computed<CurrencyFields[]>(() => settingsStore.currencies ?? []);
const exchangeRate = computed(() => settingsStore.exchangeRate ?? 1);
const currencySymbol = computed(() => settingsStore.currencySymbol ?? USD_SYMBOL);
const indexerEndpoint = computed(() => {
  const type = settingsStore.indexerType;

  return type ? (settingsStore.indexers?.[type]?.endpoint ?? '') : '';
});

const chart = ref<any>(null);
const isFetchingError = ref(false);
const dataset = ref<readonly SnapshotItem[]>(Object.freeze([]));
const lastMissingBookQuote = ref<number | null>(null);
const zoomStart = ref(0);
const zoomEnd = ref(100);
const precision = ref(2);
const limits = reactive({ min: Infinity, max: 0 });
const chartType = ref<CHART_TYPES>(CHART_TYPES.LINE);
const selectedFilter = ref<SnapshotFilter>(LINE_CHART_FILTERS[0]);
const isReversedChart = ref(false);

let snapshotBuffer: Record<string, readonly SnapshotItem[]> = {};
let pageInfos: Record<string, Partial<PageInfo>> = {};
const priceUpdateRequestId = ref(0);
let priceUpdateSubscription: Nullable<FnWithoutArgs> = null;
let priceUpdateSubscriptionGeneration = 0;

const baseAsset = computed(() => props.baseAsset ?? null);
const quoteAsset = computed(() => props.quoteAsset ?? null);

const inputTokensAddresses = computed(() => {
  const filtered = [baseAsset.value, quoteAsset.value].filter((token): token is AccountAsset => Boolean(token));
  return filtered.map((token) => token.address);
});

const tokenA = computed(() => (isReversedChart.value ? quoteAsset.value : baseAsset.value));
const tokenB = computed(() => (isReversedChart.value ? baseAsset.value : quoteAsset.value));
const tokens = computed(() => [tokenA.value, tokenB.value].filter((token): token is AccountAsset => Boolean(token)));
const tokensAddresses = computed(() => tokens.value.map((token) => token.address));
const isTokensPair = computed(() => tokensAddresses.value.length === 2);
const chartRequestAvailable = computed(() => !isTokensPair.value || (props.isAvailable ?? false));
const history = useTradeChartHistory(tokenA, tokenB, chartRequestAvailable);
const showTrades = ref(true);
const hiddenLevels = reactive(new Set<LevelKey>());
const reversible = computed(() => isTokensPair.value && !props.requestEntityId);
const entities = computed(() => (props.requestEntityId ? [props.requestEntityId] : tokensAddresses.value));

const fallbackFiatSymbol = computed(
  () => getCurrency(currency.value as Currency, currencies.value)?.key.toUpperCase() ?? USD_SYMBOL
);
const symbol = computed(() => tokenB.value?.symbol ?? fallbackFiatSymbol.value);

const chartTypeButtons = computed(() =>
  [CHART_TYPES.LINE, CHART_TYPES.CANDLE].map((type) => ({
    type,
    icon: CHART_TYPE_ICONS[type],
    active: chartType.value === type,
  }))
);

const filters = LINE_CHART_FILTERS;
const chartIsLoading = computed(() => parentLoading.value || loading.value);
const currentPrice = computed(() => new FPNumber(chartData.value.at(-1)?.[2] ?? 0, CHART_PRICE_PRECISION));
const bookQuoteUnavailable = computed(
  () =>
    !!props.requestEntityId &&
    lastMissingBookQuote.value !== null &&
    lastMissingBookQuote.value >= (dataset.value[0]?.timestamp ?? 0)
);
const currentPriceFormatted = computed(() => toAmount(currentPrice.value, precision.value));

const timeDifference = computed(() => SECONDS_IN_TYPE[selectedFilter.value.type] * 1000);

const chartData = computed<readonly ChartDataItem[]>(() => {
  const ordered = dataset.value.slice().sort((a, b) => a.timestamp - b.timestamp);
  const group = selectedFilter.value.group;
  const items = group ? aggregateSnapshotsByInterval(ordered, timeDifference.value * group) : ordered;
  const chartItems = items.map<ChartDataItem>((item) => [item.timestamp, ...item.price, item.volume]);

  return Object.freeze(chartItems);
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

const gridLeftOffset = computed(() => {
  const maxLabel = limits.max * 10;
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
    formatter: (params: any[]) => {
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
          { title: 'Change', data: formatChange(change), color: changeColor }
        );
      } else {
        rows.push({ title: 'Price', data: toPrice(closeFp, precision.value) });
      }

      if (withVolume) {
        rows.push({ title: 'Volume', data: `${currencySymbol.value} ${toAmount(volume, 2)}` });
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

const toPrice = (price: FPNumber | number, digits: number): string => {
  const fp = price instanceof FPNumber ? price : new FPNumber(price, CHART_PRICE_PRECISION);
  const value = isTokensPair.value ? fp : fp.mul(exchangeRate.value);
  return formatPrice(value, digits, symbol.value);
};

const isAllHistoricalPricesFetched = () => {
  return Object.entries(pageInfos).some(([address, pageInfo]) => {
    const bufferIsFilled = (snapshotBuffer[address] ?? []).length === dataset.value.length;
    return !pageInfo.hasNextPage && bufferIsFilled;
  });
};

const requestIsAllowed = (entitiesSnapshot: string[]): boolean => {
  if (!chartRequestAvailable.value) return false;
  return isEqual(entitiesSnapshot)(entities.value);
};

const fillSnapshotBuffer = (entityId: string, normalized: SnapshotItem[]): void => {
  const existingNodes = snapshotBuffer[entityId] ?? [];
  snapshotBuffer = {
    ...snapshotBuffer,
    [entityId]: Object.freeze([...existingNodes, ...normalized]),
  };
};

const updateDataset = (items: SnapshotItem[]): void => {
  dataset.value = Object.freeze(items);
};

const filterSnapshotsBySelectedWindow = (items: readonly SnapshotItem[]): SnapshotItem[] => {
  const { count } = selectedFilter.value;
  const interval = timeDifference.value;

  if (!Number.isFinite(count) || !Number.isFinite(interval) || interval <= 0) {
    return [...items];
  }

  const latestTimestamp = Math.max(...items.map((item) => item.timestamp).filter(Number.isFinite));
  if (!Number.isFinite(latestTimestamp)) return [];

  const windowStart = latestTimestamp - interval * Math.max(count - 1, 0);
  return items.filter((item) => item.timestamp >= windowStart);
};

const clearData = (saveReversedState = false, clearBuffer = false): void => {
  priceUpdateRequestId.value += 1;
  snapshotBuffer = clearBuffer ? {} : (pick(entities.value, snapshotBuffer) as typeof snapshotBuffer);
  pageInfos = clearBuffer ? {} : (pick(entities.value, pageInfos) as typeof pageInfos);

  dataset.value = Object.freeze([]);
  lastMissingBookQuote.value = null;
  zoomStart.value = 0;
  zoomEnd.value = 100;
  limits.min = Infinity;
  limits.max = 0;
  precision.value = 2;

  if (!saveReversedState) {
    isReversedChart.value = false;
  }
};

const requestData = async (
  entityId: string,
  type: SnapshotFilter['type'],
  count: number,
  hasNextPage = true,
  endCursor?: string
): Promise<Snapshot> => {
  const nodes: SnapshotItem[] = [];
  let cursor = endCursor;
  let remaining = count;
  let nextPage = hasNextPage;

  do {
    const first = Math.min(remaining, 100);
    const requestMethod = props.requestMethod ?? fetchAssetPriceData;
    const previousCursor = cursor;
    const response = await requestMethod(entityId, type, first, cursor);

    if (!response) {
      return { nodes, hasNextPage: false, endCursor: cursor };
    }

    nextPage = response.pageInfo.hasNextPage;
    cursor = response.pageInfo.endCursor;
    const cursorDidNotAdvance = nextPage && !!previousCursor && cursor === previousCursor;
    const edges = response.edges;
    nodes.push(...edges.map((edge) => edge.node));
    remaining -= edges.length;

    if (!edges.length || (nextPage && !cursor) || cursorDidNotAdvance) {
      nextPage = false;
    }
  } while (nextPage && remaining > 0);

  return { nodes, hasNextPage: nextPage, endCursor: cursor };
};

const fetchData = async (entityId: string): Promise<SnapshotItem[]> => {
  const { type, count } = selectedFilter.value;

  const pageInfoBuffer = pageInfos[entityId];
  const hasNextPage = pageInfoBuffer?.hasNextPage ?? true;
  const endCursor = pageInfoBuffer?.endCursor;
  const snapshotsBuffer = snapshotBuffer[entityId] ?? [];
  const snapshotsUsedCount = dataset.value.length;
  const snapshotsUnused = snapshotsBuffer.slice(snapshotsUsedCount);

  if (snapshotsUnused.length >= count || !hasNextPage) {
    return snapshotsUnused;
  }

  const requestedLimit = Math.max(count - snapshotsUsedCount - snapshotsUnused.length, 0);
  if (requestedLimit <= 0) return snapshotsUnused;

  const { nodes, ...pageInfo } = await requestData(entityId, type, requestedLimit, hasNextPage, endCursor);
  const snapshots = nodes.slice(0, requestedLimit);

  fillSnapshotBuffer(entityId, snapshots);
  pageInfos = { ...pageInfos, [entityId]: pageInfo };

  return filterSnapshotsBySelectedWindow([...snapshotsUnused, ...snapshots]);
};

const fetchDataLastUpdates = async (entitiesSnapshot: string[]): Promise<Nullable<LastUpdates>> => {
  const lastUpdates: LastUpdates = {};
  await Promise.all(
    entitiesSnapshot.map(async (entityId) => {
      try {
        const update = await requestData(entityId, selectedFilter.value.type, 1);
        const snapshot = update.nodes[0];
        lastUpdates[entityId] = snapshot;
      } catch {
        return null;
      }
    })
  );

  return entitiesSnapshot.every((entityId) => !!lastUpdates[entityId]) ? lastUpdates : null;
};

const getUpdatedPrecision = (min: number, max: number): number => {
  const boundaries = [max, min, max - min].map((value) => getPrecision(value));
  return Math.max(...boundaries);
};

const getHistoricalPrices = async (): Promise<void> => {
  if (loading.value || !chartRequestAvailable.value || isAllHistoricalPricesFetched()) {
    return;
  }

  const addresses = [...entities.value];
  const requestId = ++priceUpdateRequestId.value;
  await withApi(async () => {
    try {
      const snapshots = await Promise.all(addresses.map((address) => fetchData(address)));

      if (!(requestIsAllowed(addresses) && priceUpdateRequestId.value === requestId)) return;

      const datasetChunk: SnapshotItem[] = [];
      const size = Math.min(
        snapshots[0]?.length ?? Infinity,
        snapshots[1]?.length ?? Infinity,
        selectedFilter.value.count
      );
      let { min, max } = limits;

      for (let i = 0; i < size; i++) {
        const a = snapshots[0]?.[i];
        const b = snapshots[1]?.[i];
        if (a && b && a.timestamp !== b.timestamp) continue;

        const { timestamp, price, volume } = mergeSnapshots(a, b);

        if (!Number.isFinite(timestamp)) continue;
        if (isMissingBookQuote(timestamp, price)) continue;
        if (price.some((part) => !Number.isFinite(part))) continue;
        if (price[0] === 0 && price[1] === 0) continue;
        if (b && price.some((value) => value <= 0)) continue;

        datasetChunk.push({ timestamp, price, volume });
        min = Math.min(min, ...price);
        max = Math.max(max, ...price);
      }

      limits.min = min;
      limits.max = max;
      precision.value = getUpdatedPrecision(min, max);
      updateDataset([...dataset.value, ...datasetChunk]);
      isFetchingError.value = false;
    } catch (error) {
      if (!(requestIsAllowed(addresses) && priceUpdateRequestId.value === requestId)) return;

      isFetchingError.value = true;
      console.error(error);
    }
  });
};

/** A book can lose its last bid or ask mid-candle. Do not interpret missing quotes as a price drop. */
function isMissingBookQuote(timestamp: number, price: readonly number[]): boolean {
  if (!props.requestEntityId || price.every((value) => Number.isFinite(value) && value > 0)) return false;
  lastMissingBookQuote.value = Math.max(lastMissingBookQuote.value ?? timestamp, timestamp);
  return true;
}

const fetchAndHandleUpdate = async (entitiesSnapshot: string[]): Promise<void> => {
  if (!requestIsAllowed(entitiesSnapshot)) return;

  const lastUpdates = await fetchDataLastUpdates(entitiesSnapshot);
  if (!lastUpdates || !requestIsAllowed(entitiesSnapshot)) return;

  const datasetClone = [...dataset.value];
  const lastItem = datasetClone[0];
  const [a, b] = entitiesSnapshot.map((entityId) => lastUpdates[entityId]);
  if (a && b && a.timestamp !== b.timestamp) return;

  const item = mergeSnapshots(a, b);

  if (!Number.isFinite(item.timestamp)) return;
  if (isMissingBookQuote(item.timestamp, item.price)) return;
  if (item.price.some((part) => !Number.isFinite(part))) return;
  if (item.price[0] === 0 && item.price[1] === 0) return;
  if (b && item.price.some((value) => value <= 0)) return;
  if (lastItem?.timestamp > item.timestamp) return;
  if (lastMissingBookQuote.value !== null) {
    if (item.timestamp < lastMissingBookQuote.value) return;
    lastMissingBookQuote.value = null;
  }

  // The indexer updates the timestamp to the latest block within the same candle.
  if (
    lastItem &&
    Math.floor(lastItem.timestamp / timeDifference.value) === Math.floor(item.timestamp / timeDifference.value)
  ) {
    datasetClone.shift();
  }

  datasetClone.unshift(item);

  const min = Math.min(limits.min, ...item.price);
  const max = Math.max(limits.max, ...item.price);

  precision.value = getUpdatedPrecision(min, max);
  limits.min = min;
  limits.max = max;
  updateDataset(datasetClone);
};

const getPriceUpdatesSubscription = async (entitiesSnapshot: string[]): Promise<Nullable<FnWithoutArgs>> => {
  const callback = () => fetchAndHandleUpdate(entitiesSnapshot);
  const requestSubscription = props.requestSubscription ?? defaultRequestSubscription;
  return await requestSubscription(callback);
};

const subscribeToPriceUpdates = async (): Promise<void> => {
  unsubscribeFromPriceUpdates();
  if (!entities.value.length || !chartRequestAvailable.value) return;

  const entitiesSnapshot = [...entities.value];
  const generation = priceUpdateSubscriptionGeneration;
  const subscription = await getPriceUpdatesSubscription(entitiesSnapshot);

  if (generation !== priceUpdateSubscriptionGeneration || !requestIsAllowed(entitiesSnapshot)) {
    subscription?.();
    return;
  }

  priceUpdateSubscription = subscription;
};

const unsubscribeFromPriceUpdates = (): void => {
  priceUpdateSubscriptionGeneration += 1;

  if (priceUpdateSubscription) {
    priceUpdateSubscription();
  }
  priceUpdateSubscription = null;
};

const runHistoricalPrices = createCoalescedAsyncTask(getHistoricalPrices);
const updatePrices = debouncedInputHandler(runHistoricalPrices, 250, { leading: false });
const resetAndUpdatePrices = async (saveReversedState = false, clearBuffer = false): Promise<void> => {
  clearData(saveReversedState, clearBuffer);
  await updatePrices();
  await subscribeToPriceUpdates();
};
const forceUpdatePrices = debouncedInputHandler(resetAndUpdatePrices, 250, { leading: false });

const changeFilter = async (filter: SnapshotFilter): Promise<void> => {
  const prevType = selectedFilter.value.type;
  const { count, type } = filter;
  selectedFilter.value = filter;

  if (prevType !== type) {
    await forceUpdatePrices(true, true);
  } else if (dataset.value.length < count) {
    await updatePrices();
  } else {
    await resetChartTypeZoom();
  }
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

const handleZoom = (event: any): void => {
  event?.stop?.();
  if (event?.wheelDelta < 0 && zoomStart.value === 0 && zoomEnd.value === 100) {
    updatePrices();
  }
};

const changeZoomLevel = (event: any): void => {
  const data = event?.batch?.[0] ?? event;
  zoomStart.value = data?.start ?? 0;
  zoomEnd.value = data?.end ?? 0;
};

const setChartZoomLevel = async (start: number, end: number): Promise<void> => {
  await nextTick();
  const chartInstance: any = chart.value;
  chartInstance?.dispatchAction?.({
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
  void resetAndUpdatePrices(true, true);
};

watch(inputTokensAddresses, (current, prev) => {
  if (!prev) return;
  if (!isEqual(current)(prev)) {
    const currentChartPair = isReversedChart.value ? [...prev].reverse() : prev;
    isReversedChart.value = false;
    if (!isEqual(current)(currentChartPair)) {
      void resetAndUpdatePrices();
    }
  }
});

watch(chartRequestAvailable, (available, previous) => {
  if (available === previous) return;

  if (!available) {
    clearData(true, false);
    unsubscribeFromPriceUpdates();
    return;
  }

  forceUpdatePrices(true, false);
});

watch(indexerEndpoint, (endpoint, previousEndpoint) => {
  if (!endpoint || endpoint === previousEndpoint) return;

  forceUpdatePrices(true, true);
});

onMounted(() => {
  forceUpdatePrices();
});

onBeforeUnmount(() => {
  unsubscribeFromPriceUpdates();
});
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
