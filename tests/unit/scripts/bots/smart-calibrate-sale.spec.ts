// @vitest-environment node
/** Synthetic one-hour transitions and exact whole-lot sale limits. */
import { expect, it } from 'vitest';
import { calibrateSale, saleDays, saleOdds } from '../../../../scripts/bots/smart-calibrate-sale';
import { HOUR } from '../../../../scripts/bots/smart-window-model';

const quote = {
  x: 101000n,
  t: 100000n,
  held: 1000n,
  minimum: 995n,
  sellRate: 0n,
  basis: 875n,
  target: 980n,
  fee: 100n,
  available: 200n,
  lagMs: HOUR,
};
const xs = Array<bigint>(503).fill(quote.x);
const ts = Array<bigint>(503).fill(quote.t);
// The final close and every third historical close rise sharply, then lose the entire gain.
const reversal = xs.map((x, i) => (i % 3 === 1 ? x : 90000n));

it('admits the last completed receipt but excludes a transition settling on the current close', () => {
  const books = xs.with(500, 110000n).with(501, 105000n);
  expect(saleDays(quote, books, ts)).toEqual({ move: -2, indices: [], stale: 0 });
  const earlier = books.with(499, 115000n);
  expect(saleDays(quote, earlier, ts)).toEqual({ move: -2, indices: [500], stale: 1 });
  expect(() => saleDays(quote, [...xs, quote.x], [...ts, quote.t])).toThrow();
  expect(() => saleDays(quote, xs.slice(1), ts)).toThrow();
});

it('keeps the first matching move in each 24-hour block and reprices both reserves with integer floors', () => {
  const indices = [1, ...Array.from({ length: 20 }, (_, i) => 21 + i * 24)];
  expect(saleDays(quote, xs, ts)).toEqual({ move: 0, indices, stale: 0 });
  // A one-unit rise in DAI reserve lowers the credit from 995 to 994.
  expect(saleDays(quote, xs, ts.with(2, quote.t + 1n))).toEqual({ move: 0, indices, stale: 1 });
  expect(saleDays(quote, xs, ts.with(3, quote.t + 1n))).toEqual({ move: 0, indices, stale: 0 });
});

it('vetoes a wait on an optimistic tie or fewer than three days of support', () => {
  expect(saleOdds(22, 11, 3, 2, HOUR)).toEqual({ fillBps: 4000, optimisticBps: 5000, fragile: false });
  expect(saleOdds(22, 11, 3, 3, HOUR)).toEqual({ fillBps: 2000, optimisticBps: 2500, fragile: true });
  expect(saleOdds(22, 22, 2, 2, HOUR)).toEqual({ fillBps: 0, optimisticBps: 0, fragile: false });
  expect(saleOdds(22, 1, 0, 0, HOUR)).toEqual({ fillBps: 9545, optimisticBps: 9545, fragile: false });
  expect(saleOdds(22, 11, 3, 3, HOUR / 2)).toEqual({ fillBps: 6000, optimisticBps: 6250, fragile: false });
});

it('allows one wait per lot for the two sale modes and preserves the entry-only decision', () => {
  for (const mode of ['calibrate', 'calibrateSale', 'calibrateEntry'] as const) {
    expect(calibrateSale(mode, quote, reversal, ts, false)).toMatchObject({
      mode,
      previousWait: false,
      priorPaths: 22,
      priorStale: 22,
      days: { move: 2, stale: 21 },
      fillBps: 0,
      trimmedSaving: '100',
      fragile: true,
      signal: true,
      wait: mode !== 'calibrateEntry',
    });
    expect(calibrateSale(mode, quote, reversal, ts, true)).toMatchObject({
      previousWait: true,
      signal: true,
      wait: false,
    });
  }
});

it('requires a positive fee saving when the replacement order would also fail', () => {
  // The first fall still allows a fresh signature. Its receipt misses the new minimum too.
  const twice = xs.map((_, i) => [100000n, quote.x, 100300n][i % 3]);
  expect(calibrateSale('calibrate', quote, twice, ts, false)).toMatchObject({
    fragile: true,
    trimmedSaving: '0',
    signal: false,
    wait: false,
  });
});

it('uses neutral odds without usable prior paths and rejects bad quote, fee and probability inputs', () => {
  expect(calibrateSale('calibrate', quote, reversal.with(0, 1n), ts, false)).toMatchObject({
    priorPaths: 0,
    priorBps: 5000,
    fillBps: 5000,
    optimisticBps: 5000,
    fragile: false,
    wait: false,
  });
  for (const bad of [{ minimum: 994n }, { available: 199n }, { basis: 895n }, { target: 996n }, { lagMs: 0 }]) {
    expect(() => calibrateSale('calibrate', { ...quote, ...bad }, xs, ts, false)).toThrow();
  }
  expect(() => saleDays(quote, xs, ts.with(1, 0n))).toThrow();
  expect(() => saleDays({ ...quote, held: 5300n }, xs, ts)).toThrow();
  for (const [n, misses, days, stale, lag] of [
    [0, 0, 0, 0, HOUR],
    [22, 23, 1, 1, HOUR],
    [22, 2, 22, 1, HOUR],
    [22, 2, 1, 2, HOUR],
    [22, 2, 1, 1, HOUR + 1],
    [22, 2, 1, 1, 0.5],
  ])
    expect(() => saleOdds(n, misses, days, stale, lag)).toThrow();
});
