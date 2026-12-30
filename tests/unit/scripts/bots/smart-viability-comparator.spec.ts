// @vitest-environment node
/** Synthetic ledgers, plus one full recomputation from the sealed archive. */
import { expect, it } from 'vitest';
import {
  comparatorReport,
  crossCheck,
  headlineOf,
  milli,
  PUBLISHED,
} from '../../../../scripts/bots/smart-viability-comparator';
import { units } from '../../../../scripts/bots/smart-validation-replay';
import { ledgerSessions, viabilitySummary } from '../../../../scripts/bots/smart-viability-metrics';
import { idle, ledger, PERIOD, rates, refuse, sell, START, wallet } from './fixtures/smart-viability-ledger';

it('rounds published amounts to three decimals away from zero at the half', () => {
  const half = units('0.0005');
  expect([0n, half - 1n, half, -half, -half + 1n, units('64.970012930604921128')].map(milli)).toEqual([
    '0.000',
    '0.000',
    '0.001',
    '-0.001',
    '0.000',
    '64.970',
  ]);
  expect(milli(units('-1234.5678'))).toBe('-1234.568');
});

/** Two schedules, two approved starts and one refusal. */
function sample() {
  const groups = [
    [
      wallet(START, 0, [{ side: 'buy' }, sell(7n * 10n ** 16n)]),
      wallet(START, 1, [{ side: 'buy' }, { side: 'sell', status: 'failed' }, sell(-1n, 3n)]),
      wallet(START, 2, [{ side: 'buy' }], { mark: units('1.05') }),
    ],
    [0, 1, 2].map((i) => idle(START + PERIOD, i)),
    [0, 1, 2].map((i) => refuse(idle(START + 2 * PERIOD, i))),
  ];
  const runs = ['one', 'two'].map((name) => ledger(groups, name));
  const spots = rates(runs[0], { x: '10', t: '11' });
  const summary = viabilitySummary(runs.flatMap((r) => ledgerSessions(r, spots)));
  return { runs, spots: [...spots.values()], summary };
}

it('agrees with the three older scorers and rejects a changed ledger', () => {
  const { runs, spots, summary } = sample();
  expect(() => crossCheck(runs, spots, summary)).not.toThrow();
  expect(headlineOf(summary)).toMatchObject({
    approved: 12,
    refused: 6,
    fills: 10,
    roundTrips: 4,
    idle: 6,
    idleGroups: 2,
    failures: 2,
    unfinished: 2,
    dual: 2,
    dualAfterOneCharge: 0,
    dualFlatOrDown: 0,
    medianDaiPct: '10.00',
  });
  expect(() => crossCheck(runs.slice(1), spots, summary)).toThrow('cycle scorer');
  const doctored = structuredClone(summary);
  doctored.fees.poolXor = '0';
  expect(() => crossCheck(runs, spots, doctored)).toThrow('earnings scorer');
  doctored.fees.poolXor = summary.fees.poolXor;
  doctored.daiReturnPct.markedLosses++;
  expect(() => crossCheck(runs, spots, doctored)).toThrow('DAI scorer');
});

it('reproduces every published headline from the sealed archive', () => {
  const { books, starts, publishedHeadlineMatched } = comparatorReport();
  expect(publishedHeadlineMatched).toBe(true);
  expect(headlineOf(books.hourly.primary)).toEqual(PUBLISHED.hourly);
  expect(headlineOf(books.persistent.primary)).toEqual(PUBLISHED.persistent);
  expect([starts.length, starts.filter((s) => s.approved).length]).toEqual([14, 10]);
  for (const book of [books.hourly, books.persistent]) {
    const whole = book.primary;
    // Every breakdown partitions the same sessions, so totals must add up exactly.
    for (const rows of [book.byStart, book.byWalletsPerGroup, book.bySaleDepthAndHaircut, book.bySeed]) {
      const add = (f: (s: (typeof rows)[number]) => bigint) => rows.reduce((sum, s) => sum + f(s), 0n);
      expect(add((s) => units(s.spendable.totalXor))).toBe(units(whole.spendable.totalXor));
      expect(add((s) => units(s.fees.totalXor))).toBe(units(whole.fees.totalXor));
      expect(add((s) => BigInt(s.jointGains.actual.both))).toBe(BigInt(whole.jointGains.actual.both));
      expect(add((s) => BigInt(s.sessions.scheduled))).toBe(2520n);
    }
    expect(book.startsWithXorFlatOrDown.jointGains.actual.both).toBe(74);
    expect(book.omissions.withoutOne).toHaveLength(14);
    expect(book.omissions.withoutPair).toHaveLength(12);
    expect(book.bySchedule).toHaveLength(24);
    const { schedules, counts } = book.failuresBySchedule;
    expect(schedules).toBe(24);
    expect(counts.reduce((n, c) => n + c.failedBuys, 0)).toBe(whole.orders.failedBuys);
    expect(counts.reduce((n, c) => n + c.failedSales, 0)).toBe(whole.orders.failedSales);
    const drawn = book.ordersByDrawnDelay.primary;
    expect(drawn.reduce((n, r) => n + r.failed, 0)).toBe(whole.orders.failed);
    expect(drawn.reduce((n, r) => n + r.filled, 0)).toBe(whole.orders.filled);
  }
}, 240000);
