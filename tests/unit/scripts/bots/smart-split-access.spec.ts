// @vitest-environment node
/** Synthetic order construction, excluded receipt blocks and integer quote bands. */
import { expect, it } from 'vitest';
import { trailingBid } from '../../../../scripts/bots/smart-patience-rule';
import { moveClass, receiptModel, signingModel } from '../../../../scripts/bots/smart-split-access';
import { HOUR } from '../../../../scripts/bots/smart-window-model';

const costs = { buyRate: 0n, sellRate: 0n, slip: 5n * 10n ** 17n, buyFee: 100n, sellFee: 100n };
const terms = {
  x: 100000n,
  t: 100000n,
  opening: true,
  ceiling: 1500n,
  maximum: 3000n,
  gain: 0n,
  lotCap: 2000n,
  available: 2000n,
  limitBps: 400n,
  remainingMs: 336 * HOUR,
  costs,
};
const input = 1000n,
  minimum = trailingBid(input, terms.x, terms.t, costs);
const q = {
  input,
  minimum,
  admitted: false,
  watching: false,
  estimateMs: HOUR,
  elapsedMs: HOUR,
  target: minimum,
  floor: minimum - 1n,
};
const xs = Array<bigint>(503).fill(100000n);
const strong = xs.map((v, i) => (i < 500 ? 2n * v : v));

it('replaces a stable admission in one hour, while a fresh bid needs evidence', () => {
  const signed = { ...q, admitted: true };
  const book = (h: number) => {
    expect(h).toBe(1);
    return terms;
  };
  expect(signingModel(signed, xs, xs, terms)(book)).toBe(1);
  expect(signingModel(q, xs, xs, terms)(() => terms)).toBeNull();
  expect(signingModel(q, strong, xs, terms)(() => terms)).toBe(2);
  expect(signingModel({ ...q, watching: true }, strong, xs, terms)(book)).toBe(1);
  expect(signingModel({ ...q, target: minimum + 1n }, strong, xs, terms)(() => terms)).toBeNull();
  expect(signingModel(signed, strong, xs, { ...terms, remainingMs: 25 * HOUR })(book)).toBeNull();
  expect(signingModel(signed, strong, xs, { ...terms, remainingMs: 25 * HOUR + 1 })(book)).toBe(1);
});

it('resets a watch, enforces lot and enlarged impact limits and reserves a failed sale fee', () => {
  const watch = { ...q, watching: true };
  const high = { x: 200000n, t: 100000n };
  expect(signingModel(watch, strong, xs, terms)((h) => (h === 1 ? high : terms))).toBe(3);
  expect(signingModel(watch, strong, xs, { ...terms, lotCap: minimum })(() => terms)).toBeNull();
  const small = { x: 33000n, t: 34000n };
  expect(signingModel({ ...q, admitted: true }, strong, xs, terms)(() => small)).toBe(2);
  expect(signingModel({ ...q, admitted: true }, strong, xs, { ...terms, maximum: input })(() => small)).toBeNull();
  // The two-fee break-even price would fit at this reserve. One additional fee would not.
  expect(
    signingModel(
      watch,
      xs.map(() => 130000n),
      xs,
      terms
    )(() => terms)
  ).toBeNull();
  expect(
    signingModel(
      watch,
      xs.map(() => 150000n),
      xs,
      terms
    )(() => terms)
  ).toBe(1);
  expect(() => signingModel({ ...q, target: 0n }, xs, xs, terms)).toThrow();
});

it('scales a partial hour before applying the symmetric 50 bp band', () => {
  const state = (a: bigint, b: bigint, t = HOUR) => moveClass(a, b, t, costs.slip);
  expect(state(200n, 200n)).toBe(0);
  expect(state(200n, 201n)).toBe(1);
  expect(state(201n, 200n)).toBe(-1);
  expect(state(200n, 201n, HOUR / 2)).toBe(2);
  expect(state(202n, 200n)).toBe(-2);
  expect(() => state(0n, 10n)).toThrow();
});

it('takes one transition per block and omits the block of the projected receipt', () => {
  const book = (h: number) => {
    expect(h).toBeLessThanOrEqual(1);
    return terms;
  };
  const ts = xs.slice();
  // Sign at 477 is the first in the newest block [477,500]. Its next quote fails.
  ts[478] = 90000n;
  const model = receiptModel(q, xs, ts, terms);
  expect(model(book, 476, 1)).toEqual({ days: 20, stale: 0, excess: 0 });
  expect(model(book, 142, 1)).toEqual({ days: 20, stale: 1, excess: 0 });
  ts[478] = 300000n;
  expect(receiptModel(q, xs, ts, terms)(book, 142, 1)).toEqual({ days: 20, stale: 0, excess: 1 });
  expect(() => model(book, 500, 1)).toThrow();
});

it('never reads the projected inclusion book or borrows outcomes from another direction', () => {
  const move = (h: number) => {
    expect(h).toBeLessThanOrEqual(2);
    return h === 2 ? { ...terms, t: 110000n } : terms;
  };
  const model = receiptModel(q, xs, xs, terms);
  expect(model(move, 42, 2)).toEqual({ days: 0, stale: 0, excess: 0 });
  expect(model(() => terms, 42, 0)).toEqual({ days: 20, stale: 0, excess: 0 });
});
