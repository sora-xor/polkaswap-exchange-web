/** Paired entry and replacement forecasts using only earlier reserve changes.
 * No forecast sets an actual order size. All amounts are integer codec units. */
import assert from 'node:assert/strict';
import { bidImpactLimit } from '@/features/bot-trading/quote-target';
import { compareBids, settleBid } from './smart-defer-model';
import { jointOrigins } from './smart-joint-model';
import { trailingBid } from './smart-patience-rule';
import { confirmsEntry } from './smart-recheck-rule';
import type { RecoveryTerms } from './smart-recovery-model';
import { HOUR } from './smart-window-model';

type Bid = Parameters<typeof settleBid>[0];
type Book = Parameters<typeof settleBid>[2];
const RATE = 10n ** 20n;
const DAY = 24 * HOUR;

/** Project a replacement at constant input relative to the XOR reserve.
 * Enforce both fee coverage and the floor per unit of total committed XOR.
 * A larger proposal must start its own watch before it can confirm. */
export function replacementQuote(q: Bid, terms: RecoveryTerms, book: Book, resize: boolean) {
  const { x, maximum, costs: c, limitBps, lotCap, remainingMs } = terms;
  const fees = c.buyFee + c.sellFee;
  assert(q.input > 0n && q.input <= maximum && x > 0n && fees > 0n && q.floor > 0n && q.minimum >= q.floor);
  assert(Number.isSafeInteger(remainingMs) && remainingMs > 0 && remainingMs <= 336 * HOUR);
  assert(limitBps > 0n && limitBps <= 500n && terms.opening && c.buyRate >= 0n && c.buyRate < RATE);
  if (terms.available < fees) return null;
  const fee = String(c.buyFee);
  let watch: Parameters<typeof confirmsEntry>[0] | undefined = {
    at: 0,
    input: String(q.input),
    minimum: String(q.minimum),
    fee,
  };
  for (let h = 1; remainingMs - h * HOUR > DAY; h++) {
    const pool = book(h);
    assert(pool.x > 0n && pool.t > 0n);
    const projected = resize ? (q.input * pool.x) / x : q.input;
    const input = projected > maximum ? maximum : projected;
    const net = (input * (RATE - c.buyRate)) / RATE;
    const allowed = limitBps * BigInt(bidImpactLimit('smart-v22', input, fees));
    if (
      input < 5n * fees ||
      net <= 0n ||
      (net * pool.t) / (pool.x + net) > lotCap ||
      net * 1000000n > allowed * (pool.x + net)
    ) {
      watch = undefined;
      continue;
    }
    const minimum = trailingBid(input, pool.x, pool.t, c);
    if (minimum * (q.input + fees) < q.floor * (input + fees)) {
      watch = undefined;
      continue;
    }
    const current = { at: h * HOUR, input: String(input), minimum: String(minimum), fee };
    if (watch && confirmsEntry(watch, current, terms)) return { sign: h, input, minimum };
    watch = current;
  }
  return null;
}

/** Return the conditional mean signed principal and wait without assigning
 * zero-size replacements to paths that expire without a signature. */
function replacements(rows: ReturnType<typeof replacementQuote>[], initial: bigint) {
  const signed = rows.filter((r) => r !== null);
  return {
    smaller: signed.filter((r) => r.input < initial).length,
    same: signed.filter((r) => r.input === initial).length,
    larger: signed.filter((r) => r.input > initial).length,
    unsigned: rows.length - signed.length,
    meanInput: signed.length ? String(signed.reduce((s, r) => s + r.input, 0n) / BigInt(signed.length)) : null,
    meanSignMs: signed.length ? Math.floor(signed.reduce((s, r) => s + r.sign * HOUR, 0) / signed.length) : null,
  };
}

/** Share the same origin, receipt lag and sale depth between entering now,
 * waiting at constant size and waiting at projected size. Each sale retry
 * consumes a fee. A charged miss and an unsigned expiry stay distinct. */
export function requoteForecast(q: Bid, xs: readonly bigint[], ts: readonly bigint[], terms: RecoveryTerms) {
  assert(terms.opening && terms.remainingMs > DAY && terms.available >= terms.costs.buyFee + terms.costs.sellFee);
  assert(Number.isSafeInteger(q.estimateMs) && q.estimateMs > 0 && q.estimateMs <= HOUR);
  const origins = jointOrigins(q, xs, ts, { ...terms, remainingMs: Math.ceil(terms.remainingMs / HOUR) * HOUR });
  const paths = origins.map((origin) => {
    const cache: ReturnType<Book>[] = [];
    const book: Book = (h) => {
      assert(h >= 0 && origin + h < 502 && h * HOUR < terms.remainingMs);
      return (cache[h] ??= { x: (terms.x * xs[origin + h]) / xs[origin], t: (terms.t * ts[origin + h]) / ts[origin] });
    };
    const variable = replacementQuote(q, terms, book, true),
      fixed = replacementQuote(q, terms, book, false);
    const clocks = ([0, 1] as const).flatMap((lag) => {
      const weight = BigInt(lag ? q.estimateMs : HOUR - q.estimateMs);
      if (!weight) return [];
      const depth = (d: 1n | 2n) => {
        const wait = (r: typeof variable) =>
          settleBid(r ? { ...q, input: r.input, minimum: r.minimum } : q, terms, book, r?.sign ?? null, lag, d);
        return { now: settleBid(q, terms, book, 0, lag, d), variable: wait(variable), fixed: wait(fixed) };
      };
      return [{ weight, full: depth(1n), half: depth(2n) }];
    });
    return { clocks, variable, fixed };
  });
  const compare = (key: 'fixed' | 'variable') => {
    const depth = (d: 'full' | 'half') =>
      compareBids(
        paths.map((p) =>
          p.clocks.map((r) => ({
            weight: r.weight,
            pair: { now: r[d].now, later: r[d][key] },
          }))
        ),
        terms.costs.sellFee
      );
    return {
      full: depth('full'),
      half: depth('half'),
      sizes: replacements(
        paths.map((p) => p[key]),
        q.input
      ),
    };
  };
  const fixed = compare('fixed'),
    variable = compare('variable');
  const advance = [variable.full, variable.half].every((d) => d.enter && d.now.openBps <= d.later.openBps);
  return { advance, paths: paths.length, variable, fixed };
}
