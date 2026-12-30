import { describe, expect, it } from 'vitest';
import { requiredGain as affordableGain } from '../../../../scripts/bots/smart-affordable-model';
import { breakEvenRatio } from '../../../../scripts/bots/smart-breakeven-model';
import { priceCohortOrder } from '../../../../scripts/bots/smart-cohort-book';
import { isolatedCycle } from '../../../../scripts/bots/smart-cycle-opportunity';
import { hurdle } from '../../../../scripts/bots/smart-execution-research';
import {
  bestSale,
  CAPITAL,
  exitRule,
  FEE,
  isolatedLot,
  levelOrigins,
  logProceeds,
  lotCeiling,
  passageTarget,
  purchaseHolds,
  rebase,
  relativeOrigins,
  requiredGain,
  saleHolds,
  saleWindow,
  SELL_RATE,
  STANDARD,
  type Lot,
} from '../../../../scripts/bots/smart-fillprice-labels';
import {
  legalSale,
  purchaseMinimum,
  saleBounds,
  saleMinimum,
  shifted,
  type Pool,
} from '../../../../scripts/bots/smart-fillprice-model';
import { generator } from '../../../../scripts/bots/smart-fillprice-stats';
import { HOUR, HOURS, PRIOR } from '../../../../scripts/bots/smart-validation-replay';

const UNIT = 10n ** 18n;
const QUOTE: Pool = { x: 86n * UNIT, t: 424n * UNIT };
/** Random books with swaps, pauses and occasional liquidity changes. */
function market(length: number, label: string, size = 0.05) {
  const random = generator(label);
  let z = 0,
    l = 0;
  const books: Pool[] = [QUOTE];
  for (let i = 1; i < length; i++) {
    if (random() < 0.5) {
      books.push(books[i - 1]);
      continue;
    }
    z += (random() - 0.5) * 2 * size;
    if (random() < 0.1) l += (random() - 0.5) * 0.1;
    const p = shifted(QUOTE, z),
      scale = BigInt(Math.round(Math.exp(l) * 1e9));
    books.push({ x: (p.x * scale) / 1000000000n, t: (p.t * scale) / 1000000000n });
  }
  return books;
}

describe('fillprice labels', () => {
  it('sets strict passage targets', () => {
    expect(passageTarget(STANDARD, 0)).toBe(STANDARD + 1n);
    expect(passageTarget(STANDARD, 3)).toBe(STANDARD + 3n * FEE + 1n);
  });

  it('checks signed minimums against the next book', () => {
    const up = shifted(QUOTE, 0.01),
      down = shifted(QUOTE, -0.01);
    const held = purchaseMinimum(QUOTE, STANDARD);
    expect(purchaseHolds(QUOTE, up, STANDARD)).toBe(true);
    expect(purchaseHolds(QUOTE, down, STANDARD)).toBe(false);
    expect(saleHolds(QUOTE, up, held, 50)).toBe(false);
    expect(saleHolds(QUOTE, down, held, 50)).toBe(true);
    expect(purchaseHolds(QUOTE, QUOTE, STANDARD) && saleHolds(QUOTE, QUOTE, held, 100)).toBe(true);
    // Adding liquidity at the same price improves both amounts.
    const deep = { x: QUOTE.x * 2n, t: QUOTE.t * 2n };
    expect(purchaseHolds(QUOTE, deep, STANDARD) && saleHolds(QUOTE, deep, held, 50)).toBe(true);
  });

  it('finds the same best sale as a full enumeration', () => {
    const books = market(80, 'best');
    const held = purchaseMinimum(QUOTE, STANDARD);
    for (const depth of [50, 100] as const)
      for (const profile of ['hour', 'prompt'] as const) {
        const [from, to] = saleWindow(10, 60, profile);
        const options = books.flatMap((b, s) =>
          s >= from &&
          s <= to &&
          legalSale(b, held, depth) &&
          (profile === 'prompt' || saleMinimum(books[s + 1], held, depth) >= saleMinimum(b, held, depth))
            ? [saleMinimum(b, held, depth)]
            : []
        );
        const best = bestSale(books, held, depth, profile, from, to);
        expect(best!.out).toBe(options.reduce((a, b) => (a > b ? a : b)));
        expect(saleMinimum(books[best!.index], held, depth)).toBe(best!.out);
      }
    expect(saleWindow(10, 60, 'hour')).toEqual([12, 69]);
    expect(saleWindow(10, 60, 'prompt')).toEqual([11, 69]);
    expect(bestSale(books, QUOTE.t, 50, 'hour', 1, 40)).toBeNull();
    expect(() => bestSale(books, held, 50, 'hour', 1, 79)).toThrow();
  });

  it('replays every historical origin at absolute and at rebased reserves', () => {
    const books = market(90, 'origins');
    const quote = shifted(QUOTE, 0.2),
      held = purchaseMinimum(quote, STANDARD);
    for (const depth of [50, 100] as const)
      for (const profile of ['hour', 'prompt'] as const) {
        const level = levelOrigins(books, held, 40, depth, profile),
          relative = relativeOrigins(books, quote, held, 40, depth, profile);
        expect(level).toHaveLength(50);
        expect(relative).toHaveLength(50);
        for (let o = 0; o < 50; o++) {
          const window = saleWindow(o, 40, profile);
          expect(level[o]).toEqual(bestSale(books, held, depth, profile, ...window));
          const moved = books.map((b) => rebase(quote, books[o], b));
          const direct = bestSale(moved, held, depth, profile, ...window);
          expect(relative[o] === null).toBe(direct === null);
          if (direct) expect(relative[o]!.out).toBe(direct.out);
        }
      }
    expect(rebase(quote, books[3], books[3])).toEqual(quote);
  });

  it('agrees with the archived isolated replay on one-hour legs', () => {
    let closed = 0,
      failed = 0,
      misses = 0;
    for (let k = 0; k < 60; k++) {
      const books = market(PRIOR + HOURS, `cycle/${k}`, 0.08);
      const startMs = 1700000 * HOUR;
      const hour = 5 * k,
        i = PRIOR + hour;
      const gross = 1100000000000000000n;
      const offer = { gross, held: purchaseMinimum(books[i], gross), available: 2n * UNIT };
      const old = isolatedCycle(
        {
          startMs,
          at: startMs + hour * HOUR + 60000,
          source: 'extra',
          signed: false,
          cash: String(CAPITAL),
          available: String(offer.available),
          gross: String(gross),
          held: String(offer.held),
          x: String(books[i].x),
          t: String(books[i].t),
        } as Parameters<typeof isolatedCycle>[0],
        {
          timestamps: books.map((_, j) => startMs + (j - PRIOR) * HOUR),
          xorReserves: books.map((b) => b.x),
          tokenReserves: books.map((b) => b.t),
        }
      );
      const hours = HOURS - 2 - hour;
      const lot = isolatedLot(offer, books.slice(i, i + hours + 1), 50, 'hour', false);
      expect(lot.filled).toBe(old.reason !== 'miss');
      expect(lot.sold).toBe(old.reason === 'closed');
      expect(lot.proceeds - BigInt(lot.paid) * FEE).toBe(old.cash);
      expect(lot.paid - 1 - Number(lot.sold)).toBe(lot.filled ? old.failures : 0);
      const minimum = requiredGain(books[PRIOR], books[PRIOR + HOURS - 1]);
      expect(lot.sold && old.cash >= minimum).toBe(old.dual);
      closed += Number(lot.sold);
      failed += old.failures;
      misses += Number(!lot.filled);
    }
    expect(Math.min(closed, failed, misses)).toBeGreaterThan(3);
  });

  it('keeps own impact only until the reserves change', () => {
    const gross = UNIT;
    const offer = { gross, held: purchaseMinimum(QUOTE, gross), available: 2n * UNIT };
    const low = shifted(QUOTE, -0.4);
    const books = [QUOTE, QUOTE, QUOTE, QUOTE, low, low, low];
    const fresh = isolatedLot(offer, books, 100, 'hour', false),
      carried = isolatedLot(offer, books, 100, 'hour', true);
    expect(carried).toEqual(fresh); // sold at the new books in both cases
    expect(fresh).toMatchObject({ filled: true, sold: true, paid: 2, closed: 5 });
    // With no later change the carried pool refunds the impact of the purchase.
    const input = (gross * 994n) / 1000n;
    const buy = priceCohortOrder(
      QUOTE,
      { kind: 'order', side: 'buy', input, at: 0, sold: 0n, minimum: 1n, fee: FEE },
      { depth: 100, haircut: 50, sellRate: SELL_RATE }
    );
    expect(saleMinimum(buy.after, buy.output, 100)).toBeGreaterThan(saleMinimum(QUOTE, buy.output, 100));
    const prompt = isolatedLot(offer, books, 100, 'prompt', false);
    expect(prompt).toMatchObject({ filled: true, sold: true, paid: 2, closed: 4 });
  });

  it('charges a missed purchase only when failures are charged', () => {
    const offer = { gross: UNIT, held: purchaseMinimum(QUOTE, UNIT), available: 2n * UNIT };
    const low = shifted(QUOTE, -0.4);
    const books = [QUOTE, shifted(QUOTE, -0.01), low, low, low, low];
    const miss = { filled: false, sold: false, proceeds: 0n, closed: null };
    expect(isolatedLot(offer, books, 50, 'hour', false)).toEqual({ ...miss, paid: 1 });
    expect(isolatedLot(offer, books, 50, 'hour', false, 'free')).toEqual({ ...miss, paid: 0 });
    expect(isolatedLot(offer, books, 50, 'prompt', false)).toMatchObject({ filled: true, sold: true, paid: 2 });
  });

  it('requires a fresh nondecreasing pair after a failed sale and respects the budget', () => {
    // Outputs by hour. Hour 2 signs and fails at 3. Hours 4 and 5 confirm, 6 settles.
    const out = [0n, 0n, 20n, 19n, 30n, 31n, 32n, 33n].map((v) => v * UNIT);
    const steps = {
      last: 7,
      legal: () => true,
      covers: (s: number, charges: number) => out[s] > UNIT + BigInt(charges) * FEE,
      out: (s: number) => out[s],
      holds: (s: number, next: number) => out[next] >= out[s],
    };
    const sold = { filled: true, sold: true, proceeds: 31n * UNIT, closed: 6 };
    expect(exitRule(UNIT, 2n * UNIT, 2, 'hour', steps)).toEqual({ ...sold, paid: 3 });
    // An uncharged expiry follows the same path and saves exactly the one charge.
    expect(exitRule(UNIT, 2n * UNIT, 2, 'hour', steps, 'free')).toEqual({ ...sold, paid: 2 });
    expect(exitRule(UNIT, 2n * FEE, 2, 'hour', steps)).toMatchObject({ sold: false, paid: 2, proceeds: -UNIT });
    expect(exitRule(UNIT, 2n * FEE, 2, 'hour', steps, 'free')).toEqual({ ...sold, paid: 2 });
    expect(exitRule(UNIT, 2n * UNIT, 2, 'prompt', steps)).toMatchObject({ sold: true, paid: 2, closed: 2 });
  });

  it('never loses more when failures are free', () => {
    for (let k = 0; k < 40; k++) {
      const books = market(200, `free/${k}`, 0.08);
      const offer = { gross: UNIT, held: purchaseMinimum(books[0], UNIT), available: 2n * UNIT };
      const charged = isolatedLot(offer, books, 50, 'hour', false),
        free = isolatedLot(offer, books, 50, 'hour', false, 'free');
      expect(free.filled).toBe(charged.filled);
      expect(Number(free.sold)).toBeGreaterThanOrEqual(Number(charged.sold));
      expect(free.paid).toBe(Number(free.filled) + Number(free.sold));
    }
  });

  it('solves the highest charge exactly', () => {
    const launch = QUOTE,
      end = shifted(QUOTE, -0.05);
    const minimum = requiredGain(launch, end);
    const text = (p: Pool) => ({ x: String(p.x), t: String(p.t) });
    expect(minimum).toBe(hurdle({ initial: text(launch), end: text(end) }));
    expect(minimum).toBe(affordableGain({ capitalX: launch.x, capitalT: launch.t, cash: CAPITAL }, end.x, end.t));
    expect(requiredGain(launch, shifted(QUOTE, 0.05))).toBe(1n);
    const lot: Lot = { filled: true, sold: true, paid: 3, proceeds: UNIT, closed: 9 };
    for (const extra of [0, 1] as const) {
      const cap = lotCeiling(lot, minimum, 2n * UNIT, extra)!;
      const n = BigInt(3 + extra);
      expect(UNIT - n * cap).toBeGreaterThanOrEqual(minimum);
      expect(UNIT - n * (cap + 1n)).toBeLessThan(minimum);
    }
    expect(lotCeiling(lot, UNIT + 1n, 2n * UNIT, 0)).toBeNull();
    expect(lotCeiling({ ...lot, sold: false }, 1n, 2n * UNIT, 0)).toBeNull();
    expect(lotCeiling(lot, 1n, 3n, 0)).toBe(1n);
  });

  it('decomposes proceeds into price and impact', () => {
    const held = purchaseMinimum(QUOTE, STANDARD);
    for (const depth of [50, 100] as const)
      for (const move of [-0.5, 0, 0.3]) {
        const pool = shifted(QUOTE, move);
        const { value, impact } = logProceeds(held, pool, depth);
        expect(value).toBeCloseTo(Math.log(Number(saleMinimum(pool, held, depth))), 12);
        expect(impact).toBeGreaterThan(0);
      }
  });

  // The four falls quoted in docs/reports/smart-fillprice/README.md, priced twice.
  it('needs a larger fall to break even once the lot pays its own price impact', () => {
    const pool: Pool = { x: 65n * UNIT, t: 455n * UNIT },
      held = purchaseMinimum(pool, STANDARD);
    for (const [charges, without, withOwn] of [
      [2, 0.1636, 0.2098],
      [3, 0.2201, 0.2642],
    ]) {
      const ratio = (depth: bigint | null) =>
        Number(breakEvenRatio(STANDARD, depth, charges, { haircut: 50, depth: 50 }, 1n)) / 1e18;
      expect(1 - ratio(null)).toBeCloseTo(without, 4);
      expect(1 - ratio(pool.x)).toBeCloseTo(withOwn, 4);

      const target = passageTarget(STANDARD, charges),
        { top } = saleBounds(pool, held, 50, target);
      expect(top).toBeCloseTo(Math.log(ratio(pool.x)), 8);
      expect(saleMinimum(shifted(pool, top - 1e-6), held, 50)).toBeGreaterThanOrEqual(target);
      expect(saleMinimum(shifted(pool, top + 1e-6), held, 50)).toBeLessThan(target);
    }
  });
});
