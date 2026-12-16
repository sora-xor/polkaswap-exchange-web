import BigNumber from 'bignumber.js';
import { describe, expect, it } from 'vitest';

import type { MatchedSeries } from '@/components/shared/Chart/relationshipSources';
import { analyzeTimeTrend } from '@/components/shared/Chart/timeTrend';
import { FPNumber } from '@/lib/substrate/math';

const hour = 3_600_000;

/** Supply decimal readings at real UTC offsets, leaving both window edges unobserved. */
function series(rows: [number, string, string][], step = hour): MatchedSeries {
  const first = Date.UTC(2026, 0, 1);
  return {
    first,
    step,
    slots: 12,
    xUnit: { currency: '¥', rate: 150 },
    yUnit: { token: 'XOR' },
    pairs: rows.map(([slot, x, y]) => ({
      timestamp: first + slot * step,
      x: FPNumber.fromNatural(x),
      y: FPNumber.fromNatural(y),
    })),
  };
}

describe('analyzeTimeTrend', () => {
  it.each([hour, 24 * hour])('retains gaps and fits both native axes per %d ms interval', (step) => {
    const matched = series(
      [
        [2, '1', '20'],
        [4, '5', '16'],
        [7, '11', '10'],
      ],
      step
    );
    const x = analyzeTimeTrend(matched, 'x')!;
    const y = analyzeTimeTrend(matched, 'y')!;
    expect(x.min).toBe(matched.pairs[0].x);
    expect(x.max).toBe(matched.pairs[2].x);
    expect(x.slope.toString()).toBe('2');
    expect(y.slope.toString()).toBe('-2');
    expect(x.observed).toEqual([0, 0.4, 1]);
    expect(y.observed).toEqual([1, 0.6, 0]);
    expect(x.fit).toEqual([0, 1]);
    expect(y.fit).toEqual([1, 0]);
    expect(x.rSquared?.toString()).toBe('1');
    expect(y.rmse.isZero()).toBe(true);
    expect(y.spread).toBe(0);
    expect(x.fitted(1)?.toString()).toBe('5');
    expect(y.fitted(1)?.toString()).toBe('16');
  });

  it('keeps unclipped endpoints and uses the population residual denominator', () => {
    const matched = series([
      [2, '0', '0'],
      [3, '0', '10'],
      [4, '0', '10'],
      [5, '10', '10'],
    ]);
    const x = analyzeTimeTrend(matched, 'x')!;
    const y = analyzeTimeTrend(matched, 'y')!;
    expect(x.slope.toString()).toBe('3');
    expect(x.rSquared?.toString()).toBe('0.6');
    expect(x.fit).toEqual([-0.2, 0.7]);
    expect(y.fit).toEqual([0.3, 1.2]);
    expect(matched.pairs.map((_, i) => x.fitted(i)?.toString())).toEqual(['-2', '1', '4', '7']);
    expect(matched.pairs.map((_, i) => y.fitted(i)?.toString())).toEqual(['3', '6', '9', '12']);
    // Residuals of 2, -1, -4, 3 yield SSE 30 over four observations.
    expect(x.rmse.toFixed(12)).toBe('2.738612787525');
    expect(x.spread).toBeCloseTo(Math.sqrt(7.5) / 10, 14);
    expect(x.fitted(2)).toBe(x.fitted(2));
    for (const index of [-1, 1.5, 4, NaN, Infinity]) expect(x.fitted(index)).toBeNull();
  });

  it('uses elapsed time for imperfect fits with nonconsecutive observations', () => {
    const matched = series([
      [1, '4', '1'],
      [2, '0', '1'],
      [6, '6', '1'],
    ]);
    const trend = analyzeTimeTrend(matched, 'x')!;
    expect(trend.slope.toFixed(10)).toBe('0.7142857142'); // 5/7
    expect(trend.rSquared?.toFixed(10)).toBe('0.3826530612'); // 75/196
    expect(trend.fitted(1)?.toFixed(10)).toBe('2.6190476190'); // 55/21
    expect(trend.spread).toBeCloseTo(Math.sqrt(242 / 63) / 6, 14);
  });

  it.each(['0', '19.875'])('centers a constant %s with no defined R²', (amount) => {
    const matched = series([
      [1, '0', amount],
      [3, '2', amount],
      [9, '9', amount],
    ]);
    const result = analyzeTimeTrend(matched, 'y')!;
    expect(result.rSquared).toBeNull();
    expect(result.slope.isZero()).toBe(true);
    expect(result.rmse.isZero()).toBe(true);
    expect(result.spread).toBe(0);
    expect(result.observed).toEqual([0.5, 0.5, 0.5]);
    expect(result.fit).toEqual([0.5, 0.5]);
    expect(result.fitted(1)?.toString()).toBe(amount);
    expect(result.fitted(3)).toBeNull();
  });

  it('retains one-unit changes at a huge baseline and separates zero slope from zero variance', () => {
    const base = '1000000000000000000000000';
    const next = base + '.000000000000000001';
    const peak = base + '.000000000000000003';
    const matched = series([
      [1, base, base],
      [2, next, peak],
      [3, base + '.000000000000000002', base],
    ]);
    const config = BigNumber.config();
    const x = analyzeTimeTrend(matched, 'x')!;
    const y = analyzeTimeTrend(matched, 'y')!;
    expect(x.slope.toString()).toBe('0.000000000000000001');
    expect(x.fitted(1)?.toString()).toBe(next);
    expect(x.observed).toEqual([0, 0.5, 1]);
    expect(y.slope.isZero()).toBe(true);
    expect(y.rSquared?.isZero()).toBe(true);
    expect(y.fitted(0)?.toString()).toBe(next);
    expect(y.rmse.toFixed(30)).toBe('0.000000000000000001414213562373');
    expect(y.spread).toBeCloseTo(Math.sqrt(2) / 3, 14);
    expect(BigNumber.config()).toEqual(config);
  });

  it('retains a tiny residual on a nearly perfect trend across many orders of magnitude', () => {
    const base = '1' + '0'.repeat(38);
    const matched = series([
      [1, '0', '0'],
      [2, base + '.000000000000000003', '0'],
      [3, '2' + '0'.repeat(38), '0'],
    ]);
    const trend = analyzeTimeTrend(matched, 'x')!;
    expect(trend.slope.toString()).toBe(base);
    expect(trend.fitted(1)?.toString()).toBe(base + '.000000000000000001');
    expect(trend.rmse.toFixed(30)).toBe('0.000000000000000001414213562373');
    expect(trend.rSquared?.value.lt(1)).toBe(true);
    expect(trend.spread).toBeGreaterThan(0);
  });

  it('rejects insufficient pairs, invalid values and invalid or repeated UTC slots', () => {
    const matched = series([
      [1, '0', '4'],
      [2, '2', '6'],
      [3, '4', '8'],
    ]);
    for (const n of [0, 1, 2])
      expect(analyzeTimeTrend({ ...matched, pairs: matched.pairs.slice(0, n) }, 'y')).toBeNull();
    for (const step of [0, -hour, NaN]) expect(analyzeTimeTrend({ ...matched, step }, 'x')).toBeNull();
    expect(analyzeTimeTrend({ ...matched, slots: 3 }, 'x')).toBeNull();
    const original = matched.pairs[1].timestamp;
    for (const timestamp of [original - hour, original + 1, original + 2 * hour, Infinity]) {
      matched.pairs[1].timestamp = timestamp;
      expect(analyzeTimeTrend(matched, 'x')).toBeNull();
    }
    matched.pairs[1].timestamp = original;
    for (const amount of ['Infinity', 'NaN', '-1']) {
      matched.pairs[1].x = new FPNumber(amount);
      expect(analyzeTimeTrend(matched, 'x')).toBeNull();
    }
  });
});
