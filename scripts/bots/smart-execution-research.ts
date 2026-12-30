/** Offline diagnostics for the fixed development replay. No strategy or wallet hooks. */
import assert from 'node:assert/strict';
import { priceCohortOrder } from './smart-cohort-book';
import type { Spot } from './smart-dual-margin-metrics';
import { ahead, NETWORK, SELL_RATE, support, type Bid } from './smart-dual-margin-model';
import { CAPITAL, HOUR, PRIOR } from './smart-validation-replay';

type Pool = { x: bigint; t: bigint };
const RATE = 10n ** 20n;
const KEEP = RATE - SELL_RATE;

/** Minimum integer XOR gain beating both benchmarks strictly, with no terminal conversion. */
export function hurdle({ initial, end }: Pick<Spot, 'initial' | 'end'>) {
  const [x, t, u, v] = [initial.x, initial.t, end.x, end.t].map(BigInt);
  assert(x > 0n && t > 0n && u > 0n && v > 0n);
  const floor = (CAPITAL * t * u) / (x * v);
  return (floor > CAPITAL ? floor - CAPITAL : 0n) + 1n;
}

/** Highest uniform fee per submission preserving a strict win on unchanged receipts.
 * Extra submissions charge the same hypothetical fee. Null means even free is insufficient. */
export function feeCeiling(cash: bigint, minimum: bigint, paid: number, extra = 0) {
  assert(minimum > 0n && Number.isSafeInteger(paid) && paid > 0 && Number.isSafeInteger(extra) && extra >= 0);
  const slack = cash + BigInt(paid) * NETWORK - minimum;
  return slack < 0n ? null : slack / (BigInt(paid) + BigInt(extra));
}

/** Lower bound on the required fall in DAI per XOR, ignoring pool impact and rounding.
 * Express the boundary as a fraction. A trade needs strictly more. */
export function dropBoundary(q: bigint, charges: number, haircut: 25 | 50) {
  assert(q > 0n && Number.isSafeInteger(charges) && charges >= 2 && (haircut === 25 || haircut === 50));
  const denominator = (q + BigInt(charges) * NETWORK) * 1000n * RATE * 10000n ** 2n;
  const keep = q * 994n * KEEP * (10000n - BigInt(haircut)) ** 2n;
  return { numerator: denominator - keep, denominator };
}

/** Rebase the joint changes in both reserves to a known quote. Exclude the quote hour
 * upstream. Model one-hour inclusion and keep only the signed inventory on a fill.
 * Follow the same sale and retry conditions as passage(), with origin-specific books. */
export function relativeForecast(q: Bid & Pool, xs: readonly bigint[], ts: readonly bigint[]) {
  const { x, t, gross, held, cash, available, timeLeftMs } = q;
  assert(xs.length === PRIOR && ts.length === PRIOR && xs.every((v) => v > 0n) && ts.every((v) => v > 0n));
  assert(x > 0n && t > 0n && cash > gross + NETWORK && gross > 0n && held > 0n && available >= 2n * NETWORK);
  const horizon = Math.floor(timeLeftMs / HOUR);
  assert(Number.isSafeInteger(timeLeftMs) && horizon >= 5 && horizon <= 335);
  const net = (gross * 994n) / 1000n;
  const minimum = (u: bigint, v: bigint) => (((net * v) / (u + net)) * 199n) / 200n;
  assert.equal(minimum(x, t), held);
  const origins = Array.from({ length: PRIOR - horizon }, (_, i) => {
    const pool = (h: number) => {
      const u = (x * xs[i + h]) / xs[i],
        v = (t * ts[i + h]) / ts[i];
      assert(u > 1n && v > 1n);
      return { u, v };
    };
    const buy = pool(1);
    return { pool, filled: minimum(buy.u, buy.v) >= held };
  });
  const depth = (factor: 1n | 2n) =>
    support(
      origins.map(({ pool, filled }) => {
        if (!filled) return { cash: -NETWORK, win: false };
        let fees = NETWORK;
        let previous = 0n;
        let signed = 0n;
        for (let h = 2; h <= horizon && fees + NETWORK <= available; h++) {
          const { u, v } = pool(h);
          const saleT = v / factor;
          const out = (((((held * (u / factor)) / (saleT + held)) * KEEP) / RATE) * 199n) / 200n;
          if (signed) {
            fees += NETWORK;
            if (out >= signed) {
              const terminal = pool(horizon);
              const gain = out - gross - fees;
              return { cash: gain, win: gain > 0n && ahead(cash + gain, terminal.u, terminal.v, q) };
            }
            signed = previous = 0n;
            continue;
          }
          const legal = 19n * held <= saleT && out > gross + fees + NETWORK;
          if (legal && (fees === NETWORK || (previous > 0n && out >= previous))) signed = out;
          previous = legal ? out : 0n;
        }
        return { cash: -gross - fees, win: false };
      })
    );
  const full = depth(1n),
    half = depth(2n);
  return { full, half, enter: full.pass && half.pass, filled: origins.filter((o) => o.filled).length };
}

/** Analytical size bound at the bid. Reserve room to sell the unhaircut output at
 * half of the smaller launch/current token reserve. This cannot guarantee future depth. */
export function sizeCap({ x, t }: Pool, launchT: bigint) {
  assert(x > 0n && t > 0n && launchT > 0n);
  const limit = launchT < t ? launchT : t;
  const net = (x * limit) / (38n * t - limit);
  const gross = (net * 1000n) / 994n;
  return gross < CAPITAL / 5n ? gross : CAPITAL / 5n;
}

/** Price a hypothetical first lot against four frozen books. Re-sign both legs at
 * 50 bp, then apply the scheduled haircut at inclusion. No peer or policy reflow. */
export function frozenLot(q: bigint, buy: Pool, fill: Pool, sale: Pool, exit: Pool, depth: 50 | 100, haircut: 25 | 50) {
  assert(q > 0n);
  const price = (pool: Pool, side: 'buy' | 'sell', input: bigint, bps: 25 | 50) =>
    priceCohortOrder(
      pool,
      { kind: 'order', side, input, at: 0, sold: 0n, minimum: 1n, fee: NETWORK },
      { depth, haircut: bps, sellRate: SELL_RATE }
    ).output;
  const input = (q * 994n) / 1000n;
  if (19n * input > buy.x) return 'buy impact';
  const held = price(fill, 'buy', input, haircut);
  if (!held || held < price(buy, 'buy', input, 50)) return 'buy miss';
  if (19n * held > sale.t / (depth === 50 ? 2n : 1n)) return 'sale impact';
  const minimum = price(sale, 'sell', held, 50);
  if (minimum <= q + 2n * NETWORK) return 'sale margin';
  const out = price(exit, 'sell', held, haircut);
  if (out < minimum) return 'sale miss';
  return out - q - 2n * NETWORK;
}

/** Outer interval for fresh v22 buys from the fee ceiling and cash protection.
 * Delay buffers, the actual size grid and the shock check can only tighten it. */
export function openingBand(fee = NETWORK) {
  assert(fee > 0n);
  const min = 10n * fee,
    max = (CAPITAL * 1280n) / 10000n - fee;
  return { min, max, possible: min <= max };
}

/** Optimistic full-lot proceeds A*q/(B+C*q) with both pool costs and haircuts.
 * Check the maximum of the cross-multiplied quadratic over a continuous interval.
 * The interval includes off-grid sizes. False rules out even ideal timing at
 * this pair of inclusion books, true gives no guarantee of a legal execution. */
export function canClear(buy: Pool, sale: Pool, cutoff: bigint, lo: bigint, hi: bigint, haircut: 25 | 50) {
  assert(buy.x > 0n && buy.t > 0n && sale.x > 0n && sale.t > 0n && lo > 0n && hi >= lo && cutoff >= 0n);
  const h = 10000n - BigInt(haircut);
  const a = 994n * h * h * KEEP * buy.t * sale.x;
  const b = 1000n * 10000n ** 2n * RATE * buy.x * sale.t;
  const c = 994n * 10000n * RATE * (10000n * sale.t + h * buy.t);
  const linear = a - b - c * cutoff;
  if (linear <= 0n) return false;
  if (linear > 2n * c * lo && linear < 2n * c * hi) return linear ** 2n > 4n * c * b * cutoff;
  const q = linear <= 2n * c * lo ? lo : hi;
  return q * (linear - c * q) > b * cutoff;
}

/** Hindsight only. Count distinct buy inclusion hours with any later opportunity
 * at full depth under a 25 bp haircut. Separately count 1h delayed signatures
 * on the v22 fine grid near the cash limit, with half-depth sales and 50 bp.
 * Both assume hourly resets, no competition and perfect timing. */
export function opportunityHours(books: readonly Pool[], minimum: bigint) {
  assert(books.length >= 4 && minimum >= 1n && books.every((b) => b.x > 1n && b.t > 1n));
  const { min, max } = openingBand();
  const step = CAPITAL / 5n / 25600n,
    q = (max / step) * step;
  const optimistic = { xor: 0, dual: 0, retry: 0 },
    delayed = { xor: 0, dual: 0, retry: 0 };
  const robustBooks = new Set<string>();
  for (let i = 0; i < books.length - 1; i++) {
    const possible = (gain: bigint) =>
      books.slice(i + 1).some((sale) => canClear(books[i], sale, 2n * NETWORK + gain - 1n, min, max, 25));
    if (possible(1n)) {
      optimistic.xor++;
      if (possible(minimum)) {
        optimistic.dual++;
        if (possible(minimum + NETWORK)) optimistic.retry++;
      }
    }
    if (!i) continue;
    let best = 0n;
    for (let j = i + 1; j < books.length - 1; j++) {
      const value = frozenLot(q, books[i - 1], books[i], books[j], books[j + 1], 50, 50);
      if (value === 'buy impact' || value === 'buy miss') break;
      if (typeof value === 'bigint' && value > best) best = value;
      if (best >= minimum + NETWORK) break;
    }
    delayed.xor += Number(best > 0n);
    delayed.dual += Number(best >= minimum);
    delayed.retry += Number(best >= minimum + NETWORK);
    if (best >= minimum + NETWORK) robustBooks.add([books[i].x, books[i].t].join('/'));
  }
  return { optimistic, delayed, distinctRobustBuyBooks: robustBooks.size };
}
