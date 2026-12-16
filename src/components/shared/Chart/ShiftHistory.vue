<template>
  <history-frame
    class="shifts"
    :series="series"
    windowed
    :options="options"
    :size="size"
    :playable="playable"
    :label="label + ' · ' + t('chartStatistics.shifts')"
    :description="description"
    :method="t('chartStatistics.shiftHint', { count: size }) + ' ' + t('chartStatistics.runHint')"
    @choose="chosen = $event"
  >
    <template #controls="{ index, jump }">
      <div class="summary">
        <div v-for="side in lines" :key="side" :class="side">
          <span>{{ t(side === 'recent' ? 'chartStatistics.recentSigma' : 'chartStatistics.priorSigma') }}</span>
          <bdi :data-stat="side" :title="amount(point(index)?.[side], true)">{{ amount(point(index)?.[side]) }}</bdi>
        </div>
        <div class="ratio" :class="point(index)?.phase">
          <span>{{ t('chartStatistics.sigmaRatio') }}</span>
          <bdi data-stat="ratio" :title="shiftRatio(point(index), factor, true)">{{
            shiftRatio(point(index), factor)
          }}</bdi>
        </div>
        <button
          v-for="phase in directions"
          :key="phase"
          type="button"
          class="jump"
          :class="phase"
          :title="t('chartStatistics.nextFlag')"
          :disabled="!analysis[phase]"
          @click="jump(next(phase, index))"
        >
          <span>{{ phase === 'high' ? '↑' : '↓' }} {{ phaseName(phase) }}</span>
          <bdi :data-stat="phase">{{ analysis.tests ? analysis[phase] + ' / ' + analysis.tests : '—' }}</bdi>
        </button>
        <div class="settings">
          <div class="scales">
            <button
              v-for="mode in scales"
              :key="mode"
              type="button"
              :data-scale="mode"
              :aria-pressed="scale === mode"
              :title="mode === 'log' ? t('chartStatistics.logScaleHint') : undefined"
              @pointerdown.prevent
              @click="scale = mode"
            >
              {{ t(mode === 'linear' ? 'chartStatistics.linearScale' : 'chartStatistics.logScale') }}
            </button>
          </div>
          <div class="factors" role="group" :aria-label="t('chartStatistics.limits')">
            <button
              v-for="n in factors"
              :key="n"
              type="button"
              :aria-pressed="n === factor"
              @pointerdown.prevent
              @click="factor = n"
            >
              {{ n }}×
            </button>
          </div>
        </div>
      </div>
    </template>
    <template #default="{ index, slot, slots, scrub }">
      <shift-plot
        :key="size + scale"
        :log="scale === 'log'"
        :series="series"
        :points="analysis.points"
        :runs="analysis.runs"
        :size="size"
        :index="index"
        :slot="slot"
        :slots="slots"
        @inspect="scrub"
      />
    </template>
    <template #detail="{ index, jump, stamp, duration }">
      <p v-if="!analysis.tests" class="notice">{{ t('chartStatistics.insufficient') }}</p>
      <div v-else-if="longest.length" class="runs">
        <strong>{{ t('chartStatistics.longestRuns') }}</strong>
        <button
          v-for="run in longest"
          :key="run.start"
          type="button"
          :data-start="run.start"
          :data-end="run.end"
          :data-phase="run.phase"
          class="run"
          :class="run.phase"
          :aria-current="index >= run.start && index <= run.end"
          :aria-label="[phaseName(run.phase), duration(run.length), dates(run, stamp)].join(' · ')"
          @click="jump(run.start)"
        >
          <b
            ><span>{{ run.phase === 'high' ? '↑' : '↓' }}</span> {{ duration(run.length) }}</b
          >
          <i><i :style="{ width: run.width + '%' }"></i></i>
          <bdi dir="ltr">{{ dates(run, stamp) }}</bdi>
        </button>
      </div>
    </template>
  </history-frame>
</template>
<script setup lang="ts">
import { computed, ref, toRef } from 'vue';

import HistoryFrame from '@/components/shared/Chart/HistoryFrame.vue';
import ShiftPlot from '@/components/shared/Chart/ShiftPlot.vue';
import { metricText } from '@/components/shared/Chart/metricPaths';
import type { ClosedSeries } from '@/components/shared/Chart/relationshipSources';
import { longestShifts, shiftRatio } from '@/components/shared/Chart/shiftPaths';
import { useHistoryWindow } from '@/components/shared/Chart/useHistoryCursor';
import { volatilityShifts, type ShiftRun } from '@/components/shared/Chart/volatilityShifts';
import { useTranslation } from '@/composables/useTranslation';
import type { FPNumber } from '@/lib/substrate/math';

/** Compare two consecutive windows of changes and let the user inspect sustained volatility shifts. */
const props = defineProps<{ series: ClosedSeries; label: string }>();
const { t } = useTranslation();
const { chosen, size, options } = useHistoryWindow(toRef(props, 'series'), 1, 2);
const lines = ['recent', 'prior'] as const;
const scales = ['linear', 'log'] as const;
const scale = ref<(typeof scales)[number]>('linear');
const factors = [1.5, 2, 3] as const;
const factor = ref<(typeof factors)[number]>(2);
const directions = ['high', 'low'] as const;
// Switching back to a threshold reuses its result until the series or window changes.
const scans = factors.map((n) => computed(() => volatilityShifts(props.series, size.value, n)));
const analysis = computed(() => scans[factors.indexOf(factor.value)].value);
const longest = computed(() => longestShifts(analysis.value.runs));
// Changing only the threshold should preserve the current UTC slot.
const playable = computed<boolean[]>((previous) => {
  const valid = analysis.value.points.map((p) => p.phase !== null);
  return previous?.length === valid.length && valid.every((test, i) => test === previous[i]) ? previous : valid;
});

/** A gap has no sample at the selected UTC timestamp. */
function point(index: number) {
  return analysis.value.points[index];
}

/** Report both window deviations in the same display units as their source chart. */
function amount(value?: FPNumber | null, full = false) {
  return metricText(value, props.series.unit, full);
}

/** Keep volatility direction independent of the signed change in the source. */
function phaseName(phase: ShiftRun['phase']) {
  return t(phase === 'high' ? 'chartStatistics.highShift' : 'chartStatistics.lowShift');
}

/** Move to the next flagged interval in the requested direction, wrapping at the end. */
function next(phase: ShiftRun['phase'], index: number) {
  const { points } = analysis.value;
  const match = points.findIndex((p, i) => i > index && p.phase === phase);
  return match >= 0 ? match : points.findIndex((p) => p.phase === phase);
}

/** A run spans the UTC labels of the comparisons, including both endpoints. */
function dates(run: ShiftRun, stamp: (time: number) => string) {
  const start = stamp(props.series.samples[run.start].timestamp);
  return start + (run.start === run.end ? '' : ' – ' + stamp(props.series.samples[run.end].timestamp)) + ' UTC';
}

/** Announce both deviations and the unambiguous direction at each keyboard position. */
function description(index: number) {
  const p = point(index);
  if (!p) return t('footer.statistics.title.unavailable');
  const labels = [
    t('chartStatistics.change') + ' ' + amount(p.change),
    t('chartStatistics.recentSigma') + ' ' + amount(p.recent),
    t('chartStatistics.priorSigma') + ' ' + amount(p.prior),
    t('chartStatistics.sigmaRatio') + ' ' + shiftRatio(p, factor.value),
  ];
  if (!p.phase) labels.push(t('chartStatistics.noBaseline'));
  else if (p.phase !== 'steady') labels.push(phaseName(p.phase));
  return labels.join(' · ');
}
</script>

<style scoped lang="scss">
.shifts {
  --hot: #ed3686;
  --cool: #039fa9;
  --current: #8454f4;
  --previous: #168fbb;
}
.high {
  --tone: var(--hot);
}
.low {
  --tone: var(--cool);
}
button {
  padding: 0;
  color: inherit;
  font: inherit;
  cursor: pointer;
  border: 0;
  background: none;
  border-radius: 8px;
  &:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  &:disabled {
    cursor: default;
  }
}
.summary {
  display: grid;
  grid-template-columns: repeat(5, #{'minmax(0, 1fr)'}) auto;
  align-items: center;
  gap: 10px;
  line-height: 1.3;
  overflow-wrap: anywhere;
  font-weight: 600;
  bdi {
    display: block;
    font-size: 17px;
    color: var(--ink);
    margin-top: 3px;
  }
}
.recent span::before,
.prior span::before {
  display: inline-block;
  content: '';
  width: 15px;
  margin-inline-end: 6px;
  vertical-align: middle;
  border-top: 3px solid var(--current);
}
.prior span::before {
  border-top: 2px dashed var(--previous);
}
.ratio bdi,
.jump:enabled span,
.jump:enabled:hover bdi {
  color: color-mix(in srgb, var(--tone, var(--ink)) 70%, var(--ink));
}
.jump {
  text-align: start;
}
.settings {
  display: grid;
  gap: 3px;
}
.scales,
.factors {
  display: flex;
  padding: 3px;
  gap: 1px;
  border-radius: 11px;
  background: color-mix(in srgb, var(--muted) 7%, transparent);
  button {
    flex: 1 1 auto;
    padding: 5px 9px;
    &[aria-pressed='true'] {
      color: color-mix(in srgb, var(--accent) 65%, var(--ink));
      background: var(--s-color-utility-body);
      box-shadow: 0 2px 5px #33103318;
    }
  }
}
.factors button {
  white-space: nowrap;
}
.runs {
  border-top: 1px solid var(--rule);
  margin-top: 12px;
  padding-top: 12px;
  strong {
    display: block;
    margin-bottom: 5px;
    color: var(--ink);
  }
}
.run {
  display: grid;
  width: 100%;
  grid-template-columns: #{'minmax(100px, auto)'} 1fr 222px;
  align-items: center;
  text-align: start;
  gap: 12px;
  padding: 5px 8px;
  min-height: 32px;
  &:hover,
  &[aria-current='true'] {
    background: color-mix(in srgb, var(--tone) 7%, transparent);
    color: var(--ink);
  }
  b {
    color: var(--ink);
  }
  span {
    color: var(--tone);
    font-size: 15px;
    margin-inline-end: 4px;
  }
  i {
    display: block;
    border-radius: 4px;
    height: 6px;
    background: var(--rule);
    i {
      background: linear-gradient(90deg, color-mix(in srgb, var(--tone) 38%, transparent), var(--tone));
      transform-origin: left;
    }
  }
  bdi {
    text-align: end;
    &::after {
      content: ' ↗';
    }
  }
}
.notice {
  margin-top: 12px;
}
@media (prefers-reduced-motion: no-preference) {
  .run i i {
    animation: extend 0.56s ease-out backwards;
    transition: width 0.22s;
  }
}
@keyframes extend {
  from {
    transform: scaleX(0);
  }
}
@container (max-width: 800px) {
  .summary {
    grid-template-columns: repeat(3, #{'minmax(0, 1fr)'});
    font-size: 11px;
    gap: 12px 6px;
    bdi {
      font-size: 14px;
    }
  }
  .settings button {
    padding: 5px 2px;
  }
}
@container (max-width: 520px) {
  .run {
    grid-template-columns: auto 1fr;
    font-size: 11px;
    padding: 6px 4px;
    gap: 4px;
    bdi {
      overflow-wrap: anywhere;
    }
    > i {
      grid-column: 1/-1;
      grid-row: 2;
      height: 4px;
      i {
        height: 4px;
      }
    }
  }
}
@container (max-width: 320px) {
  .run bdi::after {
    content: none;
  }
}
</style>
