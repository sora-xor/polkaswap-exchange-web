import { FPNumber } from '@/lib/substrate/math';
import { calcPriceChange, formatDecimalPlaces } from '@/utils';

/** A percentage needs an observed, positive baseline. Use full precision even for indivisible tokens. */
export function chartChange(current?: FPNumber | null, previous?: FPNumber | null): FPNumber | null {
  if (!current || !previous?.isGtZero()) return null;
  return calcPriceChange(FPNumber.fromNatural(current.toString()), previous);
}

/** Keep a small nonzero currency observation visible below the usual two decimal places. */
export function formatChartCurrency(value: FPNumber): string {
  return value.isGtZero() && value.dp(2).isZero() ? value.toLocaleString(value.precision) : formatDecimalPlaces(value);
}
