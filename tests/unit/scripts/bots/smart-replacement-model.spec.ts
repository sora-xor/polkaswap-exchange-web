// @vitest-environment node
/** Synthetic reserve, hurdle and settlement checks without market panels. */
import { expect, it } from 'vitest';
import { HOUR } from '../../../../scripts/bots/smart-passage-model';
import {
  replacementOrigins,
  replacementPairs,
  firstSignature,
  attemptValue,
} from '../../../../scripts/bots/smart-replacement-model';
import { at, lot, q, branch, trend } from './fixtures/smart-retarget-book';

const series = Array<bigint>(503).fill(q.x);
const left = 108 * HOUR;
it('chooses exclusive books strictly before the first failure and rejects a mismatched current quote', () => {
  const ids = replacementOrigins(q, series, series, 500);
  expect(ids[0]).toBe(474);
  expect(ids.every((i, k) => i === 474 - k * 26 && i >= 24 && i + 25 < 500)).toBe(true);
  expect(replacementOrigins(q, series, series, 49)).toEqual([]);
  expect(replacementOrigins(q, series, series, 50)).toEqual([24]);
  expect(() => replacementOrigins(q, series, series, 502)).toThrow();
  expect(() => replacementOrigins(q, series, series.slice(1), 500)).toThrow();
  expect(() => replacementOrigins({ ...q, minimum: 986n }, series, series, 500)).toThrow();
});
it('uses both reserves to rank origins and transports only the chosen changes to the signing depth', () => {
  const ts = series.slice(),
    xs = series.slice();
  ts[474] = 104000n;
  xs[474] = 104000n;
  expect(replacementOrigins(q, xs, ts, 500)[0]).toBe(473);
  ts[474] = 100000n;
  xs[474] = 100000n;
  xs[475] = 120000n;
  ts[475] = 18000n;
  const [path] = replacementPairs(q, lot, xs, ts, 500, at, left);
  expect(path.index).toBe(474);
  expect(path.now).toMatchObject({ hour: 0, minimum: q.minimum, late: 6283n });
  expect(path.later).toMatchObject({ hour: 2, minimum: q.minimum, late: q.minimum });
});
it('skips unqualified signatures and stops on the first miss even if a later sale could fill', () => {
  const p = branch([985n, 980n, 1010n, 1009n, 1100n, 1100n]);
  expect(firstSignature(q, lot, p, at, left, false)).toMatchObject({ hour: 0, late: 980n });
  expect(firstSignature(q, lot, p, at, left, true)).toEqual({ hour: 2, minimum: 1010n, late: 1009n, impactBps: 99 });
  const raised = branch([985n, 985n, 1081n, 1100n], [], trend);
  expect(firstSignature(q, { ...lot, purchaseDelay: 0 }, raised, at, left, true)?.hour).toBe(2);
});
it('allows an hour-24 order and hour-25 receipt only if each fits its own deadline', () => {
  const prices = [985n, ...Array<bigint>(23).fill(700n), 1000n, 1002n];
  const p = branch(prices);
  expect(firstSignature(q, lot, p, at, left, true)).toMatchObject({ hour: 24, late: 1002n });
  expect(firstSignature(q, lot, p, at, 25 * HOUR, true)).toMatchObject({ hour: 24, late: null });
  expect(firstSignature(q, lot, p, at, 25 * HOUR + 1, true)?.late).toBe(1002n);
  expect(firstSignature(q, lot, p, at, 24 * HOUR, true)).toBeNull();
  expect(firstSignature(q, lot, branch(prices, [24]), at, left, true)).toBeNull();
});
it('weights a prompt fill against a delayed miss, caps proceeds, and charges each settled fee once', () => {
  const order = { hour: 1, minimum: 999n, late: 998n, impactBps: 99 };
  const clock = BigInt(HOUR);
  const a = attemptValue({ ...q, lagMs: HOUR / 2 }, order);
  expect(a).toMatchObject({
    filled: clock / 2n,
    failed: clock / 2n,
    profit: clock / 2n,
    cash: ((1n - 984n) * clock) / 2n,
  });
  const full = { ...q, lagMs: HOUR };
  expect(attemptValue(full, { ...order, late: 999n })).toMatchObject({ profit: clock, cash: clock, failed: 0n });
  expect(attemptValue(full, { ...order, minimum: 900n, late: 900n })).toMatchObject({
    filled: clock,
    profit: 0n,
    cash: -84n * clock,
  });
  expect(attemptValue(full, { ...order, late: null })).toMatchObject({
    pending: clock,
    cash: -974n * clock,
    failed: 0n,
  });
  expect(attemptValue(full, null)).toMatchObject({ signed: 0n, pending: 0n, cash: -974n * clock });
  expect(() => attemptValue({ ...q, lagMs: 0 }, order)).toThrow();
});
