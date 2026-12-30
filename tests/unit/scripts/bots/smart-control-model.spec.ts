// @vitest-environment node
/** Exhaustive search on small problems, closed forms and limiting cases check the programs. Synthetic books only. */
import { expect, it } from 'vitest';
import {
  breakEvenRatio,
  buyOut,
  lotNet,
  saleOut,
  type Costs,
  type Pool,
} from '../../../../scripts/bots/smart-breakeven-model';
import {
  between,
  bookAt,
  cycleProgram,
  decide,
  exitProgram,
  expected,
  firstEntry,
  forcedSale,
  holdProgram,
  lastSale,
  lotValue,
  marks,
  part,
  priceChain,
  reachProgram,
  requiredRetention,
  requiredWin,
  robustChoice,
  saleOffers,
  WEIGHT,
  type Chain,
  type Exit,
  type Inputs,
  type Row,
} from '../../../../scripts/bots/smart-control-model';

const X = 10n ** 18n;
const FEE = X / 10n;
const COSTS: Costs = { haircut: 50, depth: 50 };
const LEVEL: Pool = { x: 85n * X, t: 425n * X };
const xor = (v: bigint) => Number(v) / 1e18;
const near = (a: bigint, b: bigint, slack = 100n) => expect(a > b ? a - b : b - a).toBeLessThanOrEqual(slack);
/** A row with binary probabilities, so that enumeration is exact. */
const row = (from: number, ...p: number[]): Row => ({ from, w: p.map((v) => BigInt(v * Number(WEIGHT))) });
/** Three prices. The middle one can move either way, the outer ones tend to come back. */
const ROWS = [row(0, 0.5, 0.5), row(0, 0.25, 0.5, 0.25), row(1, 0.25, 0.75)];
const chance = (r: Row, j: number) => Number(r.w[j - r.from] ?? 0n) / Number(WEIGHT);

type Small = Omit<Exit, 'after' | 'rule' | 'final'> & { final: bigint[] };
const SMALL: Small = {
  rows: ROWS,
  signed: [14n * X, 11n * X, 9n * X],
  settled: [14n * X, 11n * X, 9n * X],
  final: [0n, 0n, 0n],
  hours: 3,
  fee: X,
  exposure: 0,
};
/** Final value of a lot that is never sold. */
function rest(e: Small, h: number, i: number): number {
  return h ? e.rows.reduce((s, _, j) => s + chance(e.rows[i], j) * rest(e, h - 1, j), 0) : xor(e.final[i]);
}
/** Value of one fixed rule, by walking every price path forwards. Numbers in whole XOR. */
function play(e: Small, rule: (h: number, i: number, k: number) => boolean, h: number, i: number, k = 0): number {
  if (!h) return xor(e.final[i]);
  const { loss = 0, lapse = 0, exposure, charges = Infinity } = e;
  const on = (k: number) => (j: number) => play(e, rule, h - 1, j, k);
  const mean = (v: (j: number) => number) =>
    e.rows.reduce((s, _, j) => s + (chance(e.rows[i], j) ? chance(e.rows[i], j) * v(j) : 0), 0);
  if (e.signed[i] === null || k >= charges || !rule(h, i, k)) return mean(on(k));
  const fail = on(k + 1);
  const prompt = (1 - loss) * xor(e.settled[i]) + loss * mean(fail);
  const late = mean((j) => (e.settled[j] >= e.signed[i]! ? (1 - loss) * xor(e.settled[j]) + loss * fail(j) : fail(j)));
  const included = (1 - exposure) * prompt + exposure * late - xor(e.fee);
  return (1 - lapse) * included + (lapse ? lapse * (e.blocked ? rest(e, h, i) : mean(on(k))) : 0);
}
/** Try every rule that depends on hours left, price and, if asked, failures. */
function exhaustive(e: Small, i: number, counted: boolean) {
  const key = (h: number, j: number, k: number) => [h, j, counted ? k : 0].join();
  const states = new Set<string>();
  for (let h = 1; h <= e.hours; h++)
    for (let k = 0; k <= e.hours - h; k++) for (const j of [0, 1, 2]) states.add(key(h, j, k));
  const all = [...states];
  expect(all.length).toBeLessThanOrEqual(9);
  let best = -Infinity;
  for (let mask = 0; mask < 2 ** all.length; mask++) {
    const sold = new Set(all.filter((_, b) => mask & (1 << b)));
    best = Math.max(
      best,
      play(e, (h, j, k) => sold.has(key(h, j, k)), e.hours, i)
    );
  }
  return best;
}

it('builds rows that add to one and reproduce the 24-hour variance', () => {
  for (const halfLife of [7, 15.6, 163]) {
    const { gaps, rows } = priceChain({ sd24: 0.1, halfLife, update: 0.42 }, 335);
    expect(rows.every(({ w }) => w.reduce((a, b) => a + b, 0n) === WEIGHT)).toBe(true);
    const forward = (law: number[]) => {
      const out = gaps.map(() => 0);
      rows.forEach(({ from, w }, i) => w.forEach((p, k) => (out[from + k] += (law[i] * Number(p)) / Number(WEIGHT))));
      return out;
    };
    // Run the chain long enough to forget its start, then measure the change over one more day.
    let law = gaps.map((g) => Number(Math.abs(g) < 1e-9));
    for (let h = 0; h < 20 * halfLife; h++) law = forward(law);
    let later = [...gaps];
    for (let h = 0; h < 24; h++)
      later = rows.map(({ from, w }) => w.reduce((s, p, k) => s + (Number(p) / Number(WEIGHT)) * later[from + k], 0));
    const mean = (v: (i: number) => number) => law.reduce((s, p, i) => s + p * v(i), 0);
    const variance = mean((i) => gaps[i] ** 2);
    expect((2 * (variance - mean((i) => gaps[i] * later[i]))) / 0.1 ** 2).toBeCloseTo(1, 2);
    // A gap closes by half in one half-life.
    const from = gaps.findIndex((g) => g > 0.05);
    expect(later[from] / gaps[from]).toBeCloseTo(2 ** (-24 / halfLife), 3);
  }
});

it('gives the walk no drift in the XOR value of DAI and keeps the anchor on the grid', () => {
  const { gaps, rows } = priceChain({ sd24: 0.1, halfLife: null, update: 0.42 }, 48, 0.137);
  expect(gaps.some((g) => Math.abs(g - 0.137) < 1e-12)).toBe(true);
  const i = gaps.findIndex((g) => Math.abs(g) < 0.02);
  const { from, w } = rows[i];
  const mean = w.reduce((s, p, k) => s + (Number(p) / Number(WEIGHT)) * Math.exp(gaps[i] - gaps[from + k]), 0);
  expect(mean).toBeCloseTo(1, 6);
  const change = w.reduce((s, p, k) => s + (Number(p) / Number(WEIGHT)) * (gaps[from + k] - gaps[i]), 0);
  // Half the hourly variance, the usual correction between a price and its logarithm.
  expect(change).toBeCloseTo(0.01 / 48, 7);
  expect(() => priceChain({ sd24: 0.1, halfLife: 0.5, update: 0.2 }, 48)).toThrow('faster');
});

it('rounds expectations down, also below zero', () => {
  expect(expected(row(0, 0.5, 0.5), [1n, 2n])).toBe(1n);
  expect(expected(row(0, 0.5, 0.5), [-1n, -2n])).toBe(-2n);
  expect(part(3n, 0.5)).toBe(1n);
  expect(() => part(1n, 1.1)).toThrow('probability');
});

it('matches an exhaustive search over every sale rule', () => {
  const cases: Partial<Small>[] = [
    {},
    { exposure: 1 },
    { exposure: 0.25, loss: 0.5 },
    { charges: 1, exposure: 1 },
    { final: [12n * X, 10n * X, 8n * X], exposure: 0.5 },
    { signed: [null, 11n * X, 9n * X], exposure: 0.5 },
    { settled: [14n * X, 12n * X, 10n * X], exposure: 1 },
    { lapse: 0.25, exposure: 0.5 },
    { lapse: 0.5, blocked: true, final: [12n * X, 10n * X, 8n * X] },
  ];
  for (const change of cases) {
    // Two hours with rules that count failures, three hours with rules that do not.
    for (const hours of change.charges ? [2] : [2, 3]) {
      const e = { ...SMALL, ...change, hours };
      const { value } = exitProgram(e);
      for (const i of [0, 1, 2]) expect(xor(value[hours][0][i])).toBeCloseTo(exhaustive(e, i, hours === 2), 10);
    }
  }
});

it('values a given rule exactly and never above the best one', () => {
  const rule = (h: number, i: number, k: number) => i === 0 || (h === 1 && k < 1);
  const e = { ...SMALL, hours: 4, charges: 3, exposure: 0.5, loss: 0.25, lapse: 0.125, blocked: true };
  const given = exitProgram({ ...e, rule }),
    best = exitProgram(e);
  for (const i of [0, 1, 2]) {
    expect(xor(given.value[4][0][i])).toBeCloseTo(play(e, rule, 4, i), 10);
    expect(best.value[4][0][i]).toBeGreaterThanOrEqual(given.value[4][0][i]);
  }
});

it('ignores money already spent: failures change nothing until the budget binds', () => {
  const e = { ...SMALL, hours: 5, exposure: 1 };
  const free = exitProgram(e),
    counted = exitProgram({ ...e, charges: 5 });
  for (let h = 1; h <= 5; h++)
    for (let k = 0; k <= 5 - h; k++) {
      expect(counted.value[h][k]).toEqual(free.value[h][0]);
      expect(counted.sign[h][k]).toEqual(free.sign[h][0]);
    }
  // One charge left for several hours is worth less, and the wallet then waits for a better price.
  expect(counted.value[5][4][1]).toBeLessThan(free.value[5][0][1]);
});

it('has the right limits: no time, no charge left, a certain loss and a sure rise', () => {
  const final = [3n * X, 2n * X, X];
  expect(exitProgram({ ...SMALL, hours: 0, final }).value[0][0]).toEqual(final);
  const broke = exitProgram({ ...SMALL, charges: 0 });
  expect(broke.value[3][0]).toEqual([0n, 0n, 0n]);
  const lost = exitProgram({ ...SMALL, loss: 1 });
  expect(lost.sign[3][0]).toEqual([false, false, false]);
  // A free, certain order at the last chance takes any price.
  expect(exitProgram({ ...SMALL, fee: 0n, hours: 1 }).value[1][0]).toEqual(SMALL.settled);
});

it('sells at once when waiting has no expected gain, whatever was paid for the lot', () => {
  const chain = priceChain({ sd24: 0.1, halfLife: null, update: 0.5 }, 24);
  const books = chain.gaps.map((g) => bookAt(LEVEL, g));
  const held = buyOut(LEVEL, X, 50);
  const offers = saleOffers(books, held, COSTS);
  const e = { ...offers, rows: chain.rows, hours: 24, final: books.map(() => 0n), fee: FEE, exposure: 0 };
  const { value, sign } = exitProgram(e);
  const i = chain.gaps.findIndex((g) => Math.abs(g) < 1e-9);
  expect(sign[24][0][i]).toBe(true);
  expect(value[24][0][i]).toBe(saleOut(LEVEL, held, COSTS) - FEE);
});

it('asks for a better price with reversion, less so as time runs out', () => {
  const chain = priceChain({ sd24: 0.1, halfLife: 12, update: 0.5 }, 240);
  const books = chain.gaps.map((g) => bookAt(LEVEL, g));
  const offers = saleOffers(books, buyOut(LEVEL, X, 50), COSTS);
  const e = { ...offers, rows: chain.rows, hours: 240, final: books.map(() => 0n), fee: FEE, exposure: 0 };
  const limits = (own: ReturnType<typeof exitProgram>) => [240, 48, 6, 1].map((h) => lastSale(own.sign[h][0])!);
  const calm = limits(exitProgram(e));
  expect(calm.every((v, k) => !k || v >= calm[k - 1])).toBe(true);
  // At the last chance every price that covers one charge is taken.
  expect(offers.settled[calm[3]]).toBeGreaterThan(FEE);
  expect(calm[3] + 1 === books.length || offers.settled[calm[3] + 1] <= FEE).toBe(true);
  // With a chance m of a random failure the hurdle is the value of waiting plus fee / (1 - m).
  const lossy = exitProgram({ ...e, loss: 0.5 });
  for (const h of [240, 24, 1])
    chain.rows.forEach((own, i) => {
      const spare = offers.settled[i] - expected(own, lossy.value[h - 1][0]) - 2n * FEE;
      if (spare > 1000n || spare < -1000n) expect(lossy.sign[h][0][i]).toBe(spare > 0n);
    });
  expect(lastSale([false, false])).toBeNull();
  // With a mark at the end the last chance has nothing to add.
  const marked = exitProgram({ ...e, final: marks(offers.settled, FEE) });
  expect(marked.value[240][0][0]).toBeGreaterThanOrEqual(exitProgram(e).value[240][0][0]);
});

it('takes the first covering offer when the goal is yes or no and orders cannot fail', () => {
  // A symmetric walk on 41 points. The chance to touch +5 in 16 steps follows from the reflection principle.
  const n = 41;
  const rows = Array.from({ length: n }, (_, i) =>
    i === 0 ? row(0, 0.5, 0.5) : i === n - 1 ? row(n - 2, 0.5, 0.5) : row(i - 1, 0.5, 0, 0.5)
  );
  const settled = rows.map((_, i) => BigInt(i) * X);
  const need = 24n * X;
  const goal = { rows, signed: settled, settled, hours: 16, fee: X, exposure: 0, charges: 1, need };
  const { chance: reached, sign } = reachProgram(goal);
  const choose = (a: number, b: number) =>
    Array.from({ length: b }, (_, k) => (a - k) / (k + 1)).reduce((p, v) => p * v, 1);
  const up = (k: number) => (k > 15 || (15 + k) % 2 ? 0 : choose(15, (15 + k) / 2) / 2 ** 15);
  // Sixteen quotes are fifteen moves. Touch = P(S >= 5) + P(S > 5).
  let touch = 0;
  for (let k = 5; k <= 15; k++) touch += up(k) + (k > 5 ? up(k) : 0);
  expect(reached[20]).toBeCloseTo(touch, 10);
  for (let h = 1; h <= 16; h++) expect(sign[h][0]).toEqual(rows.map((_, i) => i >= 25));
  // A failure raises the bar by one charge, unlike in the spendable problem.
  const late = reachProgram({ ...goal, exposure: 1, charges: 3 });
  expect(late.chance[20]).toBeLessThan(reached[20]);
  expect(reachProgram({ ...goal, loss: 0.5, charges: 0 }).chance[20]).toBe(0);
  // An expiry that blocks the wallet ends the attempt. One that does not only delays it.
  const stop = reachProgram({ ...goal, lapse: 0.25, blocked: true }).chance[20];
  expect(stop).toBeCloseTo(0.75 * touch, 10);
  expect(reachProgram({ ...goal, lapse: 0.25 }).chance[20]).toBeGreaterThan(stop);
});

/** Every rule of a wallet that may buy and sell once or repeatedly on three books, by plain recursion. */
function bestCycle(
  books: Pool[],
  rows: Row[],
  size: bigint,
  {
    repeat,
    marked,
    exposure,
    lapse,
    blocked,
  }: Record<'repeat' | 'marked' | 'blocked', boolean> & Record<'exposure' | 'lapse', number>
) {
  const mean = (i: number, v: (j: number) => number) =>
    books.reduce((s, _, j) => s + (chance(rows[i], j) ? chance(rows[i], j) * v(j) : 0), 0);
  const minimum = (i: number) => buyOut(books[i], size, 50);
  const flat = (h: number, i: number): number => {
    if (!h) return 0;
    const wait = mean(i, (j) => flat(h - 1, j));
    const paid = xor(size);
    const prompt = mean(i, (j) => held(h - 1, j, minimum(i))) - paid;
    const late = mean(i, (j) => (minimum(j) >= minimum(i) ? held(h - 1, j, minimum(j)) - paid : flat(h - 1, j)));
    const free = blocked ? 0 : lapse * wait;
    return Math.max(wait, (1 - lapse) * ((1 - exposure) * prompt + exposure * late - xor(FEE)) + free);
  };
  const mark = (i: number, dai: bigint) => (marked ? Math.max(0, xor(saleOut(books[i], dai, COSTS) - FEE)) : 0);
  const idle = (h: number, i: number, dai: bigint): number => (h ? mean(i, (j) => idle(h - 1, j, dai)) : mark(i, dai));
  const held = (h: number, i: number, dai: bigint): number => {
    const out = (j: number) => saleOut(books[j], dai, COSTS);
    if (!h) return mark(i, dai);
    const wait = mean(i, (j) => held(h - 1, j, dai));
    const again = (j: number) => (repeat ? flat(h - 1, j) : 0);
    const prompt = xor(out(i)) + mean(i, again);
    const late = mean(i, (j) => (out(j) >= out(i) ? xor(out(j)) + again(j) : held(h - 1, j, dai)));
    const free = lapse * (blocked ? idle(h, i, dai) : wait);
    return Math.max(wait, (1 - lapse) * ((1 - exposure) * prompt + exposure * late - xor(FEE)) + free);
  };
  return flat;
}

it('matches a plain recursion for repeated purchases and sales', () => {
  const gaps = [-0.4, 0, 0.4];
  const chain: Chain = { gaps, rows: ROWS };
  const books = gaps.map((g) => bookAt(LEVEL, g));
  for (const repeat of [false, true])
    for (const unsold of ['zero', 'marked'] as const)
      for (const [exposure, lapse, blocked] of [
        [0, 0, false],
        [0.5, 0, false],
        [1, 0, false],
        [0.5, 0.25, false],
        [0, 0.25, true],
      ] as const) {
        const own = { exposure, lapse, blocked, repeat };
        const c = { chain, level: LEVEL, size: X, costs: COSTS, fee: FEE, unsold, hours: 5, ...own };
        const { flat, enter } = cycleProgram(c);
        const brute = bestCycle(books, ROWS, X, { ...own, marked: unsold === 'marked' });
        for (const i of [0, 1, 2]) expect(xor(flat[5][i])).toBeCloseTo(brute(5, i), 10);
        // The high price is worth buying unless too many sales may expire.
        const pays = brute(5, 2) > 1e-12;
        expect(pays || lapse > 0).toBe(true);
        expect(firstEntry(enter[5])).toBe(pays ? 2 : null);
        // Skipping hopeless entry prices changes nothing.
        expect(cycleProgram({ ...c, entryFrom: 0.3 }).flat[5]).toEqual(flat[5]);
      }
});

it('never buys on a walk, however long the session or low the charge', () => {
  for (const [fee, unsold, exposure] of [
    [FEE, 'zero', 0],
    [FEE, 'marked', 0.115],
    [1n, 'marked', 0],
    [0n, 'zero', 0.115],
  ] as const) {
    const chain = priceChain({ sd24: 0.12, halfLife: null, update: 0.6 }, 30, 0, 1);
    const { enter, flat } = cycleProgram({
      chain,
      level: LEVEL,
      size: X,
      costs: COSTS,
      hours: 30,
      unsold,
      repeat: true,
      fee,
      exposure,
    });
    // Away from the edges of the grid, where the last point absorbs the tail.
    const inside = chain.gaps.map((g) => Math.abs(g) < 0.35);
    expect(enter.every((own) => own.every((v, i) => !v || !inside[i]))).toBe(true);
    expect(flat.at(-1)!.every((v) => v >= 0n)).toBe(true);
  }
});

it('earns exactly the break-even formula on a certain fall and waits below it', () => {
  // The price falls once by a known amount and stays there.
  const sure = (gap: number): Chain => ({ gaps: [-gap, 0], rows: [row(0, 1), row(0, 1, 0)] });
  const c = { level: LEVEL, size: X, costs: COSTS, fee: FEE, exposure: 0, repeat: true, hours: 4 } as const;
  const need = Number(breakEvenRatio(X, LEVEL.x, 2, COSTS, 0n, FEE)) / 1e18;
  const enough = -Math.log(need) + 0.01,
    short = -Math.log(need) - 0.01;
  const paid = cycleProgram({ ...c, chain: sure(enough), unsold: 'zero' });
  expect(paid.enter[4]).toEqual([false, true]);
  near(paid.flat[4][1], lotNet(X, LEVEL, bookAt(LEVEL, -enough), COSTS, 2, FEE));
  const idle = cycleProgram({ ...c, chain: sure(short), unsold: 'zero' });
  expect(idle.enter[4]).toEqual([false, false]);
  expect(idle.flat[4]).toEqual([0n, 0n]);
  // Without a charge and in a deep pool only the pool fee and the haircut remain.
  const deep = { x: LEVEL.x * 10n ** 9n, t: LEVEL.t * 10n ** 9n };
  const cheap = cycleProgram({ ...c, level: deep, fee: 0n, chain: sure(0.03), unsold: 'zero' });
  expect(cheap.enter[4]).toEqual([false, true]);
  expect(cycleProgram({ ...c, level: deep, fee: 0n, chain: sure(0.02), unsold: 'zero' }).flat[4][1]).toBe(0n);
});

it('reads values between grid points and values a single lot', () => {
  expect(between([0, 1, 2], [0n, 4n, 8n], 0.5)).toBe(2n);
  expect([-1, 9].map((g) => between([0, 1, 2], [0n, 4n, 8n], g))).toEqual([0n, 8n]);
  expect(between([0, 1, 2], [null, 4n, 8n], 0.5)).toBeNull();
  expect(between([0, 1, 2], [null, 4n, 8n], 1)).toBe(4n);
  const model = { sd24: 0.1, halfLife: 12, update: 0.5 };
  const lot = { model, book: LEVEL, gap: 0.3, size: X, costs: COSTS, fee: FEE, exposure: 0, hours: 60, detail: 1 };
  for (const unsold of ['zero', 'marked'] as const) {
    const { chain, at, exit, worth, books } = holdProgram({ ...lot, unsold });
    expect(chain.gaps[at]).toBeCloseTo(0.3, 12);
    near(books[at].x, LEVEL.x, 1000n);
    expect(worth).toBe(expected(chain.rows[at], exit.value[59][0]) - X - FEE);
    // The same lot inside the two-sided program, with one trade allowed.
    const level = bookAt(LEVEL, -0.3);
    const cycle = cycleProgram({ ...lot, chain, level, unsold, repeat: false, entryFrom: 0.3 });
    if (worth > 0n) near(cycle.gain[60][at]! + expected(chain.rows[at], cycle.flat[59]), worth, X / 10n ** 6n);
    // Never selling loses the order and one charge.
    expect(holdProgram({ ...lot, unsold, lapse: 1 }).worth).toBe(0n);
  }
  expect(holdProgram({ ...lot, unsold: 'zero', gap: 0 }).worth).toBeLessThan(0n);
});

it('respects the 5% impact limit and prices conversion', () => {
  const thin = { x: 20n * X, t: 100n * X };
  const held = 5n * X;
  expect(saleOffers([thin], held, COSTS).signed).toEqual([null]);
  expect(saleOffers([thin], held, { ...COSTS, depth: 100 }).signed[0]).not.toBeNull();
  const f = forcedSale(LEVEL, held, COSTS, FEE);
  expect(f.allowed).toBe(true);
  expect(f.spot).toBe(X);
  expect(f.cost).toBe(X - saleOut(LEVEL, held, COSTS) + FEE);
  expect(marks([FEE, 2n * FEE, 0n], FEE)).toEqual([0n, FEE, 0n]);
});

const LOT = { win: 0.9, gain: X / 10n, loss: X };
const INPUTS: Inputs = {
  fee: FEE,
  size: X,
  costs: COSTS,
  depth: 85n * X,
  lot: LOT,
  arbitrary: -X / 2n,
  charges: 2,
  miss: 0,
  lapse: 0,
  later: 0n,
  laterAfter: 0n,
  stand: 0.5,
  confirmed: LOT,
  peers: 0n,
};

it('puts the boundary of entering where both sides are equal', () => {
  const need = requiredWin(LOT)!;
  expect(need).toBeCloseTo(1 / 1.1, 12);
  near(lotValue({ ...LOT, win: need }), 0n, 10n ** 7n);
  near(lotValue({ ...LOT, win: requiredWin(LOT, X / 50n)! }), X / 50n, 10n ** 7n);
  expect(requiredWin(LOT, X / 10n)).toBeNull();
  expect(requiredWin({ gain: X, loss: 0n })).toBe(0);
  expect(decide({ ...INPUTS, lot: { ...LOT, win: need + 0.01 } }).best).toBe('enter');
  expect(decide({ ...INPUTS, lot: { ...LOT, win: need - 0.01 } }).best).toBe('abstain');
});

it('prices waiting, confirming, failures, lapses and peers', () => {
  const good = { ...INPUTS, lot: { ...LOT, win: 0.95 } };
  const value = lotValue(good.lot);
  const d = decide(good);
  near(d.values.enter, value);
  expect(d.requiredWin).toBeCloseTo(1 / 1.1, 12);
  expect(d.requiredFall[0]).toBeGreaterThan(0.15);
  expect(d.requiredFall[1]).toBeGreaterThan(d.requiredFall[0]);
  // The lot earns 0.045 over two charges, so each may rise by half of that.
  near(d.largestFee, FEE + value / 2n);
  // A failed purchase costs one charge and keeps later offers.
  near(decide({ ...good, miss: 0.25 }).values.enter, (3n * value - FEE) / 4n);
  near(decide({ ...good, lapse: 0.25 }).values.enter, (3n * value) / 4n);
  // A better later offer beats entering. A lot that leaves later offers intact does not displace them.
  const later = 2n * value;
  expect(decide({ ...good, later }).best).toBe('wait');
  near(decide({ ...good, later, lapse: 1 }).values.enter, later);
  near(decide({ ...good, later, lapse: 1, blocked: true }).values.enter, 0n);
  const both = decide({ ...good, later, laterAfter: later });
  expect(both.best).toBe('enter');
  near(both.margin, value);
  // Confirmation pays only when what it learns outweighs the offers it loses.
  expect(decide({ ...good, stand: 0.5 }).values.confirm).toBeLessThan(d.values.enter);
  expect(decide({ ...good, stand: 0.9, confirmed: { ...LOT, win: 1 } }).best).toBe('confirm');
  expect(decide({ ...good, peers: X }).groupMargin).toBe(d.margin - X);
});

it('finds how much of the selection advantage must persist', () => {
  expect(requiredRetention(X / 10n, (-9n * X) / 10n)).toBeCloseTo(0.9, 12);
  expect(requiredRetention(-1n, -X)).toBeNull();
  expect(requiredRetention(-X, 0n)).toBe(0);
  expect(requiredRetention(X, -X, X / 2n)).toBeCloseTo(0.75, 12);
});

it('separates worst case, best case and least regret', () => {
  const pay = {
    abstain: { bad: 0n, good: 0n },
    enter: { bad: -5n, good: 1n },
    hedge: { bad: -1n, good: 3n },
  };
  const r = robustChoice(pay);
  expect(r.pessimistic).toBe('abstain');
  expect(r.optimistic).toBe('hedge');
  expect(r.leastRegret).toBe('hedge');
  expect(r.rows.map((v) => v.regret)).toEqual([3n, 5n, 1n]);
  const tie = robustChoice({ abstain: { a: 0n }, enter: { a: 0n } });
  expect([tie.pessimistic, tie.optimistic, tie.leastRegret]).toEqual(['abstain', 'abstain', 'abstain']);
});
