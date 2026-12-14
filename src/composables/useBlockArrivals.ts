import { onScopeDispose, readonly, shallowRef, watch, type Ref } from 'vue';

/** A head advance with monotonic milliseconds for intervals and optional Unix milliseconds for local display. */
export type BlockArrival = { height: number; at: number; receivedAt?: number };

/** Time visible in the block trace before an idle stream clears. */
export const BLOCK_WINDOW_MS = 24_000;
const MAX_ARRIVALS = 12;

/**
 * Tracks consecutive head advances on one visible, connected source. The current height
 * establishes a baseline each time the source changes, since the store may retain an old head.
 */
export function useBlockArrivals(
  source: () => string | null,
  height: () => number
): Readonly<Ref<readonly BlockArrival[]>> {
  const arrivals = shallowRef<BlockArrival[]>([]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastWallTime = 0;

  /** Discard the entire trace across discontinuities, including tab visibility changes. */
  function reset(): void {
    clearTimeout(timer);
    arrivals.value = [];
  }

  /** Advance the window only on arrival, retaining one anchor before the left edge for clipping. */
  function append(nextHeight: number): void {
    clearTimeout(timer);
    const now = performance.now();
    const wallTime = Date.now();
    const cutoff = now - BLOCK_WINDOW_MS;
    const previous = arrivals.value.at(-1);
    // Timers can be delayed, and the performance clock can pause during system sleep.
    const fresh = previous && previous.at > cutoff && previous.at < now && wallTime - lastWallTime < BLOCK_WINDOW_MS;
    const points = fresh ? arrivals.value.slice() : [];
    points.push({ height: nextHeight, at: now, receivedAt: wallTime });
    lastWallTime = wallTime;
    while (points.length > MAX_ARRIVALS || (points.length > 1 && points[1].at < cutoff)) points.shift();
    arrivals.value = points;
    timer = setTimeout(reset, BLOCK_WINDOW_MS);
  }

  watch(
    [source, height],
    ([id, next], [previousId, previous]) => {
      if (
        !id ||
        id !== previousId ||
        document.hidden ||
        !Number.isSafeInteger(next) ||
        next <= 0 ||
        (previous !== 0 && (!Number.isSafeInteger(previous) || next !== previous + 1))
      ) {
        reset();
        return;
      }
      append(next);
    },
    { flush: 'sync' }
  );

  document.addEventListener('visibilitychange', reset);
  onScopeDispose(() => {
    document.removeEventListener('visibilitychange', reset);
    reset();
  });
  return readonly(arrivals);
}
