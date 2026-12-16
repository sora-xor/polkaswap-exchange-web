import BigNumber from 'bignumber.js';
import { describe, expect, it } from 'vitest';

import { fivePointAverage, summarizeSeries } from '@/components/shared/Chart/seriesStatistics';
import { FPNumber } from '@/lib/substrate/math';

/** Build chronological chart observations without a floating-point conversion. */
const series = (...values: (string | null)[]) =>
  values.map((value, timestamp) => ({ timestamp, value: value === null ? null : FPNumber.fromNatural(value) }));

describe('fivePointAverage', () => {
  it('starts at the fifth consecutive UTC bucket and rolls forward from a clipped first interval', () => {
    const hour = 3_600_000;
    const points = series('0', '2', '4', '6', '8', '10').map(({ value }, index) => ({
      timestamp: index === 0 ? hour - 1 : index * hour,
      value,
    }));
    expect(fivePointAverage(points, hour).map((x) => x?.toString() ?? null)).toEqual([
      null,
      null,
      null,
      null,
      '4',
      '6',
    ]);
  });

  it.each([
    { reason: 'missing value', fourth: null, times: [0, 1, 2, 3, 4, 5, 6, 7, 8] },
    { reason: 'repeated bucket', fourth: '4', times: [0, 1, 2, 3, 3.5, 4, 5, 6, 7] },
    { reason: 'skipped bucket', fourth: '4', times: [0, 1, 2, 3, 5, 6, 7, 8, 9] },
  ])('requires five fresh observations after a $reason', ({ fourth, times }) => {
    const points = series('1', '2', '3', fourth, '5', '6', '7', '8', '9').map(({ value }, index) => ({
      timestamp: times[index] * 1000,
      value,
    }));
    const averages = fivePointAverage(points, 1000);
    expect(averages.slice(0, 8)).toEqual(Array(8).fill(null));
    expect(averages[8]?.toString()).toBe('7');
  });

  it('retains fifths of a base unit at high balances', () => {
    const base = '1000000000000000000000000';
    const points = series(base + '.000000000000000001', base, base, base, base, base, base + '.000000000000000002');
    expect(fivePointAverage(points, 1).slice(4).map(String)).toEqual([
      base + '.0000000000000000002',
      base,
      base + '.0000000000000000004',
    ]);
  });

  it('drops the previous rolling sum when a new run starts after a gap', () => {
    const averages = fivePointAverage(series('8', '8', '8', '8', '8', '8', null, '1', '2', '3', '4', '5', '6'), 1);
    expect(averages.slice(4).map((x) => x?.toString() ?? null)).toEqual([
      '8',
      '8',
      null,
      null,
      null,
      null,
      null,
      '3',
      '4',
    ]);
  });

  it('returns only gaps for invalid intervals, incomplete windows and invalid observations', () => {
    expect(fivePointAverage([], 1)).toEqual([]);
    const points = series('1', '2', '3', '4', '5');
    for (const invalid of [0, -1, 0.5, NaN, Infinity]) {
      expect(fivePointAverage(points, invalid)).toEqual(Array(5).fill(null));
    }
    expect(fivePointAverage(points.slice(1), 1)).toEqual(Array(4).fill(null));
    expect(fivePointAverage(series('1', '2', '-3', '4', '5'), 1)).toEqual(Array(5).fill(null));
    points[0].timestamp = -1;
    expect(fivePointAverage(points, 1)).toEqual(Array(5).fill(null));
  });
});

describe('summarizeSeries', () => {
  it('computes population spread and interpolated quantiles without reordering replay indices', () => {
    const points = series('7', '4', '4', '2', '5', '9', '5', '4');
    const stats = summarizeSeries(points)!;
    expect(stats.count).toBe(8);
    expect(stats.min.toString()).toBe('2');
    expect(stats.max.toString()).toBe('9');
    expect(stats.mean.toString()).toBe('5');
    expect(stats.median.toString()).toBe('4.5');
    expect(stats.p90.toString()).toBe('7.6');
    expect(stats.deviation.toString()).toBe('2');
    expect(stats.variation?.toString()).toBe('40');
    expect(points.map((_, i) => stats.zScore(i)?.toString())).toEqual([
      '1',
      '-0.5',
      '-0.5',
      '-1.5',
      '0',
      '2',
      '0',
      '-0.5',
    ]);
    expect(points.map(({ timestamp }) => timestamp)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('keeps null gaps in index lookups while excluding them from all statistics', () => {
    const stats = summarizeSeries(series(null, '1', null, '3', null))!;
    expect(stats.count).toBe(2);
    expect(stats.mean.toString()).toBe('2');
    expect(stats.binByIndex.map((_, i) => stats.zScore(i)?.toString() ?? null)).toEqual([null, '-1', null, '1', null]);
    expect(stats.binByIndex).toEqual([null, 0, null, 7, null]);
    expect(stats.bins.flatMap((bin) => bin.indices)).toEqual([1, 3]);
  });

  it.each(['0', '12'])('uses a single bin and omits undefined ratios for a constant series of %s', (level) => {
    const stats = summarizeSeries(series(level, level, level))!;
    expect(stats.bins).toHaveLength(1);
    expect(stats.bins[0].indices).toEqual([0, 1, 2]);
    expect(stats.min.eq(stats.max)).toBe(true);
    expect(stats.median.toString()).toBe(level);
    expect(stats.deviation.isZero()).toBe(true);
    expect(stats.variation?.toString() ?? null).toBe(level === '0' ? null : '0');
    expect(stats.zScore(0)).toBeNull();
    expect(stats.zScore(2)).toBeNull();
  });

  it('memoizes each inspected z-score against its own input snapshot', () => {
    const points = series('1', '3');
    const stats = summarizeSeries(points)!;
    points[0].value = FPNumber.fromNatural('5');
    const first = stats.zScore(0);
    expect(first?.toString()).toBe('-1');
    expect(stats.zScore(0)).toBe(first);
    expect(summarizeSeries(points)?.zScore(0)?.toString()).toBe('1');
    for (const invalid of [-1, 0.5, 2, Infinity, NaN]) expect(stats.zScore(invalid)).toBeNull();
  });

  it('assigns ties to the bin starting on their exact value and includes the maximum in the last bin', () => {
    const stats = summarizeSeries(series('9', '2', '2', '1', '8', '3'))!;
    expect(stats.bins).toHaveLength(8);
    expect(stats.binByIndex).toEqual([7, 1, 1, 0, 7, 2]);
    expect(stats.bins[1].lower.toString()).toBe('2');
    expect(stats.bins[1].upper.toString()).toBe('3');
    expect(stats.bins[1].indices).toEqual([1, 2]);
    expect(stats.bins[7].indices).toEqual([0, 4]);
  });

  it('separates adjacent codec amounts straddling a recurring decimal boundary', () => {
    const stats = summarizeSeries(
      series(...Array<string>(14).fill('0'), '0.111111111111111111', '0.111111111111111112', '1')
    )!;
    expect(stats.bins).toHaveLength(9);
    expect(stats.binByIndex.slice(-3)).toEqual([0, 1, 8]);
  });

  it('retains fractions of the smallest base unit, even when the other reading has zero precision', () => {
    const config = BigNumber.config();
    const stats = summarizeSeries([
      { timestamp: 1, value: FPNumber.fromNatural('0', 0) },
      { timestamp: 2, value: FPNumber.fromCodecValue('1', 18) },
    ])!;
    expect(stats.mean.toString()).toBe('0.0000000000000000005');
    expect(stats.median.eq(stats.mean)).toBe(true);
    expect(stats.p90.toString()).toBe('0.0000000000000000009');
    expect(stats.deviation.eq(stats.mean)).toBe(true);
    expect(stats.variation?.toString()).toBe('100');
    expect(stats.zScore(0)?.toString()).toBe('-1');
    expect(stats.zScore(1)?.toString()).toBe('1');
    expect(BigNumber.config()).toEqual(config);
  });

  it('resolves tiny changes on a large baseline before taking the square root', () => {
    const base = '1000000000000000000000000';
    const stats = summarizeSeries(series(base, base + '.000000000000000001'))!;
    expect(stats.mean.toString()).toBe(base + '.0000000000000000005');
    expect(stats.deviation.toString()).toBe('0.0000000000000000005');
    expect(stats.variation?.isGtZero()).toBe(true);
    expect(stats.binByIndex).toEqual([0, 7]);
    expect(stats.zScore(0)?.toString()).toBe('-1');
    expect(stats.zScore(1)?.toString()).toBe('1');
  });

  it('keeps every exact edge in its upper bin across a 20-unit range on a large baseline', () => {
    const base = 10n ** 56n;
    const points = Array.from({ length: 105 }, (_, timestamp) => ({
      timestamp,
      value: FPNumber.fromCodecValue(base + BigInt(timestamp % 21), 18),
    }));
    const stats = summarizeSeries(points)!;
    expect(stats.bins).toHaveLength(20);
    expect(stats.binByIndex).toEqual(points.map((_, i) => Math.min(i % 21, 19)));
    expect(stats.bins[19].indices).toEqual([19, 20, 40, 41, 61, 62, 82, 83, 103, 104]);
  });

  it('bounds annual histograms without losing any observations', () => {
    const data = Array.from({ length: 366 }, (_, i) => String(i));
    const stats = summarizeSeries(series(...data))!;
    expect(stats.bins).toHaveLength(20);
    expect(stats.bins.flatMap(({ indices }) => indices)).toEqual(data.map((_, i) => i));
    expect(stats.deviation.dp(9, BigNumber.ROUND_HALF_EVEN).toString()).toBe('105.654704896');
  });

  it('rejects insufficient or invalid amounts without dropping invalid values as if they were gaps', () => {
    expect(summarizeSeries([])).toBeNull();
    expect(summarizeSeries(series(null, null))).toBeNull();
    expect(summarizeSeries(series(null, '0', null))).toBeNull();
    for (const value of ['-1', 'Infinity', 'NaN']) {
      expect(summarizeSeries(series('1', value, '3'))).toBeNull();
    }
  });

  it('rejects invalid or out-of-order timestamps, including on missing readings', () => {
    for (const invalid of [-1, 0, 0.5, 2, 3, NaN, Infinity]) {
      const points = series('1', null, '3');
      points[1].timestamp = invalid;
      expect(summarizeSeries(points)).toBeNull();
    }
    const points = series('1', '2');
    points[1].timestamp = Number.MAX_SAFE_INTEGER;
    expect(summarizeSeries(points)).toBeNull();
  });
});
