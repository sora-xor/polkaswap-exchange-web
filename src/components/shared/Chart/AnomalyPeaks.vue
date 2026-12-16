<template>
  <section v-if="items.length" class="peaks">
    <div class="heading">
      <strong>{{ t('chartStatistics.strongest') }}</strong>
      <span>{{ t('chartStatistics.beyondLimit') }}</span>
    </div>
    <button
      v-for="(item, n) in items"
      :key="item.timestamp"
      type="button"
      :class="item.side"
      :aria-pressed="item.index === index"
      :title="item.direction + ' · ' + item.exact"
      @click="emit('jump', item.index)"
    >
      <span class="number">{{ n + 1 }}</span>
      <span class="event">
        <time dir="ltr">{{ stamp(item.timestamp) }}</time>
        <bdi>{{ item.side === 'high' ? '↑' : '↓' }} {{ item.amount }}</bdi>
      </span>
      <span class="track" aria-hidden="true">
        <i :style="{ width: item.width + '%', animationDelay: n * 85 + 'ms' }"></i>
      </span>
      <span class="sr">{{ item.direction }} · {{ t('chartStatistics.beyondLimit') }}</span>
    </button>
  </section>
</template>
<script setup lang="ts">
import { computed } from 'vue';

import { largestDeviations, metricText } from '@/components/shared/Chart/metricPaths';
import type { FencePoint } from '@/components/shared/Chart/outlierFences';
import type { ClosedSeries } from '@/components/shared/Chart/relationshipSources';
import { useTranslation } from '@/composables/useTranslation';

/** Keep the top three past breaches reachable without replaying an entire year. */
const props = defineProps<{
  series: ClosedSeries;
  fences: (FencePoint | null)[];
  index: number;
  stamp: (timestamp: number) => string;
}>();
const emit = defineEmits<{ jump: [index: number] }>();
const { t } = useTranslation();
const items = computed(() =>
  largestDeviations(props.series, props.fences).map((item) => ({
    ...item,
    amount: metricText(item.amount, props.series.unit),
    exact: metricText(item.amount, props.series.unit, true),
    direction: t(item.side === 'high' ? 'chartStatistics.upperLimit' : 'chartStatistics.lowerLimit'),
  }))
);
</script>
<style scoped lang="scss">
.peaks {
  margin-top: 15px;
  border-top: 1px solid var(--rule);
  padding-top: 12px;
  display: grid;
  grid-template-columns: 1fr repeat(3, #{'minmax(0,1.25fr)'});
  align-items: center;
  gap: 8px;
  font-size: 11px;
}
.heading {
  display: grid;
  gap: 3px;
  strong {
    font-size: 12px;
    color: var(--ink);
  }
}
button {
  display: grid;
  grid-template-columns: auto #{'minmax(0,1fr)'};
  align-items: center;
  gap: 6px 8px;
  font: inherit;
  color: inherit;
  padding: 9px 8px;
  border: 0;
  background: none;
  border-radius: 10px;
  cursor: pointer;
  --tone: #fa3c74;
  &.low {
    --tone: #467efb;
  }
  &:focus-visible {
    outline: 2px solid var(--accent);
  }
  &:hover,
  &[aria-pressed='true'] {
    background: color-mix(in srgb, var(--tone) 9%, transparent);
  }
}
.number {
  font-weight: 650;
  grid-row: span 2;
  color: color-mix(in srgb, var(--tone) 60%, var(--ink));
}
.event {
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px;
  bdi {
    font-weight: 600;
    color: var(--ink);
  }
}
.track {
  display: block;
  height: 5px;
  background: var(--rule);
  border-radius: 5px;
  i {
    display: block;
    height: 100%;
    border-radius: inherit;
    background: linear-gradient(90deg, color-mix(in srgb, var(--tone) 55%, transparent), var(--tone));
    transform-origin: left;
  }
}
.sr {
  position: absolute;
  clip-path: inset(50%);
  width: 1px;
  height: 1px;
  overflow: hidden;
}
@media (prefers-reduced-motion: no-preference) {
  .track i {
    animation: reach 0.58s ease-out backwards;
    transition: width 0.24s;
  }
  button {
    transition: background-color 0.18s;
  }
}
@keyframes reach {
  from {
    transform: scaleX(0);
  }
}
@container (max-width:760px) {
  .peaks {
    grid-template-columns: repeat(3, #{'minmax(0,1fr)'});
    gap: 4px;
  }
  .heading {
    display: flex;
    gap: 6px;
    justify-content: space-between;
    align-items: baseline;
    grid-column: 1/-1;
  }
  button {
    padding: 7px 4px;
  }
  .event {
    display: grid;
    justify-content: stretch;
    text-align: start;
    overflow-wrap: anywhere;
  }
}
@container (max-width:400px) {
  .peaks {
    font-size: 10px;
  }
  button {
    grid-template-columns: #{'minmax(0,1fr)'};
  }
  .number {
    display: none;
  }
}
</style>
