<template>
  <div
    v-if="timeline"
    class="block-wave"
    :class="{ 'block-wave--compact': compact, 'block-wave--inspecting': inspected != null }"
    aria-hidden="true"
  >
    <div class="block-wave__plot" :style="framing">
      <div ref="track" class="block-wave__track">
        <div
          v-for="point in plotted"
          :key="point.height"
          class="block-wave__point"
          :class="{
            'block-wave__point--selected': inspected === point.height,
            'block-wave__point--lit':
              inspected == null
                ? point === timeline.latest
                : inspected === point.height || inspected === point.height + 1,
          }"
          :style="{
            '--offset': point.offset + '%',
            '--interval': point.width + '%',
            '--travel': handoffDuration(point.elapsedMs) + 'ms',
          }"
        >
          <!-- Apply the glow outside the SVG so the moving reveal never cuts off its edges. -->
          <span v-if="point.width" class="block-wave__ribbon">
            <block-ribbon
              :height="point.height"
              :arriving="point === timeline.latest"
              :elapsed-ms="reducedMotion ? 0 : point.elapsedMs"
              :compact="compact"
            />
          </span>
          <!-- Omit brackets on gaps too narrow for a legible label. -->
          <span
            v-if="!compact && inspected === point.height && point.width >= 9"
            class="block-wave__measure"
            :class="{ 'block-wave__measure--above': point.height % 2 === 0 }"
          >
            <bdi>{{ point.time }}</bdi>
          </span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core';
import { computed, inject, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import BlockRibbon from './BlockRibbon.vue';
import { handoffDuration } from './blockRibbon';
import { blockInspectionKey, blockTimelineKey, type blockTimeline } from './blockTimeline';

/** The backdrop and form share the same time axis and the interval selected in the history panel. */
const { compact = false } = defineProps<{ compact?: boolean }>();
const timeline = inject(blockTimelineKey, null);
const inspected = inject(blockInspectionKey, null);
const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
const track = ref<HTMLElement>();
type Points = NonNullable<ReturnType<typeof blockTimeline>>['points'];
// Keep only the exiting geometry. The inspector always reads the current 24-second window.
const exiting = shallowRef<Points>([]);
const plotted = computed(() => {
  const points = timeline?.value?.points ?? [];
  return exiting.value.length ? [...exiting.value, ...points.slice(1)] : points;
});

/** Drop any in-flight offsets immediately on a discontinuity or a motion preference change. */
function stopTravel(): void {
  track.value?.getAnimations?.().forEach((animation) => animation.cancel());
  exiting.value = [];
}

// Move one coordinate system. Overlapping arrivals add their distances, so every strand
// stays joined to both dots even when the preceding shift is still in flight.
watch([() => timeline?.value, reducedMotion], ([next, reduced], [previous]) => {
  const element = track.value;
  if (reduced || !element?.animate || !next || !previous) return stopTravel();
  if (next.latest.height === previous.latest.height) return;
  const anchor = next.points.find((point) => point.height === previous.latest.height);
  if (!anchor || anchor.offset >= 0) return stopTravel();

  const first = next.points[0];
  if (first.offset < -100) {
    const old = exiting.value.length ? [...exiting.value, ...previous.points.slice(1)] : previous.points;
    exiting.value = old
      .filter((point) => point.height <= first.height)
      .map((point) => ({ ...point, offset: point.offset + anchor.offset }));
  } else {
    exiting.value = [];
  }

  const travel = element.animate([{ transform: `translateX(${-anchor.offset}%)` }, { transform: 'translateX(0%)' }], {
    duration: inspected?.value == null ? handoffDuration(next.latest.elapsedMs) : 1050,
    easing: 'cubic-bezier(0.4, 0, 0.29, 1)',
    composite: 'add',
  });
  travel.onfinish = () => {
    if (!element.getAnimations().length) exiting.value = [];
  };
});
onBeforeUnmount(stopTravel);

/** Pan to the measured midpoint, including the retained anchor when the oldest gap straddles the left edge. */
const framing = computed(() => {
  if (compact || inspected?.value == null) return;
  const points = timeline?.value?.points;
  const interval = points?.find((point) => point.height === inspected.value);
  if (!points || !interval?.width) return;
  return {
    '--midpoint': interval.width / 2 - interval.offset + '%',
    '--widest': Math.max(...points.map((point) => point.width)) / 100,
  };
});
</script>

<style lang="scss" scoped>
.block-wave {
  --inset: 32px;
  --dot: 7px;
  position: absolute;
  inset: 0;
  overflow: hidden;
  direction: ltr;
  pointer-events: none;
  color: var(--s-color-theme-accent);
  mask-image: linear-gradient(to right, transparent, black 12%, black calc(100% - var(--inset) * 0.8), transparent);

  &--inspecting {
    mask-image: none;
  }

  &__plot {
    position: absolute;
    inset: 13% var(--inset) 13% auto;
    width: calc(100% - var(--inset));
  }

  &__track {
    position: absolute;
    inset: 0;
  }

  &--inspecting:not(&--compact) &__plot {
    width: min(100% - var(--inset), var(--inspection-width, 200%) / var(--widest, 1));
    transform: translateX(max(0px, var(--midpoint, 0%) - var(--inspection-width, 200%) / 2));
  }

  &__ribbon {
    position: absolute;
    top: 50%;
    right: 0;
    translate: 0 -50%;
    width: var(--interval);
    aspect-ratio: 1.35;
    max-height: 100%;
    opacity: 0.54;

    .block-ribbon {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
    }

    [data-theme='dark'] & {
      opacity: 0.65;
    }
  }

  &__point {
    position: absolute;
    inset: 0;
    transform: translateX(var(--offset));

    &--lit {
      z-index: 1;
    }

    &--lit:not(&--selected) {
      z-index: 2;
    }

    &::after,
    &::before {
      content: '';
      position: absolute;
      top: 50%;
      right: 0;
      translate: 50% -50%;
      width: var(--dot);
      height: var(--dot);
      border-radius: 50%;
      background: currentColor;
      opacity: 0.68;
    }

    &--lit::after {
      opacity: 1;
      background: white;
      box-shadow:
        0 0 0 2px currentColor,
        0 0 8px 2px currentColor,
        0 0 22px 3px currentColor;
    }

    &::before {
      opacity: 0;
      background: none;
      width: calc(var(--dot) * 3);
      height: calc(var(--dot) * 3);
      border: 1px solid currentColor;
    }

    &--lit::before {
      opacity: 0.55;
    }
  }

  &__measure {
    position: absolute;
    top: calc(50% + clamp(28px, 14%, 52px));
    right: 0;
    width: var(--interval);
    display: flex;
    container-type: inline-size;
    align-items: center;
    gap: 6px;
    overflow: hidden;
    color: var(--s-color-action-text);
    font-size: 14px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;

    &--above {
      top: auto;
      bottom: calc(50% + clamp(28px, 14%, 52px));
    }

    @container (max-width: 58px) {
      bdi {
        display: none;
      }
    }

    &::before,
    &::after {
      content: '';
      flex: 1;
      height: 7px;
      opacity: 0.55;
      border-left: 1px solid;
      background: linear-gradient(currentColor, currentColor) center / 100% 1px no-repeat;
    }

    &::after {
      transform: scaleX(-1);
    }
  }

  &--compact {
    --inset: 10px;
    --dot: 4px;
    grid-area: 1 / 1;
    position: relative;
    height: 42px;

    .block-wave__plot {
      inset-block: 4px;
    }

    .block-wave__ribbon {
      height: min(100%, calc(var(--interval) * 3.3));
      opacity: 0.8;
    }

    .block-wave__point--lit::after {
      box-shadow:
        0 0 0 1px currentColor,
        0 0 7px currentColor;
    }
  }

  &:not(&--inspecting) &__point:last-child &__ribbon,
  &--inspecting &__point--selected &__ribbon {
    opacity: 1;
  }

  &:not(&--compact) &__point--lit:is(:last-child, &__point--selected) &__ribbon {
    filter: drop-shadow(0 0 6px rgb(244 54 163 / 32%));

    [data-theme='dark'] & {
      filter: drop-shadow(0 0 5px #ef78e4d0) drop-shadow(0 0 18px #e140d388);
    }
  }

  &--inspecting &__point:not(&__point--selected) &__ribbon {
    opacity: 0.26;
  }

  &--inspecting &__point:not(&__point--lit)::before {
    visibility: hidden;
  }

  @media (prefers-reduced-motion: reduce) {
    // The global near-zero duration still schedules a transition for one frame.
    &,
    &__plot,
    &__point,
    &__point::before,
    &__point::after,
    &__ribbon {
      transition-property: none;
    }
  }

  @media (prefers-reduced-motion: no-preference) {
    // Pan and scroll with the same easing so an inspected receipt stays put on a new head.
    --shift: 1050ms cubic-bezier(0.4, 0, 0.29, 1);

    &:not(&--compact) &__plot {
      transition:
        width 440ms ease-out,
        transform var(--shift);
    }

    &__ribbon {
      transition:
        opacity 480ms ease,
        filter 640ms ease;
    }

    &__measure {
      animation: show-measure 230ms ease-out;
    }

    &__point::before,
    &__point::after {
      transition:
        opacity 520ms ease,
        background-color 420ms ease,
        box-shadow 660ms ease;
    }

    &__point:last-child:has(.block-ribbon__light)::before {
      animation: block-arrived 950ms var(--travel) ease-out;
    }
  }
}

@keyframes block-arrived {
  from {
    opacity: 1;
    scale: 0.5;
  }
  80% {
    opacity: 0;
    scale: 2.6;
  }
  81% {
    opacity: 0;
    scale: 1;
  }
}

@keyframes show-measure {
  from {
    opacity: 0;
    scale: 0.9;
  }
}
</style>
