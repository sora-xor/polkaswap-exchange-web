/** Offline decision using paired ordinary settlement and a second paid miss. */
import assert from 'node:assert/strict';
import { lastchancePaths, type LastchanceTerms } from './smart-lastchance-model';
import { HOUR } from './smart-passage-model';
import { coverChoice } from './smart-feecover-model';
import type { FeecoverMode } from './smart-feecover-validation';

/** Accumulate unrounded matched outcomes. Keep fee savings, profitable
 * recovery and survival conditional on ordinary profit separate. */
export function feecoverForecast(q: LastchanceTerms, paths: ReturnType<typeof lastchancePaths>) {
  assert(Number.isSafeInteger(q.lagMs) && q.lagMs > 0 && q.lagMs <= HOUR);
  const indices: number[] = [];
  const span = Math.ceil(q.remainingMs / HOUR);
  const empty = () => ({
    profit: 0n,
    closed: 0n,
    cash: 0n,
    failed: 0n,
    forced: 0n,
    retry: 0n,
    available: 0n,
    recovered: 0n,
    survived: 0n,
    stressClosed: 0n,
    stressCash: 0n,
    stressFailed: 0n,
    time: 0n,
  });
  const now = empty(),
    later = empty();
  let best = 0n,
    bestStress = 0n;
  for (const { index, path } of paths) {
    assert(
      Number.isSafeInteger(index) &&
        index >= 24 &&
        index + span <= 501 - Math.ceil(q.ageMs / HOUR) &&
        indices.every((i) => Math.abs(index - i) >= 24)
    );
    indices.push(index);
    const before = later.cash - now.cash,
      stressed = later.stressCash - now.stressCash;
    for (const delay of [0, 1] as const) {
      const w = BigInt(delay ? q.lagMs : HOUR - q.lagMs);
      if (!w) continue;
      for (const [m, wait] of [
        [now, false],
        [later, true],
      ] as const) {
        const r = coverChoice(q, path, delay, wait);
        if (r.ordinary.profit) m.profit += w;
        if (r.ordinary.closed) m.closed += w;
        m.cash += w * r.ordinary.cash;
        m.failed += w * r.ordinary.failed;
        if (r.forced) m.forced += w;
        if (r.stress.retry !== null) m.retry += w;
        if (r.available) m.available += w;
        if (r.survived) m.survived += w;
        if (r.stress.profit) m.recovered += w;
        if (r.stress.closed) m.stressClosed += w;
        m.stressCash += w * r.stress.cash;
        m.stressFailed += w * r.stress.failed;
        m.time += w * BigInt(r.stress.time);
      }
    }
    const gain = later.cash - now.cash - before,
      stressGain = later.stressCash - now.stressCash - stressed;
    if (gain > best) best = gain;
    if (stressGain > bestStress) bestStress = stressGain;
  }
  const mass = BigInt(paths.length * HOUR);
  const odds = (n: bigint, d = mass) => (d ? Number((n * 10000n) / d) : null);
  const mean = (n: bigint, d = mass) => (d ? String(n / d) : null);
  const show = (m: typeof now) => ({
    profitBps: odds(m.profit),
    closedBps: odds(m.closed),
    cash: mean(m.cash),
    failedFees: mean(m.failed),
    missBps: odds(m.forced),
    retryBps: odds(m.retry),
    availableBps: odds(m.available),
    recoveredBps: odds(m.recovered),
    survivedBps: odds(m.survived),
    givenProfitBps: odds(m.survived, m.profit),
    stressClosedBps: odds(m.stressClosed),
    stressCash: mean(m.stressCash),
    stressFailedFees: mean(m.stressFailed),
    stressTimeMs: mass ? Number(m.time / mass) : null,
  });
  const gain = later.cash - now.cash - best,
    stressGain = later.stressCash - now.stressCash - bestStress;
  const ordinary =
    paths.length >= 2 &&
    later.profit > 0n &&
    later.profit >= now.profit &&
    later.failed < now.failed &&
    later.cash > now.cash;
  const value =
    ordinary && later.recovered > 0n && later.recovered >= now.recovered && later.stressCash >= now.stressCash;
  const robust =
    value &&
    later.closed >= now.closed &&
    later.stressClosed >= now.stressClosed &&
    later.stressFailed <= now.stressFailed &&
    later.survived > 0n &&
    later.survived * now.profit >= now.survived * later.profit &&
    gain > 0n &&
    stressGain >= 0n;
  const trimmed = paths.length > 1 ? mass - BigInt(HOUR) : 0n;
  return {
    indices,
    span,
    now: show(now),
    later: show(later),
    trimmedGain: mean(gain, trimmed),
    trimmedStressGain: mean(stressGain, trimmed),
    ordinary,
    value,
    robust,
  };
}

/** Only the current signature can be omitted. The live ledger is untouched. */
export function feecoverSale(mode: FeecoverMode, q: LastchanceTerms, xs: readonly bigint[], ts: readonly bigint[]) {
  assert(['feecoverScreen', 'feecoverValue', 'feecover'].includes(mode));
  const forecast = feecoverForecast(q, lastchancePaths(q, xs, ts));
  const kind = q.held === q.original ? ('whole' as const) : ('balance' as const);
  const { value, robust } = forecast;
  return {
    at: q.at,
    mode,
    kind,
    held: String(q.held),
    credit: String(q.minimum),
    target: String(q.target),
    fee: String(q.fee),
    failed: String(q.failed),
    basis: String(q.basis),
    original: String(q.original),
    proceeds: String(q.proceeds),
    remainingMs: q.remainingMs,
    lagMs: q.lagMs,
    wait: mode === 'feecoverValue' ? value : robust,
    value,
    robust,
    forecast,
  };
}
export type FeecoverEvent = ReturnType<typeof feecoverSale>;
