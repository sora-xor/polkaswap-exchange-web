/** Turns forecasts into the fee ceilings and joint odds that the Affordable rule
 * would have used, for scoring on archived offers. No decision here is connected
 * to a strategy. Amounts stay integer base units. */
import assert from 'node:assert/strict';
import { feeLimit } from './smart-affordable-model';
import { FEE, exitRule, passageTarget, requiredGain, type Offer } from './smart-fillprice-labels';
import {
  legalSale,
  logDepth,
  logPrice,
  purchaseMinimum,
  saleBounds,
  saleMinimum,
  shifted,
  type Depth,
  type Paths,
  type Pool,
  type Profile,
} from './smart-fillprice-model';

type PathOutcome = Parameters<typeof feeLimit>[0][number];
export type Ceiling = {
  /** Highest charge per submission passing the majority, cash and budget tests. */
  base: bigint | null;
  /** The same with one further charge reserved on every filled purchase. */
  retry: bigint | null;
  /** Share of paths ahead in both currencies at the actual charge. */
  wins: number;
  /** The same after one further charge. */
  buffered: number;
  cash: bigint;
  paths: number;
};

const cap = (value: string | null) => (value === null ? null : BigInt(value));

/** Mean spendable change of a path set, charging every submission and the whole
 * principal of an unsold lot. */
const meanCash = (paths: readonly PathOutcome[]) =>
  paths.reduce((sum, p) => sum + p.proceeds - BigInt(p.paid) * FEE, 0n) / BigInt(paths.length);

const summarize = (paths: readonly PathOutcome[], available: bigint): Ceiling => {
  const base = feeLimit(paths, available, false),
    retry = feeLimit(paths, available, true);
  return {
    base: cap(base.cap),
    retry: cap(retry.cap),
    wins: base.wins / paths.length,
    buffered: retry.wins / paths.length,
    cash: meanCash(paths),
    paths: paths.length,
  };
};

const missed: PathOutcome = { filled: false, proceeds: 0n, paid: 1, minimum: null };

/** Fee ceiling of a simulated path set under the standing exit rule, one hour per
 * leg. The purchase fills when the first move does not lower the DAI price of XOR. */
export function simulatedCeiling(offer: Offer, quote: Pool, launch: Pool, paths: Paths, depth: Depth): Ceiling {
  const { gross, held, available } = offer;
  const { moves, count, hours } = paths;
  const width = hours + 1;
  const { floor } = saleBounds(quote, held, depth, 1n);
  const tops = new Map<number, number>();
  const top = (charges: number) => {
    let value = tops.get(charges);
    if (value === undefined)
      tops.set(charges, (value = saleBounds(quote, held, depth, passageTarget(gross, charges)).top));
    return value;
  };
  const outcomes = Array.from({ length: count }, (_, p): PathOutcome => {
    const at = p * width;
    if (moves[at + 1] < 0) return missed;
    const lot = exitRule(gross, available, 2, 'hour', {
      last: hours,
      legal: (s) => moves[at + s] >= floor,
      covers: (s, charges) => moves[at + s] <= top(charges),
      out: (s) => saleMinimum(shifted(quote, moves[at + s]), held, depth),
      holds: (s, next) => moves[at + next] <= moves[at + s],
    });
    const minimum = lot.sold ? requiredGain(launch, shifted(quote, moves[at + hours])) : null;
    return { filled: true, proceeds: lot.proceeds, paid: lot.paid, minimum };
  });
  return summarize(outcomes, available);
}

/** The absolute-level model: the current lot on historical paths at their own
 * reserves. The hour profile equals the archived affordableForecast(). The prompt
 * profile settles every order on its own quote. */
export function levelCeiling(
  offer: Offer,
  launch: Pool,
  books: readonly Pool[],
  hours: number,
  depth: Depth,
  profile: Profile
): Ceiling {
  const { gross, held, available } = offer;
  const origins = books.length - hours;
  assert(origins > 24);
  const delayed = profile === 'hour';
  const sales = books.map((b) => saleMinimum(b, held, depth)),
    legal = books.map((b) => legalSale(b, held, depth)),
    buys = books.map((b) => purchaseMinimum(b, gross));
  const outcomes = Array.from({ length: origins }, (_, o): PathOutcome => {
    if (delayed && buys[o + 1] < buys[o]) return missed;
    const lot = exitRule(gross, available, delayed ? 2 : 1, profile, {
      last: hours,
      legal: (s) => legal[o + s],
      covers: (s, charges) => sales[o + s] >= passageTarget(gross, charges),
      out: (s) => sales[o + s],
      holds: (s, next) => sales[o + next] >= sales[o + s],
    });
    return {
      filled: true,
      proceeds: lot.proceeds,
      paid: lot.paid,
      minimum: lot.sold ? requiredGain(launch, books[o + hours]) : null,
    };
  });
  return summarize(outcomes, available);
}

/** The same rule on historical paths rescaled to the current reserves. Logs find
 * the crossings and integers price every signature and receipt. */
export function relativeCeiling(
  offer: Offer,
  quote: Pool,
  launch: Pool,
  books: readonly Pool[],
  hours: number,
  depth: Depth
): Ceiling {
  const { gross, held, available } = offer;
  const z = books.map(logPrice),
    l = books.map(logDepth);
  const factor = depth === 50 ? 2 : 1;
  const base = Math.log(Number(quote.t)),
    price = logPrice(quote),
    size = factor * Number(held);
  const origins = books.length - hours;
  assert(origins > 24);
  const outcomes = Array.from({ length: origins }, (_, o): PathOutcome => {
    const pool = (s: number): Pool => ({
      x: (quote.x * books[o + s].x) / books[o].x,
      t: (quote.t * books[o + s].t) / books[o].t,
    });
    if (purchaseMinimum(pool(1), gross) < held) return missed;
    const rank = new Float64Array(hours + 1);
    for (let s = 0; s <= hours; s++) {
      const dz = z[o + s] - z[o];
      rank[s] = -(price + dz) - Math.log1p(size / Math.exp(base + l[o + s] - l[o] + dz / 2));
    }
    const out = (s: number) => saleMinimum(pool(s), held, depth);
    // ln(minimum) = ln(D keep) + rank. Resolve near ties with the integer amount.
    const constant = Math.log(Number(held) * 0.994 * 0.995);
    const lot = exitRule(gross, available, 2, 'hour', {
      last: hours,
      legal: (s) => legalSale(pool(s), held, depth),
      covers: (s, charges) => {
        const target = passageTarget(gross, charges);
        const room = constant + rank[s] - Math.log(Number(target));
        return Math.abs(room) > 1e-9 ? room > 0 : out(s) >= target;
      },
      out,
      holds: (s, next) => (Math.abs(rank[next] - rank[s]) > 1e-9 ? rank[next] > rank[s] : out(next) >= out(s)),
    });
    return {
      filled: true,
      proceeds: lot.proceeds,
      paid: lot.paid,
      minimum: lot.sold ? requiredGain(launch, pool(hours)) : null,
    };
  });
  return summarize(outcomes, available);
}
