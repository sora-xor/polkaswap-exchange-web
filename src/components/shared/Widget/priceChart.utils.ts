import { FPNumber } from '@/lib/substrate/sdk';
import { CHART_PRICE_PRECISION, chartPriceRatio } from '@/utils/fp';

import type { OCLH, SnapshotItem } from '@/types/chart';

export const signific =
  (value: FPNumber) =>
  (positive: string, negative: string, zero: string): string => {
    if (FPNumber.gt(value, FPNumber.ZERO)) return positive;

    return FPNumber.lt(value, FPNumber.ZERO) ? negative : zero;
  };

/** Keep extremely small or large ratios readable in the axis gutter and the price legend. */
export const formatAmount = (value: FPNumber, precision: number): string => {
  const exponent = value.value.e ?? 0;
  if (exponent < -10 || exponent >= 12) {
    return value.value.toExponential(4).replace('.', FPNumber.DELIMITERS_CONFIG.decimal);
  }
  return value.toLocaleString(precision);
};

/** Compute a quote-per-base ratio before converting to a plotting coordinate. */
export const dividePrice = (priceA: number, priceB: number): number => {
  return chartPriceRatio(
    new FPNumber(priceA, CHART_PRICE_PRECISION),
    new FPNumber(priceB, CHART_PRICE_PRECISION)
  ).value.toNumber();
};

/** The quote's extrema change direction when inverted. Keep both wicks outside the candle body. */
export const dividePrices = (priceA: OCLH, priceB: OCLH): OCLH => {
  const ratios = priceA.map((price, index) => dividePrice(price, priceB[index])) as OCLH;
  if (ratios.some((value) => value <= 0)) return ratios;
  return [ratios[0], ratios[1], Math.min(...ratios), Math.max(...ratios)];
};

/** Express the base price in quote units when a matching quote is present. */
export function mergeSnapshots(base: SnapshotItem, quote?: SnapshotItem): SnapshotItem {
  if (!quote) return base;
  return {
    timestamp: base.timestamp,
    price: dividePrices(base.price, quote.price),
    volume: quote.volume && base.volume ? Math.min(quote.volume, base.volume) : (base.volume ?? 0),
  };
}

/**
 * Aggregates real snapshots into fixed chart buckets without creating missing
 * buckets, keeping sparse history visually sparse instead of inventing prices.
 */
export const aggregateSnapshotsByInterval = (
  collection: readonly SnapshotItem[],
  intervalMs: number
): SnapshotItem[] => {
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
    return [...collection];
  }

  const buckets: SnapshotItem[] = [];

  for (const item of [...collection]
    .filter((item) => Number.isFinite(item.timestamp))
    .sort((a, b) => a.timestamp - b.timestamp)) {
    const timestamp = Math.floor(item.timestamp / intervalMs) * intervalMs;
    const lastBucket = buckets[buckets.length - 1];

    if (!lastBucket || lastBucket.timestamp !== timestamp) {
      buckets.push({
        ...item,
        timestamp,
        price: [...item.price] as OCLH,
      });
      continue;
    }

    lastBucket.price = [
      lastBucket.price[0],
      item.price[1],
      Math.min(lastBucket.price[2], item.price[2]),
      Math.max(lastBucket.price[3], item.price[3]),
    ];
    lastBucket.volume = (lastBucket.volume ?? 0) + (item.volume ?? 0);

    if (lastBucket.baseVolume !== undefined || item.baseVolume !== undefined) {
      lastBucket.baseVolume = (lastBucket.baseVolume ?? 0n) + (item.baseVolume ?? 0n);
    }
    if (lastBucket.targetVolume !== undefined || item.targetVolume !== undefined) {
      lastBucket.targetVolume = (lastBucket.targetVolume ?? 0n) + (item.targetVolume ?? 0n);
    }
  }

  return buckets;
};

export const getPrecision = (value: number): number => {
  let precision = 2;

  if (value === 0 || !Number.isFinite(value)) return precision;

  let abs = Math.abs(value);

  while (Math.floor(abs) <= 0) {
    abs = abs * 10;
    precision++;
  }

  return precision;
};
