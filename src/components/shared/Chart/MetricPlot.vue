<template>
  <div class="plot-shell" :style="{ '--series': color, '--cursor': slotCenter(slot, series.slots) + '%' }">
    <div class="timeline" @pointerdown="emit('inspect', $event)" @pointermove="emit('inspect', $event)">
      <div class="field" :class="{ tall: envelope, dense: series.slots > 48 }">
        <div v-for="tick in ticks" :key="tick.top" class="tick" :style="{ top: tick.top + '%' }">
          <span :title="tick.text" @pointerdown.stop @pointermove.stop>{{ tick.text }}</span>
        </div>
        <div v-if="!hasWindow && curve" class="empty">{{ t('chartStatistics.insufficient') }}</div>
        <svg class="drawing" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient :id="uid + 'ink'" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="1000" y2="0">
              <stop stop-color="#625df5" />
              <stop offset=".53" :stop-color="color" />
              <stop offset="1" stop-color="#f73287" />
            </linearGradient>
            <linearGradient :id="uid + 'wash'" x1="0" y1="0" x2="0" y2="1">
              <stop :stop-color="color" stop-opacity=".37" />
              <stop offset=".7" :stop-color="color" stop-opacity=".10" />
              <stop offset="1" :stop-color="color" stop-opacity=".015" />
            </linearGradient>
          </defs>
          <template v-if="curve">
            <path :d="curve.wash" :fill="'url(#' + uid + 'wash)'" />
            <path class="trace aura" :d="curve.line" :stroke="'url(#' + uid + 'ink)'" />
            <path class="trace" :d="curve.line" :stroke="'url(#' + uid + 'ink)'" />
            <path class="dots" :d="curve.marks" :stroke="'url(#' + uid + 'ink)'" />
          </template>
          <template v-if="envelope">
            <path class="outer" :d="envelope.outer" fill-rule="evenodd" />
            <path class="inner" :d="envelope.inner" fill-rule="evenodd" />
            <path class="limits" :d="envelope.edges" />
            <path class="bounds" :d="envelope.ends" />
            <path class="median" :d="envelope.median" />
            <path class="trace" :d="envelope.line" :stroke="color" />
            <path class="dots" :d="envelope.marks" :stroke="color" />
            <path class="stems" :d="envelope.stems" />
            <g
              v-for="(path, side) in { high: envelope.above, low: envelope.below }"
              :key="side"
              class="flags"
              :class="side"
            >
              <path :d="path" class="glow" />
              <path :d="path" class="ring" />
              <path :d="path" class="core" />
            </g>
          </template>
        </svg>
        <i
          v-if="activeTop != null"
          :key="slot"
          class="pin"
          :class="fences?.[index]?.side"
          :style="{ top: activeTop + '%' }"
        ></i>
      </div>
      <div v-if="curve" class="changes">
        <span>Δ {{ t('chartStatistics.change') }}</span>
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
          <path class="up" :d="curve.positive" />
          <path class="down" :d="curve.negative" />
          <path class="zeros" :d="curve.zeros" />
        </svg>
        <i v-if="curve.changes[index] != null" class="pin small" :style="{ top: curve.changes[index] + '%' }"></i>
      </div>
      <div v-if="windowStyle" class="window" :style="windowStyle"></div>
      <div class="guide"></div>
      <history-axis :matched="series" />
    </div>
    <div v-if="envelope" class="key">
      <span class="limits-key">{{ t('chartStatistics.limits') }}</span>
      <span class="median-key">{{ t('chartStatistics.median') }}</span>
      <span class="flag-key">{{ t('chartStatistics.flagged') }}</span>
      <span v-if="!hasWindow && !robust" class="notice">{{ t('chartStatistics.insufficient') }}</span>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, useId } from 'vue';

import HistoryAxis from '@/components/shared/Chart/HistoryAxis.vue';
import type { VolatilityPoint } from '@/components/shared/Chart/changeVolatility';
import { slotCenter } from '@/components/shared/Chart/historyPaths';
import { anomalyPaths, volatilityPaths } from '@/components/shared/Chart/metricPaths';
import type { FencePoint } from '@/components/shared/Chart/outlierFences';
import type { ClosedSeries } from '@/components/shared/Chart/relationshipSources';
import type { ChartUnit } from '@/components/shared/Chart/statisticFormat';
import { useTranslation } from '@/composables/useTranslation';

/** The drawing stays cached while the shared cursor inspects individual UTC buckets. */
const props = defineProps<{
  series: ClosedSeries;
  slots: number[];
  slot: number;
  index: number;
  size: number;
  color: string;
  unit?: ChartUnit;
  volatility?: VolatilityPoint[];
  fences?: (FencePoint | null)[];
  hasWindow: boolean;
  robust: boolean;
}>();
const emit = defineEmits<{ inspect: [event: PointerEvent] }>();
const { t } = useTranslation();
const uid = useId();
const curve = computed(
  () => props.volatility && volatilityPaths(props.slots, props.series.slots, props.volatility, props.unit)
);
const envelope = computed(
  () =>
    props.fences &&
    anomalyPaths(
      props.slots,
      props.series.slots,
      props.series.samples.map((s) => s.value),
      props.fences,
      props.series.unit
    )
);
const ticks = computed(() => curve.value?.ticks ?? envelope.value?.ticks);
const activeTop = computed(() => (curve.value ?? envelope.value)?.tops[props.index]);
/** Highlight only contributing changes, or the strictly earlier baseline for an anomaly test. */
const windowStyle = computed(() => {
  const end = props.slot + (props.volatility ? 1 : 0);
  if (!(props.fences?.[props.index] || props.volatility?.[props.index]?.sigma)) return;
  return {
    left: (100 * (end - props.size)) / props.series.slots + '%',
    width: (100 * props.size) / props.series.slots + '%',
  };
});
</script>

<style scoped lang="scss">
.plot-shell {
  --gutter: 120px;
  --teal: #079f99;
  --rose: #fa3c74;
  --blue: #467efb;
  font-size: 11px;
}
.timeline {
  position: relative;
  margin-left: var(--gutter);
  cursor: crosshair;
  touch-action: pan-y;
  background: linear-gradient(to right, var(--rule) 1px, transparent 1px) 0 0 / 12.5% calc(100% - 24px) repeat-x;
  > * {
    pointer-events: none;
  }
}
.field {
  position: relative;
  height: 152px;
}
.field.tall {
  height: 192px;
}
.empty {
  display: grid;
  place-items: center;
  height: 100%;
  text-align: center;
  line-height: 1.5;
}
.tick {
  position: absolute;
  left: 0;
  right: 0;
  border-top: 1px dashed var(--rule);
}
.field::before,
.changes::before {
  content: '';
  position: absolute;
  inset: 50% 0 auto;
  border-top: 1px dashed var(--rule);
}
.tick span {
  pointer-events: auto;
  cursor: default;
}
.tick span,
.changes span {
  position: absolute;
  right: calc(100% + 10px);
  transform: translateY(-50%);
  max-width: calc(var(--gutter) - 10px);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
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
.trace,
.dots,
.limits,
.bounds,
.median,
.stems,
.flags path,
.zeros {
  fill: none;
}
.trace {
  stroke-width: 2.8;
}
.aura {
  stroke-width: 9;
  opacity: 0.1;
}
.dots {
  stroke-width: 5;
}
.outer,
.inner {
  fill: var(--teal);
  fill-opacity: 0.09;
}
.inner {
  fill-opacity: 0.18;
}
.limits,
.bounds,
.median {
  stroke: var(--teal);
}
.limits {
  stroke-width: 1.15;
  opacity: 0.7;
}
.bounds {
  stroke-width: 3;
}
.median {
  stroke-width: 2;
  stroke-dasharray: 5 5;
}
.stems {
  stroke: var(--rose);
  stroke-width: 2;
  stroke-dasharray: 3 4;
}
.high {
  --flag: var(--rose);
}
.low {
  --flag: var(--blue);
}
.glow {
  stroke: var(--flag);
  stroke-width: 19;
  opacity: 0.17;
}
.ring {
  stroke: var(--s-color-utility-body);
  stroke-width: 12;
}
.core {
  stroke: var(--flag);
  stroke-width: 9;
}
.dense {
  .trace:not(.aura) {
    stroke-width: 2;
  }
  .glow {
    stroke-width: 10;
  }
  .ring {
    stroke-width: 7;
  }
  .core {
    stroke-width: 5;
  }
  .stems {
    stroke-width: 1.25;
  }
}
.changes {
  position: relative;
  height: 70px;
  margin-top: 20px;
  span {
    top: 50%;
  }
  &::before {
    border-top-style: solid;
  }
}
.up {
  fill: var(--teal);
}
.down {
  fill: var(--rose);
}
.zeros {
  stroke: var(--muted);
  stroke-width: 2;
}
.guide,
.window {
  position: absolute;
  inset-block: -8px 21px;
}
.guide {
  left: var(--cursor);
  border-left: 1px dashed var(--muted);
  opacity: 0.72;
}
.window {
  background: linear-gradient(
    to top,
    color-mix(in srgb, var(--series) 9%, transparent),
    color-mix(in srgb, var(--series) 4%, transparent)
  );
  border-inline: 1px solid color-mix(in srgb, var(--series) 29%, transparent);
  border-radius: 6px;
}
.pin {
  position: absolute;
  left: var(--cursor);
  z-index: 1;
  width: 13px;
  height: 13px;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  color: var(--flag, var(--series));
  background: currentColor;
  border: 2px solid var(--s-color-utility-body);
  box-shadow:
    0 0 0 5px color-mix(in srgb, currentColor 16%, transparent),
    0 0 12px currentColor;
  &.small {
    width: 9px;
    height: 9px;
    border-width: 1px;
    color: var(--ink);
    box-shadow: none;
  }
}
.key {
  display: flex;
  gap: 8px 20px;
  justify-content: center;
  flex-wrap: wrap;
  margin-top: 10px;
  span {
    display: inline-flex;
    gap: 6px;
    align-items: center;
  }
  span:not(.notice)::before {
    content: '';
    width: 15px;
    height: 8px;
  }
  .limits-key::before {
    background: #0db6ab29;
    border-block: 1px solid var(--teal);
  }
  .median-key::before {
    height: 0 !important;
    border-top: 2px dashed var(--teal);
  }
  .flag-key::before {
    background: linear-gradient(90deg, var(--rose) 50%, var(--blue) 50%);
    border-radius: 6px;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .pin.high::after,
  .pin.low::after {
    content: '';
    position: absolute;
    inset: -4px;
    border: 1px solid currentColor;
    border-radius: 50%;
    animation: locate 0.58s ease-out both;
  }
  .drawing {
    animation: sweep 0.88s cubic-bezier(0.22, 0.72, 0.35, 1) both;
  }
  .changes svg {
    animation: grow 0.65s ease-out 0.13s backwards;
    transform-origin: center;
  }
  .glow {
    animation: flash 0.8s ease-out 0.56s backwards;
  }
  .median {
    animation: march 0.92s ease-out;
  }
}
@keyframes locate {
  from {
    transform: scale(0.7);
  }
  to {
    transform: scale(2.6);
    opacity: 0;
  }
}
@keyframes sweep {
  from {
    clip-path: inset(-14px 100% -14px -14px);
  }
  to {
    clip-path: inset(-14px);
  }
}
@keyframes grow {
  from {
    transform: scaleY(0);
  }
}
@keyframes flash {
  from {
    opacity: 0;
  }
  35% {
    opacity: 0.42;
  }
}
@keyframes march {
  from {
    stroke-dashoffset: 38;
  }
}
@container (max-width:600px) {
  .dense {
    .glow {
      stroke-width: 6;
    }
    .ring {
      stroke-width: 5;
    }
    .core {
      stroke-width: 3.5;
    }
  }
  .plot-shell {
    --gutter: 76px;
    font-size: 10px;
  }
  .field {
    height: 134px;
  }
  .field.tall {
    height: 175px;
  }
  .changes {
    height: 58px;
  }
}
</style>
