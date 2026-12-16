<template>
  <dl class="stats-summary" :style="{ '--ink': color }" @pointerleave="preview = null" @keydown.esc="clear">
    <div
      v-for="guide in guides"
      :key="guide.metric"
      :class="{ selected: current === guide.metric }"
      @pointerenter="preview = $event.pointerType === 'mouse' ? guide.metric : null"
    >
      <dt>
        <button
          type="button"
          :aria-pressed="pinned === guide.metric"
          :title="guide.exact"
          :aria-label="guide.label + ' · ' + guide.amount + ' · ' + guide.caption"
          @click="toggle(guide.metric)"
        >
          {{ guide.label }}
        </button>
      </dt>
      <dd :title="guide.exact">
        <bdi dir="ltr">{{ guide.amount }}</bdi>
        <svg :viewBox="'0 0 ' + 4 * points.length + ' 8'" preserveAspectRatio="none" height="8" aria-hidden="true">
          <path :d="guide.quiet" stroke="currentColor" opacity=".2" />
          <path :d="guide.bright" stroke="var(--ink)" />
        </svg>
      </dd>
    </div>
  </dl>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';

import { metricGuide, type Metric, type MetricGuide, type Reading } from '@/components/shared/Chart/chartInspection';
import type { SeriesStatistics } from '@/components/shared/Chart/seriesStatistics';
import { formatDistinct, formatStatistic, type ChartUnit } from '@/components/shared/Chart/statisticFormat';
import { useTranslation } from '@/composables/useTranslation';

/**
 * Each strip has one slot per original reading. Bright ticks match the selected
 * comparison, quiet ticks do not, and a null reading leaves an empty slot.
 */
const props = defineProps<{
  analysis: SeriesStatistics;
  points: readonly Reading[];
  unit?: ChartUnit;
  color: string;
}>();
const emit = defineEmits<{ inspect: [guide: MetricGuide | null] }>();
const { t } = useTranslation();
const metrics: Metric[] = ['median', 'p90', 'deviation'];
const pinned = ref<Metric | null>(null);
const preview = ref<Metric | null>(null);
const current = computed(() => preview.value ?? pinned.value);

const guides = computed(() => {
  const quantiles = formatDistinct(props.analysis.median, props.analysis.p90, props.unit);
  return metrics.map((metric, index) => {
    const guide = metricGuide(metric, props.analysis, props.points);
    const counts = { hits: guide.matches.size, total: props.analysis.count };
    const exact = formatStatistic(props.analysis[metric], props.unit, true);
    const compact = formatStatistic(guide.upper, props.unit);
    const close =
      guide.lower && guide.lower.value.lt(guide.upper.value) && formatStatistic(guide.lower, props.unit) === compact;
    const caption = guide.lower
      ? t('chartStatistics.outside', {
          ...counts,
          lower: formatStatistic(guide.lower, props.unit, !!close),
          upper: close ? formatStatistic(guide.upper, props.unit, true) : compact,
        })
      : t('chartStatistics.above', { ...counts, value: exact.length <= 12 ? exact : compact });
    let bright = '';
    let quiet = '';
    props.points.forEach(({ value }, i) => {
      if (value === null) return;
      const tick = 'M' + (i * 4 + 2) + ' 8V';
      if (guide.matches.has(i)) bright += tick + '0';
      else quiet += tick + '4';
    });
    return {
      ...guide,
      caption,
      bright,
      quiet,
      label: t('chartStatistics.' + metric),
      amount: quantiles[index] ?? formatStatistic(props.analysis[metric], props.unit),
      exact,
    };
  });
});

/** Press once to pin a comparison and again to dismiss it on any input device. */
function toggle(metric: Metric) {
  preview.value = null;
  pinned.value = pinned.value === metric ? null : metric;
}

/** A new series never inherits the previous selection. */
function clear() {
  pinned.value = null;
  preview.value = null;
}

watch(() => props.points, clear);
watch(
  () => current.value && guides.value.find((g) => g.metric === current.value),
  (guide) => emit('inspect', guide ?? null)
);
</script>

<style lang="scss" scoped>
.stats-summary {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  margin: 12px 0 -5px;
  padding-top: 6px;
  border-top: 1px solid var(--s-color-base-border-secondary);
  gap: 6px;
  font-size: 12px;
  line-height: 1.35;
  overflow-wrap: anywhere;
  color: var(--s-color-base-content-secondary);

  div {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    min-width: 0;
    padding: 6px;
    position: relative;
    border-radius: 9px;
    &.selected {
      background: color-mix(in srgb, var(--ink) 10%, transparent);
      color: color-mix(in srgb, var(--ink) 42%, var(--s-color-base-content-primary));
    }
  }
  button {
    border: none;
    padding: 0;
    color: inherit;
    font: inherit;
    text-align: start;
    background: transparent;
    cursor: pointer;
    &::after {
      content: '';
      position: absolute;
      inset: 0;
      border-radius: 9px;
    }
    &:focus-visible {
      outline: none;
    }
    &:focus-visible::after {
      outline: 2px solid var(--ink);
    }
  }
  dd {
    margin: 3px 0 0;
    color: var(--s-color-base-content-primary);
    font-weight: 600;
    font-size: 14px;
    font-variant-numeric: tabular-nums;
  }
  svg {
    display: block;
    width: 100%;
    margin-top: 6px;
    stroke-width: 2.7;
    transform-origin: bottom;
  }
  @media (max-width: 480px) {
    grid-template-columns: 0.9fr 1.1fr 1fr;
    margin-inline: -4px;
    gap: 2px;
    font-size: 11px;
    div {
      padding: 5px 4px;
    }
    dd {
      font-size: 13px;
    }
  }
  @media (prefers-reduced-motion: no-preference) {
    div {
      transition: background-color 0.15s;
    }
    svg {
      animation: scan 0.65s ease-out backwards;
    }
  }
}

@keyframes scan {
  from {
    clip-path: inset(0 100% 0 0);
  }
  to {
    clip-path: inset(0);
  }
}
</style>
