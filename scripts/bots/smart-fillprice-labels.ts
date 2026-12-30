/** Retrospective labels and the two rejected forecasts, for scoring only. The
 * forecaster in smart-fillprice-model.ts never imports this file. All proceeds are
 * integer base units priced by the shared-book simulator. */
import assert from 'node:assert/strict';
import { priceCohortOrder } from './smart-cohort-book';
import {
  legalSale,
  logDepth,
  logPrice,
  purchaseMinimum,
  saleMinimum,
  type Depth,
  type Pool,
  type Profile,
} from './smart-fillprice-model';

export const FEE = 100020612589707326n;
export const SELL_RATE = 600000000000000018n;
export const CAPITAL = 10n ** 19n;
/** The fine-grid size of the earlier delayed diagnostic, 1.179921875 XOR. */
export const STANDARD = 1179921875000000000n;
const RATE = 10n ** 20n;

/** Integer XOR a signed minimum must reach to recover principal and `charges` fees. */
export const passageTarget = (gross: bigint, charges: number) => gross + BigInt(charges) * FEE + 1n;

const same = (a: Pool, b: Pool) => a.x === b.x && a.t === b.t;

/** Whether a minimum signed at one book is honoured at another. */
export const purchaseHolds = (quote: Pool, next: Pool, gross: bigint) =>
  purchaseMinimum(next, gross) >= purchaseMinimum(quote, gross);
export const saleHolds = (quote: Pool, next: Pool, held: bigint, depth: Depth) =>
  saleMinimum(next, held, depth) >= saleMinimum(quote, held, depth);

export type Exit = { index: number; out: bigint };

/** Best executable signed minimum over books `from` to `to`, inclusive. */
export function bestSale(
  books: readonly Pool[],
  held: bigint,
  depth: Depth,
  profile: Profile,
  from: number,
  to: number
): Exit | null {
  assert(from >= 0 && to + Number(profile === 'hour') < books.length);
  let best: Exit | null = null;
  for (let s = from; s <= to; s++) {
    if (!legalSale(books[s], held, depth)) continue;
    const out = saleMinimum(books[s], held, depth);
    if (best && out <= best.out) continue;
    if (profile === 'hour' && saleMinimum(books[s + 1], held, depth) < out) continue;
    best = { index: s, out };
  }
  return best;
}

/** Sale window of a purchase quoted at `start` with `hours` left, both inclusive. */
export const saleWindow = (start: number, hours: number, profile: Profile) =>
  [start + (profile === 'hour' ? 2 : 1), start + hours - 1] as const;

/** Best executable exit for every historical origin at its own absolute reserves.
 * Each book is priced once. The last book used is the final completed hour. */
export function levelOrigins(books: readonly Pool[], held: bigint, hours: number, depth: Depth, profile: Profile) {
  const out = books.map((b) => saleMinimum(b, held, depth));
  const usable = books.map(
    (b, s) => legalSale(b, held, depth) && (profile === 'prompt' || (s + 1 < books.length && out[s + 1] >= out[s]))
  );
  const origins = books.length - hours;
  assert(origins > 0);
  return Array.from({ length: origins }, (_, o): Exit | null => {
    const [from, to] = saleWindow(o, hours, profile);
    let best = -1;
    for (let s = from; s <= to; s++) if (usable[s] && (best < 0 || out[s] > out[best])) best = s;
    return best < 0 ? null : { index: best, out: out[best] };
  });
}

/** Reserves of a historical path carried over to the current quote. */
export function rebase(quote: Pool, origin: Pool, then: Pool): Pool {
  return { x: (quote.x * then.x) / origin.x, t: (quote.t * then.t) / origin.t };
}

/** Best executable exit of every origin after rescaling its path to the quote.
 * Logs pick the best hour and integers price it. */
export function relativeOrigins(
  books: readonly Pool[],
  quote: Pool,
  held: bigint,
  hours: number,
  depth: Depth,
  profile: Profile
) {
  const z = books.map(logPrice),
    l = books.map(logDepth);
  const factor = depth === 50 ? 2 : 1;
  const base = Math.log(Number(quote.t)),
    price = logPrice(quote);
  const input = Number(held) * factor;
  const origins = books.length - hours;
  assert(origins > 0);
  return Array.from({ length: origins }, (_, o): (Exit & { pool: Pool }) | null => {
    const [from, to] = saleWindow(o, hours, profile);
    const score = (s: number) => {
      const dz = z[s] - z[o],
        dl = l[s] - l[o];
      const t = Math.exp(base + dl + dz / 2);
      return { value: -(price + dz) - Math.log1p(input / t), legal: 19 * input <= t };
    };
    let best = -1,
      top = -Infinity,
      now = score(from);
    for (let s = from; s <= to; s++) {
      const next = profile === 'hour' ? score(s + 1) : now;
      if (now.legal && now.value > top && (profile === 'prompt' || next.value >= now.value - 1e-13)) {
        best = s;
        top = now.value;
      }
      now = profile === 'hour' ? next : s < to ? score(s + 1) : now;
    }
    if (best < 0) return null;
    const pool = rebase(quote, books[o], books[best]);
    return { index: best, out: saleMinimum(pool, held, depth), pool };
  });
}

/** Least strict wallet gain that beats both starting amounts at a terminal book. */
export function requiredGain(launch: Pool, end: Pool) {
  const dai = (CAPITAL * launch.t * end.x) / (launch.x * end.t);
  return (dai > CAPITAL ? dai - CAPITAL : 0n) + 1n;
}

/** Books, comparisons and prices that the standing exit rule sees on one path. */
type Steps = {
  /** Last book index at which a receipt may arrive. */
  last: number;
  legal: (s: number) => boolean;
  /** Whether the signed minimum strictly exceeds gross plus `charges` network fees. */
  covers: (s: number, charges: number) => boolean;
  /** Signed minimum at a book, in integer XOR. */
  out: (s: number) => bigint;
  /** Whether the minimum of `s` is still met at `next`. */
  holds: (s: number, next: number) => boolean;
};

export type Lot = {
  filled: boolean;
  sold: boolean;
  /** Submissions charged, including the purchase. */
  paid: number;
  /** Net sale receipt less gross principal, before network charges. */
  proceeds: bigint;
  /** Book index of the receipt, or null while open. */
  closed: number | null;
};

/** What a violated minimum costs. The archived replay charges it an hour later. An
 * order past its signed era expires with no fill and no charge. */
export type Failure = 'charged' | 'free';

/** The standing whole-sale rule after a filled purchase: sign the first legal quote
 * covering all charges, and after a miss require two nondecreasing legal quotes.
 * Matches isolatedCycle() for one-hour legs with charged failures. */
export function exitRule(
  gross: bigint,
  available: bigint,
  first: number,
  profile: Profile,
  steps: Steps,
  failure: Failure = 'charged'
): Lot {
  const settle = profile === 'hour' ? 1 : 0;
  let paid = 1,
    missed = false,
    previous = -1;
  for (let j = first; j + 1 <= steps.last && BigInt(paid + 1) * FEE <= available; j++) {
    const legal = steps.legal(j) && steps.covers(j, paid + 1);
    const ready = legal && (!missed || (previous >= 0 && steps.holds(previous, j)));
    previous = legal ? j : -1;
    if (!ready) continue;
    if (!settle || steps.holds(j, j + 1))
      return { filled: true, sold: true, paid: paid + 1, proceeds: steps.out(j + settle) - gross, closed: j + settle };
    missed = true;
    if (failure === 'charged') paid++;
    j++;
    previous = -1;
  }
  return { filled: true, sold: false, paid, proceeds: -gross, closed: null };
}

export type Offer = { gross: bigint; held: bigint; available: bigint };

/** One offered lot alone on recorded books. `books[0]` is the quote hour and the last
 * entry is expiry. With `carry` its own price impact lasts until the historical
 * reserves change, as in the persistent book. */
export function isolatedLot(
  offer: Offer,
  books: readonly Pool[],
  depth: Depth,
  profile: Profile,
  carry: boolean,
  failure: Failure = 'charged'
): Lot {
  const { gross, held, available } = offer;
  assert(books.length >= 6 && gross > 0n && held > 0n && available >= 2n * FEE);
  const settle = profile === 'hour' ? 1 : 0;
  const input = (gross * 994n) / 1000n;
  const rates = { depth, haircut: 50 as const, sellRate: SELL_RATE };
  const buy = priceCohortOrder(
    books[settle],
    { kind: 'order', side: 'buy', input, at: 0, sold: 0n, minimum: held, fee: FEE },
    rates
  );
  if (!buy.filled)
    return { filled: false, sold: false, paid: Number(failure === 'charged'), proceeds: 0n, closed: null };
  const received = buy.output;
  let path = books;
  if (carry) {
    let end = settle + 1;
    while (end < books.length && same(books[end], books[settle])) end++;
    path = books.map((b, i) => (i >= settle && i < end ? buy.after : b));
  }
  const cache = new Map<number, bigint>();
  const out = (s: number) => {
    let value = cache.get(s);
    if (value === undefined) cache.set(s, (value = saleMinimum(path[s], received, depth)));
    return value;
  };
  const steps: Steps = {
    last: books.length - 1,
    legal: (s) => legalSale(path[s], received, depth),
    covers: (s, charges) => out(s) > gross + BigInt(charges) * FEE,
    out,
    holds: (s, next) => out(next) >= out(s),
  };
  return exitRule(gross, available, settle + 1, profile, steps, failure);
}

/** Highest uniform charge per submission that keeps a strict dual win on fixed
 * receipts, reserving `extra` further charges. Null when even a free one loses. */
export function lotCeiling(lot: Lot, minimum: bigint, available: bigint, extra: 0 | 1) {
  assert(minimum > 0n);
  if (!lot.sold || lot.proceeds < minimum) return null;
  const room = lot.proceeds - minimum;
  return (room < available ? room : available) / BigInt(lot.paid + extra);
}

/** Exact log identity behind the attribution, before integer rounding. */
export function logProceeds(held: bigint, pool: Pool, depth: Depth) {
  const factor = depth === 50 ? 2 : 1;
  const keep = (1 - Number(SELL_RATE) / Number(RATE)) * 0.995;
  const impact = Math.log1p((factor * Number(held)) / Number(pool.t));
  return { value: Math.log(Number(held) * keep) - logPrice(pool) - impact, impact };
}
