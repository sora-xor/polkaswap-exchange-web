import { afterEach, describe, expect, it, vi } from 'vitest';
import { createQuantRefresh, quantCloseAt } from '@/features/bot-trading/quant-refresh';

const midnight = Date.UTC(2027, 0, 1);
const minute = 60_000;

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Quant research clock', () => {
  it('uses the preceding completed close until the publication delay expires, including at year end', () => {
    expect(quantCloseAt(midnight + 4 * minute - 1)).toBe(midnight - 60 * minute);
    expect(quantCloseAt(midnight + 4 * minute)).toBe(midnight);
  });

  it('catches up once on tab restore and disarms on disposal even if a refresh finishes late', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(midnight + minute);
    const refresh = vi.fn(async () => {});
    const clock = createQuantRefresh(Date.now, refresh);
    const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    clock.schedule(true);
    vi.setSystemTime(midnight + 5 * minute);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(refresh).not.toHaveBeenCalled();
    visible.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pageshow'));
    await vi.advanceTimersByTimeAsync(3 * minute);
    expect(refresh).toHaveBeenCalledTimes(1);
    clock.schedule(false);
    await vi.advanceTimersByTimeAsync(5 * minute);
    expect(refresh).toHaveBeenCalledTimes(2);
    clock.dispose();
    clock.schedule(true);
    await vi.advanceTimersByTimeAsync(60 * minute);
    window.dispatchEvent(new Event('pageshow'));
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('retries a failure near the next publication at the earlier boundary', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(midnight + 2 * minute);
    const refresh = vi.fn(async () => {});
    const clock = createQuantRefresh(Date.now, refresh);
    clock.schedule(false);
    await vi.advanceTimersByTimeAsync(2 * minute);
    expect(refresh).toHaveBeenCalledTimes(1);
    clock.dispose();
  });
});
