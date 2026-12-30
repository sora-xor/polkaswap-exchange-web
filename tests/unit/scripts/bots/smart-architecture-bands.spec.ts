// @vitest-environment node
/** Closed forms checked against direct minimization, a random walk and small examples worked by hand. */
import { describe, expect, it } from 'vitest';
import {
  bandHalfWidth,
  bandPriceMultiple,
  cappedTripEdge,
  liquidityVersusHold,
  minimumTripRatio,
  requiredLiquidityYield,
} from '../../../../scripts/bots/smart-architecture-bands';

describe('no-trade band', () => {
  it('minimizes tracking loss plus the fixed charge per unit of time', () => {
    // Between trades the weight is a driftless walk with speed (w(1-w))^2 v. It averages h^2/6 away
    // from target and hits the edge once per h^2/speed. The variance v cancels from the optimum.
    for (const [cost, weight, gamma, v] of [
      [0.01, 0.5, 1, 0.002],
      [0.001, 0.3, 4, 0.01],
    ]) {
      const speed = (weight * (1 - weight)) ** 2 * v;
      const loss = (h: number) => (gamma * v * h * h) / 12 + (cost * speed) / (h * h);
      let best = 0.001;
      for (let h = 0.001; h < 0.6; h += 0.0001) if (loss(h) < loss(best)) best = h;
      expect(bandHalfWidth(cost, weight, gamma)).toBeCloseTo(best, 3);
    }
  });

  it('matches the exit time and mean square of a symmetric walk', () => {
    // Exact recursion on a lattice with 10 steps to the edge: E[time] = 100, E[sum x^2] = 100 * 100 / 6 + O(1).
    const n = 10;
    const solve = (reward: (x: number) => number) => {
      let u = Array(2 * n + 1).fill(0) as number[];
      for (let sweep = 0; sweep < 20_000; sweep++)
        u = u.map((_, i) => (i === 0 || i === 2 * n ? 0 : reward(i - n) + (u[i - 1] + u[i + 1]) / 2));
      return u[n];
    };
    const time = solve(() => 1);
    expect(time).toBeCloseTo(n * n, 6);
    expect(solve((x) => x * x) / time / (n * n)).toBeCloseTo(1 / 6, 2);
  });

  it('widens with the fourth root of cost and converts the edge to a price', () => {
    expect(bandHalfWidth(0.16) / bandHalfWidth(0.01)).toBeCloseTo(2, 12);
    expect(bandHalfWidth(0.01)).toBeCloseTo(0.2943, 4);
    // A half-invested wallet at weight 0.6 has seen its risky asset rise by half.
    const cost = 0.1 ** 4 / (12 * 0.0625);
    expect(bandPriceMultiple(cost)).toBeCloseTo(1.5, 12);
    expect(() => bandPriceMultiple(0.2)).toThrow(/never pays/);
    for (const bad of [0, -1, NaN, Infinity]) expect(() => bandHalfWidth(bad)).toThrow();
    expect(() => bandHalfWidth(0.01, 1)).toThrow();
  });
});

describe('single trips', () => {
  it('puts the best lot exactly at zero growth for the minimum ratio', () => {
    const cost = 0.01;
    const risk = 0.08;
    const edge = minimumTripRatio(cost) * risk;
    const growth = (x: number, m = edge) => x * m - (x * x * risk * risk) / 2 - 2 * cost;
    expect(growth(edge / risk ** 2)).toBeCloseTo(0, 12);
    for (const x of [0.1, 0.5, 1, 2, 4]) expect(growth(x)).toBeLessThanOrEqual(1e-12);
    const capped = cappedTripEdge(cost, 0.2, risk);
    expect(growth(0.2, capped)).toBeCloseTo(0, 12);
    expect(growth(0.2, capped * 1.01)).toBeGreaterThan(0);
    expect(() => cappedTripEdge(cost, 1.1, risk)).toThrow();
    expect(() => minimumTripRatio(0)).toThrow();
  });
});

describe('liquidity', () => {
  it('never beats holding before fees', () => {
    expect(liquidityVersusHold(1)).toBe(1);
    expect(liquidityVersusHold(4)).toBeCloseTo(0.8, 12);
    for (const r of [0.01, 0.5, 0.9, 1.1, 2, 100]) {
      expect(liquidityVersusHold(r)).toBeLessThan(1);
      expect(liquidityVersusHold(r)).toBeCloseTo(liquidityVersusHold(1 / r), 12);
      // Follow the reserves of a 1 by 1 pool to the new price.
      const x = 1 / Math.sqrt(r);
      const y = Math.sqrt(r);
      expect((x * r + y) / (r + 1)).toBeCloseTo(liquidityVersusHold(r), 12);
    }
    expect(() => liquidityVersusHold(0)).toThrow();
  });

  it('adds arbitrage loss and fixed charges', () => {
    expect(requiredLiquidityYield(0.0025, 1, 1e12)).toBeCloseTo(0.0003125, 10);
    expect(requiredLiquidityYield(0.035, 1.3, 10)).toBeCloseTo(0.134375, 12);
    expect(() => requiredLiquidityYield(0.01, 0, 10)).toThrow();
  });
});
