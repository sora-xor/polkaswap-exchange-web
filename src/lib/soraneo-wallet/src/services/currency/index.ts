import { timer } from 'rxjs';

import notificationService from '@/services/notification';
import { fetchCurrencyRates, isCurrencySnapshotCurrent, parseCachedCurrencyRates } from '@/services/currency/rates';
import { resolveGlobalPinia } from '@/plugins/pinia';
import { useWalletStore } from '@/stores/wallet';

import { API_ENDPOINT } from '../../consts/currencies';
import { settingsStorage } from '../../util/storage';

import type { FiatExchangeRateObject } from '../../types/currency';

const INTERVAL = 15; // 15min between requests
const ONE_MINUTE = 60_000; // 1 min in milliseconds
const exchangeRateUpdateInterval = timer(0, ONE_MINUTE * 0.25); // 15sec interval checks for data consistency
const MAX_CACHED_AGE_MS = 3 * 24 * 60 * ONE_MINUTE;
let hasShownFiatFallbackNotification = false;

const resolveWalletStore = () => {
  try {
    return useWalletStore(resolveGlobalPinia());
  } catch {
    return null;
  }
};

/** Recheck both clocks on every poll and when a failed request finishes. */
function isUsableCache(rates: FiatExchangeRateObject | null, maxAgeMs: number): rates is FiatExchangeRateObject {
  if (!rates) return false;
  const now = Date.now();
  return (
    rates.timestamp <= now &&
    now - rates.timestamp < maxAgeMs &&
    (rates.sourceTimestamp === undefined || isCurrencySnapshotCurrent(rates.sourceTimestamp, now))
  );
}

/** Compare the full snapshot, including corrections from other tabs with the same timestamp. */
function sameRates(previous: FiatExchangeRateObject | undefined, current: FiatExchangeRateObject): boolean {
  if (previous === current) return true;
  if (!previous) return false;
  const keys = Object.keys(current);
  return keys.length === Object.keys(previous).length && keys.every((key) => current[key] === previous[key]);
}

export class CurrencyExchangeRateService {
  public static readonly apiEndpoint = API_ENDPOINT;

  /** Refresh after 15 minutes. On failure keep only a still-current snapshot with its original timestamps. */
  private static async getRates(
    cachedRates = parseCachedCurrencyRates(settingsStorage.get('fiatExchangeRates'))
  ): Promise<FiatExchangeRateObject> {
    if (isUsableCache(cachedRates, INTERVAL * ONE_MINUTE)) return cachedRates;

    try {
      const fetchedRates = await fetchCurrencyRates();
      return { ...fetchedRates, timestamp: Date.now() };
    } catch (error) {
      if (isUsableCache(cachedRates, MAX_CACHED_AGE_MS)) {
        console.warn('[Exchange rate API] Error while fetching rates, using cached values.');
        return cachedRates;
      }
      throw error;
    }
  }

  /** Observe storage changes without rebuilding the wallet and rewriting identical rates every 15 seconds. */
  public static createExchangeRatesSubscription(
    handler: (newRates: FiatExchangeRateObject) => void,
    errorHandler: () => void
  ): VoidFunction {
    let lastRaw: string | undefined;
    let cached: FiatExchangeRateObject | null = null;
    let published: FiatExchangeRateObject | undefined;
    let unavailable = false;
    const subscription = exchangeRateUpdateInterval.subscribe(async () => {
      try {
        const raw = settingsStorage.get('fiatExchangeRates');
        if (raw !== lastRaw) {
          cached = parseCachedCurrencyRates(raw);
          lastRaw = cached ? raw : undefined;
        }
        const rates = await this.getRates(cached);
        if (subscription.closed) return;
        if (!sameRates(published, rates)) handler({ ...rates });
        published = rates;
        unavailable = false;
        hasShownFiatFallbackNotification = false;
      } catch (error) {
        if (subscription.closed || unavailable) return;
        unavailable = true;
        published = undefined;
        this.resetData(error as Error);
        errorHandler();
      }
    });

    return () => subscription.unsubscribe();
  }

  /** Restore DAI and notify once per outage. */
  static resetData(error?: Error | string): void {
    console.warn('[Exchange rate API] not available. Now using default option.', error);
    if (!hasShownFiatFallbackNotification) {
      hasShownFiatFallbackNotification = true;
      notificationService.notify({
        message: 'Switched to DAI fiat pricing.',
        severity: 'warning',
        timeout: 3000,
      });
    }
    const walletStore = resolveWalletStore();
    walletStore?.updateFiatExchangeRates();
    walletStore?.setFiatCurrency();
  }
}
