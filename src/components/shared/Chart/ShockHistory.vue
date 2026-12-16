<template>
  <history-frame
    class="shocks"
    :series="series"
    :label="label + ' · ' + t('chartStatistics.shocks')"
    :options="options"
    :size="size"
    :playable="eligible"
    :description="description"
    :method="t('chartStatistics.shockHint', { count: size })"
    windowed
    @choose="chosen = $event"
  >
    <template #controls="{ index, jump }">
      <div class="summary">
        <div :class="['change', points[index]?.side]">
          <span>{{ t('chartStatistics.change') }} Δ</span>
          <bdi data-stat="change" :title="amount(points[index]?.change, true)">{{
            shockLabels(points[index], series.unit).change
          }}</bdi>
        </div>
        <div>
          <span class="prior">{{ t('chartStatistics.priorRms') }}</span>
          <bdi data-stat="prior" :title="amount(points[index]?.prior, true)">{{ amount(points[index]?.prior) }}</bdi>
        </div>
        <div>
          <span>{{ t(points[index]?.prior ? 'chartStatistics.moveSize' : 'chartStatistics.noBaseline') }}</span>
          <bdi data-stat="multiple" :title="shockMultiple(points[index], factor, true)">{{
            shockMultiple(points[index], factor)
          }}</bdi>
        </div>
        <button
          type="button"
          class="flags"
          :disabled="!flags.length"
          :aria-label="t('chartStatistics.nextFlag') + ' · ' + count"
          :title="t('chartStatistics.nextFlag')"
          @click="jump(next(index))"
        >
          <span>{{ t('chartStatistics.flagged') }} <template v-if="flags.length">→</template></span>
          <bdi>{{ count }}</bdi>
        </button>
        <div class="preferences">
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
              :aria-label="n + '× ' + t('chartStatistics.priorRms')"
              @pointerdown.prevent
              @click="factor = n"
            >
              {{ n }}×
            </button>
          </div>
        </div>
      </div>
    </template>
    <template #default="{ slots, index, slot, scrub }">
      <shock-plot
        :key="size + '-' + factor"
        :log="scale === 'log'"
        :series="series"
        :points="points"
        :slots="slots"
        :slot="slot"
        :index="index"
        @inspect="scrub"
      />
    </template>
    <template #detail="{ index, jump }">
      <div v-if="tests" class="breakdown">
        <component
          :is="entry.direction ? 'button' : 'span'"
          v-for="entry in breakdown(index)"
          :key="entry.name"
          :class="entry.name"
          :type="entry.direction ? 'button' : undefined"
          :disabled="entry.direction && !entry.events.length"
          :aria-label="
            entry.events.length
              ? t('chartStatistics.nextFlag') + ' · ' + entry.label + ' ' + shareText(entry.value)
              : undefined
          "
          @click="entry.events.length && jump(next(index, entry.events))"
        >
          <i></i>
          <span>{{ entry.label }} <template v-if="entry.events.length">→</template></span>
          <bdi :data-stat="entry.name" :title="shareText(entry.value, true)">{{ shareText(entry.value) }}</bdi>
        </component>
      </div>
      <p v-if="!tests" class="notice">{{ t('chartStatistics.insufficient') }}</p>
      <p v-else class="note">
        {{ t('chartStatistics.shockShareHint') }}
        <template v-if="scale === 'log'">{{ t('chartStatistics.logScaleHint') }}</template>
      </p>
    </template>
  </history-frame>
</template>

<script setup lang="ts">
import { computed, ref, toRef } from 'vue';

import HistoryFrame from '@/components/shared/Chart/HistoryFrame.vue';
import ShockPlot from '@/components/shared/Chart/ShockPlot.vue';
import { metricText, shareText } from '@/components/shared/Chart/metricPaths';
import type { ClosedSeries } from '@/components/shared/Chart/relationshipSources';
import { shockAnalysis } from '@/components/shared/Chart/shockAnalysis';
import { shockLabels, shockMultiple, shockShares } from '@/components/shared/Chart/shockPaths';
import { useHistoryWindow } from '@/components/shared/Chart/useHistoryCursor';
import { useTranslation } from '@/composables/useTranslation';
import type { FPNumber } from '@/lib/substrate/math';

/** One adaptive baseline per metric and smoothing length. Factor changes preserve the inspected UTC slot. */
const props = defineProps<{ series: ClosedSeries; label: string }>();
const { t } = useTranslation();
const { chosen, size, options } = useHistoryWindow(toRef(props, 'series'));
const scales = ['linear', 'log'] as const;
const scale = ref<(typeof scales)[number]>('linear');
const factors = [2, 3, 4] as const;
const factor = ref<(typeof factors)[number]>(2);
const points = computed(() => shockAnalysis(props.series, size.value, factor.value));
const eligible = computed<boolean[]>((previous) => {
  const valid = points.value.map((point) => point.prior !== null);
  if (previous?.length === valid.length && valid.every((entry, i) => previous[i] === entry)) return previous;
  return valid;
});
const flags = computed(() => points.value.flatMap((point, i) => (point.side ? [i] : [])));
const tests = computed(() => eligible.value.filter(Boolean).length);
const count = computed(() => (tests.value ? flags.value.length + ' / ' + tests.value : '—'));

/** Visit each flagged observation in UTC order, including changes from a zero baseline. */
function next(index: number, events = flags.value) {
  return events.find((i) => i > index) ?? events[0];
}

const up = computed(() => flags.value.filter((i) => points.value[i].side === 'high'));
const down = computed(() => flags.value.filter((i) => points.value[i].side === 'low'));

/** Let users navigate either direction directly from the contribution legend. */
function breakdown(index: number) {
  const shares = shockShares(points.value[index]);
  return [
    { name: 'up', direction: true, events: up.value, value: shares.up, label: t('chartStatistics.upShocks') },
    { name: 'other', direction: false, events: [], value: shares.other, label: t('chartStatistics.otherMoves') },
    { name: 'down', direction: true, events: down.value, value: shares.down, label: t('chartStatistics.downShocks') },
  ];
}

/** Format a level or change in the selected chart's natural display unit. */
function amount(value?: FPNumber | null, full = false) {
  return metricText(value, props.series.unit, full);
}

/** Expose the chart and contribution breakdown on the keyboard timeline. */
function description(index: number) {
  const sample = props.series.samples[index];
  if (!sample) return t('footer.statistics.title.unavailable');
  const point = points.value[index];
  const text = [props.label + ' ' + amount(sample.value, true)];
  if (point.change) text.push(t('chartStatistics.change') + ' ' + shockLabels(point, props.series.unit).change);
  if (point.prior) {
    text.push(
      t('chartStatistics.priorRms') + ' ' + amount(point.prior),
      t('chartStatistics.limits') + ' ±' + amount(point.limit)
    );
    if (point.multiple) text.push(t('chartStatistics.moveSize') + ' ' + shockMultiple(point, factor.value));
    if (point.side) text.push(t('chartStatistics.flagged'));
  } else text.push(t('chartStatistics.noBaseline'));
  if (point.rms) text.push('RMS ' + amount(point.rms));
  if (point.upShare) {
    for (const entry of breakdown(index)) text.push(entry.label + ' ' + shareText(entry.value));
  }
  return text.join(' · ');
}
</script>

<style scoped lang="scss">
.shocks {
  --up: #009f91;
  --down: #f43f76;
  --other: #9075ef;
  --band: #8361ed;
}
.prior::before {
  content: '';
  display: inline-block;
  vertical-align: middle;
  width: 16px;
  border-top: 2px solid var(--band);
  margin-inline-end: 5px;
}
.shocks:has(.breakdown button.up:enabled:is(:hover, :focus-visible)) :deep(.bands path:not(.up)),
.shocks:has(.breakdown button.down:enabled:is(:hover, :focus-visible)) :deep(.bands path:not(.down)) {
  opacity: 0.19;
}
.breakdown {
  display: flex;
  justify-content: center;
  align-items: stretch;
  flex-wrap: wrap;
  gap: 4px 10px;
  font-size: 11px;
  .up {
    --tone: var(--up);
  }
  .other {
    --tone: var(--other);
  }
  .down {
    --tone: var(--down);
  }
  > * {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 8px;
  }
  i {
    background: var(--tone);
    width: 9px;
    height: 9px;
    border-radius: 3px;
    flex-shrink: 0;
  }
  button:enabled {
    background: color-mix(in srgb, var(--tone) 7%, transparent);
    &:hover {
      background: color-mix(in srgb, var(--tone) 15%, transparent);
    }
  }
  bdi {
    color: var(--ink);
    font-weight: 650;
  }
}
.summary {
  display: grid;
  grid-template-columns: repeat(4, #{'minmax(0, 1fr)'}) #{'minmax(0, max-content)'};
  gap: 10px 14px;
  align-items: center;
  font-weight: 600;
  overflow-wrap: anywhere;
  span,
  bdi {
    display: block;
  }
  bdi {
    margin-top: 4px;
    font-size: 16px;
    color: var(--ink);
  }
  .change bdi {
    font-size: 20px;
  }
  .high bdi {
    color: color-mix(in srgb, var(--up) 66%, var(--ink));
  }
  .low bdi {
    color: color-mix(in srgb, var(--down) 66%, var(--ink));
  }
}
button {
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
  &:disabled {
    cursor: default;
  }
  &:focus-visible {
    outline: 2px solid var(--accent);
  }
}
.flags {
  text-align: start;
  &:enabled span,
  &:enabled:hover bdi {
    color: color-mix(in srgb, var(--accent) 60%, var(--ink));
  }
}
.preferences {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
}
.scales button {
  min-width: 0;
}
.scales,
.factors {
  max-width: 100%;
  overflow-wrap: anywhere;
  display: flex;
  gap: 3px;
  background: color-mix(in srgb, var(--muted) 7%, transparent);
  padding: 3px;
  border-radius: 11px;
  button {
    flex: 1 1 auto;
    padding: 8px 9px;
    &:hover {
      color: var(--ink);
    }
    &[aria-pressed='true'] {
      color: color-mix(in srgb, var(--accent) 60%, var(--ink));
      background: var(--s-color-utility-body);
      box-shadow: 0 2px 5px #33103318;
    }
  }
}
.note,
.notice {
  margin: 12px 0 -6px;
  line-height: 1.45;
}
.notice {
  color: var(--ink);
}
@container (max-width:740px) {
  .summary {
    font-size: 11px;
    grid-template-columns: repeat(2, #{'minmax(0, 1fr)'});
    bdi {
      font-size: 14px;
    }
    .change bdi {
      font-size: 16px;
    }
    > :nth-child(even) {
      text-align: end;
    }
  }
  .breakdown {
    display: grid;
    grid-template-columns: repeat(3, #{'minmax(0,1fr)'});
    gap: 4px;
    > * {
      display: grid;
      grid-template-rows: auto 1fr auto;
      justify-items: center;
      text-align: center;
      padding-inline: 3px;
      overflow-wrap: anywhere;
    }
  }
  .preferences {
    grid-area: 1 / 1 / 2 / -1;
  }
  .note,
  .notice {
    font-size: 11px;
  }
}
</style>
