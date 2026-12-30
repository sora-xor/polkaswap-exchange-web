/** Hand-checkable cases for the verifier's second implementation. No market data is read. */
import { describe, expect, it } from 'vitest';
import {
  bought,
  CHARGE,
  delayCounts,
  exhaustive,
  firstRuleLots,
  ledgerTotals,
  logistic,
  purchaseScores,
  requiredFall,
  sold,
  syntheticPath,
  type Book,
} from '../../../../scripts/bots/smart-viability-verify-recompute';

const E18 = 10n ** 18n;
const HOUR = 3_600_000;
const deep: Book = { x: 1000n * E18, t: 7000n * E18 };

describe('prices', () => {
  it('charges the pool fee before a purchase and after a sale', () => {
    // 0.994 net on 100/700, no haircut: 0.994 * 700 / 100.994.
    expect(bought({ x: 100n, t: 700n }, 1000n, 0n)).toBe((994n * 700n) / 1094n);
    expect(sold({ x: 1_000_000n, t: 1_000_000n }, 1_000_000n, 1n, 0n)).toBe(496_999n);
    // Half depth halves both reserves.
    expect(sold({ x: 2_000_000n, t: 2_000_000n }, 1_000_000n, 2n, 0n)).toBe(496_999n);
    expect(bought(deep, E18, 50n)).toBeLessThan(bought(deep, E18, 25n));
  });

  it('needs a larger fall on a small pool, after a failure and for a small lot', () => {
    const flat = requiredFall(E18, null);
    // Without impact: 1 - 0.994^2 * 0.995^2 * q / (q + 2 charges).
    expect(flat).toBeCloseTo(1 - (0.994 * 0.995) ** 2 / (1 + 2 * 0.100020612589707), 5);
    expect(requiredFall(E18, 65n)).toBeGreaterThan(flat);
    expect(requiredFall(E18, null, 3n)).toBeGreaterThan(flat);
    expect(requiredFall(3n * E18, null)).toBeLessThan(flat);
    expect(requiredFall(E18, 65n, 2n, 1n)).toBeLessThan(requiredFall(E18, 65n));
  });
});

describe('exhaustive bound', () => {
  it('finds nothing without a large fall and one trip with it', () => {
    const cheap: Book = { x: 65n * E18, t: 455n * E18 };
    // Fewer DAI per XOR means DAI bought earlier returns more XOR.
    const fallen: Book = { x: 92n * E18, t: (65n * 455n * E18) / 92n };
    expect(exhaustive([cheap, cheap, cheap])).toEqual({ gain: 0n, nodes: 3 });
    const { gain } = exhaustive([cheap, fallen]);
    expect(gain).toBeGreaterThan(0n);
    expect(exhaustive([fallen, cheap]).gain).toBe(0n);
    // No sampled size may beat the search. The cash floor allows at most 1.17998 XOR.
    for (let q = 101n; q <= 117n; q++) {
      const size = (q * E18) / 100n,
        value = sold(fallen, bought(cheap, size)) - size - 2n * CHARGE;
      expect(gain).toBeGreaterThanOrEqual(value);
    }
  });

  it('builds reproducible paths', () => {
    expect(syntheticPath(3)).toEqual(syntheticPath(3));
    expect(syntheticPath(3)).not.toEqual(syntheticPath(4));
    expect(syntheticPath(1, 5)).toHaveLength(5);
  });
});

/** One start with one finished wallet, one that failed twice and never held, one idle and one refused. */
const order = (wallet: number, side: string, hours: number, late: number, rest: object) => ({
  wallet,
  side,
  quotedAt: hours * HOUR + 60_000,
  due: hours * HOUR + 60_000 + late,
  inclusionX: '1',
  output: null,
  status: 'filled',
  ...rest,
});
const runs = [
  {
    kind: 'primary',
    control: {
      replay: {
        carry: false,
        outcomes: [
          {
            startMs: 0,
            rows: [0, 1, 2, 3].map((wallet) => ({ wallet, accepted: wallet < 3 })),
            traces: [
              order(0, 'buy', 1, 30_000, { input: String((994n * E18) / 1000n), output: '7' }),
              order(0, 'sell', 5, 900_000, { input: '7', output: String(2n * E18) }),
              order(1, 'buy', 2, HOUR, { input: '1', status: 'failed' }),
              order(1, 'buy', 9, HOUR, { input: '1', status: 'pending' }),
            ],
          },
        ],
      },
    },
  },
] as unknown as Parameters<typeof ledgerTotals>[0];

it('rebuilds cash, wins and states from receipts', () => {
  const book = { x: E18, t: 7n * E18 };
  const flat = ledgerTotals(runs, new Map([[0, { launch: book, end: book }]]));
  expect(flat).toMatchObject({ approved: 3, idle: 1, settled: 2, unfinished: 0, fills: 2, trips: 1 });
  expect(flat).toMatchObject({ failedBuys: 1, failedSales: 0, pending: 1, ahead: 1, aheadAfterCharge: 1 });
  // One XOR gained less two charges, and one charge for the failure.
  expect(flat.change).toBe(E18 - 3n * CHARGE);
  // XOR that lost 20% of its DAI price cannot be ahead in both units.
  const low = ledgerTotals(runs, new Map([[0, { launch: book, end: { x: E18, t: (56n * E18) / 10n } }]]));
  expect(low.ahead).toBe(0);
});

it('separates one-hour orders from shorter ones', () => {
  expect(delayCounts(runs)).toEqual({
    hour: { orders: 2, failed: 1, pending: 1, crossedAnHour: 2, beyond414s: 2 },
    shorter: { orders: 2, failed: 0, pending: 0, crossedAnHour: 0, beyond414s: 1 },
  });
});

it('counts misses and open lots on a constant and on a rising book', () => {
  const same = Array.from({ length: 336 }, () => deep);
  const flat = firstRuleLots([same], E18);
  expect(flat).toMatchObject({ lots: 330, missed: 0, open: 330, closed: [0, 0, 0, 0] });
  expect(flat.meanXor).toBeCloseTo(-1.100020612589707, 12);
  // DAI per XOR falls every hour, so the signed purchase minimum is never met.
  const falling = same.map((b, i) => ({ x: b.x, t: (b.t * BigInt(1000 - i)) / 1000n }));
  expect(firstRuleLots([falling], E18)).toMatchObject({ missed: 330, open: 0 });
});

describe('scores', () => {
  it('returns the prior without data and learns a constant outcome', () => {
    expect(logistic([])).toEqual([0, 1, 0, 0]);
    const rows = Array.from({ length: 400 }, () => ({ f: [1, 0, 0, 0], y: 1, w: 1 }));
    expect(logistic(rows)[0]).toBeGreaterThan(3);
  });

  it('gives the first start no history', () => {
    let v = 7;
    const books = Array.from({ length: 838 }, (_, i) => {
      if (i % 3 === 0) v *= Math.exp(0.01 * Math.sin(i));
      return { x: 65n * E18, t: BigInt(Math.round(v * 65e6)) * 10n ** 12n };
    });
    const one = purchaseScores([books]);
    expect(one.brier.calibrated).toBe(one.brier.walk);
    expect(one).toMatchObject({ beatsWalkIn: 0, p: 1 });
    expect(purchaseScores([books, books]).p).toBeGreaterThanOrEqual(0.25);
  });
});
