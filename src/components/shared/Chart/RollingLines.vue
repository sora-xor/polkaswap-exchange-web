<template>
  <div class="rolling-chart" :style="{ '--cursor': slotCenter(slot, matched.slots) + '%' }">
    <div class="readouts">
      <div v-for="curve in curves" :key="curve.key" :style="{ '--series': curve.color }">
        <span
          :class="curve.key"
          :title="t(curve.key === 'pearson' ? 'chartStatistics.linearHint' : 'chartStatistics.rankHint')"
          >{{ t('chartStatistics.' + curve.key) }}</span
        >
        <bdi :title="detail(curve.key)" :data-coefficient="curve.key">{{ value(curve.key) }}</bdi>
      </div>
    </div>
    <div class="timeline" @pointermove="emit('inspect', $event)" @pointerdown="emit('inspect', $event)">
      <div v-if="windowStyle" class="window" :style="windowStyle"></div>
      <div v-if="!hasWindow" class="plot empty" role="status">{{ t('chartStatistics.noWindow') }}</div>
      <div v-else class="plot">
        <div
          v-for="tick in scale.ticks"
          :key="tick"
          class="tick"
          :class="{ zero: tick === 0 }"
          :style="{ top: scale.project(tick) + '%' }"
        >
          <span>{{ tick > 0 ? '+' : '' }}{{ tick }}</span>
        </div>
        <svg :key="size" class="traces" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
          <g v-for="curve in curves" :key="curve.key" :style="{ color: curve.color }">
            <defs>
              <linearGradient :id="uid + curve.key" x1="0" x2="0" y1="0" y2="1">
                <stop stop-color="currentColor" stop-opacity=".18" />
                <stop offset="1" stop-color="currentColor" stop-opacity="0" />
              </linearGradient>
            </defs>
            <path :d="curve.wash" :fill="'url(#' + uid + curve.key + ')'" />
            <path :d="curve.line" class="trace" :class="curve.key" />
            <path :d="curve.marks" class="marks" />
          </g>
        </svg>
        <template v-for="curve in curves" :key="curve.key">
          <i
            v-if="curve.tops[index] != null"
            class="pin"
            :class="curve.key"
            :style="{ top: curve.tops[index] + '%', '--series': curve.color }"
          ></i>
        </template>
      </div>
      <div class="profiles">
        <div v-for="(profile, i) in profiles" :key="i" class="profile" :style="{ '--series': colors[i] }">
          <div class="reading" @pointermove.stop @pointerdown.stop>
            <span>{{ labels[i] }}</span>
            <bdi :title="amount(i, true)">{{ amount(i, false) }}</bdi>
          </div>
          <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true" :class="{ dim: windowStyle }">
            <path :d="profile.wash" fill="currentColor" opacity=".13" />
            <path :d="profile.line" class="trace" />
            <path :d="profile.marks" class="marks" />
          </svg>
          <svg
            v-if="windowStyle"
            class="highlight"
            :style="windowStyle"
            viewBox="0 0 1000 100"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path :d="profile.wash" fill="currentColor" opacity=".2" />
            <path :d="profile.line" class="trace" />
            <path :d="profile.marks" class="marks" />
          </svg>
          <i v-if="index >= 0" class="pin" :style="{ top: profile.tops[index] + '%' }"></i>
        </div>
      </div>
      <div class="hair"></div>
      <history-axis :matched="matched" />
    </div>
  </div>
</template>

<script setup lang="ts">
import BigNumber from 'bignumber.js';
import { computed, useId } from 'vue';
import HistoryAxis from '@/components/shared/Chart/HistoryAxis.vue';
import { correlationScale, historyPaths, slotCenter } from '@/components/shared/Chart/historyPaths';
import type { MatchedSeries } from '@/components/shared/Chart/relationshipSources';
import type { RollingCorrelation } from '@/components/shared/Chart/rollingCorrelation';
import { formatCoefficient, formatStatistic } from '@/components/shared/Chart/statisticFormat';
import { useTranslation } from '@/composables/useTranslation';

/** One cursor compares both trailing coefficients with the actual input series underneath. */
const props = defineProps<{
  matched: MatchedSeries;
  slots: number[];
  slot: number;
  index: number;
  size: number;
  values: (RollingCorrelation | null)[];
  labels: [string, string];
  colors: [string, string];
}>();
const emit = defineEmits<{ inspect: [event: PointerEvent] }>();
const { t } = useTranslation();
const uid = useId();
/** Shade precisely the selected UTC bins, including the two outer half slots. */
const windowStyle = computed(() => {
  if (props.slot + 1 < props.size) return;
  const count = props.matched.slots;
  return {
    '--start': ((props.slot + 1 - props.size) / count) * 100 + '%',
    '--end': ((count - props.slot - 1) / count) * 100 + '%',
  };
});
const hasWindow = computed(() => props.values.some(Boolean));
const coefficients = ['pearson', 'spearman'] as const;
const levels = computed(() =>
  coefficients.map((key) => props.values.map((row) => row?.[key].value.toNumber() ?? null))
);
const scale = computed(() => correlationScale(levels.value.flat().filter((v): v is number => v != null)));
const curves = computed(() =>
  coefficients.map((key, i) => {
    const tops = levels.value[i].map((v) => (v == null ? null : scale.value.project(v)));
    return { key, color: i ? '#f33b89' : '#6e62f7', tops, ...historyPaths(props.slots, props.matched.slots, tops) };
  })
);

/** The two small traces use their own observed ranges. Subtract the baseline before projecting. */
const profiles = computed(() =>
  (['x', 'y'] as const).map((axis) => {
    const raw = props.matched.pairs.map((p) => p[axis].value);
    const low = BigNumber.minimum(...raw);
    const range = BigNumber.maximum(...raw).minus(low);
    const tops = raw.map((level) => (range.isZero() ? 50 : 100 - level.minus(low).times(100).div(range).toNumber()));
    return { tops, ...historyPaths(props.slots, props.matched.slots, tops) };
  })
);

/** An unavailable window stays distinct from a measured correlation of zero. */
function value(key: keyof RollingCorrelation) {
  const v = props.values[props.index]?.[key];
  return v ? formatCoefficient(v) : '—';
}
/** Preserve extra precision in the tooltip without expanding the compact readout. */
function detail(key: keyof RollingCorrelation) {
  const v = props.values[props.index]?.[key];
  return v ? formatStatistic(v, undefined, true) : t('footer.statistics.title.unavailable');
}
/** Apply the selected currency exactly once. Token-denominated fees and supply bypass FX. */
function amount(i: number, full: boolean) {
  const pair = props.matched.pairs[props.index];
  if (!pair) return '—';
  return formatStatistic(i ? pair.y : pair.x, i ? props.matched.yUnit : props.matched.xUnit, full);
}
</script>

<style scoped lang="scss">
.rolling-chart {
  min-width: 0;
  --gutter: 104px;
}
.readouts,
.readouts > div,
.readouts span {
  display: flex;
  align-items: center;
  gap: 9px;
  flex-wrap: wrap;
}
.readouts {
  margin: 0 0 20px;
  gap: 6px 30px;
  font-size: 13px;
  font-weight: 600;
  bdi {
    font-size: 21px;
    line-height: 1.25;
    color: color-mix(in srgb, var(--series) 66%, var(--ink));
  }
  span::before {
    content: '';
    width: 20px;
    border-top: 3px solid var(--series);
  }
  .spearman::before {
    border-top-style: dashed;
  }
}
.timeline {
  margin-left: var(--gutter);
  position: relative;
  cursor: crosshair;
  touch-action: pan-y;
  background: linear-gradient(to right, var(--rule) 1px, transparent 1px) 0 0 / 12.5% calc(100% - 24px) repeat-x;
  > * {
    pointer-events: none;
  }
}
.plot {
  height: 148px;
  position: relative;
}
.empty {
  display: grid;
  place-items: center;
  line-height: 1.5;
  text-align: center;
}
.tick {
  position: absolute;
  left: 0;
  right: 0;
  border-top: 1px dashed var(--rule);
  &.zero {
    border-top: 1px solid color-mix(in srgb, var(--muted) 48%, transparent);
  }
  span {
    position: absolute;
    right: calc(100% + 12px);
    transform: translateY(-50%);
    font-size: 11px;
  }
}
svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
}
.trace,
.marks {
  vector-effect: non-scaling-stroke;
  fill: none;
  stroke: currentColor;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.trace {
  stroke-width: 2.8;
}
.trace.spearman {
  stroke-dasharray: 5 5;
}
.marks {
  stroke-width: 6;
}
.window {
  position: absolute;
  inset-block: -9px 20px;
  left: var(--start);
  right: var(--end);
  background: linear-gradient(180deg, #9863fc19, #cf4bdf0c);
  border-inline: 1px solid #a46bfc55;
  border-radius: 6px;
}
.hair {
  position: absolute;
  left: var(--cursor);
  inset-block: -9px 20px;
  border-left: 1px dashed var(--muted);
  opacity: 0.68;
}
.pin {
  position: absolute;
  left: var(--cursor);
  z-index: 1;
  width: 12px;
  height: 12px;
  transform: translate(-50%, -50%);
  border: 2px solid var(--s-color-utility-body);
  border-radius: 50%;
  background: var(--series);
  box-shadow:
    0 0 0 4px color-mix(in srgb, var(--series) 15%, transparent),
    0 1px 8px var(--series);
  &.spearman {
    width: 9px;
    height: 9px;
    transform: translate(-50%, -50%) rotate(45deg);
    border-radius: 2px;
  }
}
.profiles {
  display: grid;
  gap: 12px;
  padding: 12px 0 6px;
  margin-top: 14px;
  border-top: 1px solid var(--rule);
}
.profile {
  height: 30px;
  color: var(--series);
  position: relative;
  .dim {
    opacity: 0.55;
  }
  .highlight {
    clip-path: inset(-6px var(--end) -6px var(--start));
  }
  .trace {
    stroke-width: 1.75;
  }
  .marks {
    stroke-width: 3.25;
  }
  .pin {
    width: 8px;
    height: 8px;
    border-width: 1px;
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--series) 15%, transparent);
  }
}
.reading {
  position: absolute;
  right: calc(100% + 12px);
  top: 50%;
  transform: translateY(-50%);
  width: calc(var(--gutter) - 12px);
  text-align: right;
  line-height: 1.35;
  color: var(--muted);
  pointer-events: auto;
  cursor: default;
  font-size: 11px;
  span,
  bdi {
    display: block;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  bdi {
    font-weight: 600;
    color: var(--ink);
    font-size: 12px;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .traces,
  .profiles svg:not(.highlight) {
    animation: reveal 0.86s cubic-bezier(0.25, 0.7, 0.3, 1) both;
  }
  .traces .spearman {
    animation: run 0.9s ease-out;
  }
}
@keyframes reveal {
  from {
    clip-path: inset(-9px 100% -9px -9px);
  }
  to {
    clip-path: inset(-9px -9px -9px -9px);
  }
}
@keyframes run {
  from {
    stroke-dashoffset: 32;
  }
}
@container (max-width:600px) {
  .rolling-chart {
    --gutter: 73px;
  }
  .readouts {
    justify-content: space-between;
    gap: 5px;
    font-size: 11px;
  }
  .readouts > div {
    gap: 4px;
  }
  .readouts span {
    gap: 4px;
  }
  .readouts span::before {
    width: 12px;
  }
  .readouts bdi {
    font-size: 16px;
  }
  .reading bdi {
    font-size: 10px;
  }
  .plot {
    height: 138px;
  }
}
</style>
