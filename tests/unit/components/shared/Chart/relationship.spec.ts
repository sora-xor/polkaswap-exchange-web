import BigNumber from 'bignumber.js';
import { describe, expect, it } from 'vitest';

import { analyzeRelationship } from '@/components/shared/Chart/relationship';
import { FPNumber } from '@/lib/substrate/math';

/** Create matched readings without passing balances through binary floating point. */
function pairs(xs: string[], ys: string[]) {
  return xs.map((x, i) => ({ x: FPNumber.fromNatural(x), y: FPNumber.fromNatural(ys[i]) }));
}

describe('analyzeRelationship', () => {
  it('keeps the paired order and original extrema for a positive line with a nonzero intercept', () => {
    const data = pairs(['2', '0', '4', '1'], ['10', '4', '16', '7']);
    const result = analyzeRelationship(data)!;
    expect(result.pearson.toString()).toBe('1');
    expect(result.spearman.toString()).toBe('1');
    expect(result.rSquared.toString()).toBe('1');
    expect(result.minX).toBe(data[1].x);
    expect(result.maxX).toBe(data[2].x);
    expect(result.minY).toBe(data[1].y);
    expect(result.maxY).toBe(data[2].y);
    expect(result.x).toEqual([0.5, 0, 1, 0.25]);
    expect(result.y).toEqual(result.x);
    expect(result.fit).toEqual([
      [0, 0],
      [1, 1],
    ]);
    expect(data.map(({ x }) => x.toString())).toEqual(['2', '0', '4', '1']);
  });

  it('assigns average ranks to ties on both axes, including real zeroes', () => {
    const data = pairs(['0', '0', '2', '3', '4'], ['0', '1', '1', '4', '4']);
    const result = analyzeRelationship(data)!;
    // Midranks are [1.5, 1.5, 3, 4, 5] and [1, 2.5, 2.5, 4.5, 4.5].
    expect(result.pearson.value.toFixed(20, BigNumber.ROUND_HALF_EVEN)).toBe('0.89642145700079522998');
    expect(result.spearman.value.toFixed(20, BigNumber.ROUND_HALF_EVEN)).toBe('0.89221781621919395990');
    expect(result.rSquared.value.toFixed(20, BigNumber.ROUND_HALF_EVEN)).toBe('0.80357142857142857143');
    const swapped = analyzeRelationship(data.map(({ x, y }) => ({ x: y, y: x })))!;
    expect(swapped.pearson.eq(result.pearson)).toBe(true);
    expect(swapped.spearman.eq(result.spearman)).toBe(true);
  });

  it('distinguishes a strictly monotone nonlinear series from an exact linear fit', () => {
    const result = analyzeRelationship(pairs(['0', '1', '2'], ['0', '1', '4']))!;
    expect(result.spearman.toString()).toBe('1');
    expect(result.rank.x).toEqual([0, 0.5, 1]);
    expect(result.rank.rSquared.toString()).toBe('1');
    expect(result.rank.y).toEqual([0, 0.5, 1]);
    expect(result.rank.fit).toEqual([
      [0, 0],
      [1, 1],
    ]);
    expect(result.pearson.value.toFixed(20, BigNumber.ROUND_HALF_EVEN)).toBe('0.96076892283052280090');
    expect(result.rSquared.value.toFixed(20, BigNumber.ROUND_HALF_EVEN)).toBe('0.92307692307692307692');
    expect(result.fit).toEqual([
      [1 / 12, 0],
      [1, 11 / 12],
    ]);
  });

  it('uses observed midrank limits for rank coordinates and clips the fit in rank space', () => {
    const data = pairs(['3', '4', '0', '2', '0'], ['4', '4', '1', '1', '0']);
    const { rank } = analyzeRelationship(data)!;
    expect(rank.rSquared.value.toFixed(20, BigNumber.ROUND_HALF_EVEN)).toBe('0.79605263157894736842');
    expect(rank.rankX).toEqual([4, 5, 1.5, 3, 1.5]);
    expect(rank.rankY).toEqual([4.5, 4.5, 2.5, 2.5, 1]);
    expect(rank.x).toEqual([5 / 7, 1, 0, 3 / 7, 0]);
    expect(rank.y).toEqual([1, 1, 3 / 7, 3 / 7, 0]);
    expect(rank.fit).toEqual([
      [0, 53 / 266],
      [71 / 77, 1],
    ]);
  });

  it('clips a rising or falling fitted line at the exact horizontal intersections', () => {
    const xs = ['0', '1', '2', '3'];
    const rising = analyzeRelationship(pairs(xs, ['0', '0', '1', '1']))!;
    const falling = analyzeRelationship(pairs(xs, ['1', '1', '0', '0']))!;
    expect(rising.fit).toEqual([
      [1 / 12, 0],
      [11 / 12, 1],
    ]);
    expect(falling.fit).toEqual([
      [1 / 12, 1],
      [11 / 12, 0],
    ]);
    expect(rising.rSquared.toString()).toBe('0.8');
    expect(falling.rSquared.toString()).toBe('0.8');
    expect(falling.pearson.value.eq(rising.pearson.value.negated())).toBe(true);
    expect(falling.spearman.value.eq(rising.spearman.value.negated())).toBe(true);
  });

  it('retains zero correlations and a horizontal fit through the mean', () => {
    const result = analyzeRelationship(pairs(['0', '1', '2'], ['1', '0', '1']))!;
    expect(result.pearson.isZero()).toBe(true);
    expect(result.spearman.isZero()).toBe(true);
    expect(result.rSquared.isZero()).toBe(true);
    expect(result.fit).toEqual([
      [0, 2 / 3],
      [1, 2 / 3],
    ]);
  });

  it('resolves single-unit changes at enormous baselines before converting to plot coordinates', () => {
    const config = BigNumber.config();
    const base = 10n ** 65n;
    const data = [3n, 1n, 0n, 2n].map((i) => ({
      x: FPNumber.fromCodecValue(base + i, 18),
      y: FPNumber.fromCodecValue(base - i, 18),
    }));
    const result = analyzeRelationship(data)!;
    expect(result.pearson.toString()).toBe('-1');
    expect(result.spearman.toString()).toBe('-1');
    expect(result.rSquared.toString()).toBe('1');
    expect(result.x).toEqual([1, 1 / 3, 0, 2 / 3]);
    expect(result.y).toEqual([0, 2 / 3, 1, 1 / 3]);
    expect(result.fit).toEqual([
      [0, 1],
      [1, 0],
    ]);
    expect(BigNumber.config()).toEqual(config);
  });

  it('uses distinct exact values for ranking even if two display coordinates coincide', () => {
    const data = pairs(['0', '1', '1.000000000000000001'], ['0', '2', '1']);
    const result = analyzeRelationship(data)!;
    expect(result.x).toEqual([0, 1, 1]);
    expect(result.spearman.toString()).toBe('0.5');
    expect(result.rank.rSquared.toString()).toBe('0.25');
    expect(result.rank.x).toEqual([0, 0.5, 1]);
    expect(result.rank.y).toEqual([0, 1, 0.5]);
  });

  it('rejects short, constant, negative and nonfinite samples without silently dropping pairs', () => {
    const valid = ['0', '1', '2', '3'];
    expect(analyzeRelationship([])).toBeNull();
    expect(analyzeRelationship(pairs(['1', '2'], ['2', '3']))).toBeNull();
    for (const invalid of [
      Array<string>(4).fill('0'),
      Array<string>(4).fill('7'),
      ...['-1', 'NaN', 'Infinity'].map((n) => ['1', '2', '3', n]),
    ]) {
      expect(analyzeRelationship(pairs(invalid, valid))).toBeNull();
      expect(analyzeRelationship(pairs(valid, invalid))).toBeNull();
    }
  });
});
