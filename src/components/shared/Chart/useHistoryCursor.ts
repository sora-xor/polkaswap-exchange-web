import { useDocumentVisibility, useIntersectionObserver, usePreferredReducedMotion } from '@vueuse/core';
import { computed, inject, onScopeDispose, ref, watch, type Ref } from 'vue';

import { chartLinkKey } from '@/components/shared/Chart/chartInspection';
import type { ClosedSeries, MatchedSeries } from '@/components/shared/Chart/relationshipSources';

type Timeline = Ref<MatchedSeries | ClosedSeries>;

/** Limit presets to complete windows plus the initial readings needed for changes or lookbacks. */
export function useHistoryWindow(series: Ref<Pick<ClosedSeries, 'slots' | 'step'>>, extra?: number, windows = 1) {
  const chosen = ref<number>();
  const hourly = computed(() => series.value.step === 3_600_000);
  const options = computed(() => {
    const length = series.value.slots;
    const sizes = hourly.value
      ? length <= 24
        ? [3, 6, 12]
        : [6, 12, 24, 48, 72]
      : length <= 30
        ? [3, 7, 14]
        : [7, 14, 30, 60, 90];
    return sizes.filter((n) => windows * n + (extra ?? ('samples' in series.value ? 1 : 0)) <= length);
  });
  const size = computed(() => {
    const preferred = chosen.value ?? (hourly.value && series.value.slots > 24 ? 24 : options.value[1]);
    return options.value.includes(preferred) ? preferred : options.value[0];
  });
  return { chosen, options, size };
}

/** Share manual timeline navigation and linked inspection across single-series and paired histories. */
export function useHistoryCursor(series: Timeline, linked = () => true) {
  const rows = computed(() => ('samples' in series.value ? series.value.samples : series.value.pairs));
  const hoveredSlot = ref(-1);
  /** Each missing interval has its own blank space in the time strip. */
  const slots = computed(() => rows.value.map((pair) => (pair.timestamp - series.value.first) / series.value.step));
  const bySlot = computed(() => new Map(slots.value.map((slot, i) => [slot, i])));
  const link = inject(chartLinkKey, null);
  const owner = Symbol('relationship');
  const root = ref<HTMLElement>();
  const visible = ref(true);
  const currentSlot = computed(() => {
    if (!visible.value) return -1;
    const other = linked() ? link?.cursor.value : null;
    if (!other || other.owner === owner || other.step !== series.value.step) return hoveredSlot.value;
    const slot = other.bucket - series.value.first / other.step;
    return slot >= 0 && slot < series.value.slots ? slot : -1;
  });

  const active = computed(() => bySlot.value.get(currentSlot.value) ?? -1);

  /** Format the start of a matched UTC interval; daily labels include the year. */
  function stamp(timestamp: number) {
    const iso = new Date(timestamp).toISOString();
    return series.value.step === 86_400_000 ? iso.slice(0, 10) : iso.slice(5, 16).replace('T', ' ');
  }

  /** Broadcast only a real observation. Transferring control to another chart clears our local selection. */
  function select(i: number, slot = slots.value[i] ?? -1) {
    hoveredSlot.value = slot;
    link?.select(owner, series.value.step, linked() ? rows.value[i]?.timestamp : undefined);
  }
  /** Withdraw our own guide, including on a range or source change. */
  function clear() {
    select(-1);
  }
  /** Keep a tapped observation selected after the finger lifts. */
  function leave(event: PointerEvent) {
    if (event.pointerType !== 'touch') clear();
  }

  /** Tab focus selects the first observation. A pointer press on a gap must leave it empty. */
  function focusStrip(event: FocusEvent) {
    if ((event.target as HTMLElement).matches(':focus-visible')) {
      select(Math.max(0, active.value));
    }
  }

  /** Scrub by UTC slot so a gap never silently selects a neighbor. */
  function scrub(event: PointerEvent) {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const slot = Math.floor(((event.clientX - rect.left) / rect.width) * series.value.slots);
    select(bySlot.value.get(slot) ?? -1, slot >= 0 && slot < series.value.slots ? slot : -1);
  }

  /** Keyboard inspection steps over missing intervals without losing tied observations. */
  function navigate(event: KeyboardEvent) {
    const last = rows.value.length - 1;
    const cursor = active.value;
    const afterGap = cursor < 0 ? slots.value.findIndex((s) => s > currentSlot.value) : -1;
    const forward = cursor >= 0 ? Math.min(last, cursor + 1) : afterGap < 0 ? last : afterGap;
    const back = cursor >= 0 ? Math.max(0, cursor - 1) : afterGap < 0 ? last : Math.max(0, afterGap - 1);
    const next: Record<string, number> = {
      ArrowLeft: back,
      ArrowRight: forward,
      ArrowDown: back,
      ArrowUp: forward,
      Home: 0,
      End: last,
    };
    if (!Object.hasOwn(next, event.key)) return;
    event.preventDefault();
    select(next[event.key]);
  }
  if (link)
    watch(
      () => link.cursor.value?.owner,
      (source) => {
        if (linked() && source && source !== owner) clear();
      }
    );
  useIntersectionObserver(root, ([entry]) => {
    visible.value = entry.isIntersecting;
    if (!visible.value) clear();
  });
  watch([series, useDocumentVisibility(), usePreferredReducedMotion()], clear);
  onScopeDispose(clear);

  return {
    root,
    slots,
    active,
    currentSlot,
    stamp,
    select,
    clear,
    leave,
    focusStrip,
    scrub,
    navigate,
  };
}
