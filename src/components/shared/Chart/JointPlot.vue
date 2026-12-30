<template>
  <div class="joint-plot">
    <div
      class="timeline"
      dir="ltr"
      :style="{ '--x': slotCenter(slot, series.slots) + '%' }"
      @pointerdown="emit('inspect', $event)"
      @pointermove="emit('inspect', $event)"
    >
      <div class="field">
        <span class="tick top">≥{{ 2 * factor }}×</span>
        <span class="tick first">{{ factor }}×</span>
        <span class="tick center">0</span>
        <span class="tick second">{{ factor }}×</span>
        <span class="tick bottom">≥{{ 2 * factor }}×</span>
        <svg class="drawing" viewBox="0 0 1000 224" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient
              :id="uid + 'link'"
              x1="0"
              y1="0"
              x2="0"
              y2="1"
              gradientUnits="userSpaceOnUse"
              gradientTransform="scale(1 224)"
            >
              <stop stop-color="#8748ff" />
              <stop offset=".5" stop-color="#ff4096" />
              <stop offset="1" stop-color="#05b6bd" />
            </linearGradient>
            <linearGradient
              v-for="side in sides"
              :key="side"
              :id="uid + side"
              :class="side"
              x1="0"
              y1="0"
              x2="0"
              y2="100"
              gradientUnits="userSpaceOnUse"
            >
              <stop stop-color="currentColor" stop-opacity=".62" />
              <stop offset="1" stop-color="currentColor" stop-opacity=".04" />
            </linearGradient>
          </defs>
          <g
            v-for="side in sides"
            :key="side"
            :class="side"
            :transform="side === 'right' ? 'translate(0 224) scale(1 -1)' : undefined"
          >
            <path d="M0 100H1000" class="base" />
            <path d="M0 50H1000" class="limit" />
            <path :d="plot[side].wash" :fill="'url(#' + uid + side + ')'" />
            <path :d="plot[side].line" class="glow" />
            <path :d="plot[side].line" class="trace" />
            <path :d="plot[side].marks" class="marks" />
          </g>
          <g class="links" :stroke="'url(#' + uid + 'link)'">
            <path class="bloom" :d="plot.together + plot.opposed" />
            <path class="solid" :d="plot.together" />
            <path class="dashed" :d="plot.opposed" />
            <path class="knots" :d="plot.joins" />
          </g>
          <g
            v-for="side in sides"
            :key="'flag' + side"
            :class="side"
            :transform="side === 'right' ? 'translate(0 224) scale(1 -1)' : undefined"
          >
            <path class="pulse" :d="plot[side].flags + plot[side].flat" />
            <path class="flag-border" :d="plot[side].flags" />
            <path class="flag" :d="plot[side].flags" />
            <path class="flag" :d="plot[side].flat" />
            <path class="hole" :d="plot[side].flat" />
          </g>
        </svg>
        <div class="guide"></div>
        <template v-for="side in sides" :key="side">
          <i v-if="position(side) !== null" class="pin" :class="side" :style="{ top: position(side) + '%' }"></i>
        </template>
      </div>
      <history-axis :matched="series" />
    </div>
    <div v-for="(side, i) in sides" :key="side" class="reading" :class="side" :data-side="side">
      <strong
        >{{ labels[i] }}
        <span v-if="series.tests" :title="t('chartStatistics.flagged')"
          >{{ i ? series.yCount : series.xCount }} / {{ series.tests }}</span
        ></strong
      >
      <span class="amount"
        >Δ
        <bdi data-stat="change" :title="amount(side, 'change')">{{
          shockLabels(pair?.[side], units[side]).change
        }}</bdi></span
      >
      <span
        >{{ t('chartStatistics.priorRms') }}
        <bdi data-stat="prior" :title="amount(side, 'prior')">{{
          metricText(pair?.[side].prior, units[side])
        }}</bdi></span
      >
      <span :class="{ flagged: pair?.eligible && pair[side].side }">
        <template v-if="pair && !pair[side].prior">{{ t('chartStatistics.noBaseline') }}</template>
        <template v-else-if="pair?.eligible && pair[side].side">{{ t('chartStatistics.flagged') }}</template>
        <template v-else>{{ t('chartStatistics.moveSize') }}</template>
        <bdi data-stat="multiple" :title="shockMultiple(pair?.[side], factor, true)">{{
          shockMultiple(pair?.[side], factor)
        }}</bdi>
      </span>
    </div>
    <div class="key">
      <span class="joined">{{ t('chartStatistics.joint') }}</span>
      <span class="agree">↑↑ / ↓↓</span>
      <span class="differ">↑↓ / ↓↑</span>
      <span v-if="plot.left.flat || plot.right.flat" class="hollow">{{ t('chartStatistics.priorRms') }} = 0</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue';

import HistoryAxis from '@/components/shared/Chart/HistoryAxis.vue';
import { slotCenter } from '@/components/shared/Chart/historyPaths';
import { jointPaths } from '@/components/shared/Chart/jointPaths';
import type { JointSeries } from '@/components/shared/Chart/jointShocks';
import { metricText } from '@/components/shared/Chart/metricPaths';
import { shockLabels, shockMultiple } from '@/components/shared/Chart/shockPaths';
import { useTranslation } from '@/composables/useTranslation';

/** Mirrored move sizes use independent RMS baselines and one common display cap. */
const props = defineProps<{
  series: JointSeries;
  labels: [string, string];
  slots: number[];
  index: number;
  slot: number;
  factor: 2 | 3 | 4;
}>();
const emit = defineEmits<{ inspect: [event: PointerEvent] }>();
const uid = useId();
const { t } = useTranslation();
const sides = ['left', 'right'] as const;
type Side = (typeof sides)[number];
const units = computed(() => ({ left: props.series.xUnit, right: props.series.yUnit }));
const plot = computed(() => jointPaths(props.series, props.slots, props.factor));
const pair = computed(() => props.series.pairs[props.index]);

/** Only normalized points have a multiplier. Keep a zero-prior departure hollow. */
function position(side: Side) {
  const top = plot.value[side].tops[props.index];
  return top == null ? null : (100 * (side === 'left' ? top : 224 - top)) / 224;
}

/** Show exact display-unit changes and prior RMS in the title. */
function amount(side: Side, key: 'change' | 'prior') {
  return metricText(pair.value?.[side][key], units.value[side], true);
}
</script>

<style scoped lang="scss">
.joint-plot {
  display: flex;
  flex-direction: column;
  margin: 16px 0 0;
  font-size: 11px;
  --rose: #ec3b90;
}
.left {
  --tone: var(--violet);
}
.right {
  --tone: var(--aqua);
}
.reading {
  display: grid;
  grid-template-columns: 1.2fr 1fr 1.1fr 1fr;
  align-items: baseline;
  gap: 5px 12px;
  padding: 8px 0;
  overflow-wrap: anywhere;
  &.left {
    order: -1;
  }
  strong {
    font-size: 13px;
    color: var(--ink);
  }
  strong::before {
    display: inline-block;
    content: '';
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--tone);
    margin-inline-end: 7px;
  }
  strong span {
    font-size: 11px;
    color: var(--muted);
    margin-inline-start: 5px;
  }
  > span:last-child {
    text-align: end;
  }
  bdi {
    margin-inline-start: 4px;
    color: var(--ink);
    font-weight: 600;
    font-size: 13px;
  }
  .amount bdi,
  .flagged bdi {
    color: color-mix(in srgb, var(--tone) 64%, var(--ink));
    font-size: 15px;
  }
  .flagged {
    color: color-mix(in srgb, var(--tone) 65%, var(--ink));
  }
}
.timeline {
  margin: 14px 0 4px 46px;
  position: relative;
  touch-action: pan-y;
  cursor: crosshair;
  > * {
    pointer-events: none;
  }
}
.field {
  height: 224px;
  position: relative;
  background: linear-gradient(to right, var(--rule) 1px, transparent 1px) 0 0/12.5% 100%;
  border-block: 1px dashed var(--rule);
}
.tick {
  position: absolute;
  right: calc(100% + 9px);
  transform: translateY(-50%);
}
.top {
  top: 0;
}
.first {
  top: 22.32%;
}
.center {
  top: 50%;
}
.second {
  top: 77.68%;
}
.bottom {
  top: 100%;
}
.drawing {
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
  .left,
  .right {
    color: var(--tone);
  }
  path {
    vector-effect: non-scaling-stroke;
    stroke-linecap: round;
    stroke-linejoin: round;
    &:not([fill]) {
      fill: none;
    }
  }
}
.base,
.limit,
.trace,
.glow,
.marks,
.flag,
.pulse {
  stroke: currentColor;
}
.base {
  opacity: 0.24;
}
.limit {
  stroke-dasharray: 4 4;
  opacity: 0.55;
}
.trace {
  stroke-width: 2.8;
}
.glow {
  stroke-width: 9;
  opacity: 0.14;
}
.marks {
  stroke-width: 4;
}
.bloom {
  stroke-width: 15;
  opacity: 0.17;
}
.solid,
.dashed {
  stroke-width: 2.8;
}
.dashed {
  stroke-dasharray: 3 5;
}
.knots {
  stroke: var(--rose);
  stroke-width: 8;
}
.pulse {
  stroke-width: 21;
  opacity: 0.22;
}
.flag {
  stroke-width: 9;
}
.flag-border,
.hole {
  stroke: var(--s-color-utility-body);
  stroke-width: 13;
}
.hole {
  stroke-width: 5;
}
.guide,
.pin {
  position: absolute;
  left: var(--x);
}
.guide {
  inset-block: -5px;
  border-left: 1px dashed color-mix(in srgb, var(--ink) 50%, transparent);
}
.pin {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--tone);
  border: 2px solid white;
  transform: translate(-50%, -50%);
  box-shadow:
    0 0 0 4px color-mix(in srgb, var(--tone) 25%, transparent),
    0 0 10px var(--tone);
}
.key {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 6px 16px;
  padding: 6px 0 10px;
  border-bottom: 1px solid var(--rule);
}
.key span::before {
  content: '';
  display: inline-block;
  margin-inline-end: 5px;
  vertical-align: middle;
  color: var(--rose);
}
.agree::before,
.differ::before {
  width: 20px;
  border-top: 2px solid;
}
.differ::before {
  border-top-style: dashed;
}
.joined::before,
.hollow::before {
  width: 8px;
  height: 8px;
  background: currentColor;
  border-radius: 50%;
}
.hollow::before {
  box-sizing: border-box;
  border: 2px solid var(--muted);
  background: none;
}
@media (prefers-reduced-motion: no-preference) {
  .drawing {
    animation: wave 0.68s cubic-bezier(0.2, 0.75, 0.25, 1) backwards;
  }
  .pulse {
    animation: flare 1.05s ease-out 0.18s;
  }
  .links {
    animation: connect 0.45s ease-out 0.24s backwards;
    transform-origin: center;
  }
}
@keyframes wave {
  from {
    clip-path: inset(-15px 100% -15px -15px);
  }
  to {
    clip-path: inset(-15px);
  }
}
@keyframes flare {
  from {
    stroke-width: 4;
    opacity: 0.95;
  }
  70% {
    stroke-width: 34;
    opacity: 0.09;
  }
}
@keyframes connect {
  from {
    transform: scaleY(0);
    opacity: 0;
  }
}
@container (max-width:650px) {
  .reading {
    grid-template-columns: 1fr 1fr;
    gap: 4px;
    > span:nth-child(even) {
      text-align: end;
    }
    bdi,
    strong,
    .amount bdi,
    .flagged bdi {
      font-size: 12px;
    }
  }
  .field {
    height: 188px;
  }
}
</style>
