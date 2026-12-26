<template>
  <base-widget class="relationships" :title="t('chartStatistics.analysis')" pip-disabled>
    <template #filters>
      <div class="axis-controls">
        <label
          v-for="(axis, index) in visibleAxes"
          :key="index"
          class="choice"
          :style="{ '--axis': view === 'joint' ? (index ? 'var(--aqua)' : 'var(--violet)') : statsColors[axis][1] }"
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            aria-hidden="true"
          >
            <path v-if="single" d="M1 12L5 7L9 10L15 3" />
            <path v-else :d="index ? 'M8 14V2m-5 5 5-5 5 5' : 'M2 8h12M9 3l5 5-5 5'" />
          </svg>
          <span>{{ names[axis] }}</span>
          <select
            :value="axis"
            @change="setAxis(index, $event)"
            :aria-label="
              t(single ? 'chartStatistics.analysis' : index ? 'chartStatistics.vertical' : 'chartStatistics.horizontal')
            "
          >
            <option
              v-for="(label, key) in names"
              :key="key"
              :value="key"
              :disabled="!single && key === axes[1 - index]"
            >
              {{ label }}
            </option>
          </select>
        </label>
        <label class="choice period">
          <span>{{ period || '—' }}</span>
          <select :value="period" :aria-label="visibleAxes.map((key) => names[key]).join(' × ')" @change="setPeriod">
            <option disabled value="">—</option>
            <option v-for="item in NETWORK_STATS_FILTERS" :key="item.name" :value="item.label">{{ item.label }}</option>
          </select>
        </label>
      </div>
    </template>
    <div class="views">
      <div class="switcher" role="group" :aria-label="t('chartStatistics.analysis')">
        <button
          v-for="mode in modes"
          :key="mode"
          type="button"
          :aria-pressed="view === mode"
          :data-mode="mode"
          @click="view = mode"
        >
          <svg
            width="20"
            height="18"
            viewBox="0 0 20 18"
            aria-hidden="true"
            stroke="currentColor"
            fill="none"
            stroke-linecap="round"
            stroke-width="1.8"
          >
            <path v-if="mode === 'volatility'" d="M1 10H4L6 5L9 15L12 2L15 11L17 8H19" />
            <g v-else-if="mode === 'shifts'">
              <path d="M1 12h3l3-9 4 11 3-7h5" />
              <path d="M1 6h4l4 6 4-9 3 10h3" stroke-dasharray="1 3" />
            </g>
            <g v-else-if="mode === 'anomalies'">
              <path d="M1 14L5 12L8 14L13 7L18 13" />
              <circle cx="13" cy="4" r="2.4" />
            </g>
            <path v-else-if="mode === 'shocks'" d="M1 9h3l2-4 3 11 3-14 2 10 2-3h3" />
            <g v-else-if="mode === 'joint'">
              <path d="M1 7h4l3-5 3 5h8M1 11h4l3 5 3-5h8" />
              <path d="M8 6v6" stroke-dasharray="1 3" />
            </g>
            <g v-else-if="mode === 'rolling'">
              <path d="M1 12Q5 1 10 8T19 4" />
              <path d="M1 6Q6 16 10 11T19 13" opacity=".6" />
            </g>
            <g v-else-if="mode === 'trends'">
              <path d="M1 13L6 7L11 10L18 2M13 2H18V7" />
              <path d="M4 16L18 10" stroke-dasharray="2 3" opacity=".6" />
            </g>
            <path v-else d="M3 13h.1M8 8h.1M9 14h.1M14 10h.1M13 3h.1M18 5h.1" stroke-width="3.3" />
          </svg>
          {{ t('chartStatistics.' + mode) }}
        </button>
      </div>
      <div v-if="series" class="coverage">
        {{ t('chartStatistics.observations') }} <bdi dir="ltr">{{ series.samples.length }} / {{ series.slots }}</bdi>
      </div>
      <div v-else-if="matched && view !== 'joint'" class="coverage">
        {{ t('chartStatistics.paired') }} <bdi dir="ltr">{{ matched.pairs.length }} / {{ matched.slots }}</bdi>
      </div>
    </div>
    <joint-history v-if="joint" v-bind="joint" :labels="[names[axes[0]], names[axes[1]]]" />
    <shift-history
      v-else-if="view === 'shifts' && series && series.samples.length && series.slots >= 7"
      :series="series"
      :label="names[axes[0]]"
    />
    <shock-history
      v-else-if="view === 'shocks' && series && series.samples.length && series.slots >= 5"
      :series="series"
      :label="names[axes[0]]"
    />
    <metric-history
      v-else-if="
        (view === 'volatility' || view === 'anomalies') && series && series.samples.length && series.slots >= 4
      "
      :series="series"
      :label="names[axes[0]]"
      :color="statsColors[axes[0]][1]"
      :anomalies="view === 'anomalies'"
    />
    <pair-history
      v-else-if="matched && matched.pairs.length >= 3 && (view === 'rolling' || view === 'trends')"
      :key="view"
      :matched="matched"
      :rolling="view === 'rolling'"
      :labels="[names[axes[0]], names[axes[1]]]"
      :colors="[statsColors[axes[0]][1], statsColors[axes[1]][1]]"
    />
    <div v-else-if="view === 'scatter' && matched && analysis" class="comparison">
      <relationship-plot
        :matched="matched"
        :analysis="analysis"
        :ranked="ranked"
        :x-label="names[axes[0]]"
        :y-label="names[axes[1]]"
      />
      <div class="measures">
        <button
          v-for="item in coefficients"
          :key="item.name"
          type="button"
          class="measure"
          :aria-pressed="item.ranked === ranked"
          :title="item.hint"
          @click="ranked = item.ranked"
        >
          <span>{{ item.name }}</span>
          <bdi dir="ltr" :title="item.exact">{{ item.label }}</bdi>
          <span class="meter signed" aria-hidden="true">
            <i :style="{ left: Math.min(50, 50 + item.offset) + '%', width: Math.abs(item.offset) + '%' }"></i>
          </span>
        </button>
        <div class="measure fit" :title="t('chartStatistics.fitHint')">
          <span>{{ t(ranked ? 'chartStatistics.rank' : 'chartStatistics.fit') }} · R²</span>
          <bdi dir="ltr" :title="formatStatistic(fit, undefined, true)">{{ fitPercent }}</bdi>
          <span class="meter" aria-hidden="true"><i :style="{ width: explained.toNumber() + '%' }"></i></span>
        </div>
        <div class="hint">{{ coefficients[ranked ? 1 : 0].hint }} {{ t('chartStatistics.fitHint') }}</div>
      </div>
    </div>
    <div v-else class="waiting" role="status">
      <span v-if="loading" class="pending">{{ t('footer.statistics.title.loading') }}</span>
      <span v-else-if="view === 'joint'">{{ t('chartStatistics.jointMissing') }}</span>
      <span v-else>{{ t(single ? 'chartStatistics.insufficient' : 'chartStatistics.pairMissing') }}</span>
    </div>
    <p class="footnote">
      {{ t(single || view === 'joint' ? 'chartStatistics.closedHint' : 'chartStatistics.pairNote') }}
    </p>
  </base-widget>
</template>

<script lang="ts" setup>
import { computed, inject, ref } from 'vue';

import JointHistory from '@/components/shared/Chart/JointHistory.vue';
import MetricHistory from '@/components/shared/Chart/MetricHistory.vue';
import PairHistory from '@/components/shared/Chart/PairHistory.vue';
import RelationshipPlot from '@/components/shared/Chart/RelationshipPlot.vue';
import ShiftHistory from '@/components/shared/Chart/ShiftHistory.vue';
import ShockHistory from '@/components/shared/Chart/ShockHistory.vue';
import { analyzeRelationship } from '@/components/shared/Chart/relationship';
import {
  closedSeries,
  matchIntervals,
  relationshipKey,
  type SeriesKey,
} from '@/components/shared/Chart/relationshipSources';
import { formatCoefficient, formatFit, formatStatistic } from '@/components/shared/Chart/statisticFormat';
import { statsColors } from '@/components/shared/Chart/statsMotion';
import BaseWidget from '@/components/shared/Widget/Base.vue';
import { useTranslation } from '@/composables/useTranslation';
import { NETWORK_STATS_FILTERS } from '@/consts/snapshots';
import { FPNumber } from '@/lib/substrate/math';

/** Only the visible metrics participate in analysis and period changes. */
const { t, TranslationConsts } = useTranslation();
const sources = inject(relationshipKey)!;
const modes = ['volatility', 'shifts', 'anomalies', 'shocks', 'joint', 'rolling', 'trends', 'scatter'] as const;
const view = ref<(typeof modes)[number]>('volatility');
const single = computed(() => ['volatility', 'shifts', 'anomalies', 'shocks'].includes(view.value));
const axes = ref<[SeriesKey, SeriesKey]>(['volume', 'fees']);
// Ranking keeps tightly clustered values visible even with one very large interval.
const ranked = ref(true);
const names = computed(() => ({
  volume: t('chartStatistics.volume'),
  fees: t('chartStatistics.fees'),
  tvl: TranslationConsts.TVL,
  supply: t('createToken.tokenSupply.placeholder'),
}));
const visibleAxes = computed(() => (single.value ? axes.value.slice(0, 1) : axes.value));
const loading = computed(() => visibleAxes.value.some((key) => sources[key]?.loading));
const period = computed(() => {
  const [x, y] = visibleAxes.value.map((key) => sources[key]?.filter.value.label);
  return x && (single.value || x === y) ? x : '';
});

/** Choosing the hidden second metric as primary swaps the pair so both axes stay distinct. */
function setAxis(index: number, event: Event) {
  const key = (event.target as HTMLSelectElement).value as SeriesKey;
  if (!Object.hasOwn(names.value, key)) return;
  if (key === axes.value[1 - index]) axes.value = [axes.value[1], axes.value[0]];
  else axes.value[index] = key;
}

/** A single lookup restricts updates to the supported calendar presets. */
function setPeriod(event: Event) {
  const next = NETWORK_STATS_FILTERS.find((option) => option.label === (event.target as HTMLSelectElement).value);
  if (!next) return;
  for (const key of visibleAxes.value) {
    const filter = sources[key]?.filter;
    if (filter && filter.value.name !== next.name) filter.value = next;
  }
}

const series = computed(() => (single.value ? closedSeries(sources, axes.value[0]) : null));
const matched = computed(() =>
  single.value || view.value === 'joint' ? null : matchIntervals(sources, axes.value[0], axes.value[1])
);
// A missing counterpart must never reset the other metric's independent shock baseline.
const joint = computed(() => {
  if (view.value !== 'joint') return null;
  const x = closedSeries(sources, axes.value[0]);
  const y = closedSeries(sources, axes.value[1]);
  if (!x?.samples.length || !y?.samples.length || x.step !== y.step) return null;
  const end = Math.min(x.first + x.step * x.slots, y.first + y.step * y.slots);
  const slots = (end - Math.max(x.first, y.first)) / x.step;
  return slots >= 5 ? { x, y, slots } : null;
});
const analysis = computed(() => matched.value && analyzeRelationship(matched.value.pairs));
const fit = computed(() => (ranked.value ? analysis.value?.rank : analysis.value)?.rSquared ?? FPNumber.ZERO);

const explained = computed(() => fit.value.value.times(100));
const fitPercent = computed(() => formatFit(fit.value));
const coefficients = computed(() => {
  const stats = analysis.value;
  if (!stats) return [];
  return (['pearson', 'spearman'] as const).map((name, index) => {
    const value = stats[name];
    return {
      name: t('chartStatistics.' + name),
      hint: t(index ? 'chartStatistics.rankHint' : 'chartStatistics.linearHint'),
      ranked: index === 1,
      exact: formatStatistic(value, undefined, true),
      label: formatCoefficient(value),
      offset: value.value.times(50).toNumber(),
    };
  });
});
</script>

<style lang="scss" scoped>
.relationships {
  container-type: inline-size;
  font-variant-numeric: tabular-nums;
  --muted: var(--s-color-base-content-secondary);
  --ink: var(--s-color-base-content-primary);
  --accent: var(--s-color-theme-accent);
  --violet: #8054fc;
  --aqua: #039fac;
  --rule: color-mix(in srgb, var(--muted) 14%, transparent);
  :deep(.base-widget-filters) {
    min-width: 0;
    max-width: 100%;
  }
}
.axis-controls,
.choice {
  display: flex;
  align-items: center;
  gap: 7px;
}
.axis-controls {
  min-width: 0;
}
.choice {
  position: relative;
  cursor: pointer;
  min-width: 0;
  border-radius: 10px;
  padding: 9px 11px;
  background: color-mix(in srgb, var(--muted) 6%, transparent);
  font-weight: 600;
  font-size: 13px;
  line-height: 1.2;
  svg {
    color: var(--axis);
    flex-shrink: 0;
  }
  span {
    white-space: nowrap;
    text-overflow: ellipsis;
    overflow: hidden;
  }
  &::after {
    content: '';
    margin: -3px 1px 0 2px;
    border: solid var(--muted);
    border-width: 0 1.5px 1.5px 0;
    width: 6px;
    height: 6px;
    flex-shrink: 0;
    transform: rotate(45deg);
  }
  &.period {
    flex-shrink: 0;
    background: transparent;
    color: var(--muted);
  }
  &:hover {
    background: var(--rule);
  }
  &:focus-within {
    outline: 2px solid var(--accent);
  }
  select {
    position: absolute;
    width: 100%;
    height: 100%;
    inset: 0;
    opacity: 0;
    cursor: pointer;
  }
}

.views,
.switcher,
.switcher button {
  display: flex;
  align-items: center;
}
.views {
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 18px;
  color: var(--muted);
}
.switcher {
  max-width: 100%;
  padding: 3px;
  border-radius: 13px;
  background: color-mix(in srgb, var(--muted) 7%, transparent);
  button {
    justify-content: center;
    color: inherit;
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    background: transparent;
    border: 0;
    padding: 8px 7px;
    gap: 5px;
    border-radius: 10px;
    overflow-wrap: anywhere;
    cursor: pointer;
    svg {
      flex-shrink: 0;
    }
    &:hover {
      color: var(--ink);
    }
    &:focus-visible {
      outline: 2px solid var(--accent);
    }
    &[aria-pressed='true'] {
      background: var(--s-color-utility-body);
      color: var(--ink);
      box-shadow: 0 2px 6px #3310331a;
      svg {
        color: var(--accent);
      }
    }
  }
}
.comparison {
  display: grid;
  grid-template-columns: #{'minmax(0, 1.95fr)'} #{'minmax(0, 1fr)'};
  gap: 28px;
}
.measures {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 5px;
  color: var(--muted);
}
.coverage,
.measure {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 7px;
  padding: 0 12px;
  font: inherit;
  font-size: 13px;
  color: inherit;
  bdi {
    color: var(--ink);
    font-weight: 600;
  }
}
.measure {
  border: none;
  background: transparent;
  text-align: start;
  border-radius: 12px;
  padding-block: 9px;
  font-weight: 600;
  bdi {
    font-size: 19px;
    line-height: 1.1;
  }
  &[aria-pressed] {
    cursor: pointer;
    &:hover {
      background: color-mix(in srgb, var(--muted) 6%, transparent);
    }
    &:focus-visible {
      outline: 2px solid var(--accent);
    }
  }
  &[aria-pressed='true'] {
    background: color-mix(in srgb, var(--accent) 7%, transparent);
    color: color-mix(in srgb, var(--accent) 45%, var(--ink));
    bdi {
      color: inherit;
    }
  }
}
.meter {
  width: 100%;
  height: 5px;
  background: var(--rule);
  border-radius: 4px;
  position: relative;
  i {
    position: absolute;
    left: 0;
    height: 100%;
    border-radius: inherit;
    background: linear-gradient(90deg, #6956fa, #cb4ce9, #fc2087);
  }
  &.signed::after {
    content: '';
    position: absolute;
    left: 50%;
    top: -2px;
    width: 1px;
    height: 9px;
    background: var(--muted);
  }
}
.fit .meter i {
  background: #09aaa0;
}
.hint,
.footnote,
.waiting {
  font-size: 12px;
  color: var(--muted);
  line-height: 1.45;
}
.hint {
  padding-inline: 12px;
  min-height: 2.9em;
}
.footnote {
  margin: 14px 0 0;
  padding-top: 10px;
  border-top: 1px solid var(--rule);
}
.waiting {
  display: grid;
  min-height: 286px;
  place-items: center;
  text-align: center;
}
@media (prefers-reduced-motion: no-preference) {
  .meter i {
    animation: fill 0.65s ease-out;
    transition:
      width 0.38s ease,
      left 0.38s ease;
    transform-origin: left;
  }
  .measure {
    transition: background-color 0.25s;
  }
  .pending {
    animation: light 1.2s ease-in-out infinite alternate;
  }
}
@keyframes fill {
  from {
    transform: scaleX(0);
  }
}
@keyframes light {
  to {
    opacity: 0.45;
  }
}
@container (max-width:600px) {
  .switcher button svg {
    display: none;
  }
}
@container (max-width:900px) {
  .views {
    margin-bottom: 12px;
  }
  .switcher {
    width: 100%;
    display: grid;
    grid-template-columns: repeat(4, #{'minmax(0, 1fr)'});
    button {
      font-size: 12px;
      flex: 1;
      padding: 8px 4px;
      min-width: 0;
    }
  }
  .coverage {
    width: 100%;
  }
}
@container (max-width:380px) {
  .switcher {
    grid-template-columns: 1fr 1.17fr 1.07fr 0.9fr;
  }
  .switcher button {
    font-size: 11px;
    padding-inline: 2px;
  }
}
@container (max-width:680px) {
  .comparison {
    grid-template-columns: #{'minmax(0, 1fr)'};
    gap: 14px;
  }
  .measures {
    display: grid;
    grid-template-columns: repeat(3, #{'minmax(0, 1fr)'});
    gap: 6px;
  }
  .coverage,
  .hint {
    grid-column: 1/-1;
    padding-inline: 3px;
  }
  .hint {
    min-height: 0;
  }
  .measure {
    padding: 8px;
    display: grid;
    grid-template-rows: 1fr auto auto;
    overflow-wrap: anywhere;
    font-size: 12px;
  }
  .measure bdi {
    font-size: 16px;
  }
  .choice {
    gap: 4px;
    padding: 8px;
  }
  .waiting {
    min-height: 454px;
  }
}
</style>
