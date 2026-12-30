import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-09-15T06:00:00Z');
const snapshot = { date: '2026-09-15', dai: { dai: 1, usd: 0.99979, eur: 0.86669, jpy: 154.67, xau: 0.00023 } };

describe('static DAI reference rates', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('keeps actual DAI-relative conversions and excludes invalid rates and unsafe keys', async () => {
    const { parseCurrencyRates } = await import('@/services/currency/rates');
    const rates = parseCurrencyRates({
      ...snapshot,
      dai: { ...snapshot.dai, bad: -1, zero: 0, inf: Infinity, str: '123', constructor: 5, __proto__: {} },
    });
    expect(rates).toEqual({ ...snapshot.dai, sourceTimestamp: Date.parse(snapshot.date + 'T00:00:00Z') });
    expect(rates.usd).not.toBe(1);
  });

  it.each([
    null,
    [],
    { date: '2026-09-15', dai: [] },
    { ...snapshot, date: '2026-09-11' },
    { ...snapshot, date: '2026-09-16' },
    { ...snapshot, date: '2026-02-30' },
    { ...snapshot, date: 'bad' },
    { ...snapshot, dai: { dai: 2, usd: 1 } },
    { ...snapshot, dai: { dai: 1, usd: 0 } },
  ])('rejects invalid or stale input %j', async (payload) => {
    const { parseCurrencyRates } = await import('@/services/currency/rates');
    expect(() => parseCurrencyRates(payload)).toThrow();
  });

  it('accepts the three-day publication grace period', async () => {
    const { parseCurrencyRates } = await import('@/services/currency/rates');
    expect(parseCurrencyRates({ ...snapshot, date: '2026-09-12' })).toEqual({
      ...snapshot.dai,
      sourceTimestamp: Date.parse('2026-09-12T00:00:00Z'),
    });
  });

  it('validates stored quotes before returning a new snapshot and preserves legacy USD caches', async () => {
    const { parseCachedCurrencyRates } = await import('@/services/currency/rates');
    const timestamp = NOW.getTime();
    const sourceTimestamp = Date.parse(snapshot.date);
    const valid = { ...snapshot.dai, sourceTimestamp, timestamp };
    const saved = { ...valid, bad: -4, foo: 0, gbp: '3', ABC: 1, extra: 2, constructor: 1 };
    expect(parseCachedCurrencyRates(JSON.stringify(saved))).toEqual(valid);
    const legacy = { usd: 0.99, timestamp };
    expect(parseCachedCurrencyRates(JSON.stringify(legacy))).toEqual(legacy);
  });

  it.each([
    { dai: 0.5, usd: 1 },
    { dai: 1, usd: '1' },
    { usd: 0, eur: 1 },
    { eur: 0.97 },
    { usd: 1, sourceTimestamp: Date.parse(snapshot.date) },
    { dai: 1, usd: 1, sourceTimestamp: Date.parse('2026-09-16') },
    { dai: 1, usd: 1, sourceTimestamp: 'invalid' },
    { usd: 1, timestamp: 1.5 },
  ])('rejects invalid stored reference rates %j', async (values) => {
    const { parseCachedCurrencyRates } = await import('@/services/currency/rates');
    expect(parseCachedCurrencyRates(JSON.stringify({ timestamp: NOW.getTime(), ...values }))).toBeNull();
  });

  it('rejects oversized or malformed cache entries', async () => {
    const { parseCachedCurrencyRates } = await import('@/services/currency/rates');
    const oversized = JSON.stringify({ usd: 1, timestamp: NOW.getTime(), note: 'x'.repeat(256 * 1024) });
    for (const raw of [null, '[', '[]', oversized]) expect(parseCachedCurrencyRates(raw)).toBeNull();
  });

  it('shares concurrent requests and uses the public CORS-enabled endpoint without credentials', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json(snapshot));
    vi.stubGlobal('fetch', fetchMock);
    const { fetchCurrencyRates, CURRENCY_RATE_ENDPOINT } = await import('@/services/currency/rates');
    const first = fetchCurrencyRates();
    const second = fetchCurrencyRates();
    expect(first).toBe(second);
    expect(await first).toEqual({ ...snapshot.dai, sourceTimestamp: Date.parse(snapshot.date + 'T00:00:00Z') });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      CURRENCY_RATE_ENDPOINT,
      expect.objectContaining({
        cache: 'no-cache',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: expect.any(AbortSignal),
      })
    );
    expect(CURRENCY_RATE_ENDPOINT).toBe(
      'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/dai.min.json'
    );
  });

  it('does not retry every subscription tick after an HTTP failure and recovers after backoff', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValue(Response.json(snapshot));
    vi.stubGlobal('fetch', fetchMock);
    const { fetchCurrencyRates } = await import('@/services/currency/rates');
    await expect(fetchCurrencyRates()).rejects.toThrow('HTTP 503');
    vi.advanceTimersByTime(15_000);
    await expect(fetchCurrencyRates()).rejects.toThrow('HTTP 503');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(45_000);
    expect(await fetchCurrencyRates()).toEqual({
      ...snapshot.dai,
      sourceTimestamp: Date.parse(snapshot.date + 'T00:00:00Z'),
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('aborts a stalled request after ten seconds', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url, options) =>
          new Promise((_resolve, reject) => {
            options.signal.addEventListener('abort', () => reject(new Error('aborted')));
          })
      )
    );
    const { fetchCurrencyRates } = await import('@/services/currency/rates');
    const assertion = expect(fetchCurrencyRates()).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.advanceTimersByTimeAsync(10_000);
    await assertion;
  });

  it('rejects excessive declared or streamed bytes and keeps errors free of response text', async () => {
    const { fetchCurrencyRates } = await import('@/services/currency/rates');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const tooLarge = ' '.repeat(256 * 1024) + JSON.stringify(snapshot);
    for (const [body, length, message] of [
      [JSON.stringify(snapshot), '262145', 'response length'],
      [tooLarge, '128', 'size limit'],
      ['invalid feed contents', '21', 'Malformed Currency rates JSON.'],
    ]) {
      fetchMock.mockResolvedValueOnce(new Response(body, { headers: { 'Content-Length': length } }));
      await expect(fetchCurrencyRates()).rejects.toThrow(message);
      vi.advanceTimersByTime(60_000);
    }
  });

  it('releases a stalled response and lets a later refresh recover after backoff', async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream({ cancel });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(stream))
      .mockResolvedValueOnce(Response.json(snapshot));
    vi.stubGlobal('fetch', fetchMock);
    const { fetchCurrencyRates } = await import('@/services/currency/rates');
    const rejected = expect(fetchCurrencyRates()).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.advanceTimersByTimeAsync(10_000);
    await rejected;
    expect(stream.locked).toBe(false);
    expect(cancel).toHaveBeenCalledOnce();
    await expect(fetchCurrencyRates()).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(fetchMock).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(60_000);
    expect(await fetchCurrencyRates()).toMatchObject(snapshot.dai);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clears a synchronous fetch failure before the next retry', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(() => {
        throw new Error('network');
      })
      .mockResolvedValue(Response.json(snapshot));
    vi.stubGlobal('fetch', fetchMock);
    const { fetchCurrencyRates } = await import('@/services/currency/rates');
    await expect(fetchCurrencyRates()).rejects.toThrow('network');
    vi.advanceTimersByTime(60_000);
    expect(await fetchCurrencyRates()).toEqual({
      ...snapshot.dai,
      sourceTimestamp: Date.parse(snapshot.date + 'T00:00:00Z'),
    });
  });
});
