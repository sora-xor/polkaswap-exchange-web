// @vitest-environment node
/** Descriptive move statistics against direct enumeration, and block tests against the lot arithmetic. */
import { expect, it } from 'vitest';
import type { Cell } from '../../../../scripts/bots/smart-breakeven-bound';
import {
  blockPays,
  blocks,
  blockViable,
  extremes,
  quantile,
  runLength,
  spots,
  variation,
} from '../../../../scripts/bots/smart-breakeven-frontier';
import { lotNet, movedBook, ONE } from '../../../../scripts/bots/smart-breakeven-model';
import { NETWORK } from '../../../../scripts/bots/smart-dual-margin-model';
import { openingBand } from '../../../../scripts/bots/smart-execution-research';

const launch = { x: 65n * ONE, t: 455n * ONE };
const at = (percent: number) => movedBook(launch, (ONE * BigInt(percent)) / 100n);
const CASH = openingBand().max;
const shipped = { haircut: 50, depth: 50 } as const;

it('measures the largest move inside a horizon in both directions', () => {
  const prices = [10, 12, 9, 6, 9, 15];
  expect(extremes(prices, 1).drop).toBeCloseTo(1 / 3, 12);
  expect(extremes(prices, 2)).toEqual({ drop: 0.5, rise: 1.5 });
  expect(extremes(prices, 5)).toEqual(extremes(prices, 99));
  expect(extremes([5, 5, 5], 2)).toEqual({ drop: 0, rise: 0 });
  expect(() => extremes(prices, 0)).toThrow();
});

it('splits a session into disjoint blocks and drops the remainder', () => {
  const rows = Array.from({ length: 11 }, (_, i) => i);
  expect(blocks(rows, 4)).toEqual([
    [0, 1, 2, 3],
    [4, 5, 6, 7],
  ]);
  expect(blocks(rows, 12)).toEqual([]);
  expect(() => blocks(rows, 1)).toThrow();
});

it('pays only when the actual books cover the charges in order', () => {
  // 25% covers a clean trip at this depth, not a further charge. Order in time matters.
  expect(lotNet(CASH, launch, at(75), shipped, 2)).toBeGreaterThan(0n);
  expect(lotNet(CASH, launch, at(75), shipped, 3)).toBeLessThan(0n);
  expect(blockPays([launch, at(90), at(75)], CASH, 2, shipped, NETWORK)).toBe(true);
  expect(blockPays([launch, at(90), at(75)], CASH, 3, shipped, NETWORK)).toBe(false);
  expect(blockPays([at(75), launch], CASH, 2, shipped, NETWORK)).toBe(false);
  // A lot above 5% of either side is refused even at a winning price.
  expect(blockPays([launch, at(40)], 4n * ONE, 2, shipped, NETWORK)).toBe(false);
  const cell: Cell = { ...shipped, delay: 0, fee: NETWORK, lot: 'band', ceiling: true };
  expect(blockViable([launch, at(75)], cell)).toBe(true);
  expect(blockViable([launch, at(85)], cell)).toBe(false);
  expect(blockViable([launch, at(85)], { ...cell, fee: NETWORK / 4n })).toBe(true);
  expect(blockViable([at(75), launch], cell)).toBe(false);
  expect(() => blockViable([launch, launch], { ...cell, delay: 1 })).toThrow();
});

it('describes prices, variation, quantiles and unchanged runs', () => {
  const prices = spots([launch, at(50)]);
  expect(prices[0]).toBe(7);
  expect(prices[1]).toBeCloseTo(3.5, 9);
  const path = [1, Math.E, 1, Math.E ** 2];
  const v = variation(path, 1);
  expect([v.up, v.down, v.net].map((n) => Number(n.toFixed(9)))).toEqual([3, 1, 2]);
  expect(variation(path, 3).net).toBeCloseTo(2, 12);
  expect([quantile([3, 1, 2], 0), quantile([3, 1, 2], 0.5), quantile([3, 1, 2], 1), quantile([1, 2], 0.25)]).toEqual([
    1, 2, 3, 1.25,
  ]);
  expect(() => quantile([], 0.5)).toThrow();
  const books = [launch, launch, at(80), launch, launch, launch];
  expect([0, 1, 2, 3, 5].map((i) => runLength(books, i))).toEqual([2, 2, 1, 3, 3]);
});
