/** Development-only decision on an ordinary, already profitable whole-lot retry. */
import assert from 'node:assert/strict';
import { forecastMs } from './smart-continuation-rule';
import type { ExitQuote } from './smart-opportunity-rule';
import { HOUR } from './smart-passage-model';
import type { SaleMiss } from './smart-relapse-model';
import { relapseSale } from './smart-relapse-rule';
import { revisitTracks } from './smart-revisit-model';
import {
  nextSale,
  reserveProjection,
  salePath,
  scheduledSale,
  type LotTerms,
  type Projection,
} from './smart-retarget-model';
import type { RetargetMode } from './smart-retarget-validation';

const BPS = 10000n;
type Origin = { index: number; path: Projection };

/** Accumulate exact delay-weighted totals, reporting restricted time to profit or expiry. */
function totals() {
  return { profit: 0n, closed: 0n, time: 0n, failed: 0n, cash: 0n, capped: 0n };
}

/** Measure target and executable quote jointly on each path. Require the full
 * next signed quote at inclusion, even when the target is much lower.
 */
function summarizeNext(q: ExitQuote, rows: ReturnType<typeof nextSale>[]) {
  if (!rows.length) return null;
  const n = BigInt(rows.length),
    lag = BigInt(q.lagMs),
    hour = BigInt(HOUR);
  type Row = (typeof rows)[number];
  const mean = (get: (r: Row) => bigint) => String(rows.reduce((s, r) => s + get(r), 0n) / n);
  const odds = (test: (r: Row) => boolean) => Number((BPS * BigInt(rows.filter(test).length)) / n);
  const fill = (test: (r: Row) => boolean) =>
    Number((BPS * rows.reduce((s, r) => s + (test(r) ? (r.survives ? hour : hour - lag) : 0n), 0n)) / (n * hour));
  return {
    meanRaw: mean((r) => r.raw),
    meanHurdle: mean((r) => r.hurdle),
    meanCredit: mean((r) => r.credit),
    meanDelayedCredit: mean((r) => r.receipt),
    rawUpBps: odds((r) => r.rises),
    rawDownBps: odds((r) => r.falls),
    upBps: odds((r) => r.hurdle > q.target),
    downBps: odds((r) => r.hurdle < q.target),
    signBps: odds((r) => r.sign),
    fixedSignBps: odds((r) => r.fixed),
    fillBps: fill((r) => r.sign),
    fixedFillBps: fill((r) => r.fixed),
    delayedFillBps: odds((r) => r.sign && r.survives),
    profitFillBps: fill((r) => r.profitable),
  };
}

/** Price both branches on identical origins. A profitable receipt, a losing
 * liquidation and open inventory are distinct outcomes. Compare capped cash
 * only after charging every failed fee. Trim the strongest origin as a unit.
 */
export function retargetForecast(
  q: ExitQuote,
  lot: LotTerms,
  paths: readonly Origin[],
  at: number,
  remainingMs: number
) {
  assert(
    Number.isSafeInteger(at) && Number.isSafeInteger(remainingMs) && remainingMs > 6 * HOUR && remainingMs <= 336 * HOUR
  );
  assert(lot.openedAt > 0 && lot.openedAt < lot.history.at && lot.history.at < at && lot.history.lastMs > 0);
  assert(
    lot.principal > 0n &&
      lot.buyFee > 0n &&
      lot.maximum >= lot.principal &&
      lot.ordinaryBps > 0n &&
      lot.ordinaryBps <= 500n
  );
  assert(lot.purchaseDelay >= 0 && lot.purchaseDelay <= HOUR && Number.isSafeInteger(lot.purchaseDelay));
  assert(
    q.fee > 0n && q.available >= 2n * q.fee && q.basis > lot.principal + lot.buyFee && q.minimum > q.basis + q.fee
  );
  assert(
    q.target > 0n && q.target <= q.minimum && q.target <= lot.scheduled && q.lagMs === forecastMs(lot.history, at)
  );
  const now = totals(),
    later = totals(),
    indices: number[] = [],
    quotes: ReturnType<typeof nextSale>[] = [];
  let best = 0n,
    lost = 0n,
    rescued = 0n;
  for (const { index, path } of paths) {
    assert(
      Number.isSafeInteger(index) && index >= 24 && index < 502 && indices.every((i) => Math.abs(i - index) >= 24)
    );
    indices.push(index);
    assert.equal(
      scheduledSale(q, lot, path.closes(0), q.t, at, remainingMs, 0n),
      lot.scheduled,
      'Different current target'
    );
    quotes.push(nextSale(q, lot, path, at, remainingMs));
    const before = later.capped - now.capped;
    for (const lag of [0, 1] as const) {
      const weight = BigInt(lag ? q.lagMs : HOUR - q.lagMs);
      if (!weight) continue;
      const sign = salePath(q, lot, path, at, remainingMs, 0, lag),
        skip = salePath(q, lot, path, at, remainingMs, 1, lag);
      if (sign.profit && !skip.profit) lost += weight;
      if (!sign.profit && skip.profit) rescued += weight;
      for (const [r, s] of [
        [sign, now],
        [skip, later],
      ] as const) {
        if (r.profit) s.profit += weight;
        if (r.closed) s.closed += weight;
        s.time += weight * BigInt(r.profit ? r.time : remainingMs);
        s.failed += weight * r.failed;
        s.cash += weight * r.cash;
        s.capped += weight * r.capped;
      }
    }
    const contribution = later.capped - now.capped - before;
    if (contribution > best) best = contribution;
  }
  const mass = BigInt(paths.length * HOUR);
  const describe = (s: ReturnType<typeof totals>) =>
    mass
      ? {
          profitableBps: Number((BPS * s.profit) / mass),
          closedBps: Number((BPS * s.closed) / mass),
          msToProfitOrExpiry: Number(s.time / mass),
          failedFees: String(s.failed / mass),
          netCash: String(s.cash / mass),
          cappedCash: String(s.capped / mass),
        }
      : null;
  const majority = later.profit * 2n > mass;
  const trimmed = later.capped - now.capped - best;
  return {
    remainingMs,
    indices,
    scheduled: String(lot.scheduled),
    current: String(q.target),
    next: summarizeNext(q, quotes),
    now: describe(now),
    later: describe(later),
    lostBps: mass ? Number((BPS * lost) / mass) : null,
    rescuedBps: mass ? Number((BPS * rescued) / mass) : null,
    trimmedGain: paths.length > 1 ? String(trimmed / (mass - BigInt(HOUR))) : null,
    majority,
    robust:
      majority && later.profit >= now.profit && later.closed >= now.closed && later.failed < now.failed && trimmed > 0n,
  };
}

/** Preserve the prior retry eligibility and the paired historical origins.
 * Never let future books or a hypothetical failed-swap output enter the quote.
 */
export function retargetSale(
  mode: RetargetMode,
  q: ExitQuote,
  xs: readonly bigint[],
  ts: readonly bigint[],
  previousWait: boolean,
  misses: readonly SaleMiss[],
  at: number,
  expiresAt: number,
  lot: LotTerms
) {
  assert(['retarget', 'retargetScreen', 'retargetOdds'].includes(mode));
  assert(Number.isSafeInteger(expiresAt) && expiresAt > at);
  const prior = relapseSale('relapse', q, xs, ts, previousWait, misses, at);
  const remainingMs = expiresAt - at;
  const tracks = revisitTracks(q, xs, ts, prior.pairs.cutoff, remainingMs);
  const last = Math.floor((remainingMs - 1) / HOUR);
  const paths = tracks.map(({ index }) => ({ index, path: reserveProjection(q, xs, ts, index, last) }));
  const forecast = retargetForecast(q, lot, paths, at, remainingMs);
  const signal = prior.value && (mode === 'retargetOdds' ? forecast.majority : forecast.robust);
  return { ...prior, mode, forecast, signal, wait: signal && !previousWait };
}
