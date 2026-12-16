import BigNumber from 'bignumber.js';

import { FPNumber } from '@/lib/substrate/math';

/** Only USD charts convert to the selected display currency. */
export type ChartUnit = { currency: string; rate: number } | { token: string };

const suffixes = ['', 'K', 'M', 'B', 't', 'q', 'Q'];

/** Keep tiny nonzero statistics visible and round just once, at the display boundary. */
export function formatStatistic(value: FPNumber, unit?: ChartUnit, detailed = false, places = 2): string {
  const amount = unit && 'currency' in unit ? value.value.times(unit.rate) : value.value;
  if (amount.e === null) return '—';
  const { decimal, thousand } = FPNumber.DELIMITERS_CONFIG;
  let text: string;
  if (!detailed && !amount.isZero() && (amount.e < -4 || amount.e >= 21)) {
    text = amount.toExponential(places, BigNumber.ROUND_HALF_UP).replace('.', decimal);
  } else {
    const group = detailed ? 0 : Math.max(0, Math.floor(amount.e / 3));
    const scaled = amount.shiftedBy(-3 * group);
    const decimals = Math.max(detailed ? 21 : places, 1 - (scaled.e ?? 0));
    const rounded = scaled.dp(decimals, BigNumber.ROUND_HALF_UP);
    text = rounded.toFormat({ groupSize: 3, decimalSeparator: decimal, groupSeparator: thousand }) + suffixes[group];
  }
  if (!unit) return text;
  return 'currency' in unit ? unit.currency + text : `${text} ${unit.token}`;
}

/** Preserve the distinction between close readings, adding compact digits only when necessary. */
export function formatDistinct(low: FPNumber, high: FPNumber, unit?: ChartUnit): [string, string] {
  for (let digits = 2; digits <= 6; digits++) {
    const a = formatStatistic(low, unit, false, digits);
    const b = formatStatistic(high, unit, false, digits);
    if (a !== b || low.eq(high)) return [a, b];
  }
  return [formatStatistic(low, unit, true), formatStatistic(high, unit, true)];
}

/** Preserve small nonzero results and avoid displaying a rounded near-perfect fit as exact. */
function rounded(value: BigNumber, places: number, limit: number) {
  const amount = value.abs();
  const digits = amount.dp(places, BigNumber.ROUND_HALF_UP);
  const display =
    !amount.isZero() && digits.isZero()
      ? amount.toExponential(1)
      : digits.eq(limit) && amount.lt(limit)
        ? '<' + limit
        : digits.toString();
  return display.replace('.', FPNumber.DELIMITERS_CONFIG.decimal);
}

/** Keep the sign explicit, including when a correlation is very close to an endpoint. */
export function formatCoefficient(value: FPNumber): string {
  const magnitude = rounded(value.value, 3, 1);
  if (magnitude === '<1') return value.isGtZero() ? '<+1' : '>−1';
  const sign = value.isZero() ? '' : value.isGtZero() ? '+' : '−';
  return sign + magnitude;
}

/** Explained variation as a percentage. Flat observations have no defined R². */
export function formatFit(value: FPNumber | null): string {
  return value ? rounded(value.value.times(100), 2, 100) + '%' : '—';
}
