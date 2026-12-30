// @vitest-environment node
/** Outcome tables on two tiny constructed starts with known results. */
import { expect, it, vi } from 'vitest';
import { cohortPanels } from '../../../../scripts/bots/smart-cohort-panels';
import { NETWORK } from '../../../../scripts/bots/smart-dual-margin-model';
import {
  afterFailures,
  approvedSessions,
  breakEven,
  compactTable,
  dependence,
  orderSizes,
  outcomeTable,
  populationLives,
  quarterCheck,
  signedSales,
  structureScores,
  timing,
  type Row,
} from '../../../../scripts/bots/smart-hazard-outcomes';
import { GRID, SHIPPED, type Life } from '../../../../scripts/bots/smart-hazard-paths';
import { HOUR, HOURS, PRIOR, units, xor } from '../../../../scripts/bots/smart-validation-replay';

// The recorded panels load slowly on a busy machine.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const ONE = units('1');
const life = (o: Partial<Life>): Life => ({
  p: 1,
  state: 'closed',
  failures: 0,
  pending: false,
  exhausted: false,
  opened: 503,
  ended: 510,
  held: 1n,
  proceeds: units('1.3'),
  charges: 2,
  expired: 0,
  net: units('0.3') - 2n * NETWORK,
  marked: units('0.3') - 2n * NETWORK,
  dual: true,
  spare: false,
  attempts: [{ hour: 509, minimum: 1n, missed: false }],
  ...o,
});
const open = (failures: number, p = 1) =>
  life({
    p,
    state: 'open',
    failures,
    ended: 837,
    proceeds: 0n,
    charges: 1 + failures,
    net: -ONE - BigInt(1 + failures) * NETWORK,
    marked: -ONE,
    dual: false,
    attempts: Array.from({ length: failures }, (_, i) => ({
      hour: 520 + i * 10,
      minimum: 100n - BigInt(i),
      missed: true,
    })),
  });
const missed = life({ state: 'missed', proceeds: 0n, charges: 1, net: -NETWORK, dual: false, attempts: [], held: 0n });
const rows: Row[] = [
  { startMs: 1, hour: 0, lives: [life({})] },
  { startMs: 1, hour: 1, lives: [missed] },
  { startMs: 2, hour: 0, lives: [life({ p: 0.5 }), open(1, 0.5)] },
  { startMs: 2, hour: 1, lives: [open(0)] },
];

it('adds probabilities to one and separates spendable from marked results', () => {
  const t = outcomeTable(rows);
  expect([t.lots, t.starts]).toEqual([4, 2]);
  const by = Object.fromEntries(t.outcomes.map((o) => [o.outcome, o]));
  expect(Object.values(by).reduce((s, o) => s + o.probability.value, 0)).toBeCloseTo(1, 12);
  expect([by.missed, by.closed0, by.open].map((o) => o.probability.value)).toEqual([0.25, 0.375, 0.375]);
  expect(by.closed0).toMatchObject({ startsSeen: 2, dual: 1, profitable: 1, profitableAfterCharge: 0 });
  expect(by.closed0.meanXor).toBe(xor(units('0.3') - 2n * NETWORK));
  expect(by.open.meanMarkedXor).toBe('-1');
  expect(by.closed1).toMatchObject({ lots: 0, meanXor: null, dual: null });
});

it('scales a free purchase expiry across the compact row', () => {
  const plain = compactTable(rows, GRID.hour);
  expect(plain.failedOrders).toBeCloseTo((1 + 0.5) / 4, 12);
  expect(plain.failureChargesXor).toBe(xor((NETWORK * 375n) / 1000n));
  expect(plain.unsoldGivenFilled).toBeCloseTo(0.5, 12);
  // Filled weight is 3 lots: 1.5 closed after 7 hours and 1.5 open for 334 hours.
  expect(plain.holdingHours).toBeCloseTo((1.5 * 7 + 1.5 * 334) / 3, 9);
  const half = compactTable(rows, { ...SHIPPED.half });
  expect(half.classes.expiredPurchase).toBe(0.5);
  expect(Object.values(half.classes).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
  expect(Number(half.meanXor)).toBeCloseTo(Number(plain.meanXor) / 2, 9);
  expect(half.holdingHours).toBeCloseTo(plain.holdingHours!, 9);
});

it('derives gain, loss and the required probability of a profitable end', () => {
  const [zero, one, two] = afterFailures(rows, NETWORK);
  expect(zero).toMatchObject({ weight: 3, starts: 2, closed: 0.5, profitable: 0.5 });
  const g = units('0.3') - 2n * NETWORK;
  const l = (ONE + NETWORK) * 2n + (ONE + 2n * NETWORK);
  const loss = Number(l / 3n) / 1e18;
  expect(zero.requiredProfitable).toBeCloseTo(loss / (loss + Number(g) / 1e18), 6);
  expect(zero.requiredProfitableWithCharge!).toBeGreaterThan(zero.requiredProfitable!);
  expect(one).toMatchObject({
    weight: 0.5,
    starts: 1,
    closed: 0,
    profitable: 0,
    meanGainXor: null,
    requiredProfitable: null,
  });
  expect(two).toMatchObject({ weight: 0, closed: null, meanXor: null });
});

it('censors an unsold lot at its own expiry', () => {
  const t = timing(rows, [6, 7, 400]);
  // First offers: 6 hours for 1.5 lots and 17 hours for 0.5. One lot never had an offer.
  expect(t.hours[0].offered).toBeCloseTo(0.5, 12);
  expect(t.hours[2].offered).toBeCloseTo(2 / 3, 12);
  expect(t.hours[1].closedAfter[0]).toBeCloseTo(0.5, 12);
  expect(t.closeHours).toEqual([7, 7, 7]);
});

it('builds the declared population and sizes from recorded books', () => {
  const { grants, pools, latest } = cohortPanels();
  const sessions = approvedSessions(grants);
  expect(sessions).toHaveLength(10);
  const sizes = orderSizes();
  expect(sizes.low < sizes.middle && sizes.middle < sizes.high).toBe(true);
  const one = sessions.slice(-2);
  const lots = populationLives(one, sizes.middle, 'policy', GRID.hour, { depth: 50, haircut: 50, persistent: false });
  expect(lots).toHaveLength(2 * (HOURS - 6));
  expect(lots.every((r) => r.lives.length === 1 && r.lives[0].opened === PRIOR + r.hour + 1)).toBe(true);
  // Condition the tables on real lots and check that they agree with direct counts.
  const d = dependence(lots, one, 50);
  const sales = signedSales(lots);
  const misses = sales.filter((s) => s.missed);
  expect(d.pooled.lots.total).toBe(sales.length);
  expect(d.pooled.lots.value).toBeCloseTo(misses.length / sales.length, 12);
  for (const group of [d.range, d.lastMove, d.hoursSinceChange])
    expect(group.reduce((s, g) => s + g.lots.total, 0)).toBe(sales.length);
  expect(d.nextOffer.failures).toBe(misses.length);
  const [free] = breakEven(lots, one, sizes.middle);
  expect(free.weight).toBe(lots.filter((r) => r.lives[0].state === 'closed' && !r.lives[0].failures).length);
  const dual = lots.filter((r) => r.lives[0].state === 'closed' && !r.lives[0].failures && r.lives[0].dual).length;
  if (free.weight) expect(free.coversBoth).toBeCloseTo(dual / free.weight, 12);
  // The quarter-hour tape contains the hourly books of the last start.
  for (const hour of [0, 100, 335]) {
    const pair = pools.get(latest.startMs + hour * HOUR)!;
    expect(pair).toEqual([latest.market.xorReserves[PRIOR + hour], latest.market.tokenReserves[PRIOR + hour]]);
  }
  const q = quarterCheck(new Map(pools), latest.startMs, sizes.middle);
  expect(q.hours).toBe(335);
  for (const side of [q.sale, q.buy]) {
    expect(side.map((r) => r.minutes)).toEqual([15, 30, 45, 60]);
    expect(side[3].rate).toBe(side[3].uniform);
  }
});

it('scores each miss structure on a start it did not see', () => {
  const start = (startMs: number, n: number, failures: number): Row[] =>
    Array.from({ length: n }, (_, hour) => ({
      startMs,
      hour,
      lives: [hour % 4 ? life({}) : life({ failures, charges: 2 + failures })],
    }));
  const s = structureScores([1, 2, 3].flatMap((i) => start(i, 40, 3)));
  expect(s.folds).toHaveLength(3);
  const [common, markov, frailty] = s.meanLogScore;
  expect(markov).toBeLessThan(common);
  expect(frailty).toBeLessThan(common);
});
