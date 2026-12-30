// @vitest-environment node
/** Synthetic tests of the executable-entry clock. */
import { it, expect } from 'vitest';
import {
  executableBid,
  nextForecast,
  nextTiming,
  saleBounds,
  supportedLot,
} from '../../../../scripts/bots/smart-next-model';
import { stressedSale } from '../../../../scripts/bots/smart-resilience-rule';
import { trailingBid } from '../../../../scripts/bots/smart-patience-rule';
import { HOUR } from '../../../../scripts/bots/smart-window-model';

const terms = {
  x: 100000n,
  t: 100000n,
  opening: true,
  maximum: 3000n,
  ceiling: 1500n,
  lotCap: 2000n,
  available: 2000n,
  limitBps: 400n,
  gain: 0n,
  remainingMs: 336 * HOUR,
  costs: { buyFee: 100n, sellFee: 100n, buyRate: 0n, sellRate: 6n * 10n ** 17n, slip: 5n * 10n ** 17n },
};
const input = 1000n,
  minimum = trailingBid(input, terms.x, terms.t, terms.costs);
const q = { input, minimum, floor: minimum - 1n, elapsedMs: HOUR, estimateMs: HOUR, watching: true };
const bound = saleBounds(input, terms);
const high = { x: 200001n, t: 100001n },
  good = bound(high),
  bad = bound(terms);
const supported = Array(502).fill(good);

it('inverts both truncations exactly and checks the half-depth impact limit', () => {
  for (const x of [150007n, 200001n, 222223n]) {
    const { lower, upper, credit } = bound({ x, t: high.t });
    expect(credit(lower - 1n)).toBeLessThanOrEqual(1200n);
    expect(credit(lower)).toBeGreaterThan(1200n);
    for (const h of [lower, upper]) expect(credit(h)).toBe(stressedSale(h, x, high.t, terms.costs, 500n));
    expect(stressedSale(upper + 1n, x, high.t, terms.costs, 500n)).toBe(0n);
  }
  expect(bound({ x: 100n, t: high.t }).lower).toBeGreaterThan(terms.lotCap);
  expect(() => bound({ x: 1n, t: 2n })).toThrow();
});
it('requires two settled profitable sale signatures one day apart including a recent one', () => {
  const evidence = (a: number, b: number, hours = 336) =>
    supportedLot(minimum, 0, hours * HOUR, (h) => {
      expect(h).toBeLessThan(0);
      return [a, a + 1, b, b + 1].includes(h) ? good : bad;
    });
  expect(evidence(-26, -2)).toBe(true);
  expect(evidence(-25, -2)).toBe(false);
  expect(evidence(-26, -1)).toBe(false);
  expect(evidence(-502, -168)).toBe(true);
  expect(evidence(-502, -169)).toBe(false);
  expect(evidence(-502, -26, 25)).toBe(false);
  expect(supportedLot(minimum, 0, 336 * HOUR, (h) => (h % 2 ? bad : good))).toBe(false);
  expect(supportedLot(good.upper + 1n, 0, 336 * HOUR, () => good)).toBe(false);
});
it('stops before inclusion, resets a broken watch and never signs in the final day', () => {
  expect(
    executableBid(
      q,
      terms,
      (h) => {
        expect(h).toBeLessThanOrEqual(1);
        return terms;
      },
      supported
    )
  ).toBe(1);
  expect(executableBid({ ...q, watching: false }, terms, () => terms, supported)).toBe(2);
  expect(executableBid(q, terms, (h) => (h === 1 ? high : terms), supported)).toBe(3);
  expect(executableBid(q, { ...terms, remainingMs: 25 * HOUR }, () => terms, supported)).toBeNull();
  expect(executableBid(q, { ...terms, remainingMs: 25 * HOUR + 1 }, () => terms, supported)).toBe(1);
  expect(executableBid(q, terms, () => terms, Array(502).fill(bad))).toBeNull();
});
it('updates support with the projected prefix, only after both historical receipts', () => {
  expect(executableBid(q, terms, (h) => (h <= 26 ? high : terms), Array(502).fill(bad))).toBe(28);
});
it('keeps unsigned expiry, paid failure, and the fill clock separate without probability rounding', () => {
  const result = nextTiming(
    [
      { weight: 2n, sign: 1, lag: 1, stale: false },
      { weight: 1n, sign: 3, lag: 1, stale: true },
      { weight: 1n, sign: null, lag: 0, stale: false },
    ],
    48 * HOUR
  );
  expect(result.summary).toMatchObject({
    fillBps: 5000,
    staleBps: 2500,
    unsignedBps: 2500,
    fillMs: 2 * HOUR,
    signMs: (5 * HOUR) / 3,
    fillOrExpiryMs: 25 * HOUR,
  });
  expect(result.summary.byHour.slice(0, 2)).toEqual([
    { hours: 1, signBps: 5000, fillBps: 0 },
    { hours: 2, signBps: 5000, fillBps: 5000 },
  ]);
  expect(() => nextTiming([{ weight: 1n, sign: null, lag: 0, stale: true }], 48 * HOUR)).toThrow();
  expect(() => nextTiming([{ weight: 1n, sign: 24, lag: 1, stale: false }], 48 * HOUR)).toThrow();
  expect(() => nextTiming([], 48 * HOUR)).toThrow();
});
it('keeps a flat, unprofitable market unsigned to expiry, including fractional hours', () => {
  const flat = Array<bigint>(503).fill(terms.x);
  for (const remainingMs of [25 * HOUR + 1, 336 * HOUR]) {
    const result = nextForecast({ ...q, estimateMs: HOUR / 2 }, flat, flat, { ...terms, remainingMs });
    expect(result.later).toMatchObject({ unsignedBps: 10000, fillMs: null, signMs: null, fillOrExpiryMs: remainingMs });
    expect(result.now.fillMs).toBe(HOUR / 2);
    expect(result.full.later.cash).toBe('0');
    expect(result.half.enter).toBe(false);
  }
});
