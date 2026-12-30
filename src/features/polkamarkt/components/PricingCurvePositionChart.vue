<template>
  <section
    class="pricing-curve"
    :class="{ 'pricing-curve--compact': compact }"
    data-testid="pricing-curve-position-chart"
  >
    <header class="pricing-curve__header">
      <h3>{{ t('polkamarkt.curve.title') }}</h3>
      <p>{{ t('polkamarkt.curve.subtitle') }}</p>
    </header>

    <div class="pricing-curve__plot">
      <svg
        role="img"
        :aria-label="t('polkamarkt.curve.ariaLabel')"
        :viewBox="`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`"
        class="pricing-curve__svg"
      >
        <rect class="pricing-curve__plot-bg" x="0" y="0" :width="CHART_WIDTH" :height="CHART_HEIGHT" rx="8" />

        <g v-for="quote in quoteGridValues" :key="`quote-${quote}`">
          <line
            class="pricing-curve__grid-line"
            :x1="PLOT_LEFT"
            :x2="PLOT_RIGHT"
            :y1="quoteY(quote)"
            :y2="quoteY(quote)"
          />
          <text class="pricing-curve__axis-text" :x="PLOT_LEFT - 12" :y="quoteY(quote) + 4" text-anchor="end">
            {{ quoteGridLabel(quote) }}
          </text>
        </g>

        <line
          class="pricing-curve__axis-line"
          :x1="PLOT_LEFT"
          :x2="PLOT_LEFT"
          :y1="CHART_PADDING_TOP"
          :y2="plotBottomY"
        />
        <line class="pricing-curve__axis-line" :x1="PLOT_LEFT" :x2="PLOT_RIGHT" :y1="plotBottomY" :y2="plotBottomY" />

        <text
          class="pricing-curve__axis-title"
          :x="Y_AXIS_LABEL_X"
          :y="yAxisLabelY"
          text-anchor="middle"
          :transform="`rotate(-90 ${Y_AXIS_LABEL_X} ${yAxisLabelY})`"
        >
          {{ t('polkamarkt.curve.yAxis') }}
        </text>

        <g v-for="percent in demandGridValues" :key="`demand-${percent}`">
          <line
            class="pricing-curve__grid-line pricing-curve__grid-line--vertical"
            :x1="demandX(percent)"
            :x2="demandX(percent)"
            :y1="CHART_PADDING_TOP"
            :y2="plotBottomY"
          />
          <text class="pricing-curve__axis-text" :x="demandX(percent)" :y="X_TICK_LABEL_Y" text-anchor="middle">
            {{ percent }}%
          </text>
        </g>

        <path
          class="pricing-curve__line pricing-curve__line--no"
          data-polkamarkt-outcome="NO"
          :d="noCurvePath"
          fill="none"
        />
        <path
          class="pricing-curve__line pricing-curve__line--yes"
          data-polkamarkt-outcome="YES"
          :d="yesCurvePath"
          fill="none"
        />

        <line
          class="pricing-curve__state-line"
          :x1="currentX"
          :x2="currentX"
          :y1="CHART_PADDING_TOP"
          :y2="plotBottomY"
        />
        <circle class="pricing-curve__state-dot" data-polkamarkt-outcome="NO" :cx="currentX" :cy="currentNoY" r="6" />
        <circle class="pricing-curve__state-dot" data-polkamarkt-outcome="YES" :cx="currentX" :cy="currentYesY" r="7" />
        <text class="pricing-curve__state-label" :x="currentStateLabelX" :y="STATE_LABEL_Y" text-anchor="middle">
          {{ t('polkamarkt.curve.currentState') }}
        </text>

        <text class="pricing-curve__axis-title" :x="demandX(50)" :y="X_AXIS_LABEL_Y" text-anchor="middle">
          {{ t('polkamarkt.curve.xAxis') }}
        </text>
        <text class="pricing-curve__axis-text" :x="PLOT_LEFT" :y="DEMAND_CUE_LABEL_Y">
          {{ t('polkamarkt.curve.moreNoDemand') }}
        </text>
        <text class="pricing-curve__axis-text" :x="PLOT_RIGHT" :y="DEMAND_CUE_LABEL_Y" text-anchor="end">
          {{ t('polkamarkt.curve.moreYesDemand') }}
        </text>
      </svg>
    </div>

    <dl class="pricing-curve__metrics">
      <div
        v-for="metric in curveMetrics"
        :key="metric.label"
        class="pricing-curve__metric"
        :data-polkamarkt-outcome="metric.outcome"
      >
        <dt>{{ metric.label }}</dt>
        <dd>{{ metric.value }}</dd>
      </div>
    </dl>

    <p v-if="!hasPosition" class="pricing-curve__summary">{{ t('polkamarkt.curve.unavailable') }}</p>
  </section>
</template>

<script setup lang="ts">
/** @file Always-visible pricing curve of a market; compact only changes spacing. */
import { computed } from 'vue';

import { useTranslation } from '@/composables/useTranslation';
import { POLKAMARKT_COLLATERAL_ASSET } from '../consts';
import { getPricingCurvePosition, pricingCurvePoints } from '../lib/pricingCurve';
import '../outcomes.css';

import type { PolkamarktMarket } from '../types';

const props = withDefaults(
  defineProps<{
    market?: PolkamarktMarket;
    compact?: boolean;
  }>(),
  {
    compact: false,
  }
);

const { t } = useTranslation();
const collateralSymbol = POLKAMARKT_COLLATERAL_ASSET.symbol;

const CHART_WIDTH = 640;
const CHART_HEIGHT = 304;
// Reserve more space for the KUSD ticks on the left than for the centered 100% tick on the right.
const PLOT_LEFT = 78;
const PLOT_RIGHT = CHART_WIDTH - 38;
const CHART_PADDING_TOP = 28;
const CHART_PADDING_BOTTOM = 70;
const PLOT_WIDTH = PLOT_RIGHT - PLOT_LEFT;
const PLOT_HEIGHT = CHART_HEIGHT - CHART_PADDING_TOP - CHART_PADDING_BOTTOM;
const Y_AXIS_LABEL_X = 30;
const X_TICK_LABEL_Y = CHART_PADDING_TOP + PLOT_HEIGHT + 20;
const X_AXIS_LABEL_Y = CHART_PADDING_TOP + PLOT_HEIGHT + 43;
const DEMAND_CUE_LABEL_Y = CHART_HEIGHT - 8;
const STATE_LABEL_Y = CHART_PADDING_TOP - 11;
const quoteGridValues = [0, 0.25, 0.5, 0.75, 1] as const;
const demandGridValues = [0, 25, 50, 75, 100] as const;
const curvePoints = pricingCurvePoints();

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));
const plotBottomY = CHART_PADDING_TOP + PLOT_HEIGHT;
const yAxisLabelY = CHART_PADDING_TOP + PLOT_HEIGHT / 2;

const demandX = (percent: number): number => PLOT_LEFT + (clamp(percent, 0, 100) / 100) * PLOT_WIDTH;
const quoteY = (quote: number): number => CHART_PADDING_TOP + (1 - clamp(quote, 0, 1)) * PLOT_HEIGHT;
const linePath = (points: Array<{ percent: number; quote: number }>): string =>
  points
    .map(({ percent, quote }, index) => {
      const command = index === 0 ? 'M' : 'L';
      return `${command} ${demandX(percent).toFixed(2)} ${quoteY(quote).toFixed(2)}`;
    })
    .join(' ');

const yesCurvePath = linePath(curvePoints.map(({ percent, yesQuote }) => ({ percent, quote: yesQuote })));
const noCurvePath = linePath(curvePoints.map(({ percent, noQuote }) => ({ percent, quote: noQuote })));
const position = computed(() => getPricingCurvePosition(props.market));
const hasPosition = computed(
  () =>
    position.value.yesDemand !== undefined &&
    position.value.yesQuote !== undefined &&
    position.value.noQuote !== undefined
);
const currentX = computed(() => (hasPosition.value ? demandX(position.value.yesDemand ?? 50) : demandX(50)));
const currentYesY = computed(() => (hasPosition.value ? quoteY(position.value.yesQuote ?? 0.5) : quoteY(0.5)));
const currentNoY = computed(() => (hasPosition.value ? quoteY(position.value.noQuote ?? 0.5) : quoteY(0.5)));
/** Centered above the marker line, where neither curve can run through the words. */
const currentStateLabelX = computed(() => clamp(currentX.value, PLOT_LEFT + 60, PLOT_RIGHT - 60));

const formatPercent = (value?: number): string =>
  value === undefined ? t('polkamarkt.notIndexed') : `${value.toFixed(1).replace(/\.0$/, '')}%`;

const formatQuote = (value?: number): string => {
  if (value === undefined) return t('polkamarkt.notIndexed');
  if (value > 0 && value < 0.0001) return `<0.0001 ${collateralSymbol}`;
  return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 }).format(value)} ${collateralSymbol}`;
};

const quoteGridLabel = (quote: number): string => {
  if (quote === 1) return `1 ${collateralSymbol}`;
  if (quote === 0) return `0 ${collateralSymbol}`;
  return quote.toFixed(2);
};

const curveMetrics = computed(() => [
  {
    label: t('polkamarkt.curve.yesDemand'),
    value: formatPercent(position.value.yesDemand),
    outcome: 'YES',
  },
  {
    label: t('polkamarkt.curve.yesQuote'),
    value: formatQuote(position.value.yesQuote),
    outcome: 'YES',
  },
  {
    label: t('polkamarkt.curve.noQuote'),
    value: formatQuote(position.value.noQuote),
    outcome: 'NO',
  },
  {
    label: t('polkamarkt.curve.collateral'),
    value: formatQuote(position.value.collateral),
  },
]);
</script>

<style lang="scss" scoped>
.pricing-curve {
  display: grid;
  gap: $inner-spacing-medium;
  min-width: 0;

  &--compact {
    gap: $inner-spacing-small;
    margin-bottom: 0;

    .pricing-curve__metrics {
      grid-template-columns: repeat(2, #{'minmax(0, 1fr)'});
    }
  }

  &__header {
    min-width: 0;

    h3 {
      margin: 0;
      font-size: var(--s-heading5-font-size);
      line-height: var(--s-line-height-medium);
    }

    p {
      margin: $inner-spacing-tiny 0 0;
      color: var(--s-color-base-content-secondary);
      font-size: var(--s-font-size-small);
      line-height: var(--s-line-height-small);
    }
  }

  &__metric dt {
    color: var(--s-color-base-content-secondary);
    font-size: var(--s-font-size-extra-mini);
    font-weight: 400;
    line-height: 1.25;
    letter-spacing: 0;
  }

  &__plot {
    min-width: 0;
    overflow: hidden;
    border: 1px solid var(--s-color-base-border-secondary);
    border-radius: var(--s-border-radius-small);
    background: var(--s-color-utility-body);
  }

  &__svg {
    display: block;
    width: 100%;
    height: auto;
    // The axes run left to right in every language; otherwise labels anchor on the wrong side and leave the plot.
    direction: ltr;
  }

  &__plot-bg {
    fill: var(--s-color-base-background);
  }

  &__grid-line,
  &__axis-line {
    stroke: var(--s-color-base-border-secondary);
    stroke-width: 1;
  }

  &__grid-line {
    opacity: 0.56;

    &--vertical {
      opacity: 0.32;
    }
  }

  &__axis-line {
    opacity: 0.9;
    stroke-width: 1.5;
  }

  &__axis-text,
  &__axis-title {
    fill: var(--s-color-base-content-secondary);
    font-size: 12px;
    letter-spacing: 0;
  }

  &__axis-title {
    font-weight: 700;
  }

  &__line {
    stroke-linecap: round;
    stroke-linejoin: round;
    stroke-width: 4;
    stroke: currentColor;
  }

  &__state-line {
    stroke: var(--s-color-base-content-secondary);
    stroke-dasharray: 6 8;
    stroke-width: 2;
    opacity: 0.82;
  }

  &__state-dot {
    stroke: var(--s-color-base-background);
    stroke-width: 3;
    fill: currentColor;
  }

  &__state-label {
    fill: var(--s-color-base-content-primary);
    font-size: 13px;
    font-weight: 700;
    letter-spacing: 0;
    paint-order: stroke;
    stroke: var(--s-color-base-background);
    stroke-width: 4;
  }

  &__metrics {
    display: grid;
    grid-template-columns: repeat(auto-fit, #{'minmax(min(100%, 112px), 1fr)'});
    gap: $inner-spacing-small $inner-spacing-medium;
    margin: 0;
    color: var(--s-color-base-content-primary);
    padding-top: $inner-spacing-small;
    border-top: 1px solid var(--s-color-base-border-secondary);
  }

  &__metric {
    min-width: 0;

    dd {
      margin: $inner-spacing-tiny 0 0;
      font-weight: 700;
      overflow-wrap: anywhere;
    }
  }

  &__summary {
    margin: 0;
    color: var(--s-color-base-content-secondary);
    font-size: var(--s-font-size-mini);
    line-height: var(--s-line-height-small);
  }
}
</style>
