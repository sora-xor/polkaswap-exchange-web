<template>
  <div class="shift-plot" dir="ltr" :style="{ '--x': slotCenter(slot, series.slots) + '%' }">
    <div class="timeline" @pointermove="emit('inspect', $event)" @pointerdown="emit('inspect', $event)">
      <div class="field">
        <div
          v-if="activeRun"
          :key="activeRun.start"
          class="run-span"
          :class="activeRun.phase"
          :style="{
            left: (100 * slots[activeRun.start]) / series.slots + '%',
            width: (100 * (activeRun.end - activeRun.start + 1)) / series.slots + '%',
          }"
        ></div>
        <span
          v-for="tick in chart.recent.ticks"
          :key="tick.top"
          class="tick"
          :style="{ top: tick.top + '%' }"
          :title="tick.text"
          >{{ tick.text }}</span
        >
        <svg class="drawing" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient :id="uid + 'fade'" x1="0" x2="0" y1="0" y2="1">
              <stop stop-color="var(--current)" stop-opacity=".22" />
              <stop offset="1" stop-color="var(--current)" stop-opacity=".015" />
            </linearGradient>
            <clipPath v-for="phase in phases" :id="uid + phase" :key="phase">
              <path :d="chart.bands[phase]" />
            </clipPath>
          </defs>
          <path :d="chart.recent.wash" :fill="'url(#' + uid + 'fade)'" />
          <g v-for="phase in phases" :key="phase" :class="phase">
            <path class="ribbon" :d="chart.ribbon" fill-rule="evenodd" :clip-path="'url(#' + uid + phase + ')'" />
          </g>
          <path class="prior trace" :d="chart.prior.line" />
          <path class="prior dots" :d="chart.prior.marks" />
          <path class="recent glow" :d="chart.recent.line" />
          <path class="recent trace" :d="chart.recent.line" />
          <path class="recent dots" :d="chart.recent.marks" />
          <g v-for="(path, phase) in chart.starts" :key="phase + path" :class="phase" class="start">
            <path class="halo" :d="path" />
            <path class="rim" :d="path" />
            <path class="dot" :d="path" />
          </g>
        </svg>
        <i
          v-for="line in visible"
          :key="line"
          class="pin"
          :class="line"
          :style="{ top: chart[line].tops[index] + '%' }"
        ></i>
      </div>
      <svg class="strip" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
        <path v-for="(path, phase) in chart.bands" :key="phase" :class="phase" :d="path" />
      </svg>
      <div class="changes">
        <div class="delta">
          <span>Δ {{ t('chartStatistics.change') }}</span>
          <bdi data-stat="change" :title="metricText(points[index]?.change, series.unit, true)">{{
            metricText(points[index]?.change, series.unit)
          }}</bdi>
        </div>
        <div v-for="line in visible" :key="line" class="block" :class="line" :style="windowStyle(line)" />
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
          <path class="positive" :d="chart.recent.positive" />
          <path class="negative" :d="chart.recent.negative" />
          <path class="zeros" :d="chart.recent.zeros" />
        </svg>
        <i
          v-if="chart.recent.changes[index] != null"
          class="pin small"
          :style="{ top: chart.recent.changes[index] + '%' }"
        ></i>
      </div>
      <div class="guide"></div>
      <history-axis :matched="series" />
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, useId } from 'vue';

import HistoryAxis from '@/components/shared/Chart/HistoryAxis.vue';
import { slotCenter } from '@/components/shared/Chart/historyPaths';
import { metricText } from '@/components/shared/Chart/metricPaths';
import type { ClosedSeries } from '@/components/shared/Chart/relationshipSources';
import { shiftPaths } from '@/components/shared/Chart/shiftPaths';
import type { ShiftPoint, ShiftRun } from '@/components/shared/Chart/volatilityShifts';
import { useTranslation } from '@/composables/useTranslation';

/** Overlay recent and preceding σ with the two blocks of source changes that produced them. */
const props = defineProps<{
  series: ClosedSeries;
  log: boolean;
  points: ShiftPoint[];
  runs: ShiftRun[];
  size: number;
  index: number;
  slot: number;
  slots: number[];
}>();
const emit = defineEmits<{ inspect: [event: PointerEvent] }>();
const { t } = useTranslation();
const uid = useId();
const phases = ['high', 'low'] as const;
const lines = ['recent', 'prior'] as const;
const activeRun = computed(() => props.runs.find((run) => run.start <= props.index && props.index <= run.end));
const chart = computed(() =>
  shiftPaths(props.slots, props.series.slots, props.size, props.points, props.series.unit, props.log)
);
const visible = computed(() => lines.filter((line) => chart.value[line].tops[props.index] != null));

/** A change belongs to its ending slot. Each highlighted block covers exactly n changes. */
function windowStyle(line: (typeof lines)[number]) {
  const left = props.slot + 1 - props.size * (line === 'recent' ? 1 : 2);
  return { left: (100 * left) / props.series.slots + '%', width: (100 * props.size) / props.series.slots + '%' };
}
</script>
<style scoped lang="scss">
.shift-plot {
  --gutter: 111px;
  font-size: 11px;
  margin-top: 26px;
}
.high {
  color: var(--hot);
}
.low {
  color: var(--cool);
}
.steady {
  color: color-mix(in srgb, var(--muted) 33%, transparent);
}
.recent {
  color: var(--current);
}
.prior {
  color: var(--previous);
}
.timeline {
  position: relative;
  margin-left: var(--gutter);
  cursor: crosshair;
  touch-action: pan-y;
  background: linear-gradient(to right, var(--rule) 1px, transparent 1px) 0 0 /12.5% calc(100% - 24px) repeat-x;
  > * {
    pointer-events: none;
  }
}
.field {
  position: relative;
  height: 180px;
  background: linear-gradient(to bottom, var(--rule) 1px, transparent 1px) 0 0/100% 25%;
  border-bottom: 1px solid var(--rule);
}
.run-span {
  position: absolute;
  top: -13px;
  bottom: 0;
  border-top: 2px solid currentColor;
  background: linear-gradient(color-mix(in srgb, currentColor 14%, transparent), transparent 70%);
  &::before {
    content: '';
    position: absolute;
    inset: 0 0 auto;
    height: 5px;
    border-inline: 1px solid;
  }
}
.tick,
.delta {
  position: absolute;
  right: calc(100% + 10px);
  width: calc(var(--gutter) - 10px);
  transform: translateY(-50%);
  text-align: right;
  overflow-wrap: anywhere;
}
.tick {
  pointer-events: auto;
  cursor: default;
}
.delta {
  top: 50%;
  bdi {
    display: block;
    margin-top: 5px;
    color: var(--ink);
    font-weight: 600;
    font-size: 12px;
  }
}
svg {
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
}
path {
  vector-effect: non-scaling-stroke;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.ribbon {
  fill: currentColor;
  opacity: 0.23;
}
.trace,
.dots,
.glow,
.start path {
  fill: none;
  stroke: currentColor;
}
.trace {
  stroke-width: 3;
  &.prior {
    stroke-dasharray: 6 5;
    stroke-width: 2.25;
  }
}
.glow {
  stroke-width: 10;
  opacity: 0.11;
}
.dots {
  stroke-width: 5;
}
.start {
  .halo {
    stroke-width: 23;
    opacity: 0.2;
  }
  .rim {
    stroke-width: 13;
    stroke: var(--s-color-utility-body);
  }
  .dot {
    stroke-width: 9;
  }
}
.strip {
  height: 6px;
  margin: 14px 0 8px;
  fill: currentColor;
  path {
    fill: currentColor;
  }
}
.changes {
  position: relative;
  height: 74px;
  &::before {
    content: '';
    position: absolute;
    inset: 50% 0 auto;
    border-top: 1px solid color-mix(in srgb, var(--muted) 25%, transparent);
  }
  svg {
    position: relative;
  }
}
.block {
  position: absolute;
  inset-block: 0;
  background: color-mix(in srgb, currentColor 10%, transparent);
  border-bottom: 2px solid currentColor;
  &.prior {
    border-bottom-style: dashed;
  }
}
.positive {
  fill: var(--cool);
}
.negative {
  fill: var(--hot);
}
.zeros {
  stroke: var(--muted);
  stroke-width: 2;
}
.pin,
.guide {
  position: absolute;
  left: var(--x);
}
.guide {
  inset-block: -8px 21px;
  border-left: 1px dashed color-mix(in srgb, var(--ink) 50%, transparent);
}
.pin {
  z-index: 1;
  width: 12px;
  height: 12px;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  box-shadow:
    0 0 0 4px color-mix(in srgb, currentColor 24%, transparent),
    0 0 10px currentColor;
  background: currentColor;
  border: 2px solid white;
  &.small {
    width: 9px;
    height: 9px;
    color: var(--ink);
  }
}
@media (prefers-reduced-motion: no-preference) {
  .run-span {
    transform-origin: left;
    animation: span-run 0.24s ease-out;
  }
  .drawing,
  .strip {
    animation: reveal 0.78s cubic-bezier(0.2, 0.72, 0.25, 1) backwards;
  }
  .strip {
    animation-delay: 0.1s;
  }
  .halo {
    animation: pulse 0.88s ease-out 0.28s;
  }
  .changes svg {
    animation: rise 0.54s ease-out;
  }
}
@keyframes span-run {
  from {
    transform: scaleX(0);
    opacity: 0;
  }
}
@keyframes reveal {
  from {
    clip-path: inset(-18px 100% -18px -18px);
  }
  to {
    clip-path: inset(-18px);
  }
}
@keyframes rise {
  from {
    transform: scaleY(0);
  }
}
@keyframes pulse {
  from {
    stroke-width: 4;
    opacity: 0.8;
  }
  60% {
    stroke-width: 36;
    opacity: 0.08;
  }
}
@container (max-width: 600px) {
  .shift-plot {
    --gutter: 76px;
    font-size: 10px;
  }
  .field {
    height: 156px;
  }
  .changes {
    height: 62px;
  }
  .delta bdi {
    font-size: 11px;
  }
}
</style>
