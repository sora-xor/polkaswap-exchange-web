// @vitest-environment node
/** Reporting helpers on synthetic books. No panel, holdout or network access. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { lotRange, pairBest, type Cell } from '../../../../scripts/bots/smart-breakeven-bound';
import { dualHurdle, lotNet, movedBook, ONE, type Pool } from '../../../../scripts/bots/smart-breakeven-model';
import {
  aggregate,
  bestPair,
  captureNeeded,
  crowd,
  dropPercent,
  feeAt,
  frontier,
  legalNet,
  lotAt,
  pack,
  portion,
  reference,
  sessions,
  tables,
  tasks,
} from '../../../../scripts/bots/smart-breakeven-report';
import { NETWORK } from '../../../../scripts/bots/smart-dual-margin-model';
import { CAPITAL, HOUR, HOURS, PRIOR, units, xor } from '../../../../scripts/bots/smart-validation-replay';

const launch = { x: 65n * ONE, t: 455n * ONE };
const at = (percent: number) => movedBook(launch, (ONE * BigInt(percent)) / 100n);
const band: Cell = { fee: NETWORK, lot: 'band', haircut: 50, depth: 50, delay: 0, ceiling: true };
const CASH = lotRange(band, CAPITAL).hi;

it('labels the fee and lot grid exactly', () => {
  expect([100, 75, 0].map(feeAt)).toEqual([NETWORK, (NETWORK * 3n) / 4n, 0n]);
  expect([lotAt('band'), lotAt(3)]).toEqual(['band', 3n * ONE]);
  expect(dropPercent((ONE * 8363n) / 10000n)).toBe(16.37);
  expect([portion(3n, 4n), portion(-1n, 4n), portion(1n, 0n)]).toEqual([7500, -2500, null]);
});

it('checks one exact size against limits and signed minimums', () => {
  const books = [launch, at(99), at(70), at(71), at(60)];
  expect(legalNet(books, 0, 2, CASH, band)).toBe(lotNet(CASH, launch, at(70), band));
  expect(legalNet(books, 0, 4, 4n * ONE, band)).toBeNull();
  // One hour late, the purchase received less DAI than signed and the sale at 71% less XOR than at 70%.
  const late = { ...band, delay: 1 };
  expect(legalNet(books, 1, 4, CASH, late)).toBeNull();
  expect(legalNet([launch, launch, at(70), at(71)], 1, 3, CASH, late)).toBeNull();
  expect(legalNet([launch, launch, at(71), at(70)], 1, 3, CASH, late)).toBe(lotNet(CASH, launch, at(70), band));
  expect(bestPair(books, CASH, band)).toEqual({ buy: 0, sale: 4, net: lotNet(CASH, launch, at(60), band) });
  expect(bestPair([at(60), launch], CASH, band)).toBeNull();
  expect(pairBest(books, 0, 4, CAPITAL, band, 'receipts')!.net >= lotNet(CASH, launch, at(60), band)).toBe(true);
});

it('pins the pool depths the archived reference traded at', () => {
  type Trace = { side: string; status: string; quotedAt: number; inclusionX: string };
  type Line = { kind: string; control: { replay: { outcomes: { traces: Trace[] }[] } } };
  const buys = gunzipSync(readFileSync('docs/reports/smart-second-entry/replay.ndjson.gz'))
    .toString('utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as Line)
    .filter((l) => l.kind === 'primary')
    .flatMap((l) => l.control.replay.outcomes.flatMap((o) => o.traces))
    .filter((t) => t.side === 'buy' && t.status === 'filled');
  const middle = (values: bigint[]) => {
    const s = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2n;
  };
  const shown = (v: bigint) => (Number(v) / 1e18).toFixed(1);
  const depths = buys.map((t) => BigInt(t.inclusionX));
  const hours = new Map<number, bigint[]>();
  for (const t of buys) {
    const hour = Math.floor(t.quotedAt / HOUR);
    hours.set(hour, [...(hours.get(hour) ?? []), BigInt(t.inclusionX)]);
  }
  const sorted = [...depths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  expect([depths.length, hours.size]).toEqual([1157, 36]);
  expect([sorted[0], middle(depths), sorted.at(-1)!].map(shown)).toEqual(['61.6', '75.1', '118.4']);
  expect(shown(middle([...hours.values()].map(middle)))).toBe('80.9');
});

it('reproduces the published zero-impact falls inside the table grid', () => {
  const t = tables();
  const row = (size: string, charges: number, poolXor: number | null, feePercent = 100) =>
    t.required.find(
      (r) =>
        r.size === size &&
        r.charges === charges &&
        r.poolXor === poolXor &&
        r.haircut === 50 &&
        r.depth === 50 &&
        r.feePercent === feePercent
    )!;
  expect(t.required).toHaveLength(6 * 4 * 4 * 6 * 5);
  expect(row('cash', 2, null).drop[0]).toBeCloseTo(16.36, 2);
  expect(row('cash', 3, null).drop[0]).toBeCloseTo(22.01, 2);
  // Real depth, later queue positions and further charges all raise the requirement. A lower fee lowers it.
  expect(row('cash', 2, 65).drop[0]).toBeGreaterThan(row('cash', 2, 200).drop[0]);
  expect(row('cash', 2, 65).drop[1]).toBeGreaterThan(row('cash', 2, 65).drop[0]);
  expect(row('cash', 2, 65, 50).drop[0]).toBeLessThan(row('cash', 2, 65).drop[0]);
  expect(t.anySize).toHaveLength(5 * 4 * 4 * 5);
  for (const a of t.anySize.filter((r) => r.haircut === 50 && r.depth === 50))
    for (const size of ['floor', 'cash', 'two', 'three', 'five', 'eight'])
      expect(row(size, a.charges, a.poolXor, a.feePercent).drop[0]).toBeGreaterThanOrEqual(a.drop - 0.0002);
  // At a 65 XOR reserve a 5% fall does not cover the pool charges, even without a network fee.
  const fee = (move: number) =>
    t.fees.find((f) => f.size === 'cash' && f.dropPercent === move && f.haircut === 50 && f.depth === 50)!.feeXor[0];
  expect(fee(5)).toBeNull();
  expect(units(fee(30)!) > units(fee(20)!)).toBe(true);
  expect(t.drawdown.find((d) => d.size === 'eight' && d.riseBps === null)!.ofCapitalPercent).toBeCloseTo(82, 1);
  expect(t.dual.every((d) => units(d.hurdleXor) > 0n)).toBe(true);
  expect(t.retries).toHaveLength(3 * 3 * 5);
});

const row = (surplus: string, hurdle: string, approved: boolean, day: number) => {
  const [s, h] = [units(surplus), units(hurdle)];
  return {
    surplus,
    hurdle,
    partial: surplus,
    boundGap: String(day),
    dual: s >= h,
    dualUpper: s >= h,
    dualPartial: s >= h,
    buffered: s >= h + NETWORK,
    cycles: s > 0n ? 1 : 0,
    dualCycles: s >= h ? 1 : null,
    entryHours: 1,
    entryBooks: 1,
    startMs: day * HOURS * HOUR,
    approved,
  };
};

it('deletes whole starts and calendar neighbors, never individual cycles', () => {
  const rows = [
    row('5', '1', true, 0),
    row('1', '2', false, 1),
    row('4', '1', true, 2),
    row('3', '1', true, 3),
    row('0.05', '0.01', true, 5),
  ];
  const a = aggregate(rows, 3000n);
  expect(a).toMatchObject({ approved: 4, dual: 4, buffered: 3, refused: 1, refusedDual: 0, anyProfit: 4 });
  expect([a.sumXor, a.minXor, a.medianXor]).toEqual([xor(units('12.05')), '0.05', '3.5']);
  expect(a.withoutBestXor).toBe('7.05');
  // Starts 2 and 3 are neighbors. Starts 0 and 2 are not, although no approval lies between them.
  expect(a.withoutBestPairXor).toBe('5.05');
  expect(a.share).toEqual({ 10: 0, 25: 3, 50: 4, 100: 4 });
  expect(a.measuredShare).toBe(3);
  expect([a.supports, a.maxGapUnits]).toEqual([true, '5']);
  // Shares needed: 20%, 25%, 33.34% and 20%. The refused start does not count.
  expect(a.neededBps).toEqual({ 50: 2000, 60: 2500, 80: 3334 });
  // A dual win that a quarter of hindsight cannot reach does not support the goal.
  expect(aggregate([row('2', '1', true, 0)], 0n).supports).toBe(false);
});

it('finds the capture that enough starts can share', () => {
  const at = (surplus: string, hurdle: string) => ({ surplus, hurdle });
  const rows = [
    at('2', '0.000000000000000001'),
    at('1', '0.5'),
    at('1', '1'),
    at('0.5', '1'),
    at('0', '0.000000000000000001'),
  ];
  expect([20, 40, 60, 80].map((p) => captureNeeded(rows, p))).toEqual([1, 5000, 10000, null]);
  expect(captureNeeded([], 50)).toBeNull();
  // The reported share really reaches the hurdle and one basis point less does not.
  const [s, h] = [units('0.7283'), units('0.1234')];
  const share = BigInt(captureNeeded([at('0.7283', '0.1234')], 100)!);
  expect(s * share >= h * 10000n && s * (share - 1n) < h * 10000n).toBe(true);
});

const books = (rows: Pool[]) => {
  const all = [...Array.from({ length: PRIOR }, () => rows[0]), ...rows];
  return { xorReserves: all.map((r) => r.x), tokenReserves: all.map((r) => r.t) };
};
/** Fourteen contiguous synthetic starts on two panels with ten approvals. */
function calendar(first = 0) {
  const rows = Array.from({ length: HOURS }, (_, i) => (i > 100 && i < 110 ? at(60) : launch));
  return Array.from({ length: 14 }, (_, k) => {
    const startMs = first + (1000 + k * HOURS) * HOUR;
    return {
      startMs,
      phase: 0,
      panel: k < 13 ? 'older' : 'recent',
      check: k % 4 === 1 ? { rejection: 'impact-limit' } : {},
      market: {
        timestamps: Array.from({ length: PRIOR + HOURS }, (_, i) => startMs + (i - PRIOR) * HOUR),
        ...books(rows),
      },
    };
  }) as unknown as Parameters<typeof sessions>[0];
}

it('joins only contiguous starts of one panel into 28 days', () => {
  const { starts } = sessions(calendar());
  expect(starts.map((s) => s.long?.length ?? null)).toEqual([...Array(12).fill(672), null, null]);
  expect(starts.filter((s) => s.approved)).toHaveLength(10);
  expect(starts[0].long![HOURS]).toEqual(launch);
});

it('describes one start and the number of wallets its best trade supports', () => {
  const [start] = sessions(calendar()).starts;
  const f = frontier(start.books);
  expect(f.distinctBooks).toBe(2);
  expect(f.extremes.at(-1)!.drop).toBeCloseTo(0.4, 6);
  expect(f.profiles.map((p) => p.profile)).toEqual(['best', 'shipped']);
  expect(f.profiles[1].protectedLot.find((b) => b.horizon === 336)).toEqual({
    horizon: 336,
    blocks: 1,
    paid: [1, 1, 1],
  });
  // The fall and the recovery sit in different daily blocks, but one block contains the fall itself.
  expect(f.profiles[1].protectedLot[0]).toEqual({ horizon: 24, blocks: 14, paid: [1, 1, 1] });
  const c = crowd(start.books, 'shipped')!;
  expect(c.breakEven).toBeGreaterThanOrEqual(c.afterFailure);
  expect(units(c.netByPosition[0])).toBe(units(c.netXor));
  expect(c.group.wallets).toBe(c.breakEven);
  expect([c.saleRun, c.sale - c.buy > 0]).toEqual([9, true]);
  expect(units(c.splitCeilingXor)).toBeLessThan(0n);
  expect(
    crowd(
      start.books.map(() => launch),
      'best'
    )
  ).toBeNull();
});

it('attributes reference sessions to their start and unit test', () => {
  const [a, b] = sessions(calendar()).starts;
  const wallet = (startMs: number, accepted: boolean, cashXor: string, over = {}) => ({
    startMs,
    accepted,
    cashXor,
    fills: 2,
    failures: 0,
    open: false,
    pending: false,
    ...over,
  });
  const line = (carry: boolean, kind = 'primary') =>
    JSON.stringify({
      kind,
      control: {
        replay: {
          carry,
          outcomes: [
            {
              rows: [
                wallet(a.startMs, true, '0.05'),
                wallet(a.startMs, true, '0.3'),
                wallet(a.startMs, true, '0', { fills: 0 }),
              ],
            },
            {
              rows: [
                wallet(a.startMs, true, '-1', { fills: 1, open: true }),
                wallet(b.startMs, false, '0', { fills: 0 }),
              ],
            },
          ],
        },
      },
    });
  const [hourly, persistent] = reference([line(false), line(true, 'hour'), line(true)].join('\n'), [a, b]);
  expect(hourly.byStart[0]).toMatchObject({
    approvals: 4,
    active: 3,
    dual: 2,
    buffered: 1,
    totalXor: '-0.65',
    meanXor: '-0.1625',
    bestXor: '0.3',
  });
  expect(hourly.byStart[1]).toMatchObject({ approvals: 0, meanXor: null, bestXor: null });
  expect(persistent.totalXor).toBe('-0.65');
  expect(dualHurdle(a.books[0], a.books.at(-1)!)).toBe(1n);
});

it('covers every declared cell once and joins it by start', () => {
  // The archived reference starts on these dates, so the published totals must still reconcile.
  const first = 1774141200000 - 1000 * HOUR;
  const grants = calendar(first);
  const pools = new Map(Array.from({ length: (HOURS - 1) * 4 + 1 }, (_, i) => [i, ['1', '1']]));
  const work = tasks({ grants: calendar(), pools } as unknown as Parameters<typeof tasks>[0]);
  const ids = work.map((w) => w.id);
  expect(new Set(ids).size).toBe(ids.length);
  // One table task, per-start tasks, 45 or 30 grid tasks, three tapes and six overlap shares.
  expect(ids).toHaveLength(1 + 14 * 6 + 12 * 45 + 2 * 30 + 3 + 6);
  expect(ids.filter((id) => id.startsWith('grid/28/'))).toHaveLength(12 * 15);
  expect(() => pack({ grants } as unknown as Parameters<typeof pack>[0], new Map())).toThrow('Missing task');
});
