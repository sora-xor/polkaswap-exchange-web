/** Offline comparison of two first-order choices on common reserve paths. All cash is codec XOR. */
import assert from 'node:assert/strict';
import { bidImpactLimit } from '@/features/bot-trading/quote-target';
import { terminalLot } from './smart-horizon-model';
import { jointOrigins } from './smart-joint-model';
import { confirmsQuote, trailingBid } from './smart-patience-rule';
import type { RecoveryTerms } from './smart-recovery-model';
import { HOUR } from './smart-window-model';

const RATE = 10n ** 20n;
const DAY = 24;
type Bid = Parameters<typeof jointOrigins>[0] & { floor: bigint };
type Book = (hour: number) => { x: bigint; t: bigint };
type Leg = { sign: number | null; cash: bigint; stale: boolean; open: boolean; retries: number };
type Pair = { now: Leg; later: Leg };

/** First later qualifying quote, never the ex-post best one. Require two successive
 * affordable books within the confirmation band, including the original bid at hour zero. */
export function nextBid(q: Bid, terms: RecoveryTerms, book: Book) {
  const { costs: c, lotCap, limitBps, remainingMs } = terms;
  const net = (q.input * (RATE - c.buyRate)) / RATE;
  const cap = limitBps * BigInt(bidImpactLimit('smart-v22', q.input, c.buyFee + c.sellFee));
  assert(limitBps > 0n && limitBps <= 500n && net > 0n && q.floor > 0n && q.floor <= q.minimum);
  let prior = q.minimum;
  for (let h = 1; remainingMs - h * HOUR > DAY * HOUR; h++) {
    const { x, t } = book(h);
    const gross = (net * t) / (x + net);
    const bid = (gross * (RATE - c.slip)) / RATE;
    if (gross > lotCap || bid < q.floor || net * 1000000n > cap * (x + net)) {
      prior = 0n;
      continue;
    }
    if (confirmsQuote(prior, bid, HOUR, c.slip)) return h;
    prior = bid;
  }
  return null;
}

/** A failed buy pays once. A filled lot cannot be sold before the receipt is known.
 * Each failed sale reduces the remaining fee budget and raises the next sale threshold. */
export function settleBid(
  q: Bid,
  terms: RecoveryTerms,
  book: Book,
  sign: number | null,
  lag: 0 | 1,
  depth: 1n | 2n
): Leg {
  const { buyFee, sellFee, sellRate, slip } = terms.costs;
  assert(buyFee > 0n && sellFee > 0n && terms.available >= buyFee + sellFee && sellRate >= 0n && sellRate < RATE);
  assert((depth === 1n || depth === 2n) && (lag === 0 || lag === 1));
  if (sign === null) return { sign, cash: 0n, stale: false, open: false, retries: 0 };
  assert(Number.isSafeInteger(sign) && sign >= 0 && terms.remainingMs - sign * HOUR > DAY * HOUR);
  const buy = (h: number) => {
    const { x, t } = book(h);
    return trailingBid(q.input, x, t, terms.costs);
  };
  const minimum = sign ? buy(sign) : q.minimum;
  const receipt = sign + lag;
  const held = buy(receipt);
  if (held < minimum || held > terms.lotCap) return { sign, cash: -buyFee, stale: true, open: false, retries: 0 };
  const result = terminalLot(
    {
      principal: q.input,
      basis: q.input + buyFee,
      fee: sellFee,
      available: terms.available - buyFee,
      remainingMs: terms.remainingMs,
      ageMs: -receipt * HOUR,
    },
    (h) => {
      const pool = book(h),
        x = pool.x / depth,
        t = pool.t / depth;
      const net = (((held * x) / (t + held)) * (RATE - sellRate)) / RATE;
      return { credit: (net * (RATE - slip)) / RATE, legal: 19n * held <= t };
    },
    receipt + 1,
    lag
  );
  return { sign, cash: result.cash, stale: false, open: result.open, retries: result.failures };
}

/** Aggregate both clocks before dropping one origin. A common clock must not
 * turn two observations of the same path into independent evidence. */
export function compareBids(paths: readonly (readonly { weight: bigint; pair: Pair }[])[], sellFee: bigint) {
  assert(paths.length > 0 && sellFee > 0n);
  const totals = () => ({
    cash: 0n,
    best: 0n,
    advantage: 0n,
    won: 0n,
    open: 0n,
    debit: 0n,
    misses: 0n,
    failedSales: 0n,
    signed: 0n,
    hours: 0n,
  });
  const now = totals(),
    later = totals();
  const add = (a: typeof now, leg: Leg, w: bigint) => {
    if (leg.sign !== null) {
      a.signed += w;
      a.hours += w * BigInt(leg.sign);
    }
    if (leg.cash > 0n) a.won += w;
    if (leg.stale) a.misses += w;
    if (leg.open) {
      a.open += w;
      a.debit -= w * leg.cash;
    }
    a.failedSales += w * BigInt(leg.retries);
    a.cash += w * leg.cash;
  };
  for (const path of paths) {
    let a = 0n,
      b = 0n,
      mass = 0n;
    for (const { weight: w, pair } of path) {
      assert(w > 0n && pair.now.sign === 0 && (pair.later.sign === null || pair.later.sign > 0));
      add(now, pair.now, w);
      add(later, pair.later, w);
      a += w * pair.now.cash;
      b += w * pair.later.cash;
      mass += w;
    }
    assert.equal(mass, BigInt(HOUR));
    if (a > now.best) now.best = a;
    if (b > later.best) later.best = b;
    if (a - b > now.advantage) now.advantage = a - b;
    if (b - a > later.advantage) later.advantage = b - a;
  }
  const mass = BigInt(paths.length * HOUR);
  const bps = (v: bigint) => Number((10000n * v) / mass);
  const mean = (v: bigint) => String(v / mass);
  const summary = (a: typeof now) => ({
    cash: mean(a.cash),
    trimmed: mean(a.cash - a.best),
    signedBps: bps(a.signed),
    meanWaitMs: a.signed ? Number((a.hours * BigInt(HOUR)) / a.signed) : null,
    winBps: bps(a.won),
    openBps: bps(a.open),
    debit: mean(a.debit),
    missBps: bps(a.misses),
    failuresPer10000: bps(a.failedSales),
    failedSaleFees: mean(a.failedSales * sellFee),
  });
  const prefer = (a: typeof now, b: typeof now) =>
    a.cash > a.best &&
    a.cash - b.cash > a.advantage &&
    a.debit <= mass * sellFee &&
    a.won >= b.won &&
    a.misses + a.failedSales <= b.misses + b.failedSales;
  const delta = now.cash - later.cash;
  return {
    now: summary(now),
    later: summary(later),
    delta: mean(delta),
    beforeFailedSaleFees: mean(delta + (now.failedSales - later.failedSales) * sellFee),
    robustNow: mean(delta - now.advantage),
    robustLater: mean(-delta - later.advantage),
    enter: prefer(now, later) && 2n * now.won > mass,
    wait:
      prefer(later, now) &&
      later.debit <= now.debit &&
      (later.misses + later.failedSales < now.misses + now.failedSales || later.open < now.open),
  };
}

/** Reuse the fixed Joint analogues and delay weights. All paths finish before
 * the current close. Only the decision timestamp and past books are inputs. */
export function deferForecast(q: Bid, xs: readonly bigint[], ts: readonly bigint[], terms: RecoveryTerms) {
  assert(Number.isSafeInteger(q.estimateMs) && q.estimateMs > 0 && q.estimateMs <= HOUR);
  // Even the last fractional hour needs a separate historical book.
  const origins = jointOrigins(q, xs, ts, { ...terms, remainingMs: Math.ceil(terms.remainingMs / HOUR) * HOUR });
  const paths = origins.map((origin) => {
    const cache: ReturnType<Book>[] = [];
    const book: Book = (h) =>
      (cache[h] ??= {
        x: (terms.x * xs[origin + h]) / xs[origin],
        t: (terms.t * ts[origin + h]) / ts[origin],
      });
    const sign = nextBid(q, terms, book);
    return ([0, 1] as const).flatMap((lag) => {
      const weight = BigInt(lag ? q.estimateMs : HOUR - q.estimateMs);
      if (!weight) return [];
      const pair = (depth: 1n | 2n) => ({
        now: settleBid(q, terms, book, 0, lag, depth),
        later: settleBid(q, terms, book, sign, lag, depth),
      });
      return [{ weight, full: pair(1n), half: pair(2n) }];
    });
  });
  const atDepth = (d: 'full' | 'half') =>
    compareBids(
      paths.map((p) => p.map((r) => ({ weight: r.weight, pair: r[d] }))),
      terms.costs.sellFee
    );
  return { paths: origins.length, full: atDepth('full'), half: atDepth('half') };
}
