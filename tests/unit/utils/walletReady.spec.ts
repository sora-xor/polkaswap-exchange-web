import { afterEach, describe, expect, it, vi } from 'vitest';

import { waitForAccountPair } from '@/utils/walletReady';

const api = vi.hoisted(() => ({ accountPair: null as object | null }));
vi.mock('@/lib/soraneo-wallet/src/api', () => ({ api }));

describe('waitForAccountPair', () => {
  afterEach(() => {
    api.accountPair = null;
    vi.useRealTimers();
  });

  it('runs the operation once when a pair becomes available and returns its result', async () => {
    vi.useFakeTimers();
    const operation = vi.fn(async () => 'ready');
    const result = waitForAccountPair(operation);
    await vi.advanceTimersByTimeAsync(150);
    expect(operation).not.toHaveBeenCalled();

    api.accountPair = {};
    await vi.advanceTimersByTimeAsync(50);
    await expect(result).resolves.toBe('ready');
    expect(operation).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('supports waiting without a callback and propagates errors from the operation', async () => {
    api.accountPair = {};
    await expect(waitForAccountPair()).resolves.toBeUndefined();
    await expect(waitForAccountPair(() => Promise.reject(new Error('failed')))).rejects.toThrow('failed');
  });
});
