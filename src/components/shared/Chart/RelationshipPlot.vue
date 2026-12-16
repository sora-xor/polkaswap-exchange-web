<template>
  <div
    ref="root"
    class="scatter"
    :class="{ dense: matched.pairs.length > 120 }"
    dir="ltr"
    @pointerleave="leave"
    @keydown.esc="clear"
  >
    <div class="frame">
      <div class="y-extrema">
        <span :title="boundsY.high">{{ boundsY.high }}</span>
        <span class="axis">{{ yLabel }} ↑</span>
        <span :title="boundsY.low">{{ boundsY.low }}</span>
      </div>
      <div class="field" @pointermove="locate" @pointerdown="locate">
        <svg class="line" :key="Number(ranked)" width="100%" height="100%" aria-hidden="true">
          <line
            :x1="positions.fit[0][0] * 100 + '%'"
            :x2="positions.fit[1][0] * 100 + '%'"
            :y1="(1 - positions.fit[0][1]) * 100 + '%'"
            :y2="(1 - positions.fit[1][1]) * 100 + '%'"
            pathLength="1"
          />
        </svg>
        <div v-memo="[marks]" aria-hidden="true">
          <span
            v-for="mark in marks"
            :key="mark.index"
            class="point"
            :class="{ stack: mark.count > 1 }"
            :style="mark.style"
          >
            {{ mark.count > 1 ? mark.count : '' }}
          </span>
        </div>
        <div v-if="selected" class="crosshair" :style="selected.crosshair" aria-hidden="true"></div>
        <div v-if="selected" class="cursor" :style="selected.style" aria-hidden="true">
          <span :key="active"></span>
        </div>
      </div>
      <div class="x-extrema">
        <span :title="boundsX.low">{{ boundsX.low }}</span><span class="axis">{{ xLabel }} →</span
        ><span :title="boundsX.high">{{ boundsX.high }}</span>
      </div>
    </div>
    <div class="inspect">
      <button
        type="button"
        class="play"
        :title="action"
        :aria-label="action + ' ' + xLabel + ' × ' + yLabel"
        aria-keyshortcuts="ArrowLeft ArrowRight Home End Escape"
        @click="toggle"
        @keydown="navigate"
      >
        <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
          <path v-if="playing" d="M4 2h3v14H4zm7 0h3v14h-3z" />
          <path v-else d="M4 3a1 1 0 0 1 1.5-.9l10 6a1 1 0 0 1 0 1.8l-10 6A1 1 0 0 1 4 15Z" />
        </svg>
      </button>
      <div v-if="selected" class="reading">
        <strong>{{ selected.time }}</strong>
        <span :title="selected.exact">→ {{ selected.x }}</span>
        <span :title="selected.exact">↑ {{ selected.y }}</span>
      </div>
      <div v-else class="caption">
        <span>{{ stamp(matched.first) }}</span>
        <span v-if="ranked">{{ t('chartStatistics.rank') }} · UTC</span>
        <span v-else>UTC</span>
        <span>{{ stamp(matched.first + (matched.slots - 1) * matched.step) }}</span>
      </div>
      <div
        class="scrub"
        tabindex="0"
        role="slider"
        :aria-label="xLabel + ' × ' + yLabel"
        :aria-valuemin="1"
        :aria-valuemax="matched.pairs.length"
        :aria-valuenow="Math.max(0, active) + 1"
        :aria-valuetext="selected?.exact"
        @keydown="navigate"
        @focus="focusStrip"
        @blur="clear"
        @pointerdown="scrub"
        @pointermove="scrub"
      >
        <svg
          :viewBox="'0 0 ' + matched.slots * 10 + ' 12'"
          preserveAspectRatio="none"
          width="100%"
          height="12"
          aria-hidden="true"
        >
          <defs>
            <linearGradient :id="gradient" x1="0%" x2="100%" gradientUnits="userSpaceOnUse">
              <stop v-for="(ink, i) in palette" :key="ink" :offset="i / (palette.length - 1)" :stop-color="ink" />
            </linearGradient>
          </defs>
          <path :d="strip" :stroke="'url(#' + gradient + ')'" :stroke-width="matched.slots > 90 ? 9 : 8" />
        </svg>
        <i v-if="selected" :style="{ left: selected.timeX }"></i>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, toRef, useId } from 'vue';

import { useHistoryCursor } from '@/components/shared/Chart/useHistoryCursor';
import { formatDistinct, formatStatistic, type ChartUnit } from '@/components/shared/Chart/statisticFormat';
import type { RelationshipAnalysis } from '@/components/shared/Chart/relationship';
import type { MatchedSeries } from '@/components/shared/Chart/relationshipSources';
import { useTranslation } from '@/composables/useTranslation';
import type { FPNumber } from '@/lib/substrate/math';

/**
 * Dots share their chronological color with the strip. Pointer selection inspects a
 * location, while the strip and arrow keys reach every observation, including ties.
 */
const props = defineProps<{
  matched: MatchedSeries;
  analysis: RelationshipAnalysis;
  ranked: boolean;
  xLabel: string;
  yLabel: string;
}>();
const { t } = useTranslation();
const gradient = useId();
const palette = ['#427af9', '#924aff', '#e53cbc', '#ff694a'];
const positions = computed(() => (props.ranked ? props.analysis.rank : props.analysis));
const {
  root,
  slots,
  active,
  stamp,
  playing,
  action,
  toggle,
  select,
  pause,
  clear,
  leave,
  focusStrip,
  scrub,
  navigate,
} = useHistoryCursor(toRef(props, 'matched'));

/** Compact axis endpoints expand when abbreviation would hide the entire observed spread. */
function extent(low: FPNumber, high: FPNumber, unit: ChartUnit, ranks: number[]) {
  if (props.ranked) return { low: '#' + Math.min(...ranks), high: '#' + Math.max(...ranks) };
  const [min, max] = formatDistinct(low, high, unit);
  return { low: min, high: max };
}
const boundsX = computed(() =>
  extent(props.analysis.minX, props.analysis.maxX, props.matched.xUnit, props.analysis.rank.rankX)
);
const boundsY = computed(() =>
  extent(props.analysis.minY, props.analysis.maxY, props.matched.yUnit, props.analysis.rank.rankY)
);

const strip = computed(() => slots.value.map((slot) => 'M' + (slot * 10 + 5) + ' 0v12').join(''));

/** Color by calendar time, including gaps, with the same four stops as the strip. */
function dotStyle(i: number) {
  const fraction = (slots.value[i] + 0.5) / props.matched.slots;
  const stop = fraction * (palette.length - 1);
  const n = Math.floor(stop);
  return {
    left: positions.value.x[i] * 100 + '%',
    bottom: positions.value.y[i] * 100 + '%',
    '--dot': 'color-mix(in srgb, ' + palette[n + 1] + ' ' + (stop - n) * 100 + '%, ' + palette[n] + ')',
    '--delay': Math.round(fraction * 470) + 'ms',
  };
}

/** Only true ties share a mark. Matching rounded pixels never merge distinct amounts. */
const marks = computed(() => {
  const { rankX, rankY } = props.analysis.rank;
  const groups = new Map<string, { count: number; index: number }>();
  for (let i = 0; i < rankX.length; i++) {
    const key = rankX[i] + '/' + rankY[i];
    groups.set(key, { count: (groups.get(key)?.count ?? 0) + 1, index: i });
  }
  return [...groups.values()].map((group) => ({ ...group, style: dotStyle(group.index) }));
});

const selected = computed(() => {
  const i = active.value;
  const pair = props.matched.pairs[i];
  if (!pair) return null;
  const time = stamp(pair.timestamp) + ' UTC';
  const { rankX, rankY } = props.analysis.rank;
  const x = formatStatistic(pair.x, props.matched.xUnit, true);
  const y = formatStatistic(pair.y, props.matched.yUnit, true);
  const labelX = props.ranked ? x + ' · #' + rankX[i] : x;
  const labelY = props.ranked ? y + ' · #' + rankY[i] : y;
  const style = dotStyle(i);
  return {
    style,
    crosshair: { '--x': style.left, '--y': style.bottom, '--dot': style['--dot'] },
    timeX: ((slots.value[i] + 0.5) / props.matched.slots) * 100 + '%',
    time,
    x: labelX,
    y: labelY,
    exact: time + ' · ' + props.xLabel + ' ' + labelX + ' · ' + props.yLabel + ' ' + labelY,
  };
});

/** A small hit radius picks the closest rendered reading in CSS pixels. */
function locate(event: PointerEvent) {
  pause();
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  let distance = 25 ** 2;
  let nearest = -1;
  const { x, y } = positions.value;
  for (let i = 0; i < x.length; i++) {
    const dx = event.clientX - rect.left - x[i] * rect.width;
    const dy = event.clientY - rect.bottom + y[i] * rect.height;
    const squared = dx * dx + dy * dy;
    if (squared <= distance) {
      distance = squared;
      nearest = i;
    }
  }
  select(nearest);
}
</script>

<style scoped lang="scss">
.scatter {
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-width: 0;
  font-size: 11px;
  color: var(--muted);
}
.frame {
  display: grid;
  grid-template-columns: #{'minmax(52px, max-content)'} 1fr;
  grid-template-rows: #{'minmax(165px, 1fr)'} auto;
  gap: 16px 18px;
  margin: 12px 14px 9px 0;
  flex: 1;
}
.field {
  position: relative;
  cursor: crosshair;
  touch-action: pan-y;
  border-radius: 1px;
  background:
    linear-gradient(to right, var(--rule) 1px, transparent 1px) 0 0/16.6666% 100%,
    linear-gradient(to top, var(--rule) 1px, transparent 1px) 0 0/100% 25%,
    linear-gradient(35deg, #7956f60c, #f4549905);
  box-shadow: inset -1px 1px var(--rule);
  &::after {
    content: '';
    position: absolute;
    inset: -12px;
  }
  > * {
    pointer-events: none;
  }
}
.y-extrema,
.x-extrema,
.caption,
.reading {
  display: flex;
  justify-content: space-between;
  gap: 4px;
  align-items: center;
}
.y-extrema {
  flex-direction: column;
  align-items: flex-end;
  max-width: 108px;
  text-align: right;
  overflow-wrap: anywhere;
  margin-block: -7px;
  .axis {
    writing-mode: vertical-rl;
    transform: rotate(180deg);
    align-self: center;
  }
}
.x-extrema {
  grid-column: 2;
  min-width: 0;
  span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  span:last-child {
    text-align: right;
  }
}
.axis {
  font-weight: 600;
  color: var(--ink);
  font-size: 12px;
}
.line {
  position: absolute;
  overflow: visible;
  stroke: #09aaa0;
  stroke-width: 2;
  stroke-linecap: round;
}
.point,
.cursor {
  position: absolute;
  display: grid;
  place-items: center;
  border-radius: 50%;
  transform: translate(-50%, 50%);
}
.point {
  background: var(--dot);
  width: 12px;
  height: 12px;
  border: 1.5px solid var(--s-color-utility-body);
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--dot) 12%, transparent);
  &.stack {
    z-index: 1;
    width: 25px;
    height: 25px;
    font-size: 11px;
    font-weight: 700;
    color: white;
    background: color-mix(in srgb, var(--dot) 72%, #2c103a);
  }
}
.dense .point:not(.stack) {
  width: 7px;
  height: 7px;
  border-width: 1px;
  box-shadow: none;
}
.crosshair {
  position: absolute;
  inset: 0;
  overflow: hidden;
  &::before,
  &::after {
    position: absolute;
    content: '';
    opacity: 0.65;
    border-color: var(--dot);
  }
  &::before {
    left: var(--x);
    height: 100%;
    border-left: 1px dashed var(--dot);
  }
  &::after {
    bottom: var(--y);
    width: 100%;
    border-bottom: 1px dashed var(--dot);
  }
}
.cursor {
  z-index: 2;
  width: 29px;
  height: 29px;
  border: 2px solid var(--dot);
  span {
    width: 36px;
    height: 36px;
    position: absolute;
    border-radius: 50%;
    border: 1px solid var(--dot);
    opacity: 0.55;
  }
}
.inspect {
  margin-top: 5px;
  display: grid;
  grid-template-columns: auto 1fr;
  column-gap: 10px;
  align-items: center;
}
.play {
  grid-row: 1/3;
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border: none;
  border-radius: 50%;
  padding: 0;
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  color: color-mix(in srgb, var(--accent) 72%, var(--ink));
  cursor: pointer;
  &:hover {
    background: color-mix(in srgb, var(--accent) 20%, transparent);
  }
  &:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: 2px;
  }
}
.reading {
  color: var(--ink);
  flex-wrap: wrap;
  overflow-wrap: anywhere;
}
.caption,
.reading {
  min-height: 20px;
}
.scrub {
  display: flex;
  align-items: center;
  height: 24px;
  cursor: ew-resize;
  touch-action: pan-y;
  position: relative;
  svg {
    opacity: 0.84;
  }
  &:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  i {
    position: absolute;
    width: 5px;
    height: 20px;
    background: var(--ink);
    border: 1px solid var(--s-color-utility-body);
    border-radius: 6px;
    transform: translateX(-50%);
  }
}
@media (prefers-reduced-motion: no-preference) {
  .line {
    stroke-dasharray: 1;
    animation: draw 0.75s ease-out 0.15s backwards;
  }
  .scatter:not(.dense) .point {
    animation: appear 0.45s cubic-bezier(0.28, 1.6, 0.5, 1) var(--delay) backwards;
    transition:
      left 0.54s cubic-bezier(0.34, 0.05, 0.22, 1),
      bottom 0.54s cubic-bezier(0.34, 0.05, 0.22, 1);
  }
  .cursor span {
    animation: pulse 0.45s ease-out;
  }
  .scrub svg {
    animation: sweep 0.6s ease-out;
  }
}
@keyframes draw {
  from {
    stroke-dashoffset: 1;
  }
}
@keyframes sweep {
  from {
    clip-path: inset(0 100% 0 0);
  }
}
@keyframes appear {
  from {
    opacity: 0;
    transform: translate(-50%, 50%) scale(0.1);
  }
}
@keyframes pulse {
  from {
    opacity: 1;
    transform: scale(0.5);
  }
}
@container (max-width:540px) {
  .y-extrema {
    max-width: 68px;
  }
  .frame {
    grid-template-columns: #{'minmax(42px, max-content)'} 1fr;
  }
  .reading {
    justify-content: center;
    strong {
      width: 100%;
    }
  }
  .reading,
  .caption {
    min-height: 49px;
    text-align: center;
  }
}
</style>
