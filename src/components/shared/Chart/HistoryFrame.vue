<template>
  <section ref="root" class="history" @pointerleave="leave" @keydown.esc="clear">
    <div class="tools">
      <button
        type="button"
        class="play"
        :disabled="!eligible.length"
        :aria-label="action + ' ' + label"
        :title="action"
        aria-keyshortcuts="ArrowLeft ArrowRight Home End Escape"
        @click="toggle"
        @keydown="navigate"
      >
        <svg width="17" height="17" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
          <path v-if="playing" d="M4 2h3v14H4zm7 0h3v14h-3z" />
          <path v-else d="M4 3a1 1 0 0 1 1.5-.9l10 6a1 1 0 0 1 0 1.8l-10 6A1 1 0 0 1 4 15Z" />
        </svg>
      </button>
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
import { computed, nextTick, toRef } from 'vue';

import type { ClosedSeries, MatchedSeries } from '@/components/shared/Chart/relationshipSources';
import { useHistoryCursor } from '@/components/shared/Chart/useHistoryCursor';
import { useTranslation } from '@/composables/useTranslation';

/** A shared UTC strip handles replay and keyboard navigation independently of chart geometry. */
const props = defineProps<{
  series: ClosedSeries | MatchedSeries;
  windowed: boolean;
  label: string;
  method: string;
  size: number;
  options: number[];
  playable?: readonly unknown[];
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
const {
  root,
  pause,
  select,
  slots,
  currentSlot,
  active,
  stamp,
  playing,
  action,
  eligible,
  toggle,
  clear,
  leave,
  focusStrip,
  scrub,
  navigate,
} = useHistoryCursor(
  toRef(props, 'series'),
  () => props.playable,
  () => !props.offset
);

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

/** Jump to an observed extreme or flag without leaving replay running. */
function jump(index: number) {
  if (!eligible.value.includes(index)) return;
  pause();
  select(index);
}

/** A heatmap cell changes the window but retains the inspected UTC slot, including a gap. */
async function compare(size: number) {
  if (!props.options.includes(size)) return;
  pause();
  const series = props.series;
  const selected = slot.value;
  emit('choose', size);
  // Changing the playable rows clears the old cursor. Reapply only to the same source.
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
.play,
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
.play {
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  color: color-mix(in srgb, var(--accent) 72%, var(--ink));
  border-radius: 50%;
  width: 32px;
  height: 32px;
  justify-content: center;
  &:hover {
    background: color-mix(in srgb, var(--accent) 21%, transparent);
  }
  &:disabled {
    opacity: 0.45;
    cursor: default;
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
