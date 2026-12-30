/** Offline conditional reserve paths. An earlier pool's absolute liquidity never funds a simulated exit. */
import assert from 'node:assert/strict';
import {
  hasReboundRoom,
  hasWideDay,
  recoveredSmartDip,
  superSmartExitTrend,
} from '@/features/bot-trading/quote-target';
import { rootPrice, persistence } from './smart-anchor-model';
import type { RecoveryPath, RecoveryTerms } from './smart-recovery-model';

const HOUR = 3_600_000;
const SCALE = 10n ** 18n;
const PRICE = SCALE * SCALE;

/** Compare a close with its own prior 23 observations. Equal prices share the middle rank. */
function features(levels: readonly bigint[], i: number) {
  const z = levels[i],
    prev = levels[i - 1];
  let rank = 0n,
    sum = 0n;
  for (let j = i - 23; j <= i; j++) {
    const v = levels[j];
    sum += v;
    rank += v < z ? 2n : v === z ? 1n : 0n;
  }
  return { rank: (rank * SCALE) / 48n, move: ((z - prev) * SCALE) / (z + prev), sum };
}

/**
 * Match a day rank and signed one-hour root-price change once per block.
 * Both features are dimensionless. Ties keep the most recent origin.
 * Only already completed paths are candidates. Never rank them by outcome.
 */
export function matchingOrigins(levels: readonly bigint[], horizon: number) {
  assert(
    levels.length === 503 && levels.every((v) => v > 0n) && Number.isInteger(horizon) && horizon >= 1 && horizon <= 335
  );
  const now = features(levels, 502);
  const starts: number[] = [];
  for (let end = 502 - horizon; end >= 23; end -= 24) {
    let best = end,
      loss: bigint | undefined;
    for (let i = end; i >= 23 && i > end - 24; i--) {
      const f = features(levels, i);
      const distance = (now.rank - f.rank) ** 2n + (now.move - f.move) ** 2n;
      if (loss === undefined || distance < loss) {
        loss = distance;
        best = i;
      }
    }
    starts.push(best);
  }
  return starts;
}

/**
 * Preserve the historical first-hour return for the inclusion stress. For later hours
 * shrink the dislocation relative to the local daily mean, applying reciprocal factors to the reserves.
 * The projected product before integer rounding stays K_now * K_past(h) / K_past(0).
 */
export function timingPaths(terms: RecoveryTerms, xs: readonly bigint[], ts: readonly bigint[]) {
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
  const starts = matchingOrigins(levels, horizon);
  const daySum = features(levels, 502).sum;
  for (const start of starts) {
    const originSum = features(levels, start).sum;
    const prices = past.slice();
    const books = weights.map((w, h) => {
      const factor = w * current * originSum + (SCALE - w) * levels[start] * daySum;
      const normal = SCALE * current * originSum;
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
  return { rho, paths, starts };
}
