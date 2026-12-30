/** Offline buy timing. Compare a signed attempt with keeping cash until a later eligible quote. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { projectPosition, type RecoveryTerms } from './smart-recovery-model';
import { recoveryDecision } from './smart-recovery-rule';
import { timingPaths } from './smart-timing-model';

const HOUR = 3_600_000;
type Scores = Parameters<typeof recoveryDecision>[0];
const cache = new Map<string, { scores: Scores; rho: bigint; starts: number[] }>();

/**
 * In scenarios where one hour would make the bid stale, waiting saves a paid
 * failure but may miss a profitable fast fill. Credit only closed fast outcomes.
 * While inventory remains open count losses but no unrealized upside.
 */
export function timingEvidence(paths: Scores[number]['paths'], slow: bigint, total: bigint) {
  assert(slow >= 0n && total >= slow && total > 0n);
  const closed = (r: Scores[number]['paths'][number][number]) => (r.open && r.net > 0n ? 0n : r.net);
  let stale = 0,
    fastValue = 0n,
    slowValue = 0n;
  for (const row of paths) {
    assert(row.length === 4 && row[2].failedBuys === row[3].failedBuys);
    if (!row[2].failedBuys) continue;
    assert(row[2].net < 0n && row[3].net === row[2].net);
    stale++;
    fastValue += closed(row[0]) + closed(row[1]);
    slowValue += row[2].net + row[3].net;
  }
  const edge = (total - slow) * fastValue + slow * slowValue;
  return {
    stale,
    fastValue: String(fastValue),
    slowValue: String(slowValue),
    edge: String(edge),
    wait: !!stale && edge <= 0n,
  };
}

/**
 * Keep every amount in the forecast but rank only those passing capacity,
 * economic recovery and the incremental cost of submitting on a reversing book.
 * Any observed lag activates a paired-depth clock check on the same historical origins.
 */
export function timingDecision(
  scores: Scores,
  cap: bigint,
  count: number,
  totalMs: number,
  fee: bigint,
  capital: bigint
) {
  assert(
    Number.isSafeInteger(count) &&
      count >= 0 &&
      Number.isSafeInteger(totalMs) &&
      totalMs >= 0 &&
      BigInt(totalMs) <= BigInt(count) * BigInt(HOUR)
  );
  assert(scores.length && cap >= 0n && cap <= scores[0].q && scores.every((s, i) => !i || s.q < scores[i - 1].q));
  const lag = BigInt(totalMs) + BigInt(HOUR) / 2n,
    total = (BigInt(count) + 1n) * BigInt(HOUR);
  const { forecast } = recoveryDecision(scores, lag, total, fee, capital);
  const assessments = scores.map(({ q, paths }, i) => {
    const { branches } = forecast.alternatives[i];
    const supported = [0, 1].some((k) => {
      const profitable = (j: number) => BigInt(branches[j].bestOmission) > 0n && branches[j].recovered > 0;
      if (!totalMs) return profitable(k);
      if (!profitable(k) && !profitable(k + 2)) return false;
      const paired = paths.map((row) => (total - lag) * row[k].net + lag * row[k + 2].net);
      return paired.reduce((s, v) => s + v, 0n) > paired.reduce((a, b) => (a < b ? a : b));
    });
    return { input: String(q), capacity: q <= cap, supported, ...timingEvidence(paths, lag, total) };
  });
  const eligible = scores.filter((_, i) => {
    const { capacity, supported, wait } = assessments[i];
    return capacity && supported && !wait;
  });
  const amount = eligible.length ? recoveryDecision(eligible, lag, total, fee, capital).amount : 0n;
  return {
    amount,
    forecast: {
      ...forecast,
      veto: amount === 0n,
      eligible: eligible.map((s) => String(s.q)),
      cap: String(cap),
      assessments,
    },
  };
}

/** Cache simulations only. Recompute the final timing test from settled receipts on every call. */
export function timingOrder(
  terms: RecoveryTerms,
  sizes: bigint[],
  xs: readonly bigint[],
  ts: readonly bigint[],
  count: number,
  totalMs: number,
  capital: bigint,
  cap: bigint
) {
  assert(sizes.length && sizes[0] === terms.ceiling);
  const key = createHash('sha256')
    .update(JSON.stringify(terms, (_, v) => (typeof v === 'bigint' ? String(v) : v)))
    .update('|' + sizes.join(',') + '|' + xs.join(',') + '|' + ts.join(','))
    .digest('hex');
  let cached = cache.get(key);
  if (!cached) {
    const { paths, rho, starts } = timingPaths(terms, xs, ts);
    const scores = sizes.map((q) => ({
      q,
      paths: paths.map((p) => [
        projectPosition(terms, q, p, 0, 1n),
        projectPosition(terms, q, p, 0, 2n),
        projectPosition(terms, q, p, 1, 1n),
        projectPosition(terms, q, p, 1, 2n),
      ]),
    }));
    if (cache.size >= 4096) cache.clear();
    cached = { scores, rho, starts };
    cache.set(key, cached);
  }
  const { amount, forecast } = timingDecision(cached.scores, cap, count, totalMs, terms.costs.sellFee, capital);
  return { amount, forecast: { ...forecast, rho: String(cached.rho), starts: cached.starts } };
}
