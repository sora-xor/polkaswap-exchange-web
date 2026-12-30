/** Offline first-passage forecast for the next signed purchase, its receipt and expiry.
 * Reserve amounts and cash use integer base units. A sale check can see only earlier books.
 */
import assert from 'node:assert/strict';
import { bidImpactLimit } from '@/features/bot-trading/quote-target';
import { compareBids, settleBid } from './smart-defer-model';
import { jointOrigins } from './smart-joint-model';
import { confirmsQuote } from './smart-patience-rule';
import type { RecoveryTerms } from './smart-recovery-model';
import { HOUR } from './smart-window-model';

const RATE = 10n ** 20n;
const DAY = 24;
const WEEK = 168;
const HISTORY = 502;
type Quote = Parameters<typeof settleBid>[0] & { watching: boolean };
type Book = Parameters<typeof settleBid>[2];
type Pool = ReturnType<Book>;
type Series = readonly bigint[];

/** Invert integer XYK proceeds including both truncations. A quote below this
 * DAI threshold cannot cover the whole purchase and the two network fees.
 */
export function saleBounds(principal: bigint, terms: RecoveryTerms) {
  const { buyFee, sellFee, sellRate, slip } = terms.costs;
  assert(principal > 0n && buyFee > 0n && sellFee > 0n && sellRate >= 0n && sellRate < RATE);
  assert(slip >= 0n && slip < RATE);
  const ceil = (n: bigint, d: bigint) => (n + d - 1n) / d;
  const net = ceil((principal + buyFee + sellFee + 1n) * RATE, RATE - slip);
  const gross = ceil(net * RATE, RATE - sellRate);
  return ({ x, t }: Pool) => {
    const a = x / 2n,
      b = t / 2n;
    assert(a > 0n && b > 0n);
    const lower = a > gross ? ceil(gross * b, a - gross) : terms.lotCap + 1n;
    const credit = (held: bigint) => (((((held * a) / (b + held)) * (RATE - sellRate)) / RATE) * (RATE - slip)) / RATE;
    return { lower, upper: b / 19n, credit };
  };
}
type Exit = ReturnType<ReturnType<typeof saleBounds>>;

/** Price the proposed lot against past sale opportunities a day apart. The
 * latest must still fit a week or the shorter remaining horizon. Neither
 * the prospective purchase receipt nor the current quote is a sale label.
 */
export function supportedLot(held: bigint, at: number, remainingMs: number, exit: (h: number) => Exit) {
  assert(held > 0n && Number.isSafeInteger(at) && remainingMs > DAY * HOUR);
  let latest: number | undefined;
  const recent = at - Math.min(WEEK, Math.floor(remainingMs / HOUR));
  for (let h = at - 2; h >= at - HISTORY; h--) {
    if (latest === undefined && h < recent) return false;
    const sign = exit(h);
    if (held < sign.lower || held > sign.upper) continue;
    const receipt = exit(h + 1);
    if (held < receipt.lower || receipt.credit(held) < sign.credit(held)) continue;
    if (latest !== undefined) return true;
    latest = h;
    h -= DAY - 1;
  }
  return false;
}

/** Roll the visible history forward one projected book at a time. Require
 * two consecutive supported quotes. A missing or unsupported quote resets
 * confirmation and the first valid bid ends the search regardless of its fill.
 */
export function executableBid(q: Quote, terms: RecoveryTerms, book: Book, history: readonly Exit[]) {
  assert.equal(history.length, HISTORY);
  const bounds = saleBounds(q.input, terms);
  const forward: Exit[] = [];
  const exit = (h: number) => (h < 0 ? history[HISTORY + h] : (forward[h] ??= bounds(book(h))));
  const { costs: c, lotCap, limitBps, remainingMs } = terms;
  const net = (q.input * (RATE - c.buyRate)) / RATE;
  const impact = limitBps * BigInt(bidImpactLimit('smart-v22', q.input, c.buyFee + c.sellFee));
  assert(limitBps > 0n && limitBps <= 500n && net > 0n && q.floor > 0n && q.floor <= q.minimum);
  let prior = q.watching ? q.minimum : 0n;
  for (let h = 1; remainingMs - h * HOUR > DAY * HOUR; h++) {
    const { x, t } = book(h);
    const gross = (net * t) / (x + net);
    const bid = (gross * (RATE - c.slip)) / RATE;
    if (
      gross > lotCap ||
      bid < q.floor ||
      net * 1000000n > impact * (x + net) ||
      !supportedLot(bid, h, remainingMs - h * HOUR, exit)
    ) {
      prior = 0n;
      continue;
    }
    if (confirmsQuote(prior, bid, HOUR, c.slip)) return h;
    prior = bid;
  }
  return null;
}

type Outcome = { weight: bigint; sign: number | null; stale: boolean; lag: 0 | 1 };

/** Competing first-order outcomes. A stale receipt spends the fee and
 * leaves no executable fill in this one-order experiment. Keep unsigned
 * expiry distinct from that paid failure in every probability and mean.
 */
export function nextTiming(rows: readonly Outcome[], horizon: number) {
  assert(Number.isSafeInteger(horizon) && horizon > DAY * HOUR && horizon <= 336 * HOUR);
  let mass = 0n,
    missed = 0n,
    expired = 0n,
    filled = 0n,
    elapsed = 0n,
    signed = 0n;
  const windows = [1, 2, DAY, WEEK].map((hours) => ({ hours, sign: 0n, fill: 0n }));
  for (const { weight, sign, lag, stale } of rows) {
    assert(weight > 0n && (lag === 0 || lag === 1));
    mass += weight;
    if (sign === null) {
      assert(!stale);
      expired += weight;
      continue;
    }
    assert(Number.isSafeInteger(sign) && sign >= 0 && horizon - sign * HOUR > DAY * HOUR);
    signed += BigInt(sign * HOUR) * weight;
    const receipt = sign + lag;
    if (stale) missed += weight;
    else {
      filled += weight;
      elapsed += BigInt(receipt * HOUR) * weight;
    }
    for (const w of windows) {
      if (sign <= w.hours) w.sign += weight;
      if (!stale && receipt <= w.hours) w.fill += weight;
    }
  }
  assert(mass > 0n && missed + expired + filled === mass);
  const bps = (n: bigint) => Number((n * 10000n) / mass);
  const restricted = elapsed + BigInt(horizon) * (missed + expired);
  return {
    mass,
    filled,
    restricted,
    summary: {
      fillBps: bps(filled),
      staleBps: bps(missed),
      unsignedBps: bps(expired),
      signMs: mass > expired ? Number(signed / (mass - expired)) : null,
      fillMs: filled ? Number(elapsed / filled) : null,
      fillOrExpiryMs: Number(restricted / mass),
      byHour: windows.map((w) => ({ hours: w.hours, signBps: bps(w.sign), fillBps: bps(w.fill) })),
    },
  };
}

/** Pair both alternatives on the same historical paths, weighting immediate
 * and delayed inclusion by previously observed receipts. Keep the full
 * horizon, including empty opportunities, in the time and cash comparisons.
 */
export function nextForecast(q: Quote, xs: Series, ts: Series, terms: RecoveryTerms) {
  assert(Number.isSafeInteger(q.estimateMs) && q.estimateMs > 0 && q.estimateMs <= HOUR);
  const horizon = terms.remainingMs;
  const origins = jointOrigins(q, xs, ts, { ...terms, remainingMs: Math.ceil(horizon / HOUR) * HOUR });
  const bounds = saleBounds(q.input, terms);
  const history = xs.slice(0, HISTORY).map((x, i) => bounds({ x, t: ts[i] }));
  const paths = origins.map((origin) => {
    const cache: Pool[] = [];
    const book: Book = (h) => {
      assert(h >= 0 && origin + h < HISTORY && h * HOUR < horizon);
      return (cache[h] ??= { x: (terms.x * xs[origin + h]) / xs[origin], t: (terms.t * ts[origin + h]) / ts[origin] });
    };
    const sign = executableBid(q, terms, book, history);
    return ([0, 1] as const).flatMap((lag) => {
      const weight = BigInt(lag ? q.estimateMs : HOUR - q.estimateMs);
      if (!weight) return [];
      const pair = (depth: 1n | 2n) => ({
        now: settleBid(q, terms, book, 0, lag, depth),
        later: settleBid(q, terms, book, sign, lag, depth),
      });
      return [{ weight, lag, full: pair(1n), half: pair(2n) }];
    });
  });
  const timing = (side: 'now' | 'later') =>
    nextTiming(
      paths.flatMap((p) =>
        p.map(({ weight, lag, full }) => ({ weight, lag, sign: full[side].sign, stale: full[side].stale }))
      ),
      horizon
    );
  const now = timing('now'),
    later = timing('later');
  const atDepth = (key: 'full' | 'half') => {
    const v = compareBids(
      paths.map((p) => p.map((r) => ({ weight: r.weight, pair: r[key] }))),
      terms.costs.sellFee
    );
    return {
      ...v,
      enter: v.enter && now.restricted < later.restricted,
      wait: v.wait && 2n * later.filled > later.mass && later.filled >= now.filled,
    };
  };
  return { paths: paths.length, now: now.summary, later: later.summary, full: atDepth('full'), half: atDepth('half') };
}
