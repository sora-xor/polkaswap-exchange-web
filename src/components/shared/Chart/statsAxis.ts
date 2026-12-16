import BigNumber from 'bignumber.js';

import { formatStatistic } from '@/components/shared/Chart/statisticFormat';
import { FPNumber } from '@/lib/substrate/math';

/**
 * ECharts sizes every time-axis bar from the shortest gap. A clipped first
 * interval belongs in its normal UTC slot, even if it covers just one second.
 * Only move it when the next reading confirms the adjacent bucket boundary.
 */
export function firstFlowSlot(points: readonly { timestamp: number }[], stepMs: number): number | undefined {
  const first = points[0]?.timestamp;
  if (first == null || !Number.isSafeInteger(stepMs) || stepMs <= 0) return first;
  const start = Math.floor(first / stepMs) * stepMs;
  return points[1]?.timestamp === start + stepMs ? start : first;
}

/**
 * Reserve enough significant figures for the chart's roughly five subdivisions.
 * A broad range keeps the usual compact labels. Narrow spans need more digits,
 * and interpolated ticks can be smaller than a transferable token unit.
 * The display rate only affects labels, never the data or coordinates.
 */
export function statsValueAxis(points: readonly { value: FPNumber | null }[], rate = 1, fromZero = false) {
  let low: BigNumber | undefined = fromZero ? FPNumber.ZERO.value : undefined;
  let high = FPNumber.ZERO.value;
  for (const { value } of points) {
    if (!value?.isFinity()) continue;
    if (!low || value.value.lt(low)) low = value.value;
    if (value.value.gt(high)) high = value.value;
  }
  const span = high.minus(low ?? high).times(rate);
  const exponent = high.times(rate).e ?? 0;
  const digits = span.isZero() ? 2 : Math.min(17, exponent - (span.e ?? 0) + 2);
  const formatter = (tick: number | string): string => {
    const amount = new BigNumber(tick).times(rate);
    if (amount.e == null || rate <= 0) return '—';
    if (amount.isZero()) return '0';
    const decimal = FPNumber.DELIMITERS_CONFIG.decimal;
    const compactDigits = amount.e < 0 ? 2 : (amount.e % 3) + 3;
    if (amount.e < -3 || amount.e >= 21 || (digits > compactDigits && amount.e > 9)) {
      return amount.precision(Math.max(3, digits), BigNumber.ROUND_HALF_UP).toExponential().replace('.', decimal);
    }
    if (digits > compactDigits)
      return amount.precision(digits, BigNumber.ROUND_HALF_UP).toFixed().replace('.', decimal);
    return formatStatistic(new FPNumber(amount, Math.max(FPNumber.DEFAULT_PRECISION, amount.dp() ?? 0)));
  };
  // Leave room for Sora numerals, the axis offset and label padding.
  const scientific = exponent < -3 || exponent >= 21 || (exponent > 9 && digits > (exponent % 3) + 3);
  const characters = scientific
    ? Math.max(3, digits) + 3 + String(Math.abs(exponent)).length
    : digits + 1 + Math.max(0, -exponent);
  const width = Math.ceil(14 + 7.5 * Math.max(formatter(high.toFixed()).length, characters));
  return { formatter, width };
}
