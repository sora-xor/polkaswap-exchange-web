// @vitest-environment node
/** Tiny deterministic books. Credit is the executable amount after the pool fee and slippage. */
import { expect, it } from 'vitest';
import {
  horizonComparison,
  horizonDepth,
  terminalLot,
  terminalRisk,
} from '../../../../scripts/bots/smart-horizon-model';
import { HOUR, type Track } from '../../../../scripts/bots/smart-passage-model';

const lot = { principal: 100n, basis: 110n, fee: 10n, available: 30n, ageMs: 36 * HOUR, remainingMs: 8 * HOUR };
const prices =
  (amounts: bigint[], blocked: number[] = []) =>
  (h: number) => ({
    legal: !blocked.includes(h),
    credit: amounts[h] ?? 0n,
  });
it('counts a failed signature once, raises the hurdle and skips its receipt hour', () => {
  const visits: number[] = [];
  const result = terminalLot(
    { ...lot, remainingMs: 24 * HOUR },
    (h) => {
      visits.push(h);
      return prices([160n, 150n, 130n, 140n, 141n], [4])(h);
    },
    0,
    1
  );
  expect(visits).toEqual([0, 1, 2, 3, 4]);
  expect(result).toEqual({ reason: 'profit', cash: 11n, open: false, timeMs: 4 * HOUR, failures: 1 });
  expect(terminalLot({ ...lot, available: 10n }, prices([150n, 149n, 200n]), 0, 1)).toMatchObject({
    reason: 'budget',
    open: true,
    cash: -120n,
    failures: 1,
  });
});
it('distinguishes a realized discounted sale, an exhausted account, unavailable depth and a stale exit', () => {
  const bid = prices([0n, 0n, 95n, 95n]);
  expect(terminalLot(lot, bid, 0, 1)).toMatchObject({ reason: 'settled', cash: -25n, timeMs: 3 * HOUR, open: false });
  expect(terminalLot({ ...lot, ageMs: 0 }, bid, 0, 1)).toMatchObject({ reason: 'price', cash: -110n, open: true });
  expect(terminalLot({ ...lot, ageMs: 0 }, prices([0n, 0n, 0n, 0n, 0n, 0n, 95n, 95n]), 0, 1).cash).toBe(-25n);
  expect(terminalLot(lot, prices([125n, 124n]), 0, 1)).toMatchObject({ reason: 'stale', cash: -120n, failures: 1 });
  expect(terminalLot(lot, () => ({ credit: 300n, legal: false }), 0, 0).reason).toBe('blocked');
  expect(terminalLot(lot, () => ({ credit: 94n, legal: true }), 0, 1).reason).toBe('price');
});
it('excludes receipts exactly at expiry and includes an extra partial hour without reading beyond it', () => {
  const book = (h: number) => {
    expect(h).toBeLessThan(9);
    return { credit: h < 7 ? 0n : 150n, legal: true };
  };
  expect(terminalLot(lot, book, 0, 1).open).toBe(true);
  expect(terminalLot({ ...lot, remainingMs: 8 * HOUR + 1 }, book, 0, 1).cash).toBe(30n);
  expect(terminalLot(lot, book, 0, 0).cash).toBe(30n);
  expect(() => terminalLot({ ...lot, principal: 120n }, book, 0, 0)).toThrow();
});
it('separates stranded debit from realized loss and retains repeated fees in mixed-weight forecasts', () => {
  const rows = [
    { weight: 2n, outcome: terminalLot(lot, prices([130n]), 0, 1) },
    { weight: 1n, outcome: terminalLot(lot, prices([0n, 0n, 100n]), 0, 0) },
    { weight: 1n, outcome: terminalLot(lot, prices([150n]), 0, 0) },
  ];
  expect(terminalRisk(rows)).toMatchObject({
    mass: 4n,
    open: 2n,
    debit: 240n,
    gains: 30n,
    cash: -230n,
    stats: {
      openBps: 5000,
      staleBps: 5000,
      settledBps: 2500,
      profitBps: 2500,
      cash: '-57',
      debit: '60',
      failuresPer10000: 5000,
    },
  });
  expect(() => terminalRisk([])).toThrow();
  expect(() => terminalRisk([{ weight: 0n, outcome: rows[0].outcome }])).toThrow();
});
it('conditions on a filled lot, charges missed purchases separately and removes the best origin', () => {
  const q = { held: 100n, cost: 110n, fee: 10n, available: 30n, sellRate: 0n, remainingMs: 336 * HOUR };
  const access = { fill: 3n, missed: 1n };
  const book = Array.from({ length: 502 }, () => ({ legal: true, out: 150n }));
  expect(horizonDepth(book, q, access, 10n)).toMatchObject({
    paths: 7,
    expected: '20',
    trimmed: '16',
    openBps: 0,
    strong: true,
    weak: false,
  });
  const low = book.map((x) => ({ ...x, out: 90n }));
  expect(horizonDepth(low, q, access, 10n)).toMatchObject({
    weak: true,
    strong: false,
    openBps: 10000,
    debit: '110',
    expected: '-85',
  });
  // The last full horizon alone can close profitably.
  const flat = low.map((x) => ({ ...x, out: 100n }));
  flat[490].out = flat[491].out = 300n;
  expect(horizonDepth(flat, q, access, 10n)).toMatchObject({ strong: false, openBps: 0, settledBps: 8571 });
  expect(() => horizonDepth([...book, book[0]], q, access, 10n)).toThrow();
});
const exit = { ...lot, x: 200n, t: 5000n, minimum: 130n, target: 140n, sellRate: 0n, held: 100n, lagMs: HOUR };
const path = (index: number, ticks: bigint[]): Track => ({ index, offer: prices(ticks) });
it('requires paired risk reduction surviving a single-origin omission and rejects a likely failed sale', () => {
  const favorable = path(0, [130n, 140n, 0n]);
  const duplicate = { ...favorable, index: 24 };
  expect(horizonComparison(exit, [favorable, duplicate], lot)).toMatchObject({
    prefer: true,
    now: { openBps: 0 },
    later: { openBps: 10000 },
  });
  expect(horizonComparison(exit, [favorable], lot).prefer).toBe(false);
  expect(horizonComparison(exit, [], lot)).toMatchObject({ prefer: false, now: null, later: null });
  expect(horizonComparison(exit, [favorable, path(24, [130n, 120n])], lot)).toMatchObject({
    prefer: false,
    staleBps: 5000,
  });
  expect(horizonComparison({ ...exit, lagMs: HOUR / 2 }, [favorable, duplicate], lot).now?.cash).toBe('15');
  expect(() => horizonComparison({ ...exit, available: 10n }, [favorable], lot)).toThrow();
  expect(() => horizonComparison(exit, [path(0, [131n])], lot)).toThrow();
});
