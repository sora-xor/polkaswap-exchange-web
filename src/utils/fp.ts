import { FPNumber } from '@/lib/substrate/math';

// A price can be one indivisible unit of an 18-decimal token divided by a 39-digit u128 balance.
export const CHART_PRICE_PRECISION = 64;

/** Divide natural amounts at chart precision without changing the global decimal rounding configuration. */
export function chartPriceRatio(quote: FPNumber, amount: FPNumber): FPNumber {
  if (!quote.isGtZero() || !amount.isGtZero()) return FPNumber.ZERO;
  const units = quote.value.shiftedBy(CHART_PRICE_PRECISION).dividedToIntegerBy(amount.value);
  return new FPNumber(units.shiftedBy(-CHART_PRICE_PRECISION), CHART_PRICE_PRECISION);
}

/**
 * Adjusts an `FPNumber` to the specified precision by leveraging `toFixed`.
 * `FPNumber.dp()` is avoided due to rounding issues in the upstream SDK.
 */
export const toPrecision = (value: FPNumber, precision: number): FPNumber => {
  return new FPNumber(value.toFixed(precision), precision);
};
