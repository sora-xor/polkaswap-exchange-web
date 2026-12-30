<template>
  <section
    class="market-outcome-chart"
    :class="{ 'market-outcome-chart--loading': loading }"
    data-testid="market-history-chart"
  >
    <h3 class="market-outcome-chart__title">{{ t('polkamarkt.history.title') }}</h3>

    <div class="market-outcome-chart__plot-layer">
      <svg
        role="img"
        :aria-label="`${t('polkamarkt.outcomes.yes')} / ${t('polkamarkt.outcomes.no')}`"
        :viewBox="`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`"
        class="market-outcome-chart__svg"
        preserveAspectRatio="none"
      >
        <rect
          data-testid="market-history-plot"
          class="market-outcome-chart__plot"
          x="0"
          y="0"
          :width="CHART_WIDTH"
          :height="CHART_HEIGHT"
        />
        <line
          v-for="value in gridValues"
          :key="value"
          class="market-outcome-chart__grid-line"
          :x1="CHART_PADDING"
          :x2="CHART_WIDTH - CHART_PADDING"
          :y1="pointY(value)"
          :y2="pointY(value)"
        />

        <g v-if="futures.length" class="market-outcome-chart__futures" data-testid="market-history-futures">
          <line class="market-outcome-chart__now" :x1="nowX" :x2="nowX" y1="0" :y2="CHART_HEIGHT" />
          <path
            v-for="future in futures"
            :key="future.id"
            class="market-outcome-chart__future"
            :data-polkamarkt-outcome="future.outcome"
            :style="{ '--delay': `${(future.id % 6) * 0.09}s` }"
            :d="future.path"
          />
        </g>

        <g
          v-for="series in outcomeSeries"
          :key="series.outcome"
          :data-testid="`market-history-series-${series.outcome.toLowerCase()}`"
          :data-polkamarkt-outcome="series.outcome"
        >
          <template v-if="series.area">
            <!-- Defined here so that currentColor is this outcome's color. -->
            <linearGradient :id="`${uid}-area`" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stop-color="currentColor" stop-opacity="0.2" />
              <stop offset="1" stop-color="currentColor" stop-opacity="0" />
            </linearGradient>
            <path :d="series.area" :fill="`url(#${uid}-area)`" />
          </template>
          <path
            v-if="series.path"
            class="market-outcome-chart__series-line"
            :data-testid="`market-history-line-${series.outcome.toLowerCase()}`"
            :d="series.path"
            fill="none"
            stroke="currentColor"
            stroke-linecap="round"
            stroke-linejoin="round"
            :stroke-width="series.outcome === 'YES' ? 3 : 2"
          />
          <!-- A zero-length line with a round cap stays a true circle while the plot stretches. -->
          <path
            v-if="series.end"
            class="market-outcome-chart__end"
            :data-testid="`market-history-end-${series.outcome.toLowerCase()}`"
            :d="`M ${series.end.x} ${series.end.y} h 0`"
            stroke="currentColor"
          />
        </g>
      </svg>

      <span
        v-for="value in gridValues"
        :key="`grid-label-${value}`"
        :data-testid="`market-history-grid-label-${value}`"
        class="market-outcome-chart__grid-label"
        :style="gridLabelStyle(value)"
        aria-hidden="true"
      >
        {{ value }}%
      </span>
      <span
        v-for="series in outcomeSeries"
        :key="`${series.outcome}-label`"
        class="market-outcome-chart__series-label"
        :data-polkamarkt-outcome="series.outcome"
        :data-testid="`market-history-label-${series.outcome.toLowerCase()}`"
        :style="seriesLabelStyle(series.labelY)"
      >
        {{ t(`polkamarkt.outcomes.${series.outcome.toLowerCase()}`) }}
        <bdi dir="ltr">{{ formatMarketProbability(currentYes, series.outcome === 'NO', '--') }}</bdi>
      </span>
    </div>

    <div class="market-outcome-chart__axis">
      <span>{{ startLabel }}</span>
      <span :style="futures.length ? { insetInlineStart: svgPercent(nowX, CHART_WIDTH) } : undefined">{{
        endLabel
      }}</span>
      <span v-if="futures.length">{{ closeLabel }}</span>
    </div>

    <div class="market-outcome-chart__actions">
      <slot name="actions" />
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * How a market's chance moved, and where it can go. History runs up to today; from there, threads lead to the two
 * possible results, split like the current chance: YES ends at 100% and NO at 0%. They are possibilities, not a
 * forecast, and are drawn only while the market is open and its closing date is known.
 */
import { computed, useId } from 'vue';

import { useTranslation } from '@/composables/useTranslation';
import { futureSeed, yesFutures } from '../lib/futures';
import { marketDateLocale } from '../lib/marketDates';
import { formatMarketProbability, parseProbability } from '../lib/markets';
import '../outcomes.css';

import type { MarketHistoryPoint, PolkamarktMarket, TicketOutcome } from '../types';

const props = defineProps<{
  market?: PolkamarktMarket;
  points?: MarketHistoryPoint[];
  loading?: boolean;
  /** When the market is expected to close, in milliseconds. */
  closesAt?: number;
}>();

const uid = useId();
const { t, language } = useTranslation();

const CHART_WIDTH = 640;
const CHART_HEIGHT = 220;
const CHART_PADDING = 24;
const PLOT_WIDTH = CHART_WIDTH - CHART_PADDING * 2;
const PLOT_HEIGHT = CHART_HEIGHT - CHART_PADDING * 2;
const FUTURE_THREADS = 24;
/** The time left keeps a readable width, whether the market closes tomorrow or in ten years. */
const MIN_FUTURE_SHARE = 0.24;
const MAX_FUTURE_SHARE = 0.42;
const gridValues = [25, 50, 75] as const;

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));

const pointY = (probability: number): number =>
  CHART_PADDING + ((100 - clamp(probability, 0, 100)) / 100) * PLOT_HEIGHT;

/** Maps SVG user coordinates to percentage offsets for non-scaling HTML chart labels. */
const svgPercent = (coordinate: number, total: number): string => `${(coordinate / total) * 100}%`;

const gridLabelStyle = (value: (typeof gridValues)[number]): Record<string, string> => ({
  left: svgPercent(CHART_PADDING, CHART_WIDTH),
  top: svgPercent(pointY(value) - 6, CHART_HEIGHT),
});

const seriesLabelStyle = (labelY: number): Record<string, string> => ({
  right: svgPercent(CHART_WIDTH - nowX.value + 10, CHART_WIDTH),
  top: svgPercent(labelY, CHART_HEIGHT),
});

/** Indexers send seconds or milliseconds. */
const timeMs = (timestamp?: number): number | undefined => {
  if (!timestamp) return undefined;
  return timestamp > 10_000_000_000 ? timestamp : timestamp * 1_000;
};

const formatDay = (time?: number): string => {
  if (time === undefined) return t('polkamarkt.notIndexed');
  const date = new Date(time);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(marketDateLocale(language?.value), {
    month: 'short',
    day: 'numeric',
    year: sameYear ? undefined : 'numeric',
  });
};

/** Ends indexed history at the current quote so the curve and its outcome labels agree. */
const sortedPoints = computed(() => {
  const points = [...(props.points ?? [])]
    .filter((point) => Number.isFinite(point.probability))
    .sort((left, right) => {
      const timestampDiff = (left.timestamp ?? 0) - (right.timestamp ?? 0);
      if (timestampDiff !== 0) return timestampDiff;
      return left.id.localeCompare(right.id);
    });
  const current = parseProbability(props.market?.probability);
  const latest = points.at(-1);
  if (current !== undefined && latest && (latest.probability !== current || props.closesAt)) {
    points.push({
      id: `current-${props.market?.id}`,
      probability: current,
      timestamp: Math.max(Date.now(), timeMs(latest.timestamp) ?? 0),
    });
  }
  return points;
});

const currentYes = computed(() => props.market?.probability ?? sortedPoints.value.at(-1)?.probability);
const nowX = computed(() => {
  const right = CHART_WIDTH - CHART_PADDING;
  if (!props.closesAt || parseProbability(props.market?.probability) === undefined) return right;
  const now = Date.now();
  if (props.closesAt <= now) return right;
  const start = timeMs(sortedPoints.value[0]?.timestamp) ?? now;
  const share = clamp((props.closesAt - now) / (props.closesAt - start), MIN_FUTURE_SHARE, MAX_FUTURE_SHARE);
  return right - PLOT_WIDTH * share;
});

/** Places points by date; without usable dates they are spread evenly. */
const pointXs = computed(() => {
  const points = sortedPoints.value;
  const width = nowX.value - CHART_PADDING;
  const times = points.map((point) => timeMs(point.timestamp));
  const first = times[0];
  const last = times.at(-1);
  if (points.length < 2) return points.map(() => nowX.value);
  if (first === undefined || last === undefined || last <= first || times.includes(undefined)) {
    return points.map((_, index) => CHART_PADDING + (index / (points.length - 1)) * width);
  }
  return times.map((time) => CHART_PADDING + ((time! - first) / (last - first)) * width);
});

const toLinePath = (values: number[]): string => {
  if (!values.length) return '';
  if (values.length === 1) {
    const y = pointY(values[0]);
    return `M ${CHART_PADDING} ${y} L ${nowX.value} ${y}`;
  }
  return values
    .map((value, index) => `${index ? 'L' : 'M'} ${pointXs.value[index].toFixed(2)} ${pointY(value).toFixed(2)}`)
    .join(' ');
};

const clampLabelY = (y: number): number => clamp(y, CHART_PADDING + 16, CHART_HEIGHT - CHART_PADDING - 8);

const labelPositions = (yes?: number): Record<TicketOutcome, number> => {
  if (yes === undefined) return { YES: CHART_PADDING + 16, NO: CHART_HEIGHT - CHART_PADDING - 8 };
  // The higher line is labelled above and the lower one below, so neither label sits on the other line.
  const yesOnTop = yes >= 50;
  return {
    YES: clampLabelY(pointY(yes) + (yesOnTop ? -14 : 16)),
    NO: clampLabelY(pointY(100 - yes) + (yesOnTop ? 16 : -14)),
  };
};

const outcomeSeries = computed(() => {
  const labels = labelPositions(currentYes.value);
  const build = (outcome: TicketOutcome, values: number[], labelY: number) => {
    const path = toLinePath(values);
    const last = values.at(-1);
    const bottom = pointY(0).toFixed(2);
    return {
      outcome,
      path,
      // Only YES is filled: two overlapping washes would hide both lines.
      area: path && outcome === 'YES' ? `${path} L ${nowX.value} ${bottom} L ${CHART_PADDING} ${bottom} Z` : '',
      end: last === undefined ? undefined : { x: nowX.value, y: pointY(last) },
      labelY,
    };
  };
  const yesValues = sortedPoints.value.map((point) => point.probability);
  return [
    build('YES', yesValues, labels.YES),
    build(
      'NO',
      yesValues.map((value) => 100 - value),
      labels.NO
    ),
  ];
});

const futures = computed(() => {
  const right = CHART_WIDTH - CHART_PADDING;
  const current = parseProbability(props.market?.probability);
  const yes = yesFutures(current, FUTURE_THREADS);
  if (nowX.value >= right || current === undefined || yes === undefined) return [];

  const startY = pointY(current);
  const width = right - nowX.value;
  return Array.from({ length: FUTURE_THREADS }, (_, id) => {
    const outcome: TicketOutcome = id < yes ? 'YES' : 'NO';
    const spread = futureSeed(id, 5) * 16;
    const endY = outcome === 'YES' ? pointY(100) + spread : pointY(0) - spread;
    const leave = nowX.value + width * (0.2 + futureSeed(id, 6) * 0.4);
    const arrive = nowX.value + width * (0.35 + futureSeed(id, 7) * 0.4);
    const path = `M ${nowX.value.toFixed(1)} ${startY.toFixed(1)} C ${leave.toFixed(1)} ${startY.toFixed(1)} ${arrive.toFixed(1)} ${endY.toFixed(1)} ${right} ${endY.toFixed(1)}`;
    return { id, outcome, path };
  });
});

const startLabel = computed(() => formatDay(timeMs(sortedPoints.value[0]?.timestamp)));
const endLabel = computed(() => formatDay(timeMs(sortedPoints.value.at(-1)?.timestamp)));
const closeLabel = computed(() => formatDay(props.closesAt));
</script>

<style lang="scss" scoped>
.market-outcome-chart {
  min-width: 0;
  padding: 20px;
  border: 1px solid var(--s-color-base-border-secondary);
  border-radius: 20px;
  background: var(--s-color-utility-surface);

  &--loading {
    opacity: 0.72;
  }

  &__title {
    margin: 0 0 $inner-spacing-small;
    font-size: var(--s-heading5-font-size);
    line-height: var(--s-line-height-medium);
  }

  &__plot-layer {
    position: relative;
    min-width: 0;
  }

  &__svg {
    display: block;
    width: 100%;
    height: 240px;
    overflow: visible;

    path,
    line {
      vector-effect: non-scaling-stroke;
    }
  }

  &__plot {
    fill: transparent;
  }

  &__grid-line {
    stroke: var(--s-color-base-border-secondary);
  }

  &__now {
    stroke: var(--s-color-base-content-secondary);
    stroke-dasharray: 2 5;
    stroke-opacity: 0.7;
  }

  &__future {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.25;
    stroke-opacity: 0.42;
    stroke-linecap: round;
  }

  &__end {
    stroke-linecap: round;
    stroke-width: 11;
  }

  &__grid-label,
  &__series-label {
    position: absolute;
    line-height: 1;
    pointer-events: none;
    text-shadow:
      0 0 4px var(--s-color-utility-surface),
      0 0 4px var(--s-color-utility-surface);
    transform: translateY(-50%);
    white-space: nowrap;
  }

  &__grid-label {
    color: var(--s-color-base-content-secondary);
    font-size: 12px;
  }

  &__series-label {
    font-size: 15px;
    font-weight: 700;
    text-align: right;
  }

  // The plot always reads left to right, so its dates do too.
  &__axis {
    position: relative;
    display: flex;
    justify-content: space-between;
    gap: $inner-spacing-mini;
    direction: ltr;
    margin-top: $inner-spacing-tiny;
    color: var(--s-color-base-content-secondary);
    font-size: 12px;

    span:nth-child(2):not(:last-child) {
      position: absolute;
      transform: translateX(-50%);

      // On a phone it would run into the closing date; the dotted line still marks today.
      @media (max-width: 700px) {
        display: none;
      }
    }
  }

  &__actions {
    margin-top: $inner-spacing-small;
  }
}

@media (prefers-reduced-motion: no-preference) {
  .market-outcome-chart__future {
    animation: future-grow 1.5s cubic-bezier(0.3, 0.6, 0.2, 1) backwards;
    animation-delay: var(--delay);
  }

  .market-outcome-chart__plot-layer:hover .market-outcome-chart__future {
    stroke-dasharray: 44 16;
    stroke-opacity: 0.8;
    animation: future-flow 2.8s linear infinite;
  }
}

// Dashes of a non-scaling stroke are measured in screen pixels; one dash here is longer than any thread.
@keyframes future-grow {
  from {
    stroke-dasharray: 900;
    stroke-dashoffset: 900;
  }

  to {
    stroke-dasharray: 900;
    stroke-dashoffset: 0;
  }
}

@keyframes future-flow {
  from {
    stroke-dashoffset: 120;
  }

  to {
    stroke-dashoffset: 0;
  }
}
</style>
