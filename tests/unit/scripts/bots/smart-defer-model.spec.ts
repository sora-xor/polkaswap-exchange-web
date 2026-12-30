// @vitest-environment node
/** Synthetic paired action values with no fixture or data source. */
import { expect, it } from 'vitest';
import { compareBids, deferForecast, nextBid, settleBid } from '../../../../scripts/bots/smart-defer-model';
import { HOUR } from '../../../../scripts/bots/smart-window-model';

const x = 100000n,
  t = 100000n;
const q = { input: 1000n, minimum: 985n, floor: 980n, elapsedMs: HOUR, estimateMs: HOUR };
const terms = {
  x,
  t,
  ceiling: 1000n,
  maximum: 1000n,
  opening: true,
  lotCap: 1300n,
  limitBps: 500n,
  gain: 0n,
  available: 2000n,
  remainingMs: 48 * HOUR,
  costs: { buyFee: 100n, sellFee: 100n, buyRate: 0n, sellRate: 0n, slip: 5n * 10n ** 17n },
};
const book = (h: number) => ({ x, t: h === 1 ? 90000n : t });
it('requires a fresh consecutive pair after a floor, impact or cap rejection', () => {
  expect(nextBid(q, terms, book)).toBe(3);
  expect(nextBid(q, terms, () => ({ x, t }))).toBe(1);
  for (const bad of [
    { x: 10000n, t: 10000n },
    { x, t: 200000n },
  ]) {
    expect(nextBid(q, terms, (h) => (h === 1 ? bad : { x, t }))).toBe(3);
  }
  expect(nextBid(q, terms, () => ({ x, t: 110000n }))).toBe(2);
  expect(nextBid(q, { ...terms, remainingMs: 27 * HOUR }, book)).toBeNull();
  expect(nextBid(q, { ...terms, remainingMs: 27 * HOUR + 1 }, book)).toBe(3);
  expect(() => nextBid({ ...q, floor: 986n }, terms, book)).toThrow();
});
it('leaves a missing bid free and pays only the buy fee on a stale or excessive purchase', () => {
  expect(
    settleBid(
      q,
      terms,
      () => {
        throw new Error('No signature');
      },
      null,
      1,
      1n
    )
  ).toEqual({ sign: null, cash: 0n, stale: false, retries: 0, open: false });
  for (const way of [book, () => ({ x, t: 160000n })])
    expect(settleBid(q, terms, way, 0, 1, 1n)).toEqual({ sign: 0, cash: -100n, stale: true, retries: 0, open: false });
  expect(() => settleBid(q, terms, book, 24, 1, 1n)).toThrow();
  expect(() => settleBid(q, { ...terms, available: 199n }, book, 0, 1, 1n)).toThrow();
});
it('charges each paid failure once, raises the threshold and cannot reuse the receipt hour', () => {
  const calls: number[] = [];
  const path = (h: number) => {
    calls.push(h);
    return {
      x: h < 2 ? x : h === 2 || h === 5 ? 160000n : h === 3 || h === 6 ? 150000n : h === 4 ? 130000n : 180000n,
      t,
    };
  };
  const out = settleBid(q, terms, path, 0, 1, 1n);
  const expected = (((985n * 180000n) / 100985n) * 199n) / 200n;
  expect(out).toEqual({ sign: 0, retries: 2, open: false, cash: expected - 1400n, stale: false });
  expect(calls).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(settleBid(q, { ...terms, available: 300n }, path, 0, 1, 1n)).toMatchObject({
    retries: 2,
    open: true,
    cash: -1300n,
  });
  const instant = settleBid(q, terms, path, 0, 0, 2n);
  expect(instant.cash).toBe((((985n * 80000n) / 50985n) * 199n) / 200n - 1200n);
});
it('reprices a postponed bid and uses the original grant deadline for sales', () => {
  const later = (h: number) => ({ x: h >= 47 ? 200000n : x, t: h === 3 ? 120000n : h === 4 ? 110000n : 200000n });
  expect(settleBid(q, terms, later, 3, 1, 1n)).toMatchObject({ cash: -100n, stale: true });
  const late = (h: number) => ({ x: h >= 47 ? 200000n : h <= 4 ? x : 50000n, t });
  expect(settleBid(q, terms, late, 3, 1, 1n)).toMatchObject({ cash: -1100n, open: true });
  expect(settleBid(q, { ...terms, remainingMs: 48 * HOUR + 1 }, late, 3, 1, 1n).cash).toBeGreaterThan(0n);
});
const hour = BigInt(HOUR);
const leg = (cash: bigint, sign = 0, retries = 0) => ({ cash, sign, stale: false, open: false, retries });
const sample = (a: bigint, b: bigint, miss = 0, weight = hour) => ({
  weight,
  pair: { now: leg(a, 0, miss), later: leg(b, 1) },
});
it('drops the best paired advantage separately from the best gain', () => {
  const single = compareBids([[sample(100n, 99n)], [sample(5n, 5n)]], 100n);
  expect(single).toMatchObject({ enter: false, wait: false, delta: '0', robustNow: '0', now: { trimmed: '2' } });
  const strong = compareBids([[sample(100n, 80n)], [sample(15n, 5n)]], 100n);
  expect(strong).toMatchObject({ enter: true, wait: false, delta: '15', robustNow: '5' });
  expect(compareBids([[sample(100n, 80n, 1)], [sample(15n, 5n)]], 100n).enter).toBe(false);
});
it('retains shared clock weights within each origin and identifies the fee cost without repricing', () => {
  const mix = [sample(80n, 30n, 0, hour / 4n), sample(0n, 50n, 1, (3n * hour) / 4n)];
  expect(compareBids([mix, mix], 100n)).toMatchObject({
    enter: false,
    wait: true,
    delta: '-25',
    beforeFailedSaleFees: '50',
    robustLater: '12',
    now: { cash: '20', failuresPer10000: 7500, failedSaleFees: '75' },
    later: { meanWaitMs: HOUR },
  });
  expect(compareBids([mix], 100n).wait).toBe(false);
  expect(() => compareBids([[mix[0]]], 100n)).toThrow();
  expect(() => compareBids([], 100n)).toThrow();
});
it('keeps a shared-book comparison neutral and ignores the final partial book as a historical outcome', () => {
  const flat = Array<bigint>(503).fill(x);
  const estimate = deferForecast(q, flat, flat, terms);
  expect(estimate.paths).toBeGreaterThan(1);
  expect(estimate.full).toMatchObject({ delta: '0', wait: false, enter: false, later: { meanWaitMs: HOUR } });
  const partial = { ...q, elapsedMs: HOUR / 2 };
  // On the last completed book Joint can change the ranking but the projected exits
  // cannot use it. A one-tick change leaves the floored signal identical.
  expect(deferForecast(partial, flat.with(502, 100001n), flat, terms)).toEqual(
    deferForecast(partial, flat, flat, terms)
  );
  expect(() => deferForecast({ ...q, estimateMs: 0 }, flat, flat, terms)).toThrow();
  expect(() => deferForecast({ ...q, minimum: 984n }, flat, flat, terms)).toThrow();
});
