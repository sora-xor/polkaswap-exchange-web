import { fetchBoundedJson } from '@/services/fetchBoundedJson';

import type { FiatExchangeRateObject } from '@/lib/soraneo-wallet/src/types/currency';

/** Public daily DAI-relative reference rates, served as CORS-enabled static JSON. */
export const CURRENCY_RATE_ENDPOINT =
  'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/dai.min.json';

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_SNAPSHOT_BYTES = 256 * 1024;
const FAILURE_RETRY_MS = 60_000;
const DAY_MS = 86_400_000;
let pendingRates: Promise<FiatExchangeRateObject> | null = null;
let retryAt = 0;
let lastFailure: Error | null = null;

/** Keep the provider's UTC publication age bounded, including after caching. */
export function isCurrencySnapshotCurrent(publishedAt: unknown, now = Date.now()): publishedAt is number {
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  return (
    typeof publishedAt === 'number' &&
    Number.isFinite(publishedAt) &&
    publishedAt > 0 &&
    publishedAt % DAY_MS === 0 &&
    publishedAt <= today &&
    today - publishedAt <= 3 * DAY_MS
  );
}

/** Admit only positive, finite three-letter quotes from either JSON source. */
function readQuotes(values: object): FiatExchangeRateObject {
  const rates: FiatExchangeRateObject = {};
  for (const [currency, value] of Object.entries(values)) {
    if (/^[a-z]{3}$/.test(currency) && typeof value === 'number' && Number.isFinite(value) && value > 0) {
      rates[currency] = value;
    }
  }
  return rates;
}

/** Rebuild a wallet snapshot from permitted fields. Its age must still be checked on every use. */
export function parseCachedCurrencyRates(raw: unknown): FiatExchangeRateObject | null {
  // Only ASCII codes and numbers are stored. Limit the string before parsing it.
  if (typeof raw !== 'string' || !raw || raw.length > MAX_SNAPSHOT_BYTES) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const { dai, timestamp, sourceTimestamp } = parsed as Record<string, unknown>;
  if (typeof timestamp !== 'number' || !Number.isSafeInteger(timestamp) || timestamp <= 0) return null;
  // Legacy USD snapshots may omit DAI. A published DAI snapshot must always have an exact unit base.
  if ((dai !== undefined || sourceTimestamp !== undefined) && dai !== 1) return null;
  const rates = readQuotes(parsed);
  if (!rates.usd) return null;
  if (sourceTimestamp !== undefined) {
    if (!isCurrencySnapshotCurrent(sourceTimestamp, timestamp)) return null;
    rates.sourceTimestamp = sourceTimestamp;
  }
  rates.timestamp = timestamp;
  return rates;
}

/** Reject malformed, future, or obsolete snapshots before they reach fiat displays. */
export function parseCurrencyRates(payload: unknown, now = Date.now()): FiatExchangeRateObject {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Currency rates payload is invalid');
  }
  const { date, dai } = payload as { date?: unknown; dai?: unknown };
  const publishedAt =
    typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00Z`) : NaN;
  if (!isCurrencySnapshotCurrent(publishedAt, now) || new Date(publishedAt).toISOString().slice(0, 10) !== date) {
    throw new Error('Currency rates snapshot is stale or has an invalid date');
  }
  if (!dai || typeof dai !== 'object' || Array.isArray(dai)) {
    throw new Error('Currency rates have no DAI base');
  }
  const rates = readQuotes(dai);
  if (rates.dai !== 1 || !rates.usd) throw new Error('Currency rates have an invalid DAI base');
  return { ...rates, sourceTimestamp: publishedAt };
}

/** Share concurrent rate refreshes and limit retries after a failed request. */
export function fetchCurrencyRates(): Promise<FiatExchangeRateObject> {
  if (pendingRates) return pendingRates;
  if (lastFailure && Date.now() < retryAt) return Promise.reject(lastFailure);

  pendingRates = (async () => {
    try {
      // The provider's @latest URL can carry a week-long browser TTL. Revalidate
      // each scheduled refresh; the validated payload date bounds its real age.
      const payload = await fetchBoundedJson(CURRENCY_RATE_ENDPOINT, {
        source: 'Currency rates',
        maxBytes: MAX_SNAPSHOT_BYTES,
        timeoutMs: REQUEST_TIMEOUT_MS,
        cache: 'no-cache',
      });
      const rates = parseCurrencyRates(payload);
      lastFailure = null;
      retryAt = 0;
      return rates;
    } catch (error) {
      lastFailure = error instanceof Error ? error : new Error('Currency rates request failed');
      retryAt = Date.now() + FAILURE_RETRY_MS;
      throw lastFailure;
    }
  })().finally(() => {
    pendingRates = null;
  });
  return pendingRates;
}
