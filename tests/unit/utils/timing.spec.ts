import { afterEach, describe, expect, it, vi } from 'vitest';

import { delay } from '@/utils/timing';

describe('utils/timing', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    { requested: undefined, expected: 50 },
    { requested: 125, expected: 125 },
  ])('resolves after $expected ms', async ({ requested, expected }) => {
    vi.useFakeTimers();
    const onResolved = vi.fn();
    const pending = delay(requested).then(onResolved);

    await vi.advanceTimersByTimeAsync(expected - 1);
    expect(onResolved).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(onResolved).toHaveBeenCalledTimes(1);
  });

  it('rejects only after the requested timeout when used as a deadline', async () => {
    vi.useFakeTimers();
    const onRejected = vi.fn();
    const pending = delay(250, false).catch(onRejected);

    await vi.advanceTimersByTimeAsync(249);
    expect(onRejected).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await pending;

    expect(onRejected).toHaveBeenCalledExactlyOnceWith(undefined);
  });
});
