<template>
  <history-frame
    :series="series"
    windowed
    :label="label"
    :options="options"
    :size="size"
    :playable="playable"
    :description="description"
    :method="hint"
    @choose="chosen = $event"
  >
    <template #controls="{ index, jump }">
      <div class="metrics" :class="{ anomalies }" :style="{ '--series': color }">
        <template v-if="volatility">
          <div class="main">
            <span>{{ t('chartStatistics.volatility') }} σ</span>
            <bdi data-stat="sigma" :title="metricText(volatility[index]?.sigma, unit, true)">{{
              metricText(volatility[index]?.sigma, unit)
            }}</bdi>
          </div>
          <div>
            <span>{{ t('chartStatistics.change') }}</span>
            <bdi data-stat="change" :title="metricText(volatility[index]?.change, unit, true)">{{
              signed(volatility[index]?.change)
            }}</bdi>
          </div>
          <div class="level">
            <span>{{ t('chartStatistics.observed') }}</span>
            <bdi data-stat="level" :title="metricText(series.samples[index]?.value, series.unit, true)">{{
              metricText(series.samples[index]?.value, series.unit)
            }}</bdi>
          </div>
          <button class="jump peak" type="button" :disabled="peak < 0" @click="jump(peak)">
            <span>{{ t('chartStatistics.peak') }} ↗</span>
            <bdi :title="metricText(volatility[peak]?.sigma, unit, true)">{{
              metricText(volatility[peak]?.sigma, unit)
            }}</bdi>
          </button>
          <div class="adjust" role="group" :aria-label="t('chartStatistics.change')">
            <button
              v-for="pct in [false, true]"
              :key="String(pct)"
              type="button"
              :aria-pressed="relative === pct"
              @click="relative = pct"
            >
              {{ pct ? '%' : symbol }}
            </button>
          </div>
        </template>
        <template v-else-if="fences">
          <div class="main" :class="fences[index]?.side">
            <span
              >{{ t('chartStatistics.observed') }}
              {{ fences[index]?.side === 'high' ? '↑' : fences[index]?.side === 'low' ? '↓' : '' }}</span
            >
            <bdi data-stat="level" :title="metricText(series.samples[index]?.value, series.unit, true)">{{
              readings(index).value
            }}</bdi>
          </div>
          <div class="median">
            <span>{{ t('chartStatistics.median') }}</span>
            <bdi data-stat="median" :title="metricText(fences[index]?.median, series.unit, true)">{{
              metricText(fences[index]?.median, series.unit)
            }}</bdi>
          </div>
          <div class="bounds">
            <span>{{ t('chartStatistics.limits') }}</span>
            <bdi data-stat="limits" :title="readings(index, true).limits">{{ readings(index).limits }}</bdi>
          </div>
          <button
            type="button"
            class="jump flags"
            :title="t('chartStatistics.nextFlag')"
            :aria-label="t('chartStatistics.nextFlag') + ' · ' + tally"
            :disabled="!flags.length"
            @click="jump(nextFlag(index))"
          >
            <span>{{ t('chartStatistics.flagged') }} <template v-if="flags.length">→</template></span>
            <bdi>{{ tally }}</bdi>
          </button>
          <div class="adjust" role="group" :aria-label="t('chartStatistics.limits')">
            <button
              v-for="factor in detectors"
              :key="factor"
              type="button"
              :title="factor === 'mad' ? t('chartStatistics.modifiedZ') : undefined"
              :aria-pressed="detector === factor"
              @click="detector = factor"
            >
              {{ factor === 'mad' ? 'MAD' : factor + '× IQR' }}
            </button>
          </div>
        </template>
      </div>
      <div v-if="fences && detector === 'mad'" class="score-line" :class="fences[index]?.side">
        <span
          >{{ t('chartStatistics.modifiedZ') }}
          <bdi data-stat="score" :title="modifiedScore(fences[index], true)">{{
            modifiedScore(fences[index])
          }}</bdi></span
        >
        <span
          >MAD
          <bdi data-stat="mad" :title="metricText(fences[index]?.mad, series.unit, true)">{{
            metricText(fences[index]?.mad, series.unit)
          }}</bdi></span
        >
      </div>
    </template>
    <template #default="{ slots, index, slot, scrub }">
      <metric-plot
        :key="plotKey"
        :series="series"
        :slots="slots"
        :slot="slot"
        :index="index"
        :size="size"
        :color="color"
        :unit="unit"
        :volatility="volatility"
        :fences="fences"
        :has-window="!!available"
        :robust="detector === 'mad'"
        @inspect="scrub"
      />
    </template>
    <template #detail="{ slots, index, slot, scrub, jump, stamp, compare, duration }">
      <volatility-map
        v-if="windows"
        :windows="windows"
        :method="mapMethod"
        :slots="slots"
        :count="series.slots"
        :slot="slot"
        :index="index"
        :size="size"
        :duration="duration"
        @method="mapMethod = $event"
        @compare="compare"
        @inspect="scrub"
      />
      <anomaly-peaks v-else-if="fences" :series="series" :fences="fences" :index="index" :stamp="stamp" @jump="jump" />
    </template>
  </history-frame>
</template>

<script setup lang="ts">
import { computed, ref, toRef } from 'vue';

import AnomalyPeaks from '@/components/shared/Chart/AnomalyPeaks.vue';
import HistoryFrame from '@/components/shared/Chart/HistoryFrame.vue';
import MetricPlot from '@/components/shared/Chart/MetricPlot.vue';
import VolatilityMap from '@/components/shared/Chart/VolatilityMap.vue';
import { volatilityWindows } from '@/components/shared/Chart/changeVolatility';
import { distinctMetrics, metricText, modifiedScore } from '@/components/shared/Chart/metricPaths';
import { outlierFences } from '@/components/shared/Chart/outlierFences';
import type { ClosedSeries } from '@/components/shared/Chart/relationshipSources';
import { useHistoryWindow } from '@/components/shared/Chart/useHistoryCursor';
import { useTranslation } from '@/composables/useTranslation';
import type { FPNumber } from '@/lib/substrate/math';

/** Inspect one series without requiring any other chart to have observations at the same times. */
const props = defineProps<{ series: ClosedSeries; label: string; color: string; anomalies: boolean }>();
const { t } = useTranslation();
const { chosen, options, size } = useHistoryWindow(toRef(props, 'series'));
const relative = ref(false);
const detectors = [1.5, 3, 'mad'] as const;
const mapMethod = ref<'percentile' | 'downside'>('percentile');
const detector = ref<(typeof detectors)[number]>(1.5);
const symbol = computed(() => ('currency' in props.series.unit ? props.series.unit.currency : props.series.unit.token));
const unit = computed(() => (relative.value && !props.anomalies ? undefined : props.series.unit));
const hint = computed(() => {
  const key = props.anomalies ? (detector.value === 'mad' ? 'madHint' : 'anomalyHint') : 'volatilityHint';
  return t('chartStatistics.' + key, { count: size.value });
});
// Both computations are lazy and invalidated by the chart source. Repeated unit and window
// changes only switch references while the same readings are still mounted.
const levels = computed(() => volatilityWindows(props.series, options.value, false));
const percentages = computed(() => volatilityWindows(props.series, options.value, true));
const windows = computed(() => (props.anomalies ? undefined : relative.value ? percentages.value : levels.value));
const volatility = computed(() => windows.value?.get(size.value));
const fences = computed(() => (props.anomalies ? outlierFences(props.series, size.value, detector.value) : undefined));
const playable = computed(() => fences.value ?? volatility.value?.map((point) => point.sigma));
const available = computed(() => playable.value?.filter(Boolean).length ?? 0);
const flags = computed(() => fences.value?.flatMap((f, i) => (f?.side ? [i] : [])) ?? []);
const tally = computed(() => (available.value ? flags.value.length + ' / ' + available.value : '—'));
const plotKey = computed(() => [props.color, size.value, props.anomalies ? detector.value : relative.value].join('-'));
const peak = computed(() => {
  let best = -1;
  let max: FPNumber | undefined;
  volatility.value?.forEach(({ sigma }, i) => {
    if (sigma && (!max || sigma.value.gt(max.value))) {
      max = sigma;
      best = i;
    }
  });
  return best;
});

/** Step in time order and wrap from the last flag to the first. */
function nextFlag(index: number) {
  return flags.value.find((i) => i > index) ?? flags.value[0];
}

/** The compact and detailed readouts use the same exact bounds as the classification. */
function readings(index: number, full = false) {
  const value = props.series.samples[index]?.value;
  const point = fences.value?.[index];
  if (!value || !point) return { value: metricText(value, props.series.unit, full), limits: '—' };
  const amounts = [value, point.lower, point.upper];
  const [level, low, high] = full
    ? amounts.map((v) => metricText(v, props.series.unit, true))
    : distinctMetrics(amounts, props.series.unit);
  return { value: level, limits: point.lower.eq(point.upper) ? low : low + ' – ' + high };
}

/** Make positive changes explicit without giving zero a sign. */
function signed(change?: FPNumber | null) {
  return (change?.isGtZero() ? '+' : '') + metricText(change, unit.value);
}

/** Include both the original level and the available statistic when stepping by keyboard. */
function description(index: number) {
  const sample = props.series.samples[index];
  const unavailable = t('footer.statistics.title.unavailable');
  if (!sample) return unavailable;
  const text = [props.label + ' ' + metricText(sample.value, props.series.unit, true)];
  if (props.anomalies) {
    const fence = fences.value?.[index];
    if (fence) text.push(t('chartStatistics.limits') + ' ' + readings(index, true).limits);
    if (fence?.score) text.push(t('chartStatistics.modifiedZ') + ' ' + modifiedScore(fence));
    if (fence?.side) text.push(t('chartStatistics.flagged'));
  } else {
    const point = volatility.value?.[index];
    if (point?.change) text.push(t('chartStatistics.change') + ' ' + signed(point.change));
    if (point?.sigma) text.push(t('chartStatistics.volatility') + ' ' + metricText(point.sigma, unit.value));
    const field = mapMethod.value;
    if (point?.[field])
      text.push(
        t(field === 'percentile' ? 'chartStatistics.volatilityRank' : 'chartStatistics.downside') +
          ' ' +
          metricText(point[field])
      );
  }
  if (!playable.value?.[index]) text.push(unavailable);
  return text.join(' · ');
}
</script>

<style scoped lang="scss">
.metrics {
  display: grid;
  grid-template-columns: repeat(4, #{'minmax(0,1fr)'}) auto;
  &.anomalies {
    grid-template-columns: #{'minmax(0,1.1fr) minmax(0,1fr) minmax(0,1.7fr) minmax(0,.8fr)'} auto;
  }
  align-items: center;
  gap: 10px clamp(10px, 1.4cqw, 18px);
  margin: 0 0 20px;
  line-height: 1.25;
  font-weight: 600;
  overflow-wrap: anywhere;
  --stat: color-mix(in srgb, var(--series) 60%, var(--ink));
  span,
  bdi {
    display: block;
  }
  bdi {
    margin-top: 3px;
    font-size: 16px;
    color: var(--ink);
  }
  .main bdi {
    font-size: 21px;
    color: var(--stat);
  }
  .low bdi {
    color: color-mix(in srgb, #468eff 65%, var(--ink));
  }
  .high bdi {
    color: color-mix(in srgb, #ff467a 68%, var(--ink));
  }
}
.score-line {
  margin: -8px 0 20px;
  display: flex;
  gap: 8px 22px;
  align-items: baseline;
  flex-wrap: wrap;
  bdi {
    color: var(--ink);
    font-weight: 600;
    margin-inline-start: 4px;
  }
  &.high [data-stat='score'] {
    color: color-mix(in srgb, #fa3c74 65%, var(--ink));
  }
  &.low [data-stat='score'] {
    color: color-mix(in srgb, #467efb 65%, var(--ink));
  }
}
button {
  color: inherit;
  font: inherit;
  background: none;
  border: 0;
  border-radius: 8px;
  padding: 0;
  text-align: start;
  cursor: pointer;
  &:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 3px;
  }
  &:disabled {
    cursor: default;
  }
}
.jump:not(:disabled) {
  span {
    color: var(--stat);
  }
  &:hover bdi {
    color: var(--stat);
  }
}
.adjust {
  display: flex;
  gap: 3px;
  margin-inline-start: auto;
  padding: 3px;
  background: color-mix(in srgb, var(--muted) 7%, transparent);
  border-radius: 10px;
  button {
    min-width: 33px;
    padding: 7px 10px;
    text-align: center;
    &[aria-pressed='true'] {
      background: var(--s-color-utility-body);
      box-shadow: 0 2px 5px #33103318;
      color: var(--stat);
    }
  }
}
@container (max-width:720px) {
  .metrics,
  .metrics.anomalies {
    font-size: 11px;
    grid-template-columns: #{'minmax(0, 1fr)'} auto;
    bdi {
      font-size: 13px;
    }
    .main bdi {
      font-size: 16px;
    }
    .adjust {
      grid-row: 1;
      grid-column: 2;
    }
    .bounds,
    .level {
      grid-row: 3;
      grid-column: 1/-1;
      display: flex;
      align-items: baseline;
      gap: 6px;
      flex-wrap: wrap;
    }
    .jump {
      text-align: end;
    }
  }
}
@container (max-width:430px) {
  .metrics.anomalies {
    grid-template-columns: repeat(2, #{'minmax(0,1fr)'});
    .adjust {
      grid-row: 1;
      grid-column: 1/-1;
      width: 100%;
      button {
        flex: 1;
      }
    }
    .median {
      text-align: end;
    }
    .bounds {
      grid-column: 1;
      display: block;
    }
    .flags {
      grid-row: 3;
      grid-column: 2;
    }
    .main bdi {
      font-size: 14px;
    }
  }
  .score-line {
    font-size: 11px;
    justify-content: space-between;
  }
}
@container (max-width:375px) {
  .metrics .adjust button {
    padding: 6px;
    font-size: 10px;
  }
}
</style>
