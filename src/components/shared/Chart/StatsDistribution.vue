<template>
  <div class="distribution" :aria-label="t('chartStatistics.distribution')" role="group">
    <dl class="summary">
      <div>
        <dt>{{ t('chartStatistics.mean') }}</dt>
        <dd :title="formatStatistic(analysis.mean, unit, true)">
          <bdi dir="ltr">{{ formatStatistic(analysis.mean, unit) }}</bdi>
        </dd>
      </div>
      <div>
        <dt>{{ t('chartStatistics.variation') }}</dt>
        <dd dir="ltr">{{ analysis.variation ? formatStatistic(analysis.variation) + '%' : '—' }}</dd>
      </div>
      <div>
        <dt>{{ t('chartStatistics.observations') }}</dt>
        <dd>{{ analysis.count }}</dd>
      </div>
    </dl>

    <div class="bins" dir="ltr" @pointerleave="active = null" @focusout="active = null">
      <button
        v-for="(bin, i) in analysis.bins"
        :key="i"
        type="button"
        class="bin"
        :class="{ muted: active != null && i !== active, highlighted: active === i }"
        :aria-label="details[i].full"
        :tabindex="i === (active ?? 0) ? 0 : -1"
        :style="{ '--x': (i + 0.5) / analysis.bins.length }"
        @pointerenter="active = i"
        @click="active = i"
        @focus="active = i"
        @keydown.left.prevent="focusBin($event, i - 1)"
        @keydown.right.prevent="focusBin($event, i + 1)"
        @keydown.home.prevent="focusBin($event, 0)"
        @keydown.end.prevent="focusBin($event, analysis.bins.length - 1)"
      >
        <span v-if="bin.indices.length" class="count" :style="{ bottom: bin.indices.length * step + 'px' }">{{
          bin.indices.length
        }}</span>
        <i
          v-if="dense && bin.indices.length"
          class="solid"
          :style="{ height: Math.max(1, bin.indices.length * step) + 'px', animationDelay: i * 20 + 'ms' }"
          ><span v-if="guide" class="faded" :style="{ height: unmatched[i] + '%' }"></span
        ></i>
        <template v-else>
          <i
            v-for="(index, row) in bin.indices"
            :key="index"
            class="mark"
            :class="{ faint: guide && !guide.matches.has(index) }"
            :style="markStyle(index, row)"
          ></i>
        </template>
      </button>
    </div>
    <div class="range" dir="ltr">
      <strong v-if="active !== null" :title="details[active].full">{{ details[active].text }}</strong>
      <strong v-else-if="guide" dir="auto">{{ guide.caption }}</strong>
      <template v-else>
        <span>{{ formatStatistic(analysis.min, unit) }}</span>
        <span v-if="analysis.bins.length > 1">{{ formatStatistic(analysis.max, unit) }}</span>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';

import type { MetricGuide } from '@/components/shared/Chart/chartInspection';
import type { SeriesStatistics } from '@/components/shared/Chart/seriesStatistics';
import { formatStatistic, type ChartUnit } from '@/components/shared/Chart/statisticFormat';
import { useTranslation } from '@/composables/useTranslation';

/**
 * Each column is an equal-width interval of observed values, including its lower edge.
 * Animate individual readings until the spaces between marks would obscure the count.
 * Origins are in CSS pixels relative to the underlying ECharts canvas.
 */
const props = defineProps<{
  analysis: SeriesStatistics;
  unit?: ChartUnit;
  tallest: number;
  dense: boolean;
  guide: MetricGuide | null;
  origins: ([number, number] | null)[];
}>();
const { t } = useTranslation();
const active = ref<number | null>(null);
const step = computed(() => Math.min(24, 128 / props.tallest));
const unmatched = computed(() =>
  props.analysis.bins.map(({ indices }) =>
    indices.length ? (100 * indices.filter((i) => !props.guide?.matches.has(i)).length) / indices.length : 0
  )
);
const details = computed(() =>
  props.analysis.bins.map(({ lower, upper, indices }, i) => {
    const share = ` · ${indices.length}/${props.analysis.count} · ${+((100 * indices.length) / props.analysis.count).toFixed(1)}%`;
    const interval = (start: string, end: string) =>
      props.analysis.bins.length === 1 ? start : `[${start}, ${end}${i === props.analysis.bins.length - 1 ? ']' : ')'}`;
    const full = interval(formatStatistic(lower, props.unit, true), formatStatistic(upper, props.unit, true)) + share;
    const start = formatStatistic(lower, props.unit);
    const end = formatStatistic(upper, props.unit);
    return { full, text: full.length <= 42 || start === end ? full : '≈ ' + interval(start, end) + share };
  })
);

/** Use one tab stop for the histogram, even with twenty annual bins. */
function focusBin(event: KeyboardEvent, index: number) {
  const target = event.currentTarget as HTMLButtonElement;
  const next = target.parentElement?.children[index];
  if (next instanceof HTMLButtonElement) next.focus({ preventScroll: true });
}

/** Keep all motion in the transform layer and stagger points in chronological order. */
function markStyle(index: number, row: number) {
  const origin = props.origins[index];
  const height = step.value - Math.min(3, step.value * 0.18);
  return {
    bottom: row * step.value + 'px',
    height: height + 'px',
    '--dx': origin ? `calc(${origin[0]}px - var(--x) * 100cqw)` : '0px',
    '--dy': origin ? `calc(${origin[1] + row * step.value + height / 2}px + var(--axis) - 100cqh)` : '0px',
    '--delay': (index / props.analysis.binByIndex.length) * 320 + 'ms',
    '--tint': 58 + (42 * (row + 1)) / props.tallest + '%',
  };
}
</script>

<style lang="scss" scoped>
.distribution {
  --axis: 38px;
  container-type: size;
  position: absolute;
  inset: 0;
  color: var(--s-color-base-content-secondary);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.summary {
  display: flex;
  justify-content: space-between;
  gap: 6px;
  margin: 6px 0;
  overflow-wrap: anywhere;
  line-height: 1.2;

  dd {
    margin: 5px 0 0;
    font-weight: 600;
    color: var(--s-color-base-content-primary);
    font-size: 14px;
  }
}

.bins {
  position: absolute;
  inset: auto 0 var(--axis);
  height: 150px;
  display: flex;
  border-bottom: 1px solid var(--s-color-base-border-secondary);
  background: repeating-linear-gradient(
    to top,
    transparent 0 36px,
    color-mix(in srgb, var(--s-color-base-content-secondary) 10%, transparent) 36px 37px
  );
}

.bin {
  display: flex;
  flex: 1;
  min-width: 0;
  justify-content: center;
  align-items: flex-end;
  padding: 0;
  position: relative;
  background: transparent;
  border: 0;
  border-radius: 7px;
  color: var(--s-color-base-content-primary);
  font: inherit;
  cursor: pointer;

  i {
    position: absolute;
    pointer-events: none;
    width: 80%;
    max-width: 42px;
    border-radius: 5px;
    background: linear-gradient(
      125deg,
      color-mix(in srgb, var(--ink) var(--tint, 98%), #9050ff),
      color-mix(in srgb, var(--ink) var(--tint, 58%), transparent)
    );
  }
  .solid {
    overflow: hidden;
  }
  .faded {
    position: absolute;
    inset: auto 0 0;
    background: var(--s-color-utility-body);
    opacity: 0.8;
  }
  .faint {
    opacity: 0.18;
  }

  .count {
    position: absolute;
    padding-bottom: 4px;
    font-weight: 600;
  }

  &.muted {
    opacity: 0.4;
  }
  &.highlighted {
    background: color-mix(in srgb, var(--ink) 7%, transparent);
    i {
      box-shadow: 0 2px 12px color-mix(in srgb, var(--ink) 32%, transparent);
    }
  }
  &:focus-visible {
    outline: 2px solid var(--ink);
  }
}

.range {
  position: absolute;
  inset: auto 0 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: var(--axis);
  text-align: center;
  overflow-wrap: anywhere;
  :only-child {
    margin: auto;
  }
  strong {
    color: var(--s-color-base-content-primary);
  }
}

@container (max-width: 365px) {
  .summary,
  .range,
  .count {
    font-size: 11px;
  }
  .summary dd {
    font-size: 12px;
  }
}

@media (prefers-reduced-motion: no-preference) {
  .bin {
    transition:
      opacity 0.15s,
      background-color 0.15s;
  }
  .mark {
    animation: stack 0.72s cubic-bezier(0.35, 0, 0.1, 1) var(--delay) backwards;
  }
  .solid {
    transform-origin: center bottom;
    animation: rise 0.68s ease-out backwards;
  }
  .count {
    animation: appear 0.25s ease 0.82s backwards;
  }
  .summary,
  .range {
    animation: appear 0.3s ease 0.15s backwards;
  }

  .regroup-leave-active {
    pointer-events: none;
    transition: opacity 0.25s ease 0.35s;
    .mark {
      animation: scatter 0.52s ease-in-out both;
    }
    .count,
    .summary,
    .range {
      opacity: 0;
      animation: none;
    }
  }
  .regroup-leave-to {
    opacity: 0;
  }
}

@keyframes stack {
  0% {
    transform: translate(var(--dx), var(--dy)) scale(0.28, 0.4);
    border-radius: 50%;
  }
  72% {
    transform: translateY(-6px) scale(0.9, 1.07);
  }
}
@keyframes scatter {
  to {
    transform: translate(var(--dx), var(--dy)) scale(0.28, 0.4);
    border-radius: 50%;
  }
}
@keyframes rise {
  from {
    transform: scaleY(0);
  }
}
@keyframes appear {
  from {
    opacity: 0;
    transform: translateY(4px);
  }
}
</style>
