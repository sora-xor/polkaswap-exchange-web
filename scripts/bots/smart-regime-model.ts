/** Paper-only matching of underlying price states to completed entry and exit paths. */
import assert from 'node:assert/strict';
import { aggregate, passage, type Branch } from './smart-expiry-model';
import { trailingBid } from './smart-patience-rule';
import type { RecoveryTerms } from './smart-recovery-model';

const HOUR = 3_600_000,
  DAY = 24,
  WEEK = 168,
  NOW = 502;
const RATE = 10n ** 20n;
type Reserves = readonly bigint[];

/** Symmetric change of the reserve ratio X/T in basis points. Crossing products keeps
 * token arithmetic exact and avoids an arbitrary fixed precision for the pool price.
 */
function change(x: bigint, t: bigint, a: bigint, b: bigint, elapsed = HOUR) {
  const end = x * b,
    start = t * a;
  const move = (20000n * (end - start) * BigInt(HOUR)) / ((end + start) * BigInt(elapsed));
  return Number(move > 20000n ? 20000n : move < -20000n ? -20000n : move);
}

/** Nearest neighbours by price only. A lower X/T buys more DAI per XOR before costs.
 * The hourly innovation uses the actual observation interval. For partial hours the
 * preceding close replaces the oldest day sample in the rank and is the hourly anchor.
 */
export function regimeOrigins(xs: Reserves, ts: Reserves, terms: RecoveryTerms, elapsedMs: number) {
  assert(xs.length === 503 && ts.length === 503 && xs.every((v) => v > 1n) && ts.every((v) => v > 1n));
  assert(Number.isSafeInteger(elapsedMs) && elapsedMs > 0 && elapsedMs <= HOUR);
  assert(
    terms.x > 1n &&
      terms.t > 1n &&
      terms.opening &&
      Number.isSafeInteger(terms.remainingMs) &&
      terms.remainingMs >= 6 * HOUR &&
      terms.remainingMs <= 336 * HOUR
  );
  const horizon = Math.min(WEEK, Math.floor(terms.remainingMs / HOUR) - 1);
  const describe = (i: number, x: bigint, t: bigint, elapsed: number) => {
    const prior = i - Number(elapsed === HOUR);
    let ranks = 0;
    for (let j = prior; j > prior - DAY; j--) {
      const diff = x * ts[j] - t * xs[j];
      ranks += diff === 0n ? 1 : diff > 0n ? 2 : 0;
    }
    return {
      hour: change(x, t, xs[prior], ts[prior], elapsed),
      day: change(x, t, xs[i - DAY], ts[i - DAY]),
      week: change(x, t, xs[i - WEEK], ts[i - WEEK]),
      rank: Math.floor((5000 * ranks) / DAY),
    };
  };
  const state = describe(NOW, terms.x, terms.t, elapsedMs);
  const matches: { offset: number; distance: number }[] = [];
  for (let i = WEEK; i + horizon < NOW; i++) {
    const past = describe(i, xs[i], ts[i], HOUR);
    const distance =
      Math.abs(state.hour - past.hour) +
      Math.abs(state.day - past.day) +
      Math.abs(state.week - past.week) +
      Math.abs(state.rank - past.rank);
    matches.push({ offset: NOW - i, distance });
  }
  // One origin per day at most. Long future windows may overlap, so never infer
  // significance from the number of neighbours or count them as independent tests.
  const count = Math.ceil(Math.sqrt(matches.length / DAY));
  matches.sort((a, b) => a.distance - b.distance || a.offset - b.offset);
  const offsets: number[] = [];
  for (const { offset } of matches) {
    if (offsets.every((j) => Math.abs(j - offset) >= DAY)) offsets.push(offset);
    if (offsets.length === count) break;
  }
  assert(offsets.length === count);
  return { state, offsets, horizon };
}

/** Stress a signed bid one hour later. Transport each pool reserve separately,
 * preserving the joint price and depth move. A stale buy loses only its own fee.
 * For a fill, use the stressed receipt and charge failed sales through the last
 * observable receipt. Never turn unsold inventory into spendable cash.
 */
export function entryForecast(q: bigint, xs: Reserves, ts: Reserves, terms: RecoveryTerms, elapsedMs: number) {
  const { x, t, costs: c, available, lotCap } = terms;
  assert(q > 0n && q <= terms.ceiling && c.buyFee > 0n && c.sellFee > 0n && available >= c.buyFee + c.sellFee);
  assert(c.buyRate >= 0n && c.buyRate < RATE && c.sellRate >= 0n && c.sellRate < RATE && c.slip === RATE / 200n);
  const match = regimeOrigins(xs, ts, terms, elapsedMs);
  const minimum = trailingBid(q, x, t, c);
  assert(minimum > 0n && minimum <= lotCap);
  const full: Branch[] = [],
    half: Branch[] = [];
  let stale = 0;
  for (const offset of match.offsets) {
    const i = NOW - offset;
    const books = Array.from({ length: match.horizon + 1 }, (_, j) => ({
      a: (x * xs[i + j]) / xs[i],
      b: (t * ts[i + j]) / ts[i],
    }));
    const cost = q + c.buyFee;
    const held = books[1].a > 1n && books[1].b > 1n ? trailingBid(q, books[1].a, books[1].b, c) : 0n;
    if (held < minimum) {
      stale++;
      const failed = { cash: -c.buyFee, failures: 1, hours: 1, sold: false };
      full.push(failed);
      half.push(failed);
      continue;
    }
    const project = (depth: 1n | 2n): Branch => {
      if (held > lotCap) return { cash: -cost, failures: 0, hours: match.horizon, sold: false };
      const ticks = books.map(({ a, b }) => {
        const reserve = b / depth;
        const gross = (held * (a / depth)) / (reserve + held);
        const net = (gross * (RATE - c.sellRate)) / RATE;
        return { out: (net * 199n) / 200n, legal: 19n * held <= reserve };
      });
      const position = {
        held,
        cost,
        fee: c.sellFee,
        available: available - c.buyFee,
        sellRate: c.sellRate,
        remainingMs: (match.horizon + 1) * HOUR,
      };
      return passage(ticks, position, true)[0].wait;
    };
    full.push(project(1n));
    half.push(project(2n));
  }
  const summarize = (paths: Branch[]) => {
    const { recovered: sold, failures, cash, withoutBest: robust, hours } = aggregate(paths);
    return { stale, sold, failures, cash, robust, hours };
  };
  return { ...match, full: summarize(full), half: summarize(half) };
}
