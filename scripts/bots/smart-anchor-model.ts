/** Offline conditional reserve paths. An earlier pool's absolute liquidity never funds a simulated exit. */
import assert from 'node:assert/strict';
import {
  hasReboundRoom,
  hasWideDay,
  recoveredSmartDip,
  superSmartExitTrend,
} from '@/features/bot-trading/quote-target';
import type { RecoveryPath, RecoveryTerms } from './smart-recovery-model';

const HOUR = 3_600_000;
const SCALE = 10n ** 18n;
const PRICE = SCALE * SCALE;

/** Floor the square root of the XOR/DAI price, with 18 digits after the decimal. */
export function rootPrice(x: bigint, t: bigint) {
  assert(x > 0n && t > 0n);
  const p = (x * PRICE) / t;
  assert(p > 0n);
  let y = 1n << BigInt(Math.ceil(p.toString(2).length / 2));
  for (;;) {
    const next = (y + p / y) / 2n;
    if (next >= y) return y;
    y = next;
  }
}

/** Integer OLS slope with intercept. Suppress oscillations and explosive paths. No variation implies no correction. */
export function persistence(levels: readonly bigint[]) {
  assert(levels.length >= 3 && levels.every((v) => v > 0n));
  let xx = 0n,
    xy = 0n,
    x = 0n,
    y = 0n;
  const n = BigInt(levels.length - 1);
  for (let i = 1; i < levels.length; i++) {
    const a = levels[i - 1],
      b = levels[i];
    x += a;
    y += b;
    xx += a * a;
    xy += a * b;
  }
  const variance = n * xx - x * x,
    covariance = n * xy - x * y;
  if (!variance || covariance >= variance) return SCALE;
  return covariance <= 0n ? 0n : (SCALE * covariance) / variance;
}

/**
 * Preserve the historical first-hour return for the inclusion stress. For later hours
 * shrink only the difference in root price, applying reciprocal factors to the reserves.
 * The projected product before integer rounding stays K_now * K_past(h) / K_past(0).
 */
export function anchorPaths(terms: RecoveryTerms, xs: readonly bigint[], ts: readonly bigint[]) {
  const { x, t, remainingMs, opening } = terms;
  assert(Number.isSafeInteger(remainingMs) && remainingMs >= 2 * HOUR && remainingMs <= 336 * HOUR);
  assert(xs.length === 503 && ts.length === 503);
  const levels = xs.map((v, i) => rootPrice(v, ts[i]));
  const rho = persistence(levels);
  const current = rootPrice(x, t);
  const horizon = Math.floor(remainingMs / HOUR) - 1;
  const weights = [SCALE, SCALE];
  for (let h = 2; h <= horizon; h++) weights.push((weights[h - 1] * rho) / SCALE);
  const past = xs.slice(-48, -1).map((v, i) => (v * PRICE) / ts[455 + i]);
  const paths: RecoveryPath[] = [];
  for (let start = 502 - horizon; start >= 0; start -= 24) {
    const prices = past.slice();
    const books = weights.map((w, h) => {
      const factor = w * current + (SCALE - w) * levels[start];
      const normal = SCALE * current;
      const a = (x * xs[start + h] * factor) / (xs[start] * normal);
      const b = (t * ts[start + h] * normal) / (ts[start] * factor);
      assert(a >= 2n && b >= 2n && a * PRICE >= b);
      prices.push((a * PRICE) / b);
      return { x: a, t: b };
    });
    const signals: ReturnType<RecoveryPath['signal']>[] = [];
    paths.push({
      books,
      signal(h) {
        assert(Number.isInteger(h) && h >= 0 && h <= horizon);
        const end = 48 + h;
        const day = prices.slice(end - 24, end);
        return (signals[h] ??= {
          trend: superSmartExitTrend(prices.slice(end - 25, end), opening, 'smart-v22'),
          dip: opening && recoveredSmartDip(day),
          room: opening && hasReboundRoom(prices.slice(end - 48, end)),
          wide: opening && hasWideDay(day),
        });
      },
    });
  }
  return { rho, paths };
}
