// @vitest-environment node
/** Synthetic protected orders with exact known inclusion paths. */
import { expect, it } from 'vitest';
import { surgeAccess } from '../../../../scripts/bots/smart-surge-model';
import { HOUR } from '../../../../scripts/bots/smart-window-model';

const terms = {
  x: 100000n,
  t: 100000n,
  ceiling: 1000n,
  maximum: 1000n,
  opening: true,
  lotCap: 1300n,
  limitBps: 500n,
  gain: 0n,
  available: 2000n,
  remainingMs: 336 * HOUR,
  costs: { buyFee: 100n, sellFee: 100n, buyRate: 0n, sellRate: 0n, slip: 5n * 10n ** 17n },
};
const flat = Array<bigint>(503).fill(terms.x);
const run = (xs: bigint[], lag = HOUR, ms = HOUR, cap = terms.lotCap) =>
  surgeAccess(1000n, 985n, { ...terms, lotCap: cap }, xs, flat, ms, lag);
it('uses only completed, separated moves as large and in the same direction as the current move', () => {
  const xs = flat
    .with(501, 104000n)
    .with(26, 110000n)
    .with(34, 110000n)
    .with(80, 102000n)
    .with(44, 102000n)
    .with(477, 120000n);
  const { stats } = run(xs);
  expect(stats).toMatchObject({
    examples: 1,
    rapid: true,
    flat: 1,
    flatMiss: 1,
    noUpdate: 0,
    fillBps: 5000,
    stressBps: 0,
  });
  expect(run(xs.with(477, 100000n).with(476, 120000n)).stats.examples).toBe(2);
  expect(run(flat.with(501, 104000n)).stats).toMatchObject({
    examples: 0,
    fillBps: null,
    stressBps: null,
    optimisticBps: null,
  });
});
it('recognizes cap failures and adverse receipts independently, with proportional lag exposure', () => {
  const xs = flat.with(501, 102000n).with(29, 105000n).with(31, 110000n).with(90, 105000n).with(92, 95000n);
  const result = run(xs, HOUR, HOUR, 995n);
  expect(result.stats).toMatchObject({ examples: 2, stale: 1, excess: 1, fillBps: 0, optimisticBps: 5000 });
  expect(run(xs, HOUR / 2, HOUR, 995n).stats).toMatchObject({ fillBps: 5000, stressBps: 5000, optimisticBps: 7500 });
  expect(run(xs).stats.excess).toEqual(0);
});
it('separates a day without an update from a tradable unchanged next quote', () => {
  const { stats } = run(flat);
  expect(stats.examples).toBe(19);
  expect(stats).toMatchObject({ rapid: false, flat: 19, noUpdate: 19, flatMiss: 0, stressBps: 0, fillBps: 9500 });
  expect(run(flat, HOUR / 4).stats.stressBps).toBe(7500);
});
it('scales the visible partial interval only and clips sudden price declines', () => {
  const partial = run(flat.with(502, 101000n), HOUR, HOUR / 4).stats;
  expect(partial.hourBps).toBeGreaterThan(3 * run(flat.with(501, 101000n)).stats.hourBps);
  expect(partial.previousBps).toBeLessThan(0);
  expect(run(flat.with(502, 80000n), HOUR, 1).stats.hourBps).toEqual(-20000);
  expect(run(flat.with(501, 90000n).with(101, 90000n)).stats).toMatchObject({ examples: 1, rapid: true });
});
it('rejects malformed histories, clocks, limits and mismatched signed minima', () => {
  expect(() => run(flat.slice(1))).toThrow();
  expect(() => run(flat.with(14, 0n))).toThrow();
  for (const lag of [0, 1.5, HOUR + 1, Infinity]) {
    expect(() => run(flat, lag)).toThrow();
    expect(() => run(flat, HOUR, lag)).toThrow();
  }
  expect(() => run(flat, HOUR, HOUR, 984n)).toThrow();
  expect(() => surgeAccess(1000n, 984n, terms, flat, flat, HOUR, HOUR)).toThrow();
});
