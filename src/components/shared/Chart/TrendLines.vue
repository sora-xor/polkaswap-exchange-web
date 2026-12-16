<template>
  <div class="trends" :style="{ '--cursor': slotCenter(slot, matched.slots) + '%' }">
    <div v-for="(row, i) in rows" :key="row.axis" class="trend" :style="{ '--series': colors[i] }">
      <div class="summary">
        <span class="name">{{ labels[i] }}</span>
        <div class="slope" :title="t('chartStatistics.slope')">
          <bdi :title="row.exactSlope">{{ row.slope }}</bdi>
          {{ t(hourly ? 'chartStatistics.perHour' : 'chartStatistics.perDay') }}
        </div>
        <div class="fit">
          <span :title="t('chartStatistics.fitHint')"
            >R² <bdi :title="row.exactFit">{{ row.fit }}</bdi></span
          >
          <span :title="t('chartStatistics.rmse')"
            >RMSE <bdi :title="row.exactError">{{ row.error }}</bdi></span
          >
        </div>
      </div>
      <div class="graph">
        <div class="levels">
          <span
            >{{ t('chartStatistics.observed') }}
            <bdi :title="levels[i].exactObserved">{{ levels[i].observed }}</bdi></span
          >
          <span
            >{{ t('chartStatistics.fitted') }} <bdi :title="levels[i].exactFitted">{{ levels[i].fitted }}</bdi></span
          >
        </div>
        <div class="timeline" @pointerdown="emit('inspect', $event)" @pointermove="emit('inspect', $event)">
          <div v-for="tick in row.ticks" :key="tick.text" class="tick" :style="{ top: tick.top + '%' }">
            <span :title="tick.text">{{ tick.text }}</span>
          </div>
          <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient :id="uid + i" x1="0" x2="0" y1="0" y2="1">
                <stop stop-color="currentColor" stop-opacity=".27" />
                <stop offset="1" stop-color="currentColor" stop-opacity="0" />
              </linearGradient>
            </defs>
            <path :d="row.plot.band" class="band" />
            <path :d="row.plot.wash" :fill="'url(#' + uid + i + ')'" />
            <path :d="row.plot.line" class="line" />
            <path :d="row.plot.marks" class="marks" />
            <path :d="row.plot.fit" class="fitted-line" />
          </svg>
          <div class="guide"></div>
          <template v-if="index >= 0">
            <i class="residual" :style="levels[i].residual"></i>
            <i class="pin" :style="{ top: row.plot.tops[index] + '%' }"></i>
            <i class="pin estimate" :style="{ top: row.plot.fittedTops[index] + '%' }"></i>
          </template>
        </div>
        <history-axis :matched="matched" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue';
import HistoryAxis from '@/components/shared/Chart/HistoryAxis.vue';
import { slotCenter, trendPaths } from '@/components/shared/Chart/historyPaths';
import type { MatchedSeries } from '@/components/shared/Chart/relationshipSources';
import { formatDistinct, formatFit, formatStatistic } from '@/components/shared/Chart/statisticFormat';
import { analyzeTimeTrend } from '@/components/shared/Chart/timeTrend';
import { useTranslation } from '@/composables/useTranslation';

/** Small multiples keep the two native units separate and align them by elapsed UTC time. */
const props = defineProps<{
  matched: MatchedSeries;
  slots: number[];
  slot: number;
  index: number;
  labels: [string, string];
  colors: [string, string];
}>();
const emit = defineEmits<{ inspect: [event: PointerEvent] }>();
const { t } = useTranslation();
const uid = useId();
const hourly = computed(() => props.matched.step === 3600000);
const rows = computed(() =>
  (['x', 'y'] as const).flatMap((axis) => {
    const trend = analyzeTimeTrend(props.matched, axis);
    if (!trend) return [];
    const unit = axis === 'x' ? props.matched.xUnit : props.matched.yUnit;
    const plot = trendPaths(props.slots, props.matched.slots, trend);
    const [low, high] = formatDistinct(trend.min, trend.max, unit);
    const ticks = trend.min.eq(trend.max)
      ? [{ top: 50, text: low }]
      : [
          { top: plot.low, text: low },
          { top: plot.high, text: high },
        ];
    // Preserve fractional codec units when taking the magnitude of a fitted slope.
    const slope = formatStatistic(trend.slope.isLtZero() ? trend.slope.mul(-1) : trend.slope, unit);
    return [
      {
        axis,
        unit,
        trend,
        plot,
        ticks,
        slope: (trend.slope.isGtZero() ? '+' : trend.slope.isLtZero() ? '−' : '') + slope,
        fit: formatFit(trend.rSquared),
        error: formatStatistic(trend.rmse, unit),
        exactSlope: formatStatistic(trend.slope, unit, true),
        exactFit: trend.rSquared ? formatStatistic(trend.rSquared, undefined, true) : '—',
        exactError: formatStatistic(trend.rmse, unit, true),
      },
    ];
  })
);

/** Show the residual only at a real observation. Keep close levels distinguishable as the cursor moves. */
const levels = computed(() =>
  rows.value.map(({ axis, unit, trend, plot }) => {
    const value = props.matched.pairs[props.index]?.[axis];
    const estimate = trend.fitted(props.index);
    if (!value || !estimate) return { observed: '—', fitted: '—' };
    const [observed, fitted] = formatDistinct(value, estimate, unit);
    const a = plot.tops[props.index];
    const b = plot.fittedTops[props.index];
    return {
      observed,
      fitted,
      exactObserved: formatStatistic(value, unit, true),
      exactFitted: formatStatistic(estimate, unit, true),
      residual: { top: Math.min(a, b) + '%', height: Math.abs(a - b) + '%' },
    };
  })
);
</script>

<style scoped lang="scss">
.trend {
  display: grid;
  grid-template-columns: #{'minmax(154px, 20%)'} 1fr;
  gap: 94px;
  align-items: center;
  padding: 10px 0;
  & + .trend {
    border-top: 1px solid var(--rule);
    padding-top: 16px;
  }
}
.summary {
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.name {
  font-size: 14px;
  display: inline-flex;
  gap: 6px;
  align-items: center;
  font-weight: 600;
  color: var(--ink);
}
.name::before {
  content: '';
  display: inline-block;
  width: 9px;
  height: 9px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--series);
}
.slope {
  display: flex;
  align-items: baseline;
  gap: 2px 6px;
  margin: 6px 0 10px;
  flex-wrap: wrap;
  bdi {
    font-size: 20px;
    line-height: 1.2;
    font-weight: 650;
    color: color-mix(in srgb, var(--series) 62%, var(--ink));
  }
}
.fit {
  display: grid;
  gap: 3px;
}
.fit span,
.levels {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.fit bdi,
.levels bdi {
  color: var(--ink);
  font-weight: 600;
}
.graph {
  min-width: 0;
}
.levels {
  margin: 0 0 16px;
  overflow-wrap: anywhere;
}
.timeline {
  position: relative;
  height: 88px;
  background: linear-gradient(to right, var(--rule) 1px, transparent 1px) 0 0/12.5% 100%;
  cursor: crosshair;
  touch-action: pan-y;
  > * {
    pointer-events: none;
  }
}
.tick {
  position: absolute;
  left: 0;
  right: 0;
  border-top: 1px dashed var(--rule);
  span {
    position: absolute;
    right: calc(100% + 8px);
    transform: translateY(-50%);
    font-size: 11px;
    max-width: 84px;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
}
svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  color: var(--series);
  overflow: visible;
}
.band {
  fill: #0bb6ad;
  fill-opacity: 0.13;
}
.line,
.marks,
.fitted-line {
  fill: none;
  stroke: currentColor;
  stroke-width: 2.5;
  vector-effect: non-scaling-stroke;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.marks {
  stroke-width: 4.5;
}
.fitted-line {
  stroke: #079d96;
  stroke-dasharray: 6 5;
  stroke-width: 2;
}
.guide {
  position: absolute;
  left: var(--cursor);
  inset-block: 0;
  border-left: 1px dashed var(--muted);
  opacity: 0.68;
}
.residual {
  position: absolute;
  left: var(--cursor);
  width: 3px;
  transform: translateX(-50%);
  background: linear-gradient(var(--series), #079d96);
  opacity: 0.8;
}
.pin {
  position: absolute;
  left: var(--cursor);
  width: 11px;
  height: 11px;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  border: 2px solid var(--s-color-utility-body);
  background: var(--series);
  box-shadow:
    0 0 0 4px color-mix(in srgb, var(--series) 14%, transparent),
    0 0 10px var(--series);
}
.pin.estimate {
  width: 7px;
  height: 7px;
  border: 1px solid var(--s-color-utility-body);
  transform: translate(-50%, -50%) rotate(45deg);
  background: #079d96;
  border-radius: 1px;
  box-shadow: 0 0 0 3px #079d9633;
}
@media (prefers-reduced-motion: no-preference) {
  svg {
    animation: trace 0.82s cubic-bezier(0.26, 0.7, 0.4, 1) both;
  }
  .trend:nth-child(2) svg {
    animation-delay: 0.09s;
  }
  .band {
    animation: expand 0.7s ease-out 0.32s backwards;
    transform-origin: center;
    transform-box: fill-box;
  }
  .fitted-line {
    animation: fit 0.95s ease-out;
  }
}
@keyframes trace {
  from {
    clip-path: inset(-6px 100% -6px -6px);
  }
  to {
    clip-path: inset(-6px -6px -6px -6px);
  }
}
@keyframes expand {
  from {
    opacity: 0;
    transform: scaleY(0);
  }
}
@keyframes fit {
  from {
    stroke-dashoffset: 44;
  }
}
@container (max-width:680px) {
  .trend {
    grid-template-columns: 1fr;
    gap: 10px;
  }
  .summary,
  .fit,
  .slope {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 4px;
  }
  .fit {
    width: 100%;
  }
  .slope {
    margin: 0;
    font-size: 11px;
  }
  .slope bdi {
    font-size: 16px;
  }
  .graph {
    font-size: 11px;
  }
  .timeline,
  :deep(.dates) {
    margin-left: 78px;
  }
  .tick span {
    max-width: 72px;
    font-size: 10px;
  }
  .timeline {
    height: 70px;
  }
}
</style>
