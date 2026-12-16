import { FPNumber } from '@/lib/substrate/math';
import { calcPriceChange, formatDecimalPlaces } from '@/utils';

/**
 * A percentage needs an observed, positive baseline. Keep enough decimal places
 * to resolve even one codec unit against a large supply without rounding the ratio
 * before multiplying by 100. The shared dashboard widget keeps its original math.
 */
export function chartChange(current?: FPNumber | null, previous?: FPNumber | null, statistics = true): FPNumber | null {
  if (!current?.isFinity() || current.isLtZero() || !previous?.isFinity() || !previous.isGtZero()) return null;
  if (!statistics) return calcPriceChange(FPNumber.fromNatural(current.toString()), previous);
  const delta = current.value.minus(previous.value);
  if (delta.isZero()) return FPNumber.ZERO;
  const places = Math.max(FPNumber.DEFAULT_PRECISION, (previous.value.e ?? 0) - (delta.e ?? 0) + 6);
  const units = delta.shiftedBy(places + 2).dividedToIntegerBy(previous.value);
  return new FPNumber(units.shiftedBy(-places), places);
}

/** Keep a small nonzero currency observation visible below the usual two decimal places. */
export function formatChartCurrency(value: FPNumber): string {
  return value.isGtZero() && value.dp(2).isZero() ? value.toLocaleString(value.precision) : formatDecimalPlaces(value);
}
