<template>
  <div class="stats-readout" :style="{ '--ink': color }">
    <slot />
    <div v-if="analysis" class="stats-actions">
      <button
        ref="distributionButton"
        type="button"
        class="stats-toggle stats-distribution-toggle"
        :aria-pressed="showDistribution"
        :aria-label="t('chartStatistics.distribution') + ' ' + label"
        :title="t('chartStatistics.distribution')"
        @click="toggleDistribution"
        @keydown.esc="closeDistribution"
      >
        <svg v-if="showDistribution" width="26" height="18" viewBox="0 0 24 18" aria-hidden="true">
          <path
            d="M2 14L8 7l5 4 9-9"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
        <span v-else class="mini-histogram" aria-hidden="true">
          <i
            v-for="(bin, i) in analysis.bins"
            :key="i"
            :class="{ selected: analysis.binByIndex[active] === i }"
            :style="{ height: (100 * bin.indices.length) / tallest + '%', animationDelay: i * 35 + 'ms' }"
          ></i>
        </span>
        <span class="toggle-label">{{ t('chartStatistics.distribution') }}</span>
      </button>
      <button
        v-if="hasAverage"
        :disabled="showDistribution"
        type="button"
        class="stats-toggle stats-average"
        :title="t('chartStatistics.averageLine')"
        :aria-label="t('chartStatistics.averageLine') + ' ' + label"
        :aria-pressed="showAverage"
        @click="showAverage = !showAverage"
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 18 18"
          fill="none"
          stroke="currentColor"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <path d="M1 14L6 5l6 7 5-9" stroke-width="1.4" opacity=".42" />
          <path d="M1 12Q5 7 9 9T17 6" stroke-width="2" />
        </svg>
        <span>5</span>
      </button>
    </div>
  </div>
  <div
    ref="plot"
    class="chart stats-plot"
    :class="{ 'show-distribution': showDistribution }"
    :style="{ '--ink': color }"
    role="group"
    :aria-label="label"
    :tabindex="canInspect ? 0 : undefined"
    :aria-keyshortcuts="canInspect ? 'ArrowLeft ArrowRight Home End Escape' : undefined"
    :aria-live="keyboardIndex >= 0 ? 'polite' : 'off'"
    @pointerenter="releaseKeyboard"
    @pointermove="releaseKeyboard"
    @pointerdown="releaseKeyboard"
    @pointerleave="leave"
    @keydown="navigate"
    @blur="reset"
  >
    <v-chart
      v-if="mountedPlot"
      ref="chart"
      :key="motion"
      :option="spec"
      :aria-hidden="showDistribution"
      autoresize
      @rendered="measure"
    />
    <stats-guides
      v-if="inView && size.width > 0 && size.height > 0 && !showDistribution && points && analysis"
      :owner="owner"
      :step="stepMs ?? 0"
      :unit="unit"
      :points="points"
      :guide="guide"
      :size="size"
      :grid="option.grid"
      :project="project"
      :inspecting="active >= 0"
    />
    <transition v-if="origins" name="regroup">
      <stats-distribution
        v-if="showDistribution && analysis"
        :analysis="analysis"
        :origins="origins"
        :unit="unit"
        :tallest="tallest"
        :dense="dense"
        :guide="guide"
      />
    </transition>
  </div>
  <stats-summary
    v-if="analysis && points"
    :analysis="analysis"
    :points="points"
    :color="color"
    :unit="unit"
    @inspect="guide = $event"
  />
  <div v-else-if="!mountedPlot && hasReadings" class="summary-space"></div>
  <p v-if="analysis && analysis.count < rows.length" class="stats-note">
    {{ t('chartStatistics.sampleNote') }}
  </p>
</template>

<script setup lang="ts">
import { useDocumentVisibility, useIntersectionObserver, usePreferredReducedMotion } from '@vueuse/core';
import escape from 'lodash/escape';
import merge from 'lodash/fp/merge';
import { computed, inject, onScopeDispose, ref, shallowRef, watch } from 'vue';

import StatsDistribution from '@/components/shared/Chart/StatsDistribution.vue';
import StatsGuides from '@/components/shared/Chart/StatsGuides.vue';
import StatsSummary from '@/components/shared/Chart/StatsSummary.vue';
import { chartLinkKey, type Reading, type MetricGuide } from '@/components/shared/Chart/chartInspection';
import { summarizeSeries, fivePointAverage } from '@/components/shared/Chart/seriesStatistics';
import { formatStatistic, type ChartUnit } from '@/components/shared/Chart/statisticFormat';
import { useTranslation } from '@/composables/useTranslation';
import VChart from '@/lib/echarts/component';

/**
 * Wrap a chronological Statistics dataset. The slot holds the period summary.
 * Supply chronological FPNumber points alongside matching canvas rows to enable
 * analysis. The chart and histogram share the same original row indices.
 */
const props = defineProps<{
  label: string;
  color: string;
  option: {
    dataset: { source: (number | null)[][] };
    xAxis: object;
    tooltip: Record<string, unknown>;
    series?: Record<string, unknown>[];
    grid?: { top?: number; right?: number; bottom?: number; left?: number };
  };
  points?: readonly Reading[];
  stepMs?: number;
  unit?: ChartUnit;
  averageByDefault?: boolean;
}>();

const { t } = useTranslation();
const motion = usePreferredReducedMotion();
const visibility = useDocumentVisibility();
const plot = ref<HTMLElement>();
const chart = ref<InstanceType<typeof VChart>>();
const mountedPlot = ref(typeof IntersectionObserver === 'undefined');
const inView = ref(mountedPlot.value);
const link = inject(chartLinkKey, null);
const owner = Symbol('timeline');
const guide = shallowRef<MetricGuide | null>(null);
const size = shallowRef({ width: 0, height: 0 });
const rows = computed(() => props.option.dataset.source);
const hasReadings = computed(() => rows.value.length > 1 && rows.value.some((row) => row[1] != null));
const keyboardIndex = ref(-1);
const hovered = ref(-1);
const active = computed(() => (keyboardIndex.value < 0 ? hovered.value : keyboardIndex.value));
const analysis = computed(() => {
  if (!mountedPlot.value || !props.points || props.points.length !== rows.value.length) return null;
  if (props.unit && 'rate' in props.unit && (!Number.isFinite(props.unit.rate) || props.unit.rate <= 0)) return null;
  return summarizeSeries(props.points);
});
const tallest = computed(() => Math.max(1, ...(analysis.value?.bins.map((bin) => bin.indices.length) ?? [])));
const dense = computed(() => (analysis.value?.count ?? 0) > 120 || tallest.value > 32);
const averages = computed(() =>
  analysis.value && props.points && props.stepMs ? fivePointAverage(props.points, props.stepMs) : []
);
const hasAverage = computed(() => averages.value.some(Boolean));
const showAverage = ref(props.averageByDefault);
const showDistribution = ref(false);
const canInspect = computed(() => mountedPlot.value && hasReadings.value && !showDistribution.value);
const distributionButton = ref<HTMLButtonElement>();
const origins = shallowRef<([number, number] | null)[] | null>(null);

/** Defer projections until the first option has rendered, including after a motion preference change. */
function measure() {
  const current = chart.value;
  if (!current) return;
  const width = current.getWidth();
  const height = current.getHeight();
  if (width !== size.value.width || height !== size.value.height) size.value = { width, height };
}

/** Project onto the primary series, including the right-hand supply axis. */
function project(time: number, amount: number): [number, number] | null {
  // Flow columns draw the clipped first reading at its calendar boundary.
  const x = time === props.points?.[0]?.timestamp ? (rows.value[0]?.[0] ?? time) : time;
  const pixel = chart.value?.convertToPixel({ seriesIndex: 0 }, [x, amount]);
  return Array.isArray(pixel) && pixel.length === 2 && pixel.every(Number.isFinite) ? [pixel[0], pixel[1]] : null;
}

/** Move each reading from its canvas position into the matching histogram stack. */
function toggleDistribution() {
  if (showDistribution.value) return closeDistribution();
  reset();
  if (!chart.value) return;
  origins.value =
    dense.value || motion.value === 'reduce'
      ? []
      : rows.value.map(([time, value]) => (time == null || value == null ? null : project(time, value)));
  showDistribution.value = true;
}

/** Keep keyboard focus on the view switch when leaving the distribution. */
function closeDistribution() {
  showDistribution.value = false;
  distributionButton.value?.focus({ preventScroll: true });
}

/** Plot the primary series' trailing mean on its own axis, including isolated complete windows. */
function averageLine() {
  const values = averages.value;
  return {
    id: 'trailing-mean',
    type: 'line',
    yAxisIndex: props.option.series?.[0]?.yAxisIndex ?? 0,
    data: values.map((value, i) => [rows.value[i][0], value?.toNumber(value.precision) ?? null]),
    z: 5,
    silent: true,
    tooltip: { show: false },
    connectNulls: false,
    symbol: 'circle',
    showSymbol: values.some((value, i) => value && !values[i - 1] && !values[i + 1]),
    symbolSize: (_: unknown, { dataIndex: i }: { dataIndex: number }) => (!values[i - 1] && !values[i + 1] ? 6 : 0),
    itemStyle: { color: '#069992' },
    lineStyle: { width: 2.5, type: 'dashed', cap: 'round', color: '#069992', shadowColor: '#04BFB955', shadowBlur: 5 },
    animationDuration: props.averageByDefault ? 1350 : 850,
    animationEasing: 'cubicInOut',
  };
}

type TipRow = { axisValueLabel?: string; dataIndex: number; seriesId?: string };
const spec = computed(() => {
  const animate = motion.value !== 'reduce';
  const formatValue = props.option.tooltip.formatter;
  const overlay = showAverage.value && hasAverage.value;
  return {
    ...props.option,
    ...(overlay ? { series: [...(props.option.series ?? []), averageLine()] } : {}),
    animation: animate,
    animationDurationUpdate: animate ? 320 : 0,
    stateAnimation: { duration: animate && rows.value.length <= 120 ? 170 : 0 },
    tooltip: {
      ...props.option.tooltip,
      confine: true,
      transitionDuration: animate ? 0.12 : 0,
      hideDelay: 0,
      className: 'stats-tip',
      // Keep the timestamp with its value so moving the pointer never obscures the axis labels.
      formatter: (params: TipRow[]) => {
        const readings = params.filter((row) => row.seriesId !== 'trailing-mean');
        const value = typeof formatValue === 'function' ? formatValue(readings) : '';
        const first = readings[0];
        if (!first?.axisValueLabel) return value;
        if (keyboardIndex.value < 0) hovered.value = first.dataIndex;
        const z = analysis.value?.zScore(first.dataIndex);
        const average = overlay && averages.value[first.dataIndex];
        let tip = `<div class="stats-tip-date">${escape(first.axisValueLabel)}</div>${value}`;
        if (average)
          tip += `<div>${escape(t('chartStatistics.averageLine'))} · ${escape(formatStatistic(average, props.unit))}</div>`;
        if (z)
          tip += `<div class="stats-z">${escape(t('chartStatistics.zScore'))} · ${z.isGtZero() ? '+' : ''}${escape(formatStatistic(z))}</div>`;
        return tip;
      },
    },
    xAxis: merge(props.option.xAxis)({
      axisLabel: { margin: 14 },
      axisPointer: {
        snap: true,
        animation: animate,
        animationDurationUpdate: 130,
        lineStyle: { color: props.color, width: 1.5, type: 'dashed' },
        label: { show: false },
      },
    }),
  };
});

/** Use x alone so even a missing value has a date and an unavailable tooltip. */
function inspect(next: number) {
  const current = chart.value;
  const time = rows.value[next]?.[0];
  if (!current || time == null) return;
  keyboardIndex.value = next;
  current.dispatchAction({
    type: 'updateAxisPointer',
    axesInfo: [{ axisDim: 'x', axisIndex: 0, value: time }],
    x: current.convertToPixel({ xAxisIndex: 0 }, time),
    y: current.getHeight() / 2,
  });
}

/** Clear the current inspection when the chart loses focus or changes its data. */
function reset() {
  if (active.value < 0) return;
  hovered.value = -1;
  keyboardIndex.value = -1;
  chart.value?.dispatchAction({ type: 'updateAxisPointer', currTrigger: 'leave' });
}

/** Let ECharts handle hover and clicks without clearing a pointer already on the same reading. */
function releaseKeyboard() {
  if (keyboardIndex.value >= 0) reset();
}

/** Keep taps and keyboard selections visible. Mouse exit dismisses both the tooltip and linked guide. */
function leave(event: PointerEvent) {
  if (event.pointerType !== 'touch' && keyboardIndex.value < 0) reset();
}

/** Step from the inspected reading and leave histogram navigation to its own buttons. */
function navigate(event: KeyboardEvent) {
  if (showDistribution.value) {
    if (event.key === 'Escape') closeDistribution();
    return;
  }
  if (!canInspect.value) return;
  const last = rows.value.length - 1;
  const steps: Record<string, number> = {
    ArrowLeft: active.value < 0 ? last : Math.max(0, active.value - 1),
    ArrowRight: Math.min(last, active.value + 1),
    Home: 0,
    End: last,
  };
  if (event.key === 'Escape') return reset();
  if (!Object.hasOwn(steps, event.key)) return;
  event.preventDefault();
  inspect(steps[event.key]);
}

// Keep the measured canvas after its first appearance. Scrolling back must not restart it.
useIntersectionObserver(plot, ([entry]) => {
  inView.value = entry.isIntersecting;
  if (entry.isIntersecting) mountedPlot.value = true;
  else reset();
});
watch(active, (i) => {
  link?.select(owner, props.stepMs ?? 0, props.points?.[i]?.timestamp);
});
// Let another chart take over the linked cursor.
if (link) {
  watch(
    () => link.cursor.value?.owner,
    (source) => {
      if (source && source !== owner) reset();
    }
  );
}
onScopeDispose(() => link?.select(owner, 0));
watch([rows, motion, visibility], reset);
watch(motion, () => {
  size.value = { width: 0, height: 0 };
});
watch(
  () => props.points,
  () => {
    showDistribution.value = false;
    origins.value = null;
    guide.value = null;
  }
);
</script>

<style lang="scss" scoped>
.stats-readout {
  container-type: inline-size;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 10px;
  min-height: 36px;
  margin-bottom: 6px;
  font-variant-numeric: tabular-nums;

  :deep(.stats-unavailable) {
    flex: 1;
    min-width: 0;
    font-size: var(--s-font-size-medium);
    font-weight: 500;
    color: var(--s-color-base-content-secondary);
    overflow-wrap: anywhere;
  }

  :deep(.chart-price) {
    margin-bottom: 0;
  }
}

.stats-plot {
  position: relative;
  min-width: 0;

  &:focus-visible {
    outline: 2px solid var(--ink);
    outline-offset: 2px;
  }

  :deep(.stats-tip) {
    font-variant-numeric: tabular-nums;
    font-weight: 600 !important;
    color: var(--s-color-base-content-primary) !important;

    .stats-tip-date {
      margin-bottom: 3px;
      font-weight: 400;
      color: var(--s-color-base-content-secondary);
    }
    .stats-z {
      margin-top: 3px;
      color: color-mix(in srgb, var(--ink) 60%, var(--s-color-base-content-primary));
    }
  }

  :deep(.echarts) {
    position: absolute;
    inset: 0;
    @media (prefers-reduced-motion: no-preference) {
      transition: opacity 0.32s ease 0.22s;
    }
  }
  &.show-distribution :deep(.echarts) {
    opacity: 0;
    pointer-events: none;
    transition-delay: 0s;
  }
}

.stats-actions {
  display: flex;
  gap: 4px;
  align-items: center;
  margin-inline-start: auto;
  max-width: 100%;
  button:disabled {
    pointer-events: none;
    opacity: 0.35;
  }
}

.stats-toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border-radius: 10px;
  padding: 0 8px;
  min-height: 32px;
  border: none;
  color: var(--s-color-base-content-secondary);
  background: transparent;
  font: inherit;
  font-weight: 600;
  font-size: 12px;
  cursor: pointer;
  overflow-wrap: anywhere;

  &:hover,
  &[aria-pressed='true'] {
    color: color-mix(in srgb, var(--ink) 56%, var(--s-color-base-content-primary));
    background: color-mix(in srgb, var(--ink) 10%, transparent);
  }
  &:focus-visible {
    outline: 2px solid currentColor;
  }
  @media (prefers-reduced-motion: no-preference) {
    transition:
      background-color 0.2s,
      color 0.2s;
  }
}

.stats-average {
  --ink: #069992;
  gap: 2px;
}

.mini-histogram {
  display: flex;
  align-items: flex-end;
  width: 26px;
  height: 16px;
  flex-shrink: 0;
  i {
    flex: 1;
    max-width: 5px;
    border-radius: 2px;
    margin: 0 auto;
    background: var(--ink);
    box-shadow: inset -0.55px 0 var(--s-color-utility-body);
    transform-origin: bottom;
    &.selected {
      background: var(--s-color-base-content-primary);
      transform: scaleY(1.25);
    }
    @media (prefers-reduced-motion: no-preference) {
      animation: histogram 0.52s ease-out backwards;
      transition: transform 0.14s;
    }
  }
}

@keyframes histogram {
  from {
    transform: scaleY(0);
  }
}

@container (max-width: 404px) {
  .toggle-label {
    display: none;
  }
  .stats-toggle {
    padding: 0 4px;
  }
}

.summary-space {
  height: 79px;
}

.stats-note {
  margin: 8px 0 0;
  font-size: 11px;
  line-height: 1.4;
  color: var(--s-color-base-content-secondary);
}
</style>
