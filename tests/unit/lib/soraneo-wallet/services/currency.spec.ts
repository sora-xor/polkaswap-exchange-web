import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  getWalletPiniaStoreMock,
  useWalletStoreMock,
  resolveGlobalPiniaMock,
  sharedPinia,
  settingsStorageGetMock,
  notifyMock,
} = vi.hoisted(() => ({
  getWalletPiniaStoreMock: vi.fn(),
  useWalletStoreMock: vi.fn(),
  resolveGlobalPiniaMock: vi.fn(),
  sharedPinia: { id: 'shared-pinia' },
  settingsStorageGetMock: vi.fn(),
  notifyMock: vi.fn(),
}));

vi.mock('@/services/notification', () => ({
  default: {
    notify: notifyMock,
  },
}));

vi.mock('@/stores/wallet', () => ({
  useWalletStore: useWalletStoreMock,
}));

vi.mock('@/plugins/pinia', () => ({
  resolveGlobalPinia: resolveGlobalPiniaMock,
}));

vi.mock('@/lib/soraneo-wallet/src/util/storage', () => ({
  settingsStorage: {
    get: (...args: unknown[]) => settingsStorageGetMock(...args),
  },
}));

describe('wallet lib CurrencyExchangeRateService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    notifyMock.mockClear();
    resolveGlobalPiniaMock.mockReturnValue(sharedPinia);
    useWalletStoreMock.mockImplementation(() => getWalletPiniaStoreMock());
    settingsStorageGetMock.mockReturnValue(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('publishes fresh cached rates without a request and stops polling when detached', async () => {
    vi.useFakeTimers();
    const cached = { usd: 0.99, timestamp: Date.now() - 5 * 60_000 };
    settingsStorageGetMock.mockReturnValue(JSON.stringify(cached));
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const { CurrencyExchangeRateService } = await import('@/lib/soraneo-wallet/src/services/currency');
    const publish = vi.fn();
    const onError = vi.fn();
    const stop = CurrencyExchangeRateService.createExchangeRatesSubscription(publish, onError);
    await vi.advanceTimersByTimeAsync(0);
    stop();
    await vi.advanceTimersByTimeAsync(15_000);

    expect(publish).toHaveBeenCalledExactlyOnceWith(cached);
    expect(onError).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('checks storage every tick but parses and publishes once until the fifteen-minute refresh', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-15T06:00:00Z'));
    const raw = JSON.stringify({ dai: 1, usd: 0.99, timestamp: Date.now() });
    settingsStorageGetMock.mockReturnValue(raw);
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ date: '2026-09-15', dai: { dai: 1, usd: 1.01 } }));
    vi.stubGlobal('fetch', fetchMock);
    const { CurrencyExchangeRateService } = await import('@/lib/soraneo-wallet/src/services/currency');
    const parse = vi.spyOn(JSON, 'parse');
    const publish = vi.fn((rates) => settingsStorageGetMock.mockReturnValue(JSON.stringify(rates)));
    const stop = CurrencyExchangeRateService.createExchangeRatesSubscription(publish, vi.fn());
    await vi.advanceTimersByTimeAsync(15 * 60_000 - 1);
    expect(settingsStorageGetMock).toHaveBeenCalledTimes(60);
    expect(parse.mock.calls.filter(([text]) => text === raw)).toHaveLength(1);
    expect(publish).toHaveBeenCalledOnce();
    expect(fetchMock).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ usd: 1.01, timestamp: Date.now() }));
    await vi.advanceTimersByTimeAsync(15_000);
    expect(publish).toHaveBeenCalledTimes(2);
    stop();
  });

  it('observes corrected rates from another tab even with an unchanged timestamp', async () => {
    vi.useFakeTimers();
    const cached = { dai: 1, usd: 0.99, timestamp: Date.now() };
    settingsStorageGetMock.mockReturnValue(JSON.stringify(cached));
    vi.stubGlobal('fetch', vi.fn());
    const { CurrencyExchangeRateService } = await import('@/lib/soraneo-wallet/src/services/currency');
    const publish = vi.fn();
    const stop = CurrencyExchangeRateService.createExchangeRatesSubscription(publish, vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    settingsStorageGetMock.mockReturnValue(JSON.stringify({ ...cached, usd: 1.01 }));
    await vi.advanceTimersByTimeAsync(15_000);
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenLastCalledWith({ ...cached, usd: 1.01 });
    stop();
  });

  it('rechecks publication age when a failed refresh crosses UTC midnight and recovers after backoff', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-15T23:59:58Z'));
    const cached = { dai: 1, usd: 0.99, sourceTimestamp: Date.parse('2026-09-12'), timestamp: Date.now() - 900_000 };
    settingsStorageGetMock.mockReturnValue(JSON.stringify(cached));
    const pending = Promise.withResolvers<Response>();
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(Response.json({ date: '2026-09-16', dai: { dai: 1, usd: 1.02 } }));
    vi.stubGlobal('fetch', fetchMock);
    const { CurrencyExchangeRateService } = await import('@/lib/soraneo-wallet/src/services/currency');
    const publish = vi.fn();
    const failure = vi.fn();
    const stop = CurrencyExchangeRateService.createExchangeRatesSubscription(publish, failure);
    await vi.advanceTimersByTimeAsync(3_000);
    pending.reject(new Error('network failed'));
    await vi.advanceTimersByTimeAsync(57_000);
    expect(publish).not.toHaveBeenCalled();
    expect(failure).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(publish).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ usd: 1.02 }));
    stop();
  });

  it.each([200, 503])('ignores a late HTTP %i response after unsubscribe', async (status) => {
    vi.useFakeTimers();
    const pending = Promise.withResolvers<Response>();
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(pending.promise));
    const { CurrencyExchangeRateService } = await import('@/lib/soraneo-wallet/src/services/currency');
    const publish = vi.fn();
    const failure = vi.fn();
    const stop = CurrencyExchangeRateService.createExchangeRatesSubscription(publish, failure);
    await vi.advanceTimersByTimeAsync(0);
    stop();
    pending.resolve(
      Response.json({ date: new Date().toISOString().slice(0, 10), dai: { dai: 1, usd: 1 } }, { status })
    );
    await vi.advanceTimersByTimeAsync(15_000);
    expect(publish).not.toHaveBeenCalled();
    expect(failure).not.toHaveBeenCalled();
    expect(notifyMock).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not serve cached rates older than three days after a failed refresh', async () => {
    settingsStorageGetMock.mockReturnValue(JSON.stringify({ usd: 0.99, timestamp: Date.now() - 4 * 86_400_000 }));
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network failed')));
    const { CurrencyExchangeRateService } = await import('@/lib/soraneo-wallet/src/services/currency');
    await expect((CurrencyExchangeRateService as any).getRates()).rejects.toThrow('network failed');
  });

  it('expires an old source snapshot even when it was fetched recently', async () => {
    const sourceTimestamp = Math.floor(Date.now() / 86_400_000) * 86_400_000 - 4 * 86_400_000;
    settingsStorageGetMock.mockReturnValue(
      JSON.stringify({ dai: 1, usd: 0.99, sourceTimestamp, timestamp: Date.now() - 60_000 })
    );
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network failed')));
    const { CurrencyExchangeRateService } = await import('@/lib/soraneo-wallet/src/services/currency');
    await expect((CurrencyExchangeRateService as any).getRates()).rejects.toThrow('network failed');
  });

  it.each([{}, { sourceTimestamp: Math.floor(Date.now() / 86_400_000) * 86_400_000 }])(
    'does not accept timestamps without rates as a valid cache %j',
    async (metadata) => {
      settingsStorageGetMock.mockReturnValue(JSON.stringify({ ...metadata, timestamp: Date.now() - 60_000 }));
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network failed')));
      const { CurrencyExchangeRateService } = await import('@/lib/soraneo-wallet/src/services/currency');
      await expect((CurrencyExchangeRateService as any).getRates()).rejects.toThrow('network failed');
    }
  );

  it.each([
    ['future', Date.now() + 60 * 60_000],
    ['non-finite', 'Infinity'],
  ])('refreshes cached rates with a %s timestamp', async (_case, timestamp) => {
    settingsStorageGetMock.mockReturnValue(JSON.stringify({ usd: 0.99, timestamp }));
    const fetchMock = vi
      .fn()
      .mockResolvedValue(Response.json({ date: new Date().toISOString().slice(0, 10), dai: { dai: 1, usd: 1.01 } }));
    vi.stubGlobal('fetch', fetchMock);

    const { CurrencyExchangeRateService } = await import('@/lib/soraneo-wallet/src/services/currency');
    const rates = await (CurrencyExchangeRateService as any).getRates();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(rates).toEqual(expect.objectContaining({ usd: 1.01, timestamp: expect.any(Number) }));
  });

  it('preserves the age of cached rates when refreshing fails', async () => {
    const updateFiatExchangeRates = vi.fn();
    const setFiatCurrency = vi.fn();

    settingsStorageGetMock.mockReturnValue(
      JSON.stringify({ usd: 1.23, eur: 0.92, timestamp: Date.now() - 16 * 60_000 })
    );
    getWalletPiniaStoreMock.mockReturnValue({
      updateFiatExchangeRates,
      setFiatCurrency,
    });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network failed')));

    const { CurrencyExchangeRateService } = await import('@/lib/soraneo-wallet/src/services/currency');
    const rates = await (CurrencyExchangeRateService as any).getRates();

    expect(rates).toEqual(
      expect.objectContaining({
        usd: 1.23,
        eur: 0.92,
      })
    );
    expect(updateFiatExchangeRates).not.toHaveBeenCalled();
    expect(setFiatCurrency).not.toHaveBeenCalled();
    expect(rates.timestamp).toBe(JSON.parse(settingsStorageGetMock()).timestamp);
  });

  it('resets fiat data through the Pinia wallet store when available', async () => {
    const updateFiatExchangeRates = vi.fn();
    const setFiatCurrency = vi.fn();

    getWalletPiniaStoreMock.mockReturnValue({
      updateFiatExchangeRates,
      setFiatCurrency,
    });

    const { CurrencyExchangeRateService } = await import('@/lib/soraneo-wallet/src/services/currency');

    CurrencyExchangeRateService.resetData('error');

    expect(updateFiatExchangeRates).toHaveBeenCalled();
    expect(setFiatCurrency).toHaveBeenCalled();
    expect(notifyMock).toHaveBeenCalledWith({
      message: 'Switched to DAI fiat pricing.',
      severity: 'warning',
      timeout: 3000,
    });
  });

  it('keeps the fallback safe before Pinia is available', async () => {
    resolveGlobalPiniaMock.mockImplementationOnce(() => {
      throw new Error('pinia not ready');
    });
    const { CurrencyExchangeRateService } = await import('@/lib/soraneo-wallet/src/services/currency');
    expect(() => CurrencyExchangeRateService.resetData('error')).not.toThrow();
    expect(useWalletStoreMock).not.toHaveBeenCalled();
  });

  it('dedupes repeated fiat fallback notifications', async () => {
    getWalletPiniaStoreMock.mockReturnValue({
      updateFiatExchangeRates: vi.fn(),
      setFiatCurrency: vi.fn(),
    });

    const { CurrencyExchangeRateService } = await import('@/lib/soraneo-wallet/src/services/currency');

    CurrencyExchangeRateService.resetData('first');
    CurrencyExchangeRateService.resetData('second');

    expect(notifyMock).toHaveBeenCalledTimes(1);
  });
});
