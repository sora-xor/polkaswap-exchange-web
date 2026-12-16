<template>
  <div class="shock-plot">
    <div class="legend">
      <span
        >{{ t('chartStatistics.observed') }}
        <bdi data-stat="level" :title="value(level, true)">{{ value(level) }}</bdi></span
      >
      <span class="limits"
        >{{ t('chartStatistics.limits') }}
        <bdi data-stat="limit" :title="value(point?.limit, true)">{{
          shockLabels(point, series.unit).limit
        }}</bdi></span
      >
      <span
        >RMS <bdi data-stat="rms" :title="value(point?.rms, true)">{{ value(point?.rms) }}</bdi></span
      >
    </div>

    <div
      class="timeline"
      :style="{ '--x': slotCenter(slot, series.slots) + '%' }"
      dir="ltr"
      @pointerdown="emit('inspect', $event)"
      @pointermove="emit('inspect', $event)"
    >
      <div class="field">
        <span v-if="plot.peak" @pointerdown.stop @pointermove.stop class="tick top" :title="plot.peak"
          >+{{ plot.peak }}</span
        >
        <span @pointerdown.stop @pointermove.stop class="tick zero">0</span>
        <span v-if="plot.peak" @pointerdown.stop @pointermove.stop class="tick bottom" :title="plot.peak"
          >−{{ plot.peak }}</span
        >
        <template v-if="plot.tick">
          <span
            @pointerdown.stop
            @pointermove.stop
            class="tick mid"
            :style="{ top: plot.tick.top + '%' }"
            :title="plot.tick.text"
            >+{{ plot.tick.text }}</span
          >
          <span
            @pointerdown.stop
            @pointermove.stop
            class="tick mid"
            :style="{ top: 100 - plot.tick.top + '%' }"
            :title="plot.tick.text"
            >−{{ plot.tick.text }}</span
          >
        </template>
        <svg :key="String(log)" class="drawing" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient :id="uid" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="1000" y2="0">
              <stop stop-color="#488afa" />
              <stop offset=".6" stop-color="#7155ed" />
              <stop offset="1" stop-color="#b04af4" />
            </linearGradient>
          </defs>
          <g
            v-for="flip in [false, true]"
            :key="String(flip)"
            :transform="flip ? 'translate(0 100) scale(1 -1)' : undefined"
          >
            <path :d="plot.outer.wash" :fill="'url(#' + uid + ')'" opacity=".11" />
            <path :d="plot.inner.wash" :fill="'url(#' + uid + ')'" opacity=".2" />
            <path class="edge" :d="plot.outer.line" :stroke="'url(#' + uid + ')'" />
            <path class="dots" :d="plot.outer.marks" :stroke="'url(#' + uid + ')'" />
            <path class="dots" :d="plot.inner.marks" :stroke="'url(#' + uid + ')'" />
            <path class="rms" :d="plot.inner.line" :stroke="'url(#' + uid + ')'" />
          </g>
          <g class="changes" :style="{ strokeWidth: series.slots > 180 ? 1.45 : series.slots > 48 ? 2.6 : 7 }">
            <path v-for="(d, name) in plot.stems" :key="name" :class="name" :d="d" stroke="currentColor" />
          </g>
          <g v-for="(d, name) in plot.flags" :key="name" :class="name" stroke="currentColor">
            <path class="halo" :d="d" />
            <path class="ring" :d="d" />
            <path class="core" :d="d" />
          </g>
        </svg>
        <i
          v-if="plot.tops[index] != null"
          class="pin"
          :class="point?.side"
          :key="slot"
          :style="{ top: plot.tops[index] + '%' }"
        ></i>
      </div>

      <div class="stack">
        <div class="meter" @pointerdown.stop @pointermove.stop>
          <svg viewBox="0 0 40 40" aria-hidden="true">
            <circle class="track" cx="20" cy="20" r="17" />
            <circle
              v-for="arc in arcs"
              :key="arc.group"
              :class="arc.group"
              cx="20"
              cy="20"
              r="17"
              pathLength="100"
              :stroke-dasharray="arc.length + ' 100'"
              :stroke-dashoffset="-arc.start"
            />
          </svg>
          <bdi data-stat="total" :title="shareText(shares.total, true)">{{ shareText(shares.total) }}</bdi>
          <span>{{ t('chartStatistics.shockShare') }}</span>
        </div>
        <svg class="bands" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
          <path v-for="(d, name) in plot.columns" :key="name" :class="name" :d="d" fill="currentColor" />
        </svg>
        <i v-if="shares.total" class="slice" :style="{ width: 'max(4px,' + 100 / series.slots + '%)' }"></i>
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
import { metricText, shareText } from '@/components/shared/Chart/metricPaths';
import type { ClosedSeries } from '@/components/shared/Chart/relationshipSources';
import type { ShockPoint } from '@/components/shared/Chart/shockAnalysis';
import { shockLabels, shockPaths, shockShares } from '@/components/shared/Chart/shockPaths';
import { useTranslation } from '@/composables/useTranslation';
import type { FPNumber } from '@/lib/substrate/math';

/** Both plots use the same cursor and UTC coordinates. Only the selected readout changes while scrubbing. */
const props = defineProps<{
  series: ClosedSeries;
  log: boolean;
  points: ShockPoint[];
  slots: number[];
  slot: number;
  index: number;
}>();
const emit = defineEmits<{ inspect: [event: PointerEvent] }>();
const { t } = useTranslation();
const uid = useId();
const plot = computed(() => shockPaths(props.slots, props.series.slots, props.points, props.series.unit, props.log));
const point = computed(() => props.points[props.index]);
const level = computed(() => props.series.samples[props.index]?.value);
const shares = computed(() => shockShares(point.value));
const arcs = computed(() => {
  let offset = 0;
  return (['up', 'other', 'down'] as const).map((group) => {
    const length = shares.value[group]?.value.toNumber() ?? 0;
    const start = offset;
    offset += length;
    return { group, start, length };
  });
});

/** Keep the full value in the title and the compact amount in the timeline legend. */
function value(amount?: FPNumber | null, full = false) {
  return metricText(amount, props.series.unit, full);
}
</script>
<style scoped lang="scss">
.shock-plot {
  --gutter: 114px;
  margin-top: 11px;
  font-size: 11px;
}
bdi {
  font-weight: 650;
  color: var(--ink);
  overflow-wrap: anywhere;
}
.legend {
  display: flex;
  gap: 6px 22px;
  flex-wrap: wrap;
  align-items: center;
  span {
    display: flex;
    gap: 5px;
    align-items: baseline;
  }
}
.limits::before {
  content: '';
  width: 17px;
  border-top: 2px dashed var(--band);
  align-self: center;
}
.timeline {
  position: relative;
  margin: 23px 0 12px var(--gutter);
  background: linear-gradient(to right, var(--rule) 1px, transparent 1px) 0 0 / 12.5% calc(100% - 24px) repeat-x;
  cursor: crosshair;
  touch-action: pan-y;
  > * {
    pointer-events: none;
  }
}
.field {
  position: relative;
  height: 202px;
  border-block: 1px dashed var(--rule);
  &::before {
    content: '';
    position: absolute;
    inset: 50% 0 auto;
    border-top: 1px solid color-mix(in srgb, var(--muted) 42%, transparent);
  }
}
.tick,
.meter {
  pointer-events: auto;
  cursor: default;
}
.tick {
  position: absolute;
  right: calc(100% + 10px);
  transform: translateY(-50%);
  max-width: calc(var(--gutter) - 10px);
  text-overflow: ellipsis;
  overflow: hidden;
  white-space: nowrap;
  &.zero {
    top: 50%;
  }
  &.bottom {
    top: 100%;
  }
}
svg {
  width: 100%;
  height: 100%;
  display: block;
  overflow: visible;
}
.drawing path {
  vector-effect: non-scaling-stroke;
  stroke-linecap: round;
  stroke-linejoin: round;
  &:not([fill]) {
    fill: none;
  }
}
.edge {
  stroke-width: 1.6;
  stroke-dasharray: 4 4;
}
.rms {
  stroke-width: 1.7;
}
.dots {
  stroke-width: 3;
}
.warmup,
.flat {
  color: var(--muted);
  opacity: 0.55;
}
.flat {
  stroke-width: 3;
}
.up,
.high {
  --tone: var(--up);
}
.down,
.low {
  --tone: var(--down);
}
.other {
  --tone: var(--other);
}
svg .up,
svg .down,
svg .other {
  color: var(--tone);
}
.halo {
  stroke-width: 23;
  opacity: 0.2;
}
.ring {
  stroke-width: 13;
  stroke: var(--s-color-utility-body);
}
.core {
  stroke-width: 8;
}
.pin,
.slice,
.guide {
  position: absolute;
  left: var(--x);
}
.pin {
  width: 12px;
  height: 12px;
  border: 2px solid white;
  border-radius: 50%;
  transform: translate(-50%, -50%);
  background: var(--tone, var(--band));
  box-shadow:
    0 0 0 4px color-mix(in srgb, var(--tone, var(--band)) 28%, transparent),
    0 0 12px var(--tone, var(--band));
  z-index: 2;
}
.guide {
  top: -4px;
  bottom: 22px;
  border-left: 1px dashed color-mix(in srgb, var(--ink) 57%, transparent);
}
.stack {
  margin-top: 24px;
  position: relative;
  height: 84px;
  background: color-mix(in srgb, var(--muted) 5%, transparent);
  border-radius: 6px;
}
.bands {
  border-radius: inherit;
  overflow: hidden;
  shape-rendering: crispEdges;
  .other {
    opacity: 0.62;
  }
}
.slice {
  inset-block: 0;
  transform: translateX(-50%);
  box-shadow:
    inset 0 0 0 2px white,
    0 0 0 1px #19093388;
  border-radius: 3px;
}
.meter {
  position: absolute;
  right: calc(100% + 6px);
  width: calc(var(--gutter) - 6px);
  display: grid;
  justify-items: center;
  text-align: center;
  top: 50%;
  transform: translateY(-50%);
  line-height: 1.15;
  overflow-wrap: anywhere;
  svg,
  bdi {
    grid-area: 1 / 1;
  }
  svg {
    width: 65px;
    height: 65px;
    transform: rotate(-90deg);
  }
  bdi {
    align-self: center;
    font-size: 10px;
  }
  span {
    margin-top: 4px;
  }
  circle {
    fill: none;
    stroke: currentColor;
    stroke-width: 3;
  }
  .track {
    color: var(--rule);
  }
}
@media (prefers-reduced-motion: no-preference) {
  .bands path {
    transition: opacity 0.2s;
  }
  .drawing,
  .bands {
    animation: sweep 0.8s cubic-bezier(0.18, 0.76, 0.32, 1) backwards;
  }
  .bands {
    animation-delay: 0.12s;
  }
  .changes {
    transform-origin: center;
    animation: rise 0.65s ease-out;
  }
  .halo {
    animation: ping 0.85s ease-out 0.48s;
  }
  .pin {
    animation: focus 0.34s ease-out;
  }
  circle {
    transition:
      stroke-dasharray 0.23s,
      stroke-dashoffset 0.23s;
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
@keyframes rise {
  from {
    transform: scaleY(0);
  }
}
@keyframes ping {
  from {
    stroke-width: 8;
    opacity: 0.8;
  }
  70% {
    stroke-width: 35;
    opacity: 0.1;
  }
}
@keyframes focus {
  from {
    scale: 0.7;
  }
}
@container (max-width:600px) {
  .shock-plot {
    --gutter: 74px;
  }
  .field {
    height: 168px;
  }
  .legend {
    column-gap: 14px;
  }
  .meter {
    font-size: 10px;
  }
}
</style>
