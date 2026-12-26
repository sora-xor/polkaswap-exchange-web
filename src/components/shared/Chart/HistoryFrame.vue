<template>
  <section ref="root" class="history" @pointerleave="leave" @keydown.esc="clear">
    <div class="tools">
      <strong class="date" dir="ltr">{{ interval }}</strong>
      <div v-if="windowed" class="windows" role="group" :aria-label="t('chartStatistics.window')">
        <span>{{ t('chartStatistics.window') }} · {{ duration(size) }}</span>
        <button
          v-for="count in options"
          :key="count"
          type="button"
          :aria-pressed="size === count"
          :aria-label="duration(count)"
          :title="duration(count)"
          @click="emit('choose', count)"
        >
          {{ count }}
        </button>
      </div>
      <div v-else class="legend">
        <span>{{ t('chartStatistics.observed') }}</span>
        <span>{{ t('chartStatistics.fitted') }}</span>
      </div>
    </div>

    <div class="inspection" @focusout="leaveInspection">
      <slot name="controls" :index="index" :jump="jump" />
      <div
        class="interactive"
        tabindex="0"
        role="slider"
        dir="ltr"
        :aria-label="label"
        :aria-valuemin="1"
        :aria-valuemax="series.slots"
        :aria-valuenow="slot + 1"
        :aria-valuetext="interval + ' · ' + description(index)"
        @focus="focusStrip"
        @keydown="navigate"
      >
        <slot :slots="slots" :index="index" :slot="slot" :scrub="scrub" />
      </div>
      <slot
        name="detail"
        :slots="slots"
        :slot="slot"
        :index="index"
        :scrub="scrub"
        :jump="jump"
        :compare="compare"
        :stamp="stamp"
        :duration="duration"
      />
    </div>
    <p class="method">{{ method }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, toRef, watch } from 'vue';

import type { ClosedSeries, MatchedSeries } from '@/components/shared/Chart/relationshipSources';
import { useHistoryCursor } from '@/components/shared/Chart/useHistoryCursor';
import { useTranslation } from '@/composables/useTranslation';

/** A shared UTC strip handles pointer and keyboard navigation independently of chart geometry. */
const props = defineProps<{
  series: ClosedSeries | MatchedSeries;
  windowed: boolean;
  label: string;
  method: string;
  size: number;
  options: number[];
  /** A truthy entry marks a reading available for a jump to a peak or flag. */
  eligible?: readonly unknown[];
  /** Joint shocks show two distinct timestamps. Only a simultaneous pair can own the shared guide. */
  offset?: number;
  description: (index: number) => string;
}>();
const emit = defineEmits<{ choose: [size: number] }>();
const { t } = useTranslation();
const hourly = computed(() => props.series.step === 3_600_000);
/** Express the selected count in hours or days using the active chart resolution. */
function duration(count: number) {
  if (count === 1) return t(hourly.value ? 'chartStatistics.oneHour' : 'chartStatistics.oneDay');
  return t(hourly.value ? 'chartStatistics.hours' : 'chartStatistics.days', { count });
}
const { root, select, slots, currentSlot, active, stamp, clear, leave, focusStrip, scrub, navigate } = useHistoryCursor(
  toRef(props, 'series'),
  () => !props.offset
);
watch(() => props.eligible, clear);

// Idle labels refer to the last closed slot, even if its observation is unavailable.
const slot = computed(() => (currentSlot.value < 0 ? props.series.slots - 1 : currentSlot.value));
const index = computed(() =>
  currentSlot.value < 0 && slots.value.at(-1) === slot.value ? slots.value.length - 1 : active.value
);
const interval = computed(() => {
  const { first, step } = props.series;
  const end = first + step * slot.value;
  if (props.offset != null) {
    const other = props.offset ? ' → ' + stamp(end + props.offset * step) : '';
    return stamp(end) + other + ' UTC';
  }
  const start = end - step * (props.size - 1);
  const range = props.windowed && 'pairs' in props.series && start >= first ? stamp(start) + ' – ' : '';
  return range + stamp(end) + ' UTC';
});

/** Preserve the inspected time when moving between chart controls, the timeline and its details. */
function leaveInspection(event: FocusEvent) {
  if (event.relatedTarget instanceof Node && (event.currentTarget as HTMLElement).contains(event.relatedTarget)) return;
  clear();
}

/** Jump only to an observed extreme or flag. */
function jump(index: number) {
  if (!props.eligible?.[index]) return;
  select(index);
}

/** A heatmap cell changes the window but retains the inspected UTC slot, including a gap. */
async function compare(size: number) {
  if (!props.options.includes(size)) return;
  const series = props.series;
  const selected = slot.value;
  emit('choose', size);
  // Changing the eligible rows clears the old cursor. Reapply only to the same source.
  await nextTick();
  if (props.series === series && props.size === size) select(slots.value.indexOf(selected), selected);
}
</script>
<style scoped lang="scss">
.history {
  font-size: 12px;
  color: var(--muted);
}
.tools,
.windows,
.legend,
.legend span {
  display: flex;
  align-items: center;
  gap: 8px;
}
.tools {
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.date {
  font-weight: 600;
  color: var(--ink);
}
button {
  font: inherit;
  color: inherit;
  cursor: pointer;
  border: 0;
  background: transparent;
  &:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
}
.windows,
.legend {
  margin-inline-start: auto;
  flex-wrap: wrap;
}
.windows {
  gap: 4px;
  span {
    margin-inline-end: 4px;
  }
  button {
    border-radius: 9px;
    padding: 6px 9px;
    min-width: 32px;
    font-weight: 600;
    &:hover {
      color: var(--ink);
    }
    &[aria-pressed='true'] {
      background: color-mix(in srgb, var(--accent) 10%, transparent);
      color: color-mix(in srgb, var(--accent) 50%, var(--ink));
    }
  }
}
.legend span::before {
  content: '';
  width: 19px;
  border-top: 3px solid var(--muted);
}
.legend span:last-child::before {
  border-top: 2px dashed #099d94;
}
.interactive {
  min-width: 0;
  &:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 9px;
    border-radius: 8px;
  }
}
.method {
  font-size: 12px;
  line-height: 1.5;
  margin: 12px 0 0;
}
@container (max-width:600px) {
  .legend,
  .windows {
    width: 100%;
    margin-inline: 0;
    justify-content: center;
  }
  .tools {
    gap: 6px;
    justify-content: center;
  }
  .date {
    font-size: 11px;
  }
  .method {
    font-size: 11px;
  }
}
</style>
