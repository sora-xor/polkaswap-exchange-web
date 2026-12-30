/** Historical stress before signing. Receipt paths use the observed fee.
 * Price a uniform future network charge on those paths in integer XOR units. */
import assert from 'node:assert/strict';
import { NETWORK, SELL_RATE, type Bid } from './smart-dual-margin-model';
import { expiryBook, passage } from './smart-expiry-model';
import { CAPITAL, HOUR, PRIOR } from './smart-validation-replay';

type Path = {
  proceeds: bigint;
  paid: number;
  minimum: bigint | null;
  filled: boolean;
};
const DAY = 24;

/** The least gain in base units that increases this lot's XOR and puts the
 * wallet strictly ahead of both starting amounts. Earlier fees stay sunk. */
export function requiredGain(q: Pick<Bid, 'capitalX' | 'capitalT' | 'cash'>, x: bigint, t: bigint) {
  assert(q.cash > 0n && q.capitalX > 0n && q.capitalT > 0n && x > 0n && t > 0n);
  const dai = (CAPITAL * q.capitalT * x) / (q.capitalX * t);
  const shortfall = (dai > CAPITAL ? dai : CAPITAL) - q.cash;
  return shortfall > 0n ? shortfall + 1n : 1n;
}

/** Compute the maximum fee satisfying a strict majority and positive pooled
 * spendable gains, including after deleting any consecutive day of origins.
 * A null cap fails even at zero. A zero cap is a valid zero-fee-only result. */
export function feeLimit(paths: readonly Path[], available: bigint, reserve: boolean) {
  assert(paths.length > DAY && available > 0n);
  let proceeds = 0n,
    attempts = 0n;
  const counts: bigint[] = [];
  const caps = paths.map(({ proceeds: gross, paid, minimum, filled }) => {
    assert(Number.isSafeInteger(paid) && paid >= 1 && (filled || (minimum === null && paid === 1 && gross === 0n)));
    assert(minimum === null ? gross <= 0n : minimum > 0n && paid >= 2);
    const n = BigInt(paid + Number(reserve && filled));
    counts.push(n);
    proceeds += gross;
    attempts += n;
    if (minimum === null || gross < minimum) return -1n;
    const room = gross - minimum;
    return (room < available ? room : available) / n;
  });
  const cashLimit = (gain: bigint, n: bigint) => (gain > 0n ? (gain - 1n) / n : -1n);
  let cash = cashLimit(proceeds, attempts),
    sum = 0n,
    count = 0n;
  for (const [i, p] of paths.entries()) {
    sum += p.proceeds;
    count += counts[i];
    if (i >= DAY) {
      sum -= paths[i - DAY].proceeds;
      count -= counts[i - DAY];
    }
    if (i >= DAY - 1) {
      const limit = cashLimit(proceeds - sum, attempts - count);
      if (limit < cash) cash = limit;
    }
  }
  // The action path is fixed here. Coverage is monotone between observed caps.
  const supports = (fee: bigint) => {
    let wins = 0,
      day = 0,
      best = 0;
    for (let i = 0; i < caps.length; i++) {
      const pass = Number(caps[i] >= fee);
      wins += pass;
      day += pass;
      if (i >= DAY) day -= Number(caps[i - DAY] >= fee);
      if (day > best) best = day;
    }
    return 2 * wins > caps.length && 2 * (wins - best) > caps.length - DAY;
  };
  const ordered = [...new Set(caps.filter((v) => v >= 0n))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  let lo = 0,
    hi = ordered.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (supports(ordered[mid])) lo = mid + 1;
    else hi = mid;
  }
  const majority = ordered[lo - 1] ?? -1n;
  // The budget must also fund the most expensive unsuccessful path.
  const budget = available / counts.reduce((a, b) => (a > b ? a : b));
  const joint = majority < cash ? majority : cash;
  const show = (value: bigint) => (value < 0n ? null : String(value));
  return {
    wins: caps.filter((v) => v >= NETWORK).length,
    majority: show(majority),
    cash: show(cash),
    budget: String(budget),
    cap: show(joint < budget ? joint : budget),
  };
}

/** Reuse the previous level model's origins and current guaranteed lot.
 * The last observation is the quote hour and is never used for settlement. */
export function affordableForecast(q: Bid, xs: readonly bigint[], ts: readonly bigint[]) {
  const { gross, held, timeLeftMs, available } = q;
  assert(xs.length === PRIOR + 1 && ts.length === xs.length);
  assert(Number.isSafeInteger(timeLeftMs) && timeLeftMs >= 0 && timeLeftMs <= 335 * HOUR);
  assert(gross > 0n && held > 0n && q.cash > gross + NETWORK && available >= 2n * NETWORK);
  const horizon = Math.floor(timeLeftMs / HOUR);
  if (horizon < 5) return { horizon, enter: false, reason: 'expiry' } as const;
  const net = (gross * 994n) / 1000n;
  assert(net > 0n);
  const buys = xs.slice(0, PRIOR).map((x, i) => {
    assert(x > 0n && ts[i] > 0n);
    return (((net * ts[i]) / (x + net)) * 199n) / 200n;
  });
  const fill = buys.slice(0, PRIOR - horizon).map((v, i) => v > 0n && buys[i + 1] >= v);
  const pos = {
    held,
    cost: gross + NETWORK,
    fee: NETWORK,
    available: available - NETWORK,
    sellRate: SELL_RATE,
    remainingMs: (horizon + 1) * HOUR,
  };
  const depth = (factor: 1n | 2n) => {
    const outcomes = passage(expiryBook(pos, xs, ts, factor), pos, true);
    assert.equal(outcomes.length, fill.length);
    const paths = outcomes.map(({ wait }, i) => {
      if (!fill[i]) return { filled: false, proceeds: 0n, paid: 1, minimum: null };
      const paid = 1 + wait.failures + Number(wait.sold);
      const proceeds = wait.cash + BigInt(paid) * NETWORK;
      assert(wait.sold ? proceeds > 0n : proceeds === -gross);
      const end = i + horizon;
      return { filled: true, proceeds, paid, minimum: wait.sold ? requiredGain(q, xs[end], ts[end]) : null };
    });
    return {
      open: paths.filter((p) => p.filled && p.minimum === null).length,
      base: feeLimit(paths, available, false),
      retry: feeLimit(paths, available, true),
    };
  };
  const full = depth(1n),
    half = depth(2n);
  const lower = (a: string | null, b: string | null) =>
    a === null || b === null ? null : BigInt(a) < BigInt(b) ? a : b;
  const base = lower(full.base.cap, half.base.cap),
    retry = lower(full.retry.cap, half.retry.cap);
  assert(retry === null || (base !== null && BigInt(retry) <= BigInt(base)));
  const enter = retry !== null && BigInt(retry) >= NETWORK;
  return {
    horizon,
    paths: fill.length,
    misses: fill.filter((v) => !v).length,
    full,
    half,
    base,
    retry,
    enter,
    reason: enter ? 'pass' : 'fee',
  } as const;
}
