import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import WcAccounts from '@/lib/soraneo-wallet/src/services/walletconnect/wallet/accounts';

describe('walletconnect/wallet/accounts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('publishes the local session immediately when refreshed', async () => {
    const accounts = new WcAccounts({ getAccounts: () => ['alice', 'bob'] });
    const callback = vi.fn();
    const stop = accounts.subscribe(callback);
    const result = accounts.get();

    expect(callback).toHaveBeenCalledExactlyOnceWith([{ address: 'alice' }, { address: 'bob' }]);
    await expect(result).resolves.toEqual([{ address: 'alice' }, { address: 'bob' }]);
    stop();
    await accounts.get();
    expect(callback).toHaveBeenCalledOnce();
  });

  it('shares one timer across duplicate callbacks with independent, idempotent teardown', async () => {
    const getAccounts = vi.fn(() => ['alice']);
    const accounts = new WcAccounts({ getAccounts });
    const callback = vi.fn();
    const stopFirst = accounts.subscribe(callback);
    const stopSecond = accounts.subscribe(callback);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getAccounts).toHaveBeenCalledOnce();
    expect(callback).toHaveBeenCalledTimes(2);

    stopFirst();
    stopFirst();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(callback).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(1);
    stopSecond();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ignores queued ticks and unsubscribe handles from a stopped loop', async () => {
    const schedule = vi.spyOn(globalThis, 'setInterval');
    const getAccounts = vi.fn(() => ['bob']);
    const accounts = new WcAccounts({ getAccounts });
    const first = vi.fn();
    const second = vi.fn();
    const stop = accounts.subscribe(first);
    const queued = schedule.mock.calls[0][0] as () => void;
    accounts.unsubscribe();
    accounts.subscribe(second);
    stop();
    queued();

    expect(getAccounts).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledExactlyOnceWith([{ address: 'bob' }]);
  });

  it('retries a failed poll while explicit reads surface provider failures', async () => {
    const getAccounts = vi.fn((): string[] => {
      throw new Error('not connected');
    });
    const accounts = new WcAccounts({ getAccounts });
    const callback = vi.fn();
    accounts.subscribe(callback);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(callback).not.toHaveBeenCalled();
    await expect(accounts.get()).rejects.toThrow('not connected');
    getAccounts.mockReturnValue(['alice']);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(callback).toHaveBeenCalledExactlyOnceWith([{ address: 'alice' }]);
  });
});
