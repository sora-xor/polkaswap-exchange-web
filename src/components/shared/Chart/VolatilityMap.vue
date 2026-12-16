<template>
  <section class="window-map" :style="{ '--cursor': slotCenter(slot, count) + '%', '--cell': 100 / count + '%' }">
    <div class="bar">
      <div class="methods" role="group" :aria-label="t('chartStatistics.volatility')">
        <button
          v-for="kind in methods"
          :key="kind"
          type="button"
          :data-map="kind"
          :aria-pressed="method === kind"
          @click="emit('method', kind)"
        >
          {{ t(kind === 'percentile' ? 'chartStatistics.volatilityRank' : 'chartStatistics.downside') }}
        </button>
      </div>
      <div class="legend" dir="ltr">
        0% <i :style="{ background: 'linear-gradient(to right, ' + palette.join(',') + ')' }"></i> 100%
      </div>
    </div>
    <div class="matrix" dir="ltr">
      <button
        v-for="(row, n) in rows"
        :key="row.size"
        type="button"
        class="horizon"
        :data-size="row.size"
        :aria-pressed="size === row.size"
        :aria-label="duration(row.size) + ' · ' + shareText(row.values[index]?.[method])"
        @click="emit('compare', row.size)"
      >
        <span class="reading">
          <span>{{ duration(row.size) }}</span>
          <bdi :title="metricText(row.values[index]?.[method], undefined, true)">{{
            shareText(row.values[index]?.[method])
          }}</bdi>
        </span>
        <span
          class="stripe"
          :style="{ '--delay': n * 55 + 'ms' }"
          @pointerdown.prevent="emit('inspect', $event)"
          @pointermove="emit('inspect', $event)"
        >
          <svg :key="method" :viewBox="'0 0 ' + count * 10 + ' 10'" preserveAspectRatio="none" aria-hidden="true">
            <path v-for="(d, i) in row.paths" :key="i" :d="d" :fill="palette[i]" />
          </svg>
          <i v-if="row.values[index]?.[method]" class="marker"></i>
        </span>
      </button>
    </div>
    <p>{{ t(method === 'percentile' ? 'chartStatistics.rankWindowsHint' : 'chartStatistics.downsideHint') }}</p>
  </section>
</template>
<script setup lang="ts">
import { computed } from 'vue';

import type { RankedVolatilityPoint } from '@/components/shared/Chart/changeVolatility';
import { slotCenter } from '@/components/shared/Chart/historyPaths';
import { metricText, shareText } from '@/components/shared/Chart/metricPaths';
import { useTranslation } from '@/composables/useTranslation';

/** Aligned heatmap rows reuse the chart's UTC cursor and all precomputed rolling measurements. */
const methods = ['percentile', 'downside'] as const;
type Method = (typeof methods)[number];
const props = defineProps<{
  windows: ReadonlyMap<number, RankedVolatilityPoint[]>;
  method: Method;
  slots: number[];
  count: number;
  slot: number;
  index: number;
  size: number;
  duration: (size: number) => string;
}>();
const emit = defineEmits<{ inspect: [event: PointerEvent]; compare: [size: number]; method: [method: Method] }>();
const { t } = useTranslation();
const palette = [
  '#4eced2',
  '#3cb7ee',
  '#498cef',
  '#6269ef',
  '#8058f5',
  '#a649e9',
  '#ca40cd',
  '#ee37a2',
  '#fb4277',
  '#ff6755',
  '#ff9a39',
];

/** One path per color instead of a DOM node per reading. Leave missing UTC cells unpainted. */
const rows = computed(() =>
  Array.from(props.windows, ([size, values]) => {
    const paths = palette.map(() => '');
    const inset = props.count > 48 ? 0 : 0.24;
    for (const [i, point] of values.entries()) {
      const value = point[props.method];
      if (!value) continue;
      const color = Math.round(value.value.toNumber() / 10);
      const x = props.slots[i] * 10 + inset;
      paths[color] += 'M' + x.toFixed(2) + ' 0h' + (10 - 2 * inset) + 'v10H' + x.toFixed(2) + 'Z';
    }
    return { size, values, paths };
  })
);
</script>
<style scoped lang="scss">
.window-map {
  margin-top: 16px;
  --gutter: 120px;
}
.bar,
.methods,
.legend,
.reading {
  display: flex;
  align-items: center;
}
.bar {
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 14px;
  margin-bottom: 10px;
}
button {
  border: 0;
  background: transparent;
  font: inherit;
  color: inherit;
  padding: 0;
  cursor: pointer;
  &:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
}
.methods {
  gap: 3px;
  font-weight: 600;
  min-width: 0;
  button {
    border-radius: 8px;
    padding: 6px 9px;
    overflow-wrap: anywhere;
    &:hover {
      color: var(--ink);
    }
    &[aria-pressed='true'] {
      color: color-mix(in srgb, var(--accent) 46%, var(--ink));
      background: color-mix(in srgb, var(--accent) 9%, transparent);
    }
  }
}
.legend {
  gap: 7px;
  font-size: 11px;
  margin-inline-start: auto;
  i {
    display: block;
    width: 116px;
    height: 6px;
    border-radius: 4px;
  }
}
.matrix {
  display: grid;
  gap: 3px;
}
.horizon {
  display: grid;
  grid-template-columns: var(--gutter) #{'minmax(0,1fr)'};
  align-items: stretch;
  min-height: 25px;
  border-radius: 6px;
  &:hover .reading,
  &[aria-pressed='true'] .reading {
    color: var(--ink);
  }
  &[aria-pressed='true'] .reading {
    font-weight: 650;
    background: color-mix(in srgb, var(--accent) 9%, transparent);
  }
  &[aria-pressed='true'] .stripe {
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--ink) 44%, transparent);
  }
}
.reading {
  font-size: 10px;
  gap: 3px;
  padding: 3px 7px 3px 4px;
  justify-content: space-between;
  margin-right: 4px;
  border-radius: 6px;
  span {
    overflow-wrap: anywhere;
  }
  bdi {
    font-size: 11px;
    font-weight: 600;
  }
}
.stripe {
  position: relative;
  display: block;
  cursor: crosshair;
  touch-action: pan-y;
  border-radius: 4px;
  background: color-mix(in srgb, var(--muted) 6%, transparent);
  svg {
    position: absolute;
    inset: 0;
    display: block;
    height: 100%;
    width: 100%;
    border-radius: inherit;
    overflow: hidden;
  }
  &::after {
    content: '';
    position: absolute;
    inset-block: 0;
    left: var(--cursor);
    border-left: 1px dashed color-mix(in srgb, var(--muted) 40%, transparent);
  }
}
.marker {
  position: absolute;
  inset-block: 0;
  left: var(--cursor);
  transform: translateX(-50%);
  width: max(3px, var(--cell));
  border-radius: 3px;
  box-shadow:
    inset 0 0 0 2px white,
    0 0 0 1px #19093366,
    0 0 9px #17093244;
  z-index: 1;
}
p {
  margin: 9px 0 0;
  line-height: 1.45;
}
@media (prefers-reduced-motion: no-preference) {
  .stripe svg {
    animation: scan 0.68s cubic-bezier(0.22, 0.7, 0.3, 1) var(--delay) backwards;
  }
  .reading {
    transition: background-color 0.16s;
  }
}
@keyframes scan {
  from {
    clip-path: inset(0 100% 0 0);
    opacity: 0.4;
  }
  to {
    clip-path: inset(0);
    opacity: 1;
  }
}
@container (max-width:600px) {
  .window-map {
    --gutter: 76px;
    font-size: 11px;
  }
  .reading {
    flex-direction: column;
    justify-content: center;
    align-items: flex-end;
    gap: 0;
    line-height: 1.2;
  }
  .methods {
    width: 100%;
    button {
      flex: 1;
      padding: 7px 3px;
    }
  }
  .legend {
    width: 100%;
    font-size: 10px;
    i {
      flex: 1;
    }
  }
}
</style>
