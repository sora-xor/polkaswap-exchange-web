// @vitest-environment node
/** Synthetic clocks and paths so fee exhaustion and expiry can be tested at one base unit. */
import { expect, it } from 'vitest';
import { recoverLot, recoveryDepth, retryEvidence } from '../../../../scripts/bots/smart-rebound-model';
import { HOUR, type Track } from '../../../../scripts/bots/smart-passage-model';
const position = { cost: 100n, fee: 5n, available: 20n, held: 100n, sellRate: 0n, remainingMs: 336 * HOUR };
const book = (...outputs: number[]) => outputs.map((n) => ({ out: BigInt(Math.abs(n)), legal: n >= 0 }));
it('charges the missed signature, skips the receipt hour and requires strict profit over every sunk fee', () => {
  const prices = book(200, 200, 140, 130, 110, 111, 125);
  expect(recoverLot(prices, position, 0, 7, false)).toEqual({ cash: 15n, failed: 1, first: 3, receipt: 6, exposed: 3 });
  expect(recoverLot(prices, position, 0, 7, true)).toEqual(recoverLot(prices, position, 0, 7, false));
  expect(recoverLot(prices, { ...position, available: 9n }, 0, 7, false)).toEqual({
    cash: -105n,
    failed: 1,
    first: 3,
    receipt: null,
    exposed: 4,
  });
  expect(recoverLot(prices, position, 0, 6, false).cash).toBe(-105n);
});
it('forces exactly the first eligible sale to miss and counts repeated failures', () => {
  const prices = book(0, 0, -110, 130, 130, 160, 120, 130, -135);
  expect(recoverLot(prices, position, 0, 9, false)).toEqual({
    cash: 25n,
    failed: 0,
    first: null,
    receipt: 4,
    exposed: 0,
  });
  expect(recoverLot(prices, position, 0, 9, true)).toEqual({ cash: 20n, failed: 2, first: 4, receipt: 8, exposed: 4 });
  expect(recoverLot(book(0, 0, 105, 180), position, 0, 4, true).cash).toBe(-100n);
  expect(() => recoverLot(prices, position, 0, 10, false)).toThrow();
});
it('charges a stale purchase only its fee and separates observed from forced sale failure', () => {
  const prices = Array.from({ length: 502 }, () => ({ out: 120n, legal: true }));
  const a = recoveryDepth(prices, position, { fill: 3n, missed: 1n }, 5n);
  expect(a).toMatchObject({
    hours: 168,
    paths: 14,
    sold: 14,
    failed: 0,
    stressSold: 14,
    days: 14,
    afterMiss: null,
    cash: '10',
    stressCash: '6',
    supported: true,
  });
  expect(recoveryDepth(prices, position, { fill: 1n, missed: 3n }, 5n).supported).toBe(false);
  expect(recoveryDepth(prices, { ...position, available: 5n }, { fill: 3n, missed: 1n }, 5n)).toMatchObject({
    sold: 14,
    stressSold: 0,
    stressCash: '-80',
    supported: false,
  });
});
it('counts unclosed failure exposure through expiry and disallows a shared recovery day as independent support', () => {
  const prices = Array.from({ length: 502 }, (_, i) => ({ out: i % 24 === 0 ? 170n : 0n, legal: true }));
  const a = recoveryDepth(prices, position, { fill: 1n, missed: 0n }, 5n);
  expect(a).toMatchObject({
    failed: 14,
    recovered: 0,
    attempts: 56,
    stressSold: 0,
    afterMiss: '-120',
    supported: false,
  });
  expect(a.exposed).toBeGreaterThan(0);
  const one = Array.from({ length: 502 }, (_, i) => ({ out: i >= 286 && i <= 293 ? 300n : 0n, legal: true }));
  expect(recoveryDepth(one, position, { fill: 1n, missed: 0n }, 5n).days).toBe(1);
});
const q = {
  x: 100n,
  t: 100n,
  held: 1n,
  basis: 100n,
  fee: 5n,
  available: 20n,
  minimum: 150n,
  target: 110n,
  sellRate: 0n,
  lagMs: HOUR,
};
const track = (...values: number[]): Track => ({
  index: 0,
  offer: (h) => ({ credit: BigInt(values[h] ?? 0), legal: true }),
});
it('keeps profitable retries in the comparison and defers only with more than one supporting gain', () => {
  const stale = track(150, 130, 140, 150);
  const a = retryEvidence(q, [stale, stale], 7 * HOUR);
  expect(a.now).toMatchObject({ cash: '40', soldBps: 10000, failedFees: '5', restrictedMs: 3 * HOUR });
  expect(a.later).toMatchObject({ cash: '35', soldBps: 10000, failedFees: '0', restrictedMs: 2 * HOUR });
  expect(a).toMatchObject({ defer: false, staleBps: 10000, recoveredBps: 10000 });
  const wait = track(150, 130, 160, 160);
  expect(retryEvidence(q, [wait, wait], 7 * HOUR)).toMatchObject({ defer: true, recoveredBps: 10000 });
  expect(retryEvidence(q, [wait], 7 * HOUR).defer).toBe(false);
  expect(retryEvidence({ ...q, lagMs: HOUR / 2 }, [wait, wait], 7 * HOUR)).toMatchObject({
    defer: false,
    staleBps: 5000,
  });
});
it('debits open lots, handles empty evidence and refuses a protected or unfunded retry', () => {
  const failed = track(150, 100);
  expect(retryEvidence(q, [failed], 7 * HOUR)).toMatchObject({
    recoveredBps: 0,
    now: { soldBps: 0, restrictedMs: 7 * HOUR, cash: '-105' },
  });
  expect(retryEvidence(q, [], 7 * HOUR)).toMatchObject({ now: null, later: null, recoveredBps: null, defer: false });
  expect(() => retryEvidence(q, [failed], 6 * HOUR)).toThrow();
  expect(() => retryEvidence({ ...q, available: 9n }, [failed], 7 * HOUR)).toThrow();
  expect(() => retryEvidence(q, [track(155)], 7 * HOUR)).toThrow();
});
