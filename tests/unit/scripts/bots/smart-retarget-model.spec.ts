// @vitest-environment node
/** Paired whole-lot quotes and delayed settlement, independent of the development panels. */
import { expect, it } from 'vitest';
import { HOUR } from '../../../../scripts/bots/smart-passage-model';
import {
  futureSale,
  nextSale,
  reserveProjection,
  salePath,
  scheduledSale,
} from '../../../../scripts/bots/smart-retarget-model';
import { at, branch, flat, left, lot, q, trend } from './fixtures/smart-retarget-book';

it('transports both reserves and rolls exactly 168 market closes independently of sale depth', () => {
  const xs = Array<bigint>(503).fill(2n * q.x),
    ts = xs.slice();
  xs[25] = 240000n;
  ts[25] = 36000n;
  ts[26] = 1n;
  const path = reserveProjection(q, xs, ts, 24, 2);
  expect(path.book(0)).toEqual({ credit: q.minimum, legal: true, t: q.t });
  expect(path.book(1)).toEqual({ credit: 6283n, legal: false, t: 18000n });
  expect(path.book(2)).toEqual({ credit: 0n, legal: false, t: 0n });
  const unit = 10n ** 36n;
  expect(path.closes(1)).toEqual([...Array(167).fill(unit), (20n * unit) / 3n]);
  expect(path.closes(0)).toEqual(Array(168).fill(unit));
  expect(path.closes(2).at(-1)).toBe(200000n * unit);
  expect(() => path.book(3)).toThrow();
  expect(() => path.closes(-1)).toThrow();
  expect(() => reserveProjection(q, xs, ts, 500, 2)).toThrow();
  expect(() => reserveProjection(q, xs, ts.slice(1), 24, 2)).toThrow();
});
it('raises the first target in a rising market only with time left and caps a repeat at the impact boundary', () => {
  const price = (hours: number, first = true, t = q.t, paid = 0n) =>
    scheduledSale(q, { ...lot, first }, trend, t, at, hours * HOUR, paid);
  expect(price(108)).toBe(1080n);
  expect(price(84)).toBe(984n);
  expect(price(108, false)).toBe(1023n);
  expect(price(108, false, 19000n)).toBe(984n);
  expect(price(108, false, 19000n, 10n)).toBe(994n);
  expect(() => price(108, false, 19000n, 11n)).toThrow();
  const p = branch([985n, 985n, 1000n], [], trend);
  expect(nextSale(q, lot, p, at, 109 * HOUR)).toMatchObject({ rises: true, sign: true, raw: 1080n, hurdle: 985n });
  expect(nextSale(q, { ...lot, purchaseDelay: 0 }, p, at, 109 * HOUR)).toMatchObject({
    rises: true,
    sign: false,
    fixed: true,
    survives: true,
  });
  expect(nextSale(q, lot, p, at, 85 * HOUR)).toMatchObject({ rises: false, sign: true });
});
it('keeps the stressed floor and withholds confirmation on protected or unsettled quotes', () => {
  const check = (credit: bigint, t: bigint, when = at) =>
    futureSale(q, { ...lot, ordinaryBps: 300n }, { t, credit, legal: true }, flat, when, HOUR, 0n, lot.history);
  expect(check(746n, q.t)).toMatchObject({ hurdle: 746n, sign: true, offer: undefined });
  expect(check(746n, 19000n)).toMatchObject({ sign: true, offer: undefined });
  expect(check(745n, 19000n)).toMatchObject({ sign: false, offer: undefined });
  expect(() => check(990n, q.t, lot.history.at)).toThrow();
});
it('demands the full signed credit, even if a lower receipt clears the target, and resubmits only after settlement', () => {
  const p = branch([985n, 1000n, 999n, 1001n, 1001n]);
  expect(nextSale(q, lot, p, at, left)).toMatchObject({ hurdle: 984n, sign: true, survives: false, profitable: true });
  expect(salePath(q, lot, p, at, left, 1, 1)).toEqual({
    closed: true,
    profit: true,
    time: 4 * HOUR,
    failed: 10n,
    cash: 7n,
    capped: -9n,
  });
  expect(salePath(q, lot, p, at, left, 1, 0)).toMatchObject({ time: HOUR, failed: 0n, cash: 16n, capped: 1n });
});
it('separates an expiry loss, an unfunded retry and an open position with no spendable proceeds', () => {
  const p = branch([985n, 980n, 900n, 900n]);
  expect(salePath(q, lot, p, at, left, 1, 1)).toMatchObject({
    closed: true,
    profit: false,
    failed: 0n,
    cash: -84n,
    time: 3 * HOUR,
  });
  expect(salePath(q, lot, branch([985n, 980n, 996n, 995n, 1100n, 1100n]), at, left, 0, 1)).toMatchObject({
    closed: false,
    profit: false,
    failed: 20n,
    cash: -994n,
  });
  const late = branch([985n, 0n, 0n, 0n, 0n, 0n, 0n, 990n, 1000n], [8]);
  expect(salePath(q, lot, late, at, left, 1, 1)).toMatchObject({ closed: false, cash: -974n, failed: 0n });
  expect(salePath(q, lot, late, at, left + 1, 1, 1)).toMatchObject({ closed: true, cash: 16n, time: 8 * HOUR });
});
