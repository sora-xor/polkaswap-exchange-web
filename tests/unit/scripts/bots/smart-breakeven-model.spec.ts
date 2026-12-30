// @vitest-environment node
/** Closed forms against the pool simulator, exhaustive enumeration and the published figures. */
import { expect, it } from 'vitest';
import {
  adverseLoss,
  bestBreakEvenRatio,
  bestSize,
  breakEvenRatio,
  buyOut,
  capacity,
  certifiedMax,
  curve,
  cyclesNeeded,
  dualHurdle,
  groupOptimum,
  halvingGain,
  isqrt,
  keepBps,
  lotNet,
  movedBook,
  ONE,
  queuedBreakEvenRatio,
  queuedNets,
  retryRatio,
  saleFactor,
  saleOut,
  splitCeiling,
  sustainableFee,
  viableSizes,
  type Costs,
  type Pool,
} from '../../../../scripts/bots/smart-breakeven-model';
import { priceCohortOrder, shareBook, type Participant } from '../../../../scripts/bots/smart-cohort-book';
import { NETWORK, SELL_RATE } from '../../../../scripts/bots/smart-dual-margin-model';
import { dropBoundary, feeCeiling, hurdle, openingBand } from '../../../../scripts/bots/smart-execution-research';
import { CAPITAL, HOUR } from '../../../../scripts/bots/smart-validation-replay';

const COSTS = ([25, 50] as const).flatMap((haircut) =>
  ([100, 50] as const).map((depth): Costs => ({ haircut, depth }))
);
const { min: FLOOR, max: CASH } = openingBand();
/** Deterministic uniform draws. */
function draws(seed: number) {
  let s = seed;
  return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
}
const amount = (v: number) => BigInt(Math.round(v * 1e9)) * 10n ** 9n;
const drop = (ratio: bigint) => 100 * (1 - Number(ratio) / 1e18);

it('takes exact integer square roots at every size used here', () => {
  const random = draws(3);
  for (const n of [0n, 1n, 2n, 3n, 4n, 15n, 16n, 17n])
    expect(isqrt(n) ** 2n <= n && (isqrt(n) + 1n) ** 2n > n).toBe(true);
  for (let i = 0; i < 400; i++) {
    const r = BigInt(Math.floor(random() * 2 ** 50)) ** BigInt(1 + (i % 12)) + BigInt(i);
    expect(isqrt(r * r)).toBe(r);
    expect(isqrt(r * r + 2n * r)).toBe(r);
    if (r) expect(isqrt(r * r - 1n)).toBe(r - 1n);
  }
  expect(() => isqrt(-1n)).toThrow();
});

it('reproduces the queue simulator receipts to the last base unit', () => {
  const random = draws(11);
  for (let i = 0; i < 400; i++) {
    const pool = { x: amount(20 + 400 * random()) + BigInt(i), t: amount(100 + 4000 * random()) + 7n };
    const costs = COSTS[i % 4];
    const q = amount(0.01 + 9 * random()) + BigInt(i);
    const order = { kind: 'order' as const, at: 0, sold: 0n, minimum: 1n, fee: NETWORK };
    const rates = { ...costs, sellRate: SELL_RATE };
    const held = buyOut(pool, q, costs.haircut);
    expect(held).toBe(priceCohortOrder(pool, { ...order, side: 'buy', input: (q * 994n) / 1000n }, rates).output);
    expect(saleOut(pool, held, costs)).toBe(
      priceCohortOrder(pool, { ...order, side: 'sell', input: held }, rates).output
    );
  }
  expect([keepBps(25), keepBps(50), saleFactor(100), saleFactor(50)]).toEqual([9975n, 9950n, 1n, 2n]);
});

it('pins the README falls at the cautious and the observed pool depths', () => {
  const shipped: Costs = { haircut: 50, depth: 50 };
  const lots = [CASH, 2n * ONE, 3n * ONE, 5n * ONE, 8n * ONE];
  const at = (x: bigint, charges: number) =>
    lots.map((q) => drop(breakEvenRatio(q, x * ONE, charges, shipped)).toFixed(2));
  expect(at(65n, 2)).toEqual(['20.98', '19.03', '20.12', '24.88', '32.76']);
  expect(at(75n, 2)).toEqual(['20.38', '18.02', '18.67', '22.67', '29.71']);
  expect(at(81n, 2)).toEqual(['20.09', '17.54', '17.95', '21.57', '28.18']);
  // One failed sale, then the same with a 5% rise before the retry.
  const depths = [65n, 75n, 81n];
  expect(depths.map((x) => at(x, 3)[0])).toEqual(['26.42', '25.85', '25.58']);
  expect(depths.map((x) => drop(retryRatio(CASH, x * ONE, 1, 500, shipped)).toFixed(2))).toEqual([
    '29.93',
    '29.38',
    '29.12',
  ]);
  const cheapest = depths.map((x) => bestBreakEvenRatio(x * ONE, 2, shipped));
  expect(cheapest.map((r) => drop(r.ratio).toFixed(2))).toEqual(['19.03', '17.98', '17.44']);
  expect(cheapest.map((r) => (Number(r.size) / 1e18).toFixed(2))).toEqual(['2.02', '2.17', '2.26']);
  expect([5, 10].map((k) => drop(queuedBreakEvenRatio(CASH, 81n * ONE, 2, shipped, k)).toFixed(1))).toEqual([
    '45.7',
    '68.3',
  ]);
  // Price push of a 5 XOR purchase, from reserves settled by the pool formula rather than the closed form.
  const push = (x: bigint) => {
    const [q, t] = [5n * ONE, x * 7n * ONE];
    const added = (q * 994n) / 1000n;
    const left = t - (added * t) / (x * ONE + added);
    return (100 * (1 - Number(left) / Number(x * ONE + added) / 7)).toFixed(1);
  };
  expect([75n, 81n].map(push)).toEqual(['12.0', '11.2']);
});

it('matches the published required falls before impact', () => {
  const at = (q: bigint, charges: number, haircut: 25 | 50) =>
    drop(breakEvenRatio(q, null, charges, { haircut, depth: 100 })).toFixed(2);
  expect([at(CASH, 2, 50), at(CASH, 3, 50), at(FLOOR, 2, 50), at(FLOOR, 3, 50)]).toEqual([
    '16.36',
    '22.01',
    '18.48',
    '24.76',
  ]);
  expect([at(CASH, 2, 25), at(FLOOR, 2, 25)]).toEqual(['15.94', '18.07']);
  expect([at(2n * ONE, 2, 50), at(2n * ONE, 3, 50), at(3n * ONE, 2, 50), at(3n * ONE, 3, 50)]).toEqual([
    '11.08',
    '14.94',
    '8.30',
    '11.08',
  ]);
  for (const q of [FLOOR, CASH, 5n * ONE])
    for (const haircut of [25, 50] as const) {
      const { numerator, denominator } = dropBoundary(q, 3, haircut);
      const gap = ONE - breakEvenRatio(q, null, 3, { haircut, depth: 100 }) - (numerator * ONE) / denominator;
      expect(gap >= 0n && gap <= 1n).toBe(true);
    }
});

it('separates paying from losing prices at the finite-depth boundary', () => {
  const random = draws(5);
  for (let i = 0; i < 300; i++) {
    const x = amount(40 + 400 * random()),
      q = amount(0.5 + 7 * random()),
      charges = 2 + (i % 4),
      costs = COSTS[i % 4];
    const fee = (NETWORK * BigInt(25 * (1 + (i % 4)))) / 100n,
      surplus = i % 3 ? 0n : amount(random());
    const ratio = breakEvenRatio(q, x, charges, costs, surplus, fee);
    const buy = { x, t: 7n * x };
    const net = (r: bigint) => lotNet(q, buy, movedBook(buy, r), costs, charges, fee);
    expect(net((ratio * 999999999n) / 1000000000n)).toBeGreaterThan(surplus);
    expect(net((ratio * 1000000001n) / 1000000000n)).toBeLessThan(surplus);
    // Finite depth always asks for a larger fall than an unlimited pool.
    expect(ratio).toBeLessThan(breakEvenRatio(q, null, charges, costs, surplus, fee));
  }
  expect(() => breakEvenRatio(ONE, 65n * ONE, 1, COSTS[0])).toThrow();
});

it('bisects to the same boundary and charges later queue positions more', () => {
  for (const costs of COSTS)
    for (const q of [FLOOR, CASH, 3n * ONE]) {
      const closed = breakEvenRatio(q, 65n * ONE, 2, costs);
      const first = queuedBreakEvenRatio(q, 65n * ONE, 2, costs);
      expect(Number(closed - first) / 1e18).toBeCloseTo(0, 14);
      const fifth = queuedBreakEvenRatio(q, 65n * ONE, 2, costs, 5);
      expect(fifth).toBeLessThan(first);
      const buy = { x: 65n * ONE, t: 455n * ONE };
      const last = (r: bigint) => queuedNets(q, buy, movedBook(buy, r), costs, 5).at(-1)!;
      expect(last((fifth * 999999999n) / 1000000000n)).toBeGreaterThan(0n);
      expect(last((fifth * 1000000001n) / 1000000000n)).toBeLessThan(0n);
    }
});

it('bounds every enumerated size and gives the exact viable interval', () => {
  const random = draws(17);
  for (let i = 0; i < 120; i++) {
    const buy = { x: amount(40 + 300 * random()), t: amount(300 + 3000 * random()) };
    const sale = movedBook(buy, amount(0.6 + 0.45 * random()));
    const costs = COSTS[i % 4];
    const c = curve(buy, sale, costs);
    const lo = amount(0.2),
      hi = amount(9);
    const best = bestSize(c, lo, hi),
      top = certifiedMax(c, lo, hi);
    const net = (q: bigint) => saleOut(sale, buyOut(buy, q, costs.haircut), costs) - q;
    expect(top - net(best) >= 0n && top - net(best) <= 12n).toBe(true);
    const sizes = viableSizes(c, 2n * NETWORK);
    const [a, b] = [Number(c.alpha) / Number(c.beta), Number(c.gamma) / Number(c.beta)];
    expect(sizes !== null).toBe(Math.sqrt(a) > 1 + Math.sqrt(b * Number(2n * NETWORK)));
    for (let q = lo; q <= hi; q += amount(0.11)) {
      expect(net(q) <= top).toBe(true);
      const inside = sizes !== null && q >= sizes.min && q <= sizes.max;
      expect(net(q) - 2n * NETWORK > 0n).toBe(inside);
    }
  }
});

it('finds the least demanding size of a pool', () => {
  for (const costs of COSTS)
    for (const charges of [2, 3]) {
      const { ratio, size } = bestBreakEvenRatio(65n * ONE, charges, costs);
      for (let q = amount(0.3); q < 12n * ONE; q += amount(0.1))
        expect(breakEvenRatio(q, 65n * ONE, charges, costs) <= ratio + 10n).toBe(true);
      expect(Number(breakEvenRatio(size, 65n * ONE, charges, costs)) / Number(ratio)).toBeCloseTo(1, 8);
      // Approximation quoted in the report: A must exceed (1 + sqrt(B*n*f))^2.
      const free = bestBreakEvenRatio(65n * ONE, charges, costs, 0n, 0n);
      expect(free.ratio).toBeGreaterThan(ratio);
    }
});

it('prices a queue like independent wallets quoting one after another in the simulator', () => {
  const start = 1000 * HOUR,
    q = CASH,
    n = 5;
  const buy: Pool = { x: 65n * ONE, t: 455n * ONE },
    sale = movedBook(buy, (ONE * 6n) / 10n);
  for (const costs of COSTS.filter((c) => c.haircut === 50)) {
    const quote = (pool: Pool, side: 'buy' | 'sell', input: bigint) =>
      priceCohortOrder(
        pool,
        { kind: 'order', at: 0, side, input, sold: 0n, minimum: 1n, fee: NETWORK },
        { ...costs, sellRate: SELL_RATE }
      ).output;
    const wallets = Array.from({ length: n }, (_, k) =>
      (function* (): Participant<bigint> {
        let at = start + k * 1000;
        const first = (yield { kind: 'quote', at })!;
        const input = (q * 994n) / 1000n;
        const held = quote(first, 'buy', input);
        yield { kind: 'order', at, side: 'buy', input, fee: NETWORK, minimum: held, sold: 0n };
        at += HOUR;
        const second = (yield { kind: 'quote', at })!;
        const out = quote(second, 'sell', held);
        yield { kind: 'order', at, side: 'sell', input: held, fee: NETWORK, minimum: out, sold: 0n };
        return out - q - 2n * NETWORK;
      })()
    );
    const { accounts, receipts } = shareBook(
      wallets,
      { ...costs, sellRate: SELL_RATE, start, step: HOUR, books: [buy, sale, sale] },
      (wallet) => ({ priority: wallet, delayMs: 0 })
    );
    expect(receipts.every((r) => r.status === 'filled')).toBe(true);
    const nets = queuedNets(q, buy, sale, costs, n);
    expect(nets).toEqual(accounts);
    // First bought, first sold: the ranks telescope to one lot of the combined size.
    const joint = saleOut(sale, buyOut(buy, 5n * q, 50), costs) - 5n * q - 10n * NETWORK;
    const gap = nets.reduce((a, b) => a + b, 0n) - joint;
    expect(gap <= 20n && gap >= -20n).toBe(true);
    for (let i = 1; i < n; i++) expect(nets[i]).toBeLessThan(nets[i - 1]);
  }
});

it('stops capacity at the last wallet that still earns', () => {
  const buy = { x: 65n * ONE, t: 455n * ONE };
  for (const percent of [95, 80, 70, 60, 45])
    for (const costs of COSTS)
      for (const charges of [2, 3]) {
        const sale = movedBook(buy, (ONE * BigInt(percent)) / 100n);
        const nets = queuedNets(CASH, buy, sale, costs, 80, charges);
        const expected = nets.findIndex((v) => v < 1n);
        expect(capacity(CASH, buy, sale, costs, charges)).toBe(expected);
        let sum = 0n;
        const totals = queuedNets(CASH, buy, sale, costs, 64).map((v) => (sum += v));
        const best = groupOptimum(CASH, buy, sale, costs);
        expect(best.total).toBe(totals.reduce((a, b) => (a > b ? a : b), 0n));
        // Adding the marginal wallet helps the total exactly while it earns something itself.
        if (charges === 2) expect(best.wallets).toBe(expected);
      }
  expect(capacity(CASH, buy, buy, COSTS[0])).toBe(0);
});

it('shows when a second sale can and cannot pay for its charge', () => {
  const random = draws(23);
  for (let i = 0; i < 200; i++) {
    const sale = { x: amount(40 + 100 * random()), t: amount(200 + 500 * random()) };
    const costs = COSTS[i % 4];
    const v = sale.t / saleFactor(costs.depth);
    const held = (v * BigInt(1 + Math.floor(150 * random()))) / 1000n;
    const out = saleOut(sale, held, costs);
    const y = Number(held) / Number(v);
    expect(Number(halvingGain(sale, held, costs)) / 1e18).toBeCloseTo(((Number(out) / 1e18) * y) / (2 + y), 9);
    const room = splitCeiling(sale, held, costs);
    expect(room).toBeGreaterThanOrEqual(halvingGain(sale, held, costs) - NETWORK);
    // Inside the 5% impact limit nothing under 19 charges of proceeds can gain from splitting.
    if (19n * held <= v && out <= 19n * NETWORK) expect(room).toBeLessThanOrEqual(1n);
  }
});

it('agrees with the earlier hurdle and fee ceiling calculations', () => {
  const launch = { x: 65n * ONE, t: 455n * ONE };
  for (const percent of [50, 90, 100, 130]) {
    const end = movedBook(launch, (ONE * BigInt(percent)) / 100n);
    const text = (p: Pool) => ({ x: String(p.x), t: String(p.t) });
    expect(dualHurdle(launch, end)).toBe(hurdle({ initial: text(launch), end: text(end) }));
    if (percent >= 100) expect(dualHurdle(launch, end)).toBe(1n);
  }
  const out = amount(1.7);
  for (const minimum of [1n, amount(0.2), amount(3)]) {
    const cash = out - CASH - 2n * NETWORK;
    expect(sustainableFee(out, CASH, 2, minimum)).toBe(feeCeiling(cash, minimum, 2));
    expect(sustainableFee(out, CASH, 3, minimum)).toBe(feeCeiling(cash, minimum, 2, 1));
  }
});

it('needs more cycles for larger declines and none can help when a cycle loses', () => {
  const stress = COSTS[3];
  const need = (decline: bigint, q: bigint) =>
    cyclesNeeded((CAPITAL * 100n) / (100n - decline) - CAPITAL + 1n, q, (ONE * 75n) / 100n, stress);
  expect(need(1n, CASH)!).toBeLessThanOrEqual(need(5n, CASH)!);
  expect(need(10n, CASH)!).toBeGreaterThan(need(10n, 3n * ONE)!);
  expect(cyclesNeeded(1n, CASH, (ONE * 90n) / 100n, stress)).toBeNull();
  // Brute force the compounding definition with equal lots.
  const gain =
    (994n * 9950n ** 2n * (10n ** 20n - SELL_RATE) * CASH * 100n) / (1000n * 10000n ** 2n * 10n ** 20n * 75n) -
    CASH -
    2n * NETWORK;
  const target = need(10n, CASH)!;
  const wall = (CAPITAL * 100n) / 90n - CAPITAL + 1n;
  expect(BigInt(target) * gain >= wall && BigInt(target - 1) * gain < wall).toBe(true);
});

it('cannot win both units by harvesting only the net decline', () => {
  const random = draws(29);
  for (let i = 0; i < 2000; i++) {
    let wealth = 1,
      harvested = 1;
    for (let k = 0; k < 1 + (i % 5); k++) {
      const phi = 0.999 * random(),
        ratio = 0.4 + 0.6 * random();
      wealth *= 1 - phi + phi / ratio;
      harvested /= ratio;
    }
    // Terminal decline equal to everything harvested leaves no dual win, whatever the lot fractions.
    expect(wealth).toBeLessThan(harvested);
  }
});

it('raises the required fall with each miss and each adverse rise', () => {
  const stress = COSTS[3];
  expect(retryRatio(CASH, 65n * ONE, 0, 500, stress)).toBe(breakEvenRatio(CASH, 65n * ONE, 2, stress));
  const one = retryRatio(CASH, 65n * ONE, 1, 0, stress);
  expect(one).toBe(breakEvenRatio(CASH, 65n * ONE, 3, stress));
  expect(retryRatio(CASH, 65n * ONE, 1, 500, stress)).toBe((one * 10000n) / 10500n);
  expect(retryRatio(CASH, 65n * ONE, 2, 500, stress)).toBeLessThan(retryRatio(CASH, 65n * ONE, 1, 500, stress));
});

it('exposes more capital with larger lots', () => {
  const stress = COSTS[3];
  expect(adverseLoss(CASH, 65n * ONE, null, stress)).toBe(CASH + 2n * NETWORK);
  let previous = 0n;
  for (const rise of [0, 1000, 2000, 5000]) {
    const loss = adverseLoss(CASH, 65n * ONE, rise, stress);
    expect(loss).toBeGreaterThan(previous);
    expect(loss).toBeLessThan(adverseLoss(3n * ONE, 65n * ONE, rise, stress));
    previous = loss;
  }
  const buy = { x: 65n * ONE, t: 455n * ONE };
  expect(adverseLoss(CASH, buy.x, 0, stress)).toBe(-lotNet(CASH, buy, movedBook(buy, ONE), stress));
});
