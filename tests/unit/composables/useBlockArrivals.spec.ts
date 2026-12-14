import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, ref, type EffectScope } from 'vue';

import { BLOCK_WINDOW_MS, useBlockArrivals } from '@/composables/useBlockArrivals';

describe('useBlockArrivals', () => {
  let scope: EffectScope;
  let hidden: boolean;

  beforeEach(() => {
    scope = effectScope();
    vi.useFakeTimers({ now: 0 });
    hidden = false;
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  });

  afterEach(() => {
    scope.stop();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  /** Simulate the independent source and head signals supplied by the host page. */
  function observe(initialHeight = 100) {
    const source = ref<string | null>('network-1/node-a');
    const height = ref(initialHeight);
    const arrivals = scope.run(() =>
      useBlockArrivals(
        () => source.value,
        () => height.value
      )
    )!;
    return { source, height, arrivals };
  }

  it('records only observed increments and captures every synchronous update at its arrival time', () => {
    const { height, arrivals } = observe();
    expect(arrivals.value).toEqual([]);
    vi.advanceTimersByTime(321);
    height.value++;
    vi.advanceTimersByTime(5_250);
    height.value++;
    vi.advanceTimersByTime(1);
    height.value++;
    height.value = 103;
    expect(arrivals.value).toEqual([
      { height: 101, at: 321, receivedAt: 321 },
      { height: 102, at: 5_571, receivedAt: 5_571 },
      { height: 103, at: 5_572, receivedAt: 5_572 },
    ]);
  });

  it('captures corrected wall time separately from the monotonic arrival clock', () => {
    const { height, arrivals } = observe();
    const start = Date.UTC(2026, 11, 13, 11, 59, 59);
    vi.setSystemTime(start);
    height.value++;
    vi.advanceTimersByTime(6_000);
    vi.setSystemTime(start - 3_000);
    height.value++;
    expect(arrivals.value).toEqual([
      { height: 101, at: 0, receivedAt: start },
      { height: 102, at: 6_000, receivedAt: start - 3_000 },
    ]);
  });

  it('shows the first nonzero observation after the waiting state', () => {
    const { height, arrivals } = observe(0);
    expect(arrivals.value).toEqual([]);
    height.value = 12_345;
    expect(arrivals.value).toEqual([{ height: 12_345, at: 0, receivedAt: 0 }]);
    height.value = 0;
    expect(arrivals.value).toEqual([]);
    height.value = 1;
    expect(arrivals.value).toEqual([{ height: 1, at: 0, receivedAt: 0 }]);
  });

  it('starts a new trace when updates share a timestamp, avoiding a zero-length interval', () => {
    const { height, arrivals } = observe();
    height.value++;
    height.value++;
    expect(arrivals.value).toEqual([{ height: 102, at: 0, receivedAt: 0 }]);
  });

  it('clears across node and network switches and disregards retained or disconnected heights', () => {
    const { source, height, arrivals } = observe();
    for (const id of ['network-1/node-b', 'network-2/node-b', null]) {
      height.value++;
      expect(arrivals.value).toHaveLength(1);
      source.value = id;
      expect(arrivals.value).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
    }
    height.value++;
    expect(arrivals.value).toEqual([]);
    source.value = 'network-2/node-b';
    expect(arrivals.value).toEqual([]);
    height.value++;
    expect(arrivals.value).toEqual([{ height: 105, at: 0, receivedAt: 0 }]);
  });

  it.each([98, 105])('does not bridge a jump or regression to %s', (value) => {
    const { height, arrivals } = observe();
    height.value++;
    height.value = value;
    expect(arrivals.value).toEqual([]);
    height.value++;
    expect(arrivals.value).toEqual([{ height: value + 1, at: 0, receivedAt: 0 }]);
  });

  it.each([NaN, Infinity, -1, 101.5, Number.MAX_SAFE_INTEGER + 1])('rejects an invalid height of %s', (value) => {
    const { height, arrivals } = observe();
    height.value++;
    height.value = value;
    expect(arrivals.value).toEqual([]);
    height.value = 1;
    expect(arrivals.value).toEqual([]);
    height.value = 2;
    expect(arrivals.value).toEqual([{ height: 2, at: 0, receivedAt: 0 }]);
  });

  it('discards hidden updates and restarts without replaying an arrival on resume', () => {
    const { height, arrivals } = observe();
    height.value++;
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(arrivals.value).toEqual([]);
    height.value++;
    expect(arrivals.value).toEqual([]);
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(arrivals.value).toEqual([]);
    height.value++;
    expect(arrivals.value).toEqual([{ height: 103, at: 0, receivedAt: 0 }]);
  });

  it('keeps one anchor before the window and holds the trace unchanged until 24s of silence', () => {
    const { height, arrivals } = observe();
    for (let i = 0; i < 5; i++) {
      vi.advanceTimersByTime(7_000);
      height.value++;
    }
    expect(arrivals.value.map((point) => point.height)).toEqual([101, 102, 103, 104, 105]);
    vi.advanceTimersByTime(7_000);
    height.value++;
    expect(arrivals.value.map((point) => point.height)).toEqual([102, 103, 104, 105, 106]);
    const trace = arrivals.value;
    vi.advanceTimersByTime(23_999);
    expect(arrivals.value).toBe(trace);
    vi.advanceTimersByTime(1);
    expect(arrivals.value).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('breaks the trace after sleep even when the expiry callback has not fired', () => {
    const { height, arrivals } = observe();
    height.value++;
    vi.setSystemTime(Date.now() + BLOCK_WINDOW_MS);
    vi.advanceTimersByTime(1);
    height.value++;
    expect(arrivals.value.map((point) => point.height)).toEqual([102]);
    vi.advanceTimersByTime(BLOCK_WINDOW_MS);
    expect(arrivals.value).toEqual([]);
  });

  it('checks elapsed time on arrival when the event loop has delayed expiry', () => {
    const { height, arrivals } = observe();
    height.value++;
    vi.spyOn(performance, 'now').mockReturnValue(BLOCK_WINDOW_MS);
    height.value++;
    expect(arrivals.value).toEqual([{ height: 102, at: BLOCK_WINDOW_MS, receivedAt: 0 }]);
  });

  it('bounds a burst and releases the timer, watcher and visibility listener on disposal', () => {
    const remove = vi.spyOn(document, 'removeEventListener');
    const { height, arrivals } = observe();
    for (let i = 0; i < 15; i++) {
      vi.advanceTimersByTime(1);
      height.value++;
    }
    expect(arrivals.value).toHaveLength(12);
    expect(arrivals.value[0].height).toBe(104);
    expect(vi.getTimerCount()).toBe(1);
    scope.stop();
    expect(remove).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    height.value++;
    expect(arrivals.value).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
