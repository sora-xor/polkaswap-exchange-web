<template>
  <s-popover-panel
    v-if="timeline"
    v-model:show="open"
    popper-class="block-history-popper"
    placement="bottom-end"
    trigger="click"
    :visible-arrow="false"
  >
    <template #reference>
      <button
        type="button"
        class="block-reading"
        :id="triggerId"
        :aria-expanded="open"
        :aria-haspopup="intervals.length ? 'listbox' : undefined"
        :aria-controls="open ? historyId : undefined"
        :aria-label="`${timeline.label} #${timeline.latest.height} ${timeline.latest.time}`.trim()"
        :aria-describedby="open ? descriptionId : undefined"
        @keydown.down.prevent="openHistory"
        @keydown.tab="open = false"
      >
        <span class="block-reading__copy" dir="auto">
          <span class="block-reading__label">{{ timeline.label }}</span>
          <span class="block-reading__value">
            <bdi v-if="!timeline.latest.time">#{{ timeline.latest.height }}</bdi>
            <template v-else>
              <bdi class="block-reading__height">#{{ timeline.latest.height }}</bdi>
              <strong :key="timeline.latest.height">{{ timeline.latest.time }}</strong>
            </template>
            <s-icon name="info-16" size="14px" aria-hidden="true" />
          </span>
        </span>
      </button>
    </template>
    <section :id="intervals.length ? undefined : historyId" class="block-history" dir="auto">
      <strong>{{ timeline.label }}</strong>
      <p :id="descriptionId">{{ timeline.description }}</p>
      <ol
        v-if="intervals.length"
        :id="historyId"
        ref="history"
        role="listbox"
        tabindex="-1"
        :aria-label="timeline.label"
        :aria-describedby="descriptionId"
        :aria-activedescendant="historyId + '-' + active?.height"
        @keydown.down.prevent="step(1)"
        @keydown.up.prevent="step(-1)"
        @keydown.home.prevent="selected = intervals[0].height"
        @keydown.end.prevent="selected = intervals[intervals.length - 1].height"
        @keydown.tab="open = false"
        @keydown.enter.prevent="open = false"
      >
        <li
          v-for="point in intervals"
          :id="historyId + '-' + point.height"
          :key="point.height"
          role="option"
          :aria-selected="point.height === active?.height"
          @pointermove="$event.pointerType === 'mouse' && (selected = point.height)"
          @click="selected = point.height"
        >
          <span class="block-history__block">
            <bdi>#{{ point.height }}</bdi>
            <bdi v-if="point.clock" class="block-history__clock">{{ point.clock }}</bdi>
          </span>
          <span class="block-history__track" aria-hidden="true">
            <span :style="{ width: (point.width / longest) * 100 + '%' }">
              <block-ribbon :height="point.height" compact />
            </span>
          </span>
          <bdi class="block-history__duration">{{ point.time }}</bdi>
        </li>
      </ol>
    </section>
  </s-popover-panel>
</template>

<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, useId, watch } from 'vue';
import BlockRibbon from '@/components/shared/BlockRibbon.vue';
import { blockInspectionKey, blockTimelineKey } from '@/components/shared/blockTimeline';

/** Follow the latest arrival until the user inspects a particular block, then keep it selected by height. */
const timeline = inject(blockTimelineKey, null);
const inspected = inject(blockInspectionKey, ref<number | null>(null));
const historyId = useId();
const descriptionId = useId();
const triggerId = useId();
const history = ref<HTMLElement | null>(null);
const open = ref(false);
const selected = ref<number | null>(null);
const intervals = computed(() => timeline?.value?.points.slice(1).slice(-4).reverse() ?? []);
const longest = computed(() => Math.max(0, ...intervals.value.map((point) => point.width)));
const active = computed(() => intervals.value.find(({ height }) => height === selected.value) ?? intervals.value[0]);

watch(history, focusHistory, { flush: 'post' });
watch(
  () => Boolean(timeline?.value),
  () => {
    open.value = false;
  },
  { flush: 'sync' }
);
watch([open, active], ([visible, point]) => {
  if (!visible || point?.height !== selected.value) selected.value = null;
  inspected.value = visible ? (point?.height ?? null) : null;
});
// The panel handles Escape in window capture, before the list can receive a key event.
watch(
  open,
  (visible) => {
    const list = history.value;
    if (!visible && list && list.ownerDocument.activeElement === list) {
      list.ownerDocument.getElementById(triggerId)?.focus({ preventScroll: true });
    }
  },
  { flush: 'sync' }
);
onBeforeUnmount(() => {
  inspected.value = null;
});

/** Keep keyboard focus on the list itself when a new head replaces the oldest row. */
function focusHistory(): void {
  history.value?.focus({ preventScroll: true });
}

/** The down arrow opens the inspector or enters a list that became available after the first observation. */
function openHistory(): void {
  if (open.value) focusHistory();
  else open.value = true;
}

/** Move within the displayed arrivals without wrapping from the oldest to newest. */
function step(direction: number): void {
  const index = intervals.value.indexOf(active.value);
  const next = intervals.value[index + direction];
  if (next) selected.value = next.height;
}
</script>

<style lang="scss">
.block-history-popper.el-popover.el-popper {
  @include popper-content;
  width: min(328px, calc(100vw - 24px));
}
</style>

<style lang="scss" scoped>
.block-reading {
  grid-area: 1 / 3;
  display: flex;
  align-items: center;
  justify-self: end;
  width: min(100%, 175px);
  justify-content: flex-end;
  height: 42px;
  min-width: 0;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: none;
  font: inherit;
  line-height: 1.25;
  font-size: 12px;
  font-weight: 400;
  color: var(--s-color-base-content-secondary);
  text-align: right;
  cursor: pointer;
  container-type: inline-size;

  &:focus-visible {
    outline: 2px solid var(--s-color-outline);
    outline-offset: 2px;
  }

  &__copy {
    min-width: 0;
  }

  &__label {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    overflow-wrap: anywhere;
    line-height: 12px;
  }

  &__value {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    gap: 7px;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
    color: var(--s-color-base-content-primary);
  }

  &__height {
    color: var(--s-color-base-content-secondary);
  }

  strong {
    font-size: 15px;
    color: var(--s-color-action-text);

    @media (prefers-reduced-motion: no-preference) {
      animation: reveal-gap 380ms cubic-bezier(0.22, 0.8, 0.35, 1);
    }
  }

  &:hover :deep(.s-icon-info-16),
  &[aria-expanded='true'] :deep(.s-icon-info-16) {
    color: var(--s-color-theme-accent);
  }
}

@container (max-width: 160px) {
  .block-reading__height {
    display: none;
  }

  .block-reading__copy {
    font-size: 11px;
  }

  .block-reading__value {
    gap: 4px;
  }

  .block-reading strong {
    font-size: 14px;
  }
}

.block-history {
  font-size: 13px;
  line-height: 1.45;
  color: var(--s-color-base-content-primary);
  white-space: normal;

  p {
    margin: 6px 0 0;
    color: var(--s-color-base-content-secondary);
  }

  > strong {
    font-size: 15px;
    font-weight: 600;
  }

  ol {
    display: grid;
    list-style: none;
    padding: 0;
    margin: 12px -6px -6px;
    font-variant-numeric: tabular-nums;
    border-radius: var(--s-border-radius-mini);
  }

  li {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 48px;
    padding: 5px 8px;
    cursor: pointer;
    border-radius: var(--s-border-radius-mini);
    font-size: 12px;

    &[aria-selected='true'] {
      background-color: color-mix(in srgb, var(--s-color-theme-accent) 8%, transparent);
      box-shadow: inset 3px 0 0 var(--s-color-theme-accent);
    }
  }

  &__block {
    display: grid;
    font-weight: 500;
  }

  &__clock {
    font-weight: 400;
    font-size: 11px;
    color: var(--s-color-base-content-secondary);
  }

  &__duration {
    font-weight: 600;
    font-size: 14px;
    min-width: 58px;
    text-align: end;
  }

  &__track {
    flex: 1;
    min-width: 0;
    direction: ltr;
    color: var(--s-color-theme-accent);
    opacity: 0.64;

    span {
      position: relative;
      display: block;
      height: 28px;

      &::after,
      &::before {
        content: '';
        position: absolute;
        top: 50%;
        translate: -50% -50%;
        background: currentColor;
        width: 4px;
        height: 4px;
        border-radius: 50%;
      }

      &::after {
        left: 100%;
      }

      &::before {
        left: 0;
      }
    }

    svg {
      display: block;
      width: 100%;
      height: 100%;
    }
  }

  [aria-selected='true'] &__track {
    opacity: 1;

    span::after {
      box-shadow: 0 0 0 3px color-mix(in srgb, currentColor 20%, transparent);
    }
  }

  [aria-selected='true'] &__duration {
    color: var(--s-color-action-text);
  }

  @media (prefers-reduced-motion: no-preference) {
    animation: reveal-history 180ms ease-out;

    // Only the new head enters. The expired row leaves immediately so the panel never grows a fifth row.
    li:first-child {
      animation: reveal-history 240ms ease-out;
    }

    li,
    &__track {
      transition:
        opacity 160ms ease,
        background-color 160ms ease,
        box-shadow 160ms ease;
    }

    &__track span {
      transition: width 350ms ease;
    }
  }
}

@keyframes reveal-gap {
  from {
    opacity: 0.5;
    translate: 0 3px;
  }
}

@keyframes reveal-history {
  from {
    opacity: 0;
    translate: 0 -5px;
  }
}
</style>
