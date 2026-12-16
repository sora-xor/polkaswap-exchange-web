<template>
  <history-frame
    v-if="row"
    class="joint"
    windowed
    :series="row"
    :offset="lag"
    :options="options"
    :size="size"
    :playable="playable"
    :description="description"
    :label="labels.join(' × ')"
    :method="t('chartStatistics.moveHint') + ' ' + t('chartStatistics.jointHint')"
    @choose="chosen = $event"
  >
    <template #controls="{ index, jump }">
      <div class="summary">
        <button
          class="joint-jump"
          type="button"
          :disabled="!row.both"
          :title="t('chartStatistics.nextFlag')"
          :aria-label="t('chartStatistics.joint') + ' · ' + t('chartStatistics.nextFlag') + ' · ' + tally"
          @click="jump(next(index))"
        >
          <span>{{ t('chartStatistics.joint') }} <template v-if="row.both">→</template></span>
          <bdi data-stat="both">{{ tally }}</bdi>
        </button>
        <div>
          <span>{{ t('chartStatistics.jointExpected') }}</span>
          <bdi data-stat="expected" :title="decimal(row.expected, true)">{{ decimal(row.expected) }}</bdi>
        </div>
        <div :title="t('chartStatistics.liftHint')">
          <span>{{ t('chartStatistics.lift') }}</span>
          <bdi data-stat="lift" :title="liftLabel(row.lift, true)">{{ liftLabel(row.lift) }}</bdi>
        </div>
        <div>
          <span>{{ t('chartStatistics.sameDirection') }}</span>
          <bdi data-stat="aligned">{{ row.both ? row.aligned + ' / ' + row.both : '—' }}</bdi>
        </div>
        <div :title="t('chartStatistics.phiHint')">
          <span>φ</span>
          <bdi data-stat="phi" :title="decimal(row.phi, true)">{{ row.phi ? formatCoefficient(row.phi) : '—' }}</bdi>
        </div>
        <div class="factors" role="group" :aria-label="t('chartStatistics.limits')">
          <button
            v-for="n in factors"
            :key="n"
            type="button"
            :aria-pressed="n === factor"
            :aria-label="n + '× ' + t('chartStatistics.priorRms')"
            @click="factor = n"
          >
            {{ n }}×
          </button>
        </div>
      </div>
    </template>
    <template #default="{ slots, slot, index, scrub }">
      <joint-plot
        :key="[size, factor, lag].join('-')"
        :labels="labels"
        :series="row"
        :slots="slots"
        :slot="slot"
        :index="index"
        :factor="factor"
        @inspect="scrub"
      />
    </template>
    <template #detail="{ duration }">
      <div class="profile">
        <div class="legend">
          <strong>{{ t('chartStatistics.offset') }}</strong>
          <bdi data-stat="offset">{{ offsetLabel(lag, duration) }}</bdi>
          <span>{{ t('chartStatistics.joint') }}</span>
          <span>{{ t('chartStatistics.jointExpected') }}</span>
        </div>
        <div class="offsets" dir="ltr" role="group" :aria-label="t('chartStatistics.offset')">
          <button
            v-for="(item, i) in profile"
            :key="item.lag"
            type="button"
            :data-lag="item.lag"
            :aria-pressed="lag === item.lag"
            :title="offsetDescription(item, duration)"
            :aria-label="offsetDescription(item, duration)"
            @click="lag = item.lag"
          >
            <bdi>{{ item.tests ? item.both : '—' }}</bdi>
            <span class="column">
              <i v-if="item.tests" :style="{ height: item.height + '%', animationDelay: i * 45 + 'ms' }"></i>
              <em v-if="item.marker != null" :style="{ bottom: item.marker + '%' }"></em>
            </span>
            <bdi>{{ signedOffset(item.lag) }}</bdi>
          </button>
        </div>
      </div>
      <p v-if="!row.tests" class="notice">{{ t('chartStatistics.insufficient') }}</p>
      <p class="help">{{ t('chartStatistics.liftHint') }} {{ t('chartStatistics.phiHint') }}</p>
    </template>
  </history-frame>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';

import HistoryFrame from '@/components/shared/Chart/HistoryFrame.vue';
import JointPlot from '@/components/shared/Chart/JointPlot.vue';
import { jointProfile, jointTimeline, liftLabel } from '@/components/shared/Chart/jointPaths';
import { jointShocks } from '@/components/shared/Chart/jointShocks';
import type { ClosedSeries } from '@/components/shared/Chart/relationshipSources';
import { shockLabels, shockMultiple } from '@/components/shared/Chart/shockPaths';
import { formatCoefficient, formatStatistic } from '@/components/shared/Chart/statisticFormat';
import { useHistoryWindow } from '@/components/shared/Chart/useHistoryCursor';
import { useTranslation } from '@/composables/useTranslation';
import type { FPNumber } from '@/lib/substrate/math';

/** Joint events compare independent shock histories. Selecting a lag reuses all seven summaries. */
const props = defineProps<{ x: ClosedSeries; y: ClosedSeries; slots: number; labels: [string, string] }>();
const { t } = useTranslation();
const grid = computed(() => ({ slots: props.slots, step: props.x.step }));
const { chosen, size, options } = useHistoryWindow(grid, 2);
const factors = [2, 3, 4] as const;
const factor = ref<(typeof factors)[number]>(2);
const lag = ref(0);
// Retain at most three lazy calculations, each invalidated by either chart or the smoothing length.
const byFactor = factors.map((n) => computed(() => jointShocks(props.x, props.y, size.value, n)));
const results = computed(() => byFactor[factor.value - 2].value);
const row = computed(() => jointTimeline(results.value[lag.value + 3]));
const profile = computed(() => jointProfile(results.value));
const playable = computed(() => row.value.pairs.map((pair) => pair.eligible));
const flagged = computed(() => row.value.pairs.flatMap((pair, i) => (pair.same !== null ? [i] : [])));
const tally = computed(() => (row.value.tests ? row.value.both + ' / ' + row.value.tests : '—'));

/** Visit co-occurrences in chronological order, wrapping after the last one. */
function next(index: number) {
  return flagged.value.find((i) => i > index) ?? flagged.value[0];
}

/** Counts expected under independence and the detailed coefficient have no currency or percent sign. */
function decimal(value: FPNumber | null, full = false) {
  return value ? formatStatistic(value, undefined, full) : '—';
}

/** Signs are relative to the first metric. */
function signedOffset(n: number) {
  return n > 0 ? '+' + n : n < 0 ? '−' + Math.abs(n) : '0';
}

/** Use the page's active hourly or daily unit for the selected offset. */
function offsetLabel(n: number, duration: (n: number) => string) {
  return (n > 0 ? '+' : n < 0 ? '−' : '') + duration(Math.abs(n));
}

/** Make sample size and the expected count available on every offset, including empty ones. */
function offsetDescription(item: ReturnType<typeof jointProfile>[number], duration: (n: number) => string) {
  return [
    offsetLabel(item.lag, duration),
    t('chartStatistics.joint') + ' ' + (item.tests ? item.both + ' / ' + item.tests : '—'),
    t('chartStatistics.jointExpected') + ' ' + decimal(item.expected),
  ].join(' · ');
}

/** Keyboard navigation reads both changes and the flag status for this exact pair. */
function description(index: number) {
  const { pairs, xUnit, yUnit } = row.value;
  const pair = pairs[index];
  if (!pair) return t('footer.statistics.title.unavailable');
  const text = [pair.left, pair.right].map((point, i) =>
    [
      props.labels[i],
      shockLabels(point, i ? yUnit : xUnit).change,
      shockMultiple(point, factor.value),
      point.side ? t('chartStatistics.flagged') : '',
    ]
      .join(' ')
      .trim()
  );
  if (!pair.eligible) text.push(t('chartStatistics.noBaseline'));
  else if (pair.same !== null) text.push(t('chartStatistics.joint'));
  return text.join(' · ');
}
</script>

<style scoped lang="scss">
button {
  color: inherit;
  font: inherit;
  border: 0;
  background: none;
  border-radius: 9px;
  cursor: pointer;
  padding: 0;
  &:disabled {
    cursor: default;
  }
  &:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
}
.summary {
  display: grid;
  grid-template-columns: 1.45fr 1fr 0.88fr 1.32fr 0.85fr auto;
  align-items: center;
  gap: 10px 12px;
  overflow-wrap: anywhere;
  font-weight: 600;
  line-height: 1.3;
  bdi {
    display: block;
    font-size: 17px;
    color: var(--ink);
    margin-top: 3px;
  }
}
.joint-jump {
  text-align: start;
  &[disabled] {
    color: var(--muted);
  }
  &:enabled span {
    color: color-mix(in srgb, var(--accent) 72%, var(--ink));
  }
  bdi {
    font-size: 20px;
  }
  &:enabled:hover bdi {
    color: var(--accent);
  }
}
.factors {
  display: flex;
  background: color-mix(in srgb, var(--muted) 7%, transparent);
  padding: 3px;
  border-radius: 11px;
  gap: 2px;
  button {
    flex: 1;
    padding: 8px 10px;
    &[aria-pressed='true'] {
      color: color-mix(in srgb, var(--accent) 60%, var(--ink));
      background: var(--s-color-utility-body);
      box-shadow: 0 2px 5px #33103318;
    }
  }
}
.profile {
  display: flex;
  align-items: center;
  gap: 18px;
  margin: 15px 0;
}
.legend {
  display: grid;
  gap: 4px;
  font-size: 11px;
  min-width: 108px;
  max-width: 28%;
  overflow-wrap: anywhere;
  strong {
    color: var(--ink);
    font-size: 12px;
  }
  bdi {
    margin-bottom: 3px;
  }
  span {
    display: flex;
    align-items: center;
    gap: 5px;
  }
  span::before {
    content: '';
    width: 13px;
    border-top: 5px solid var(--violet);
  }
  span:last-child::before {
    border-top: 2px solid var(--ink);
  }
}
.offsets {
  display: grid;
  grid-template-columns: repeat(7, #{'minmax(0,1fr)'});
  gap: 4px;
  flex: 1;
  width: 100%;
  button {
    padding: 6px 0;
    display: grid;
    justify-items: center;
    gap: 4px;
    &:hover {
      background: color-mix(in srgb, var(--violet) 5%, transparent);
    }
    &[aria-pressed='true'] {
      color: var(--ink);
      background: color-mix(in srgb, var(--violet) 10%, transparent);
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--violet) 40%, transparent);
    }
    bdi:first-child {
      font-weight: 650;
      color: var(--ink);
    }
  }
}
.column {
  position: relative;
  width: 100%;
  height: 42px;
  border-bottom: 1px solid color-mix(in srgb, var(--muted) 24%, transparent);
  i,
  em {
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
  }
  i {
    bottom: 0;
    width: 58%;
    max-width: 54px;
    background: linear-gradient(0deg, var(--violet), #ca58ea);
    border-radius: 4px 4px 0 0;
    transform-origin: bottom;
  }
  em {
    width: 76%;
    max-width: 66px;
    border-top: 2px solid var(--ink);
  }
}
.help,
.notice {
  line-height: 1.45;
  margin: 10px 0 -5px;
}
.notice {
  color: var(--ink);
}
@media (prefers-reduced-motion: no-preference) {
  .column i {
    animation: build 0.6s cubic-bezier(0.19, 0.7, 0.2, 1) backwards;
    transition: height 0.26s;
  }
  .column em {
    transition: bottom 0.26s;
  }
}
@keyframes build {
  from {
    transform: translateX(-50%) scaleY(0);
  }
}
@container (max-width:710px) {
  .summary {
    grid-template-columns: repeat(3, #{'minmax(0,1fr)'});
    font-size: 11px;
    gap: 10px 6px;
    bdi {
      font-size: 14px;
    }
  }
  .factors button {
    padding: 7px 2px;
  }
}
@container (max-width:580px) {
  .profile {
    display: block;
    font-size: 11px;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    max-width: none;
    gap: 6px;
    align-items: baseline;
    margin-bottom: 7px;
  }
  .legend span {
    margin-inline-start: auto;
  }
  .legend span:last-child {
    margin-inline-start: 2px;
  }
  .offsets {
    gap: 2px;
  }
  .help,
  .notice {
    font-size: 11px;
  }
}
</style>
