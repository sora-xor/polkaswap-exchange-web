/** Offline test of submission and first replacement fill risk on ordinary retries. */
import assert from 'node:assert/strict';
import type { ExitQuote } from './smart-opportunity-rule';
import { HOUR } from './smart-passage-model';
import type { SaleMiss } from './smart-relapse-model';
import type { LotTerms } from './smart-retarget-model';
import { retargetSale } from './smart-retarget-rule';
import { attemptValue, replacementPairs, type Pair } from './smart-replacement-model';
import type { ReplacementMode } from './smart-replacement-validation';

const bps = (n: bigint, d: bigint) => (d ? Number((10000n * n) / d) : null);

/** Estimate absolute and conditional probabilities separately. A missing
 * replacement is not a successful fee saving. Omit each origin in both
 * branches and require the decision to survive every omission.
 */
export function replacementForecast(q: ExitQuote, pairs: readonly Pair[], majority: boolean) {
  const hour = BigInt(HOUR);
  const indices: number[] = [];
  const empty = () => ({ signed: 0n, filled: 0n, failed: 0n, pending: 0n, profit: 0n, lateFill: 0n, cash: 0n });
  const now = empty(),
    later = empty();
  let maxSavings = 0n,
    maxProfit = 0n,
    maxCash = 0n;
  const orders = pairs.map(({ index, now: current, later: retry }) => {
    assert(
      Number.isSafeInteger(index) && index >= 24 && index + 25 < 502 && indices.every((i) => Math.abs(i - index) > 25)
    );
    assert(current.hour === 0 && current.minimum === q.minimum && current.late !== null);
    if (retry) assert(Number.isSafeInteger(retry.hour) && retry.hour > 0 && retry.hour <= 24);
    indices.push(index);
    const a = attemptValue(q, current),
      b = attemptValue(q, retry);
    for (const k of Object.keys(a) as (keyof typeof a)[]) {
      now[k] += a[k];
      later[k] += b[k];
    }
    if (a.failed - b.failed > maxSavings) maxSavings = a.failed - b.failed;
    if (b.profit - a.profit > maxProfit) maxProfit = b.profit - a.profit;
    if (b.cash - a.cash > maxCash) maxCash = b.cash - a.cash;
    return {
      index,
      nowSurvives: current.late >= current.minimum,
      hour: retry?.hour ?? null,
      impactBps: retry?.impactBps ?? null,
      survives: retry?.late == null ? null : retry.late >= retry.minimum,
    };
  });
  const mass = hour * BigInt(pairs.length);
  const describe = (r: typeof now) => ({
    signBps: bps(r.signed, mass),
    pendingBps: bps(r.pending, mass),
    missBps: bps(r.failed, mass),
    fillBps: bps(r.filled, mass),
    profitBps: bps(r.profit, mass),
    fillGivenSignatureBps: bps(r.filled, r.signed),
    lateGivenSignatureBps: bps(r.lateFill, r.signed),
    failedFees: mass ? String((q.fee * r.failed) / mass) : null,
    cappedCash: mass ? String(r.cash / mass) : null,
  });
  const gain = later.cash - now.cash - maxCash;
  const safer = pairs.length > 1 && later.filled * now.signed > now.filled * later.signed;
  const protectedProfit = later.profit - now.profit >= maxProfit;
  const saved = now.failed - later.failed > maxSavings;
  return {
    orders,
    now: describe(now),
    later: describe(later),
    safer,
    protectedProfit,
    saved,
    trimmedGain: pairs.length > 1 ? String(gain / (mass - hour)) : null,
    worthwhile: safer && majority && protectedProfit && saved && gain > 0n,
  };
}

/** Preserve the original eligibility, prior paid miss and fee-versus-surplus
 * test. The settlement schedule of the outstanding quote is never an input.
 */
export function replacementSale(
  mode: ReplacementMode,
  q: ExitQuote,
  xs: readonly bigint[],
  ts: readonly bigint[],
  previousWait: boolean,
  misses: readonly SaleMiss[],
  at: number,
  expiresAt: number,
  lot: LotTerms
) {
  assert(['replacement', 'replacementRisk', 'replacementScreen'].includes(mode));
  const prior = retargetSale('retarget', q, xs, ts, previousWait, misses, at, expiresAt, lot);
  const pairs = replacementPairs(q, lot, xs, ts, prior.pairs.cutoff, at, expiresAt - at);
  const replacement = replacementForecast(q, pairs, prior.forecast.majority);
  const signal = prior.value && (mode === 'replacementRisk' ? replacement.safer : replacement.worthwhile);
  return { ...prior, mode, replacement, signal, wait: signal && !previousWait };
}
