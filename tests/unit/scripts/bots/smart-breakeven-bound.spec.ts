// @vitest-environment node
/** The dynamic program against exhaustive search, the queue simulator and randomized rival plans. */
import { expect, it } from 'vitest';
import {
  auditPath,
  clairvoyant,
  cycleLimit,
  cyclesFor,
  entryHours,
  herdPair,
  layered,
  lotRange,
  pairBest,
  pairScreen,
  partsPair,
  sessionBound,
  type Cell,
} from '../../../../scripts/bots/smart-breakeven-bound';
import {
  buyOut,
  dualHurdle,
  keepBps,
  ONE,
  queuedNets,
  RATE,
  SALE_KEEP,
  saleFactor,
  saleOut,
  type Pool,
} from '../../../../scripts/bots/smart-breakeven-model';
import { priceCohortOrder, shareBook, type Participant } from '../../../../scripts/bots/smart-cohort-book';
import { NETWORK, SELL_RATE } from '../../../../scripts/bots/smart-dual-margin-model';
import { openingBand } from '../../../../scripts/bots/smart-execution-research';
import { CAPITAL, HOUR } from '../../../../scripts/bots/smart-validation-replay';

function draws(seed: number) {
  let s = seed;
  return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
}
const amount = (v: number) => BigInt(Math.round(v * 1e9)) * 10n ** 9n;
/** Pool path on one curve with repeated observations, wide enough for profitable cycles. */
function path(random: () => number, size: number, scale = 0.5, moves = 0.7) {
  let p = 7;
  return Array.from({ length: size }, (_, i): Pool => {
    if (i && random() < moves) p *= Math.exp((random() - 0.5) * scale);
    const x = Math.sqrt((65 * 455) / p);
    return { x: amount(x), t: amount(x * p) };
  });
}
const cell = (over: Partial<Cell> = {}): Cell => ({
  fee: NETWORK,
  lot: 'band',
  haircut: 25,
  depth: 100,
  delay: 0,
  ceiling: true,
  ...over,
});
const VARIANTS: Partial<Cell>[] = [
  {},
  { haircut: 50, depth: 50, delay: 1 },
  { fee: NETWORK / 4n, lot: 3n * ONE },
  { fee: 0n, lot: 8n * ONE, ceiling: false },
  { fee: NETWORK / 2n, lot: 5n * ONE, delay: 1, depth: 50 },
];

/** Every legal sequence of cycles, each sized from the balance it reaches. */
function exhaustive(books: readonly Pool[], c: Cell, balance = CAPITAL, from = c.delay, used = 0): bigint {
  const gap = Math.max(1, c.delay);
  let best = balance;
  if (used >= cycleLimit(c.fee)) return best;
  for (let i = from; i < books.length; i++)
    for (let j = i + gap; j < books.length; j++) {
      const r = pairBest(books, i, j, balance, c, 'receipts');
      if (!r) continue;
      const v = exhaustive(books, c, balance + r.net, j + gap, used + 1);
      if (v > best) best = v;
    }
  return best;
}

it('uses the v22 opening range and the network allowance', () => {
  const { min, max } = openingBand();
  expect(lotRange(cell(), CAPITAL)).toEqual({ lo: min, hi: max });
  expect(lotRange(cell({ fee: 0n }), CAPITAL)).toEqual({ lo: 1n, hi: (CAPITAL * 128n) / 1000n });
  expect(lotRange(cell({ lot: 3n * ONE }), CAPITAL).hi).toBe(3n * ONE);
  expect(lotRange(cell({ lot: 100n * ONE }), CAPITAL).hi).toBe(CAPITAL - 2n * NETWORK);
  // One base unit above the range breaks the cash floor.
  const { hi } = lotRange(cell(), CAPITAL + 7n);
  const floor = (q: bigint) => (CAPITAL + 7n - q - NETWORK) * 10000n >= 8720n * (CAPITAL + 7n);
  expect([floor(hi), floor(hi + 1n)]).toEqual([true, false]);
  expect([cycleLimit(NETWORK), cycleLimit(NETWORK / 2n), cycleLimit(0n)]).toEqual([9, 19, Infinity]);
});

it('picks the best integer lot and never bounds below it on tiny pools', () => {
  const random = draws(41);
  let traded = 0;
  for (let n = 0; n < 60; n++) {
    const pool = () => ({
      x: BigInt(4000 + Math.floor(4000 * random())),
      t: BigInt(20000 + Math.floor(30000 * random())),
    });
    const quote = pool(),
      sale = pool();
    const near = (p: Pool) => ({ x: (p.x * BigInt(985 + Math.floor(30 * random()))) / 1000n, t: p.t });
    const books = [quote, near(quote), sale, near(sale)];
    for (const delay of [0, 1])
      for (const ceiling of [true, false]) {
        const c = cell({ fee: 0n, lot: 600n, delay, ceiling, haircut: n % 2 ? 25 : 50, depth: n % 3 ? 50 : 100 });
        let best: bigint | null = null;
        for (let q = 1n; q <= 600n; q++) {
          const held = buyOut(books[1], q, c.haircut);
          const [b, s] = [books[1 - delay], books[3 - delay]];
          const input = (q * 994n) / 1000n;
          if (!held || (ceiling && (19n * input > b.x || 19n * held > s.t / saleFactor(c.depth)))) continue;
          const out = saleOut(books[3], held, c);
          if (delay && (held < buyOut(b, q, 50) || out < saleOut(s, held, { haircut: 50, depth: c.depth }))) continue;
          if (best === null || out - q > best) best = out - q;
        }
        const upper = pairBest(books, 1, 3, CAPITAL, c, 'upper'),
          real = pairBest(books, 1, 3, CAPITAL, c, 'receipts');
        if (best === null || best <= 0n) continue;
        traded++;
        expect(upper!.net >= best).toBe(true);
        expect(pairBest(books, 1, 3, CAPITAL, c, 'split')!.net >= best).toBe(true);
        // At a full token scale the same rounding is worth a few units in 10^18.
        if (real) expect(best - real.net <= 6n).toBe(true);
      }
  }
  expect(traded).toBeGreaterThan(30);
});

it('finds the exact interval when a delayed minimum excludes the best size', () => {
  const random = draws(53);
  let limited = 0;
  for (let n = 0; n < 400; n++) {
    const [quote, sale] = [path(random, 1)[0], path(random, 3, 1, 1)[2]];
    const shift = (p: Pool, a: number, b: number) => ({ x: (p.x * amount(a)) / ONE, t: (p.t * amount(b)) / ONE });
    const near = () => 1 + 0.03 * (random() - 0.5);
    const books = [quote, shift(quote, near(), near()), sale, shift(sale, near(), near())];
    const c = cell({ fee: 0n, lot: 8n * ONE, delay: 1, ceiling: false });
    const legal = (q: bigint) => {
      const held = buyOut(books[1], q, 25);
      const out = saleOut(books[3], held, c);
      return held >= buyOut(books[0], q, 50) && out >= saleOut(books[2], held, { haircut: 50, depth: 100 })
        ? out - q
        : null;
    };
    const free = pairBest(books, 1, 3, CAPITAL, { ...c, delay: 0 }, 'receipts');
    const real = pairBest(books, 1, 3, CAPITAL, c, 'receipts');
    let best: bigint | null = null;
    for (let q = amount(0.02); q <= 8n * ONE; q += amount(0.02)) {
      const v = legal(q);
      if (v !== null && (best === null || v > best)) best = v;
    }
    if (best === null) continue;
    if (best > 0n) {
      expect(real!.net >= best).toBe(true);
      expect(legal(real!.cycle!.q)).toBe(real!.net);
      if (free && free.net > real!.net + 1000n) limited++;
      expect(pairBest(books, 1, 3, CAPITAL, c, 'upper')!.net >= real!.net).toBe(true);
    }
  }
  expect(limited).toBeGreaterThan(0);
});

it('matches exhaustive search over every sequence of cycles', () => {
  const random = draws(61);
  let traded = 0;
  for (let n = 0; n < 25; n++) {
    const books = path(random, 7);
    for (const v of VARIANTS) {
      const c = cell(v);
      const result = clairvoyant(books, c);
      expect(result.value).toBe(exhaustive(books, c));
      expect(auditPath(books, c, result.path)).toBe(result.value);
      expect(result.path.length).toBe(result.cycles);
      // Trip by trip and in one pass: the same optimum, path length and network allowance.
      const steps = layered(books, c);
      expect([steps.value, steps.cycles, steps.wealth.at(-1)]).toEqual([result.value, result.cycles, result.value]);
      for (const limit of [0, 1, 2]) {
        const capped = clairvoyant(books, c, 'receipts', limit);
        expect(capped.value).toBe(steps.wealth[Math.min(limit, steps.wealth.length - 1)]);
        expect(capped.cycles).toBeLessThanOrEqual(limit);
      }
      const upper = clairvoyant(books, c, 'upper');
      expect(upper.value - result.value >= 0n && upper.value - result.value < 1000n).toBe(true);
      traded += result.cycles;
    }
  }
  expect(traded).toBeGreaterThan(50);
});

it('settles the hindsight path identically in the shared queue simulator', () => {
  const random = draws(71);
  const settled = [0, 0];
  for (const delay of [0, 1])
    for (let n = 0; n < 24; n++) {
      const books = path(random, 30, 0.4, 0.4);
      const c = cell({ haircut: 50, depth: n % 2 ? 50 : 100, delay, fee: NETWORK / 2n, lot: 2n * ONE });
      const { path: plan, value } = clairvoyant(books, c);
      // An order signed in the hour of the wallet's own receipt would quote its own impact, which only
      // raises the signed minimum. The bound quotes the observed book, so skip those paths here.
      const orders = plan.flatMap((p) => [p.buy, p.sale]);
      if (!plan.length || (delay && orders.some((at, i) => i > 0 && at - orders[i - 1] < 2))) continue;
      settled[delay]++;
      let sent = 0;
      const start = 1000 * HOUR;
      const quote = (pool: Pool, side: 'buy' | 'sell', input: bigint) =>
        priceCohortOrder(
          pool,
          { kind: 'order', at: 0, side, input, sold: 0n, minimum: 1n, fee: c.fee },
          { depth: c.depth, haircut: 50, sellRate: SELL_RATE }
        ).output;
      const wallet = (function* (): Participant<bigint> {
        let balance = CAPITAL;
        for (const { buy, sale, q } of plan) {
          for (const [index, side] of [
            [buy, 'buy'],
            [sale, 'sell'],
          ] as const) {
            const at = start + (index - delay) * HOUR + ++sent * 1000;
            const input = side === 'buy' ? (q * 994n) / 1000n : plan.find((p) => p.sale === sale)!.held;
            const seen = (yield { kind: 'quote', at })!;
            const minimum = quote(seen, side, input);
            const pool = (yield { kind: 'order', at, side, input, fee: c.fee, minimum, sold: 0n })!;
            const out = quote(pool, side, input);
            expect(out).toBeGreaterThanOrEqual(minimum);
            balance += side === 'buy' ? -q - c.fee : out - c.fee;
          }
        }
        return balance;
      })();
      const { accounts, receipts } = shareBook(
        [wallet],
        { depth: c.depth, haircut: 50, sellRate: SELL_RATE, start, step: HOUR, books: [...books, books.at(-1)!] },
        () => ({ priority: 0, delayMs: delay * HOUR })
      );
      expect(receipts.every((r) => r.status === 'filled')).toBe(true);
      expect(accounts).toEqual([value]);
    }
  expect(settled[0] > 5 && settled[1] > 2).toBe(true);
});

it('dominates random rival plans, including sales in several parts', () => {
  const random = draws(83);
  let useful = 0;
  for (let n = 0; n < 12; n++) {
    const books = path(random, 24, 0.35, 0.5);
    for (const v of VARIANTS) {
      const c = cell({ ...v, delay: 0 });
      const loose = clairvoyant(books, c, 'split').value;
      const lagrange = partsPair(books, c);
      const parts = clairvoyant(books, c, 'split', undefined, lagrange.pair, lagrange.screen).value;
      const real = clairvoyant(books, c).value;
      expect(parts >= real && loose >= real).toBe(true);
      for (let trial = 0; trial < 150; trial++) {
        let balance = CAPITAL,
          at = 0,
          fees = 0;
        while (at < books.length - 2) {
          const i = at + Math.floor(random() * 4);
          const { lo, hi } = lotRange(c, balance);
          const q = lo + ((hi - lo) * BigInt(Math.floor(random() * 1000))) / 1000n;
          const count = 1 + Math.floor(random() * 3);
          const later = Array.from({ length: count }, () => i + 1 + Math.floor(random() * 6)).sort((a, b) => a - b);
          if (new Set(later).size < count || later.at(-1)! >= books.length) break;
          if (fees + 1 + count > 2 * cycleLimit(c.fee)) break;
          const held = buyOut(books[i], q, c.haircut);
          let out = 0n,
            legal = !c.ceiling || 19n * ((q * 994n) / 1000n) <= books[i].x;
          for (const j of later) {
            const part = held / BigInt(count);
            legal &&= !c.ceiling || 19n * part <= books[j].t / saleFactor(c.depth);
            out += saleOut(books[j], part, c);
          }
          if (legal) {
            const next = balance + out - q - BigInt(1 + count) * c.fee;
            if (next > balance) {
              balance = next;
              fees += 1 + count;
              if (count > 1) useful++;
            }
          }
          at = later.at(-1)! + 1;
        }
        expect(balance <= parts && balance <= loose).toBe(true);
      }
    }
  }
  expect(useful).toBeGreaterThan(20);
});

it('never screens out a pair that exact arithmetic would use', () => {
  const random = draws(89);
  let close = 0;
  for (let n = 0; n < 6; n++) {
    const books = path(random, 40, 0.3, 0.6);
    for (const v of VARIANTS) {
      const c = cell(v);
      const gap = Math.max(1, c.delay);
      const lagrange = partsPair(books, c);
      for (const bound of ['receipts', 'upper', 'split'] as const) {
        const screen = pairScreen(books, c, bound);
        for (let i = c.delay; i + gap < books.length; i += 3) {
          const balance = CAPITAL + amount(random());
          const [estimate, loose] = [screen(i, balance), lagrange.screen(i, balance)];
          for (let j = i + gap; j < books.length; j++) {
            const exact = pairBest(books, i, j, balance, c, bound);
            if (exact) {
              expect(estimate(j) + 1e-9).toBeGreaterThan(Number(exact.net) / 1e18);
              if (Math.abs(estimate(j) - Number(exact.net) / 1e18) < 1e-9) close++;
            }
            const parts = loose(j);
            if (bound === 'split' && Number.isFinite(parts))
              expect(parts).toBeCloseTo(Number(lagrange.pair(books, i, j, balance, c, bound)!.net) / 1e18, 9);
          }
        }
        // Switching the screen off changes nothing.
        const open = () => () => Infinity;
        expect(clairvoyant(books, c, bound, undefined, pairBest, open).value).toBe(clairvoyant(books, c, bound).value);
      }
      const all = clairvoyant(books, c, 'split', undefined, lagrange.pair, () => () => Infinity).value;
      expect(clairvoyant(books, c, 'split', undefined, lagrange.pair, lagrange.screen).value).toBe(all);
    }
  }
  expect(close).toBeGreaterThan(1000);
});

it('makes the last herd member the binding wallet', () => {
  const random = draws(97);
  const books = path(random, 40, 0.5, 0.5);
  const c = cell({ fee: NETWORK / 2n });
  const one = clairvoyant(books, c).value;
  for (const role of ['average', 'last'] as const)
    expect(clairvoyant(books, c, 'receipts', undefined, herdPair(1, role)).value).toBe(one);
  const five = (['average', 'last'] as const).map(
    (r) => clairvoyant(books, c, 'receipts', undefined, herdPair(5, r)).value
  );
  expect(five[0] < one && five[1] <= five[0]).toBe(true);
  const r = herdPair(5, 'last')(books, 0, 1, CAPITAL, c, 'receipts');
  if (r?.cycle) expect(queuedNets(r.cycle.q, books[0], books[1], c, 5, 2, c.fee)[4]).toBe(r.net);
  expect(() => herdPair(5, 'last')(books, 1, 2, CAPITAL, { ...c, delay: 1 }, 'receipts')).toThrow();
});

it('improves with every relaxation', () => {
  const random = draws(101);
  for (let n = 0; n < 5; n++) {
    const books = path(random, 60, 0.3, 0.4);
    const value = (over: Partial<Cell>) => clairvoyant(books, cell(over)).value;
    let last = 0n;
    for (const percent of [100n, 75n, 50n, 25n, 0n]) {
      const v = value({ lot: 3n * ONE, fee: (NETWORK * percent) / 100n });
      expect(v >= last).toBe(true);
      last = v;
    }
    expect(value({ lot: 5n * ONE }) >= value({ lot: 3n * ONE })).toBe(true);
    expect(value({ ceiling: false }) >= value({})).toBe(true);
    expect(value({}) >= value({ haircut: 50 })).toBe(true);
    // The impact limit applies at the quote, so a delayed order may be larger. Without it delay only restricts.
    const thin = { haircut: 50, depth: 50, ceiling: false } as const;
    expect(value(thin) >= value({ ...thin, delay: 1 })).toBe(true);
  }
});

it('stops at the network allowance and spends nothing on a hopeless path', () => {
  const wave = Array.from({ length: 60 }, (_, i): Pool =>
    i % 2 ? { x: 100n * ONE, t: 300n * ONE } : { x: 60n * ONE, t: 500n * ONE }
  );
  const all = clairvoyant(wave, cell({ ceiling: false }));
  expect(all.cycles).toBe(9);
  expect(clairvoyant(wave, cell({ ceiling: false }), 'receipts', 30).cycles).toBe(30);
  const flat = Array.from({ length: 20 }, () => wave[0]);
  expect(clairvoyant(flat, cell())).toMatchObject({ value: CAPITAL, cycles: 0, path: [] });
  const rising = path(draws(1), 20).map((_, i) => ({ x: BigInt(100 - i) * ONE, t: BigInt(300 + i) * ONE }));
  expect(clairvoyant(rising, cell({ fee: 0n, lot: 8n * ONE }), 'upper').value).toBe(CAPITAL);
});

it('counts opportunities once per reserve pair and reports the dual test', () => {
  const high = { x: 60n * ONE, t: 500n * ONE },
    low = { x: 90n * ONE, t: 330n * ONE };
  const books = [high, high, high, low, low, high];
  expect(entryHours(books, cell())).toEqual({ hours: 3, books: 1 });
  expect(entryHours([low, low, high], cell())).toEqual({ hours: 0, books: 0 });
  const result = sessionBound(books, cell(), true, true);
  expect(result.hurdle).toBe(dualHurdle(high, high));
  expect(result).toMatchObject({ dual: true, dualUpper: true, dualSplit: true, cycles: 1, dualCycles: 1 });
  expect(result.surplus <= result.upper && result.upper <= result.split!).toBe(true);
  // Ending at the low price needs a gain on the whole wallet, which one small lot cannot supply.
  const falling = sessionBound(books.slice(0, 5), cell(), true, true);
  expect(falling.surplus).toBeGreaterThan(0n);
  expect(falling).toMatchObject({ dual: false, dualUpper: false, dualSplit: false, dualCycles: null });
  const twice = [...books, high, low, low, high];
  const once = clairvoyant(books, cell()).value - CAPITAL;
  expect(cyclesFor(twice, cell(), 1n)).toBe(1);
  expect(cyclesFor(twice, cell(), once + 1n)).toBe(2);
  expect(cyclesFor(twice, cell(), 3n * once)).toBeNull();
});

it('rejects illegal steps in an audited path', () => {
  const high = { x: 60n * ONE, t: 500n * ONE },
    low = { x: 90n * ONE, t: 330n * ONE };
  const books = [high, low, low, high];
  const good = clairvoyant(books, cell()).path[0];
  expect(() => auditPath(books, cell(), [{ ...good, q: good.q + 1n }])).toThrow('Illegal size');
  expect(() => auditPath(books, cell(), [{ ...good, sale: good.buy }])).toThrow();
  expect(() => auditPath(books, cell({ lot: 8n * ONE }), [{ ...good, q: 7n * ONE }])).toThrow('impact');
  const jump = cell({ delay: 1, lot: 2n * ONE });
  expect(() => auditPath(books, jump, [{ ...good, buy: 1, sale: 3, q: 2n * ONE }])).toThrow('Missed purchase');
  // The effective parts bound values DAI no better than the impact-free price of the best book.
  expect((SALE_KEEP * keepBps(25)) / RATE).toBeLessThan(10000n);
});
