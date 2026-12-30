/** Offline Smart XOR/DAI. Prior approvals and signed minima are external hard constraints. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { searchSteps } from '@/features/bot-trading/drawdown-budget';
import { anchorPaths } from './smart-anchor-model';
import { projectPosition, type RecoveryTerms } from './smart-recovery-model';
import { recoveryDecision, recoverySizes } from './smart-recovery-rule';

const HOUR = 3_600_000;
const RATE = 10n ** 20n;
type Scores = Parameters<typeof recoveryDecision>[0];
const cache = new Map<string, { scores: Scores; rho: bigint }>();

/**
 * Add the largest permitted grid lot whose quoted inventory (before slippage)
 * fits a single 5% sale at half the lowest trailing DAI reserve. An extra
 * favorable buy receipt or a further shock can still require staged sales.
 */
export function anchorSizes(
  terms: RecoveryTerms,
  base: bigint,
  tail: bigint,
  thin: boolean,
  cash: bigint,
  peak: bigint,
  ts: readonly bigint[]
) {
  const sizes = recoverySizes(terms, base, tail, thin, cash, peak);
  const {
    x,
    t,
    ceiling,
    costs: { buyRate, buyFee, sellFee },
  } = terms;
  assert(x > 0n && t > 0n && buyRate >= 0n && buyRate < RATE && ts.length === 503 && ts.every((v) => v > 0n));
  const reserve = ts.reduce((a, b) => (a < b ? a : b), t) / 2n;
  const steps = searchSteps('smart-v22', terms.opening, tail, thin);
  let lo = steps / 2n,
    hi = steps,
    best = 0n;
  while (lo <= hi) {
    const j = (lo + hi) / 2n,
      q = (base * j) / steps;
    const net = (q * (RATE - buyRate)) / RATE;
    const held = (net * t) / (x + net);
    if (q <= ceiling && 19n * held <= reserve) {
      best = q;
      lo = j + 1n;
    } else hi = j - 1n;
  }
  if (best >= 5n * (buyFee + sellFee) && !sizes.includes(best)) sizes.push(best);
  return sizes.sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
}

/**
 * Screen each size independently. An unrealized mark alone cannot authorize a purchase.
 * Once receipts exist, combine the two clocks at each depth BEFORE dropping the worst origin.
 * The previous paired risk utility then ranks only admissible lots.
 */
export function anchorDecision(scores: Scores, count: number, totalMs: number, fee: bigint, capital: bigint) {
  assert(
    Number.isSafeInteger(count) &&
      count >= 0 &&
      Number.isSafeInteger(totalMs) &&
      totalMs >= 0 &&
      BigInt(totalMs) <= BigInt(count) * BigInt(HOUR)
  );
  assert(scores.every((s, i) => !i || s.q < scores[i - 1].q));
  const lag = BigInt(totalMs) + BigInt(HOUR) / 2n,
    total = (BigInt(count) + 1n) * BigInt(HOUR);
  const { forecast } = recoveryDecision(scores, lag, total, fee, capital);
  const eligible = scores.filter(({ paths }, i) => {
    const { branches } = forecast.alternatives[i];
    if (!branches.some((b) => BigInt(b.bestOmission) > 0n && b.recovered > 0)) return false;
    if (!count) return true;
    return [0, 1].some((k) => {
      if (![branches[k], branches[k + 2]].some((b) => BigInt(b.bestOmission) > 0n && b.recovered > 0)) return false;
      const paired = paths.map((row) => (total - lag) * row[k].net + lag * row[k + 2].net);
      return paired.reduce((s, v) => s + v, 0n) > paired.reduce((a, b) => (a < b ? a : b));
    });
  });
  const amount = eligible.length ? recoveryDecision(eligible, lag, total, fee, capital).amount : 0n;
  return { amount, forecast: { ...forecast, veto: amount === 0n, eligible: eligible.map((s) => String(s.q)) } };
}

/** Cache identical projected books and bids only. Receipt history always enters a fresh decision. */
export function anchorOrder(
  terms: RecoveryTerms,
  sizes: bigint[],
  xs: readonly bigint[],
  ts: readonly bigint[],
  count: number,
  totalMs: number,
  capital: bigint
) {
  assert(sizes.length && sizes[0] === terms.ceiling);
  const key = createHash('sha256')
    .update(JSON.stringify(terms, (_, v) => (typeof v === 'bigint' ? String(v) : v)))
    .update('|' + sizes.join(',') + '|' + xs.join(',') + '|' + ts.join(','))
    .digest('hex');
  let cached = cache.get(key);
  if (!cached) {
    const { paths, rho } = anchorPaths(terms, xs, ts);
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
    cached = { scores, rho };
    cache.set(key, cached);
  }
  const { amount, forecast } = anchorDecision(cached.scores, count, totalMs, terms.costs.sellFee, capital);
  return { amount, forecast: { ...forecast, rho: String(cached.rho) } };
}
