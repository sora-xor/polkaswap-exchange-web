<template>
  <div class="stats-guides" aria-hidden="true">
    <div v-if="reference" :key="reference.metric" class="reference" :class="{ quiet: inspecting || cursor }">
      <div class="rule" :class="{ band: guide?.lower }" :style="reference.rule"></div>
      <svg width="100%" height="100%">
        <path :d="reference.marks" :stroke-width="reference.size + 3" stroke="var(--s-color-utility-body)" />
        <path :d="reference.marks" :stroke-width="reference.size" stroke="var(--ink)" />
      </svg>
      <span class="tag" :style="reference.caption">{{ guide?.caption }}</span>
    </div>
    <div v-if="cursor" class="linked-reading" :style="cursor.line">
      <div class="tracker" :style="cursor.dot">
        <span class="tag" :class="{ flip: cursor.flip, below: cursor.below }" dir="ltr">{{ cursor.value }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, inject } from 'vue';

import { chartLinkKey, linkedReading, type MetricGuide, type Reading } from '@/components/shared/Chart/chartInspection';
import { formatStatistic, type ChartUnit } from '@/components/shared/Chart/statisticFormat';
import type { FPNumber } from '@/lib/substrate/math';

/** A separate layer lets a neighboring chart move our cursor without changing or redrawing the dataset. */
const props = defineProps<{
  owner: symbol;
  step: number;
  points: readonly Reading[];
  unit?: ChartUnit;
  guide: MetricGuide | null;
  inspecting: boolean;
  grid?: { left?: number; right?: number; top?: number; bottom?: number };
  size: { width: number; height: number };
  project: (time: number, amount: number) => [number, number] | null;
}>();
const link = inject(chartLinkKey, null);
const bounds = computed(() => ({
  top: props.grid?.top ?? 0,
  bottom: props.size.height - (props.grid?.bottom ?? 0),
  left: props.grid?.left ?? 0,
  right: props.size.width - (props.grid?.right ?? 0),
}));

const cursor = computed(() => {
  const point = linkedReading(props.points, props.step, props.owner, link?.cursor.value);
  if (!point?.value || props.inspecting) return null;
  const pixel = props.project(point.timestamp, point.value.toNumber(point.value.precision));
  if (!pixel) return null;
  const [x, y] = pixel;
  const { top, bottom } = bounds.value;
  return {
    line: { transform: `translateX(${x}px)`, top: top + 'px', height: bottom - top + 'px' },
    dot: { transform: `translateY(${y - top}px)` },
    value: formatStatistic(point.value, props.unit),
    flip: x > props.size.width / 2,
    below: y - top < 40,
  };
});

const reference = computed(() => {
  const guide = props.guide;
  if (!guide) return null;
  const { top, bottom, left, right } = bounds.value;
  const y = (amount: FPNumber) => props.project(props.points[0].timestamp, amount.toNumber(amount.precision))?.[1];
  const upper = y(guide.upper);
  const lower = guide.lower ? y(guide.lower) : upper;
  if (upper == null || lower == null) return null;
  const start = Math.max(top, upper);
  const end = Math.min(bottom, lower);
  // Two paths, irrespective of history length. Round caps turn each short subpath into a dot.
  let marks = '';
  for (const i of guide.matches) {
    const { timestamp, value } = props.points[i];
    if (!value) continue;
    const pixel = props.project(timestamp, value.toNumber(value.precision));
    if (pixel) marks += `M${pixel[0].toFixed(1)} ${pixel[1].toFixed(1)}h.01`;
  }
  return {
    metric: guide.metric,
    marks,
    size: props.points.length > 90 ? 3 : 6,
    rule: { left: left + 'px', width: right - left + 'px', top: start + 'px', height: Math.max(0, end - start) + 'px' },
    // Keep labels below quantile crossings and inside the deviation band, away from marked points.
    caption: { left: left + 'px', top: (bottom - start < 44 ? start - 34 : start + 6) + 'px' },
  };
});
</script>

<style lang="scss" scoped>
.stats-guides,
.reference {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.rule {
  position: absolute;
  border-top: 1px dashed currentColor;
  color: color-mix(in srgb, var(--ink) 58%, var(--s-color-base-content-primary));
  &.band {
    background: color-mix(in srgb, var(--ink) 10%, transparent);
    border-bottom: 1px dashed currentColor;
  }
}
.reference {
  path {
    stroke-linecap: round;
    fill: none;
  }
  &.quiet {
    .tag {
      opacity: 0;
    }
    svg {
      opacity: 0.55;
    }
  }
}
.tag {
  position: absolute;
  padding: 5px 8px;
  border: 1px solid color-mix(in srgb, var(--ink) 30%, transparent);
  background: var(--s-color-utility-body);
  color: var(--s-color-base-content-primary);
  box-shadow: 0 3px 10px color-mix(in srgb, var(--ink) 14%, transparent);
  border-radius: 8px;
  font-size: 11px;
  line-height: 1.25;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  max-width: calc(100% - 55px);
  overflow-wrap: anywhere;
}
.linked-reading {
  position: absolute;
  left: 0;
  border-left: 1.5px dashed var(--ink);
  .tracker::after {
    content: '';
    display: block;
    position: absolute;
    top: -6px;
    left: -7px;
    width: 12px;
    height: 12px;
    box-sizing: border-box;
    border: 2px solid white;
    border-radius: 50%;
    background: var(--ink);
    box-shadow:
      0 0 0 5px color-mix(in srgb, var(--ink) 18%, transparent),
      0 0 14px var(--ink);
  }
  .tag {
    width: max-content;
    max-width: 118px;
    left: 9px;
    bottom: 7px;
    &.flip {
      right: 10px;
      left: auto;
    }
    &.below {
      top: 7px;
      bottom: auto;
    }
  }
}
@media (prefers-reduced-motion: no-preference) {
  .linked-reading,
  .tracker {
    transition: transform 105ms ease-out;
  }
  .reference svg {
    animation: reveal 0.38s ease-out backwards;
  }
  .rule {
    animation: spread 0.24s ease-out backwards;
  }
  .tag {
    transition: opacity 0.15s;
  }
}
@keyframes spread {
  from {
    opacity: 0;
    transform: scaleY(0.1);
  }
}
@keyframes reveal {
  from {
    clip-path: inset(0 100% 0 0);
  }
  to {
    clip-path: inset(0);
  }
}
</style>
