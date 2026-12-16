import { describe, expect, it } from 'vitest';

import {
  anomalyPaths,
  distinctMetrics,
  largestDeviations,
  metricText,
  modifiedScore,
  volatilityPaths,
} from '@/components/shared/Chart/metricPaths';
import type { FencePoint } from '@/components/shared/Chart/outlierFences';
import { FPNumber } from '@/lib/substrate/math';

const token = { token: 'XOR' };
const fiat = { currency: '¥', rate: 150 };

describe('metric readouts', () => {
  it('distinguishes missing changes, signed zero, percentage points and converted amounts', () => {
    expect(metricText(null)).toBe('—');
    expect(metricText(undefined, fiat)).toBe('—');
    expect(metricText(new FPNumber('-0'))).toBe('0%');
    const change = new FPNumber('-0.125');
    expect(metricText(change)).toBe('−0.13%');
    expect(metricText(change, fiat)).toBe('−¥18.75');
    expect(metricText(change, token, true)).toBe('−0.125 XOR');
  });

  it('distinguishes close bounds and preserves their ordering through negative amounts', () => {
    expect(distinctMetrics([new FPNumber('-0.1001'), new FPNumber('-0.10012')], fiat)).toEqual([
      '−¥15.015',
      '−¥15.018',
    ]);
    expect(anomalyPaths([], 23, [], [], token).ticks).toEqual([]);
  });

  it('keeps the sign and fractional codec precision of very small limits', () => {
    const tiny = FPNumber.fromNatural('-0.000000000000000000125', 21);
    expect(metricText(tiny, token)).toBe('−1.25e-19 XOR');
    expect(metricText(tiny, token, true)).toBe('−0.000000000000000000125 XOR');
  });
});

describe('volatility paths', () => {
  it('scales signed bars around zero independently of the volatility line and leaves empty slots blank', () => {
    const paths = volatilityPaths([0, 1, 2, 4, 5], 10, [
      { change: null, sigma: null },
      { change: new FPNumber(8), sigma: FPNumber.ONE },
      { change: new FPNumber(-4), sigma: new FPNumber(4) },
      { change: new FPNumber('-0'), sigma: FPNumber.ZERO },
      { change: null, sigma: null },
    ]);
    expect(paths.changes).toEqual([null, 2, 74, 50, null]);
    expect(paths.positive).toBe('M142.000 50h16.000v-48.0000h-16.000Z');
    expect(paths.negative).toBe('M242.000 50h16.000v24.0000h-16.000Z');
    expect(paths.zeros).toBe('M442.000 50h16.000');
    expect(paths.tops).toEqual([null, 75, 0, 100, null]);
    expect(paths.ticks).toEqual([
      { top: 100, text: '0%' },
      { top: 0, text: '4%' },
    ]);
    expect(paths.line).toBe('M150.00 75.000L250.00 0.000M450.00 100.000');
  });

  it('keeps changes visible while deviation is unavailable and narrows bars for dense histories', () => {
    const paths = volatilityPaths([0], 100, [{ change: new FPNumber(-2), sigma: null }]);
    expect(paths.negative).toBe('M1.900 50h6.200v48.0000h-6.200Z');
    expect(paths.changes).toEqual([98]);
    expect(paths.ticks).toEqual([]);
    expect(paths.line).toBe('');
  });

  it('centers a constant zero without dividing by a zero range', () => {
    const paths = volatilityPaths([0], 1, [{ change: FPNumber.ZERO, sigma: FPNumber.ZERO }], fiat);
    expect(paths.ticks).toEqual([{ top: 50, text: '¥0' }]);
    expect(paths.tops).toEqual([50]);
    expect(paths.changes).toEqual([50]);
    expect(paths.zeros).toBe('M492.000 50h16.000');
  });
});

describe('outlier paths', () => {
  const fence: FencePoint = {
    lower: new FPNumber(1),
    q1: new FPNumber(4),
    median: new FPNumber(5),
    q3: new FPNumber(6),
    upper: new FPNumber(9),
    side: null,
  };

  it('ranks absolute excess in native units, breaking exact ties by time and omitting unflagged readings', () => {
    const samples = ['13', '5', '0', '11', '15', '13'].map((x, i) => ({
      timestamp: i * 3600000,
      value: new FPNumber(x),
    }));
    const upper: FencePoint = { ...fence, side: 'high' };
    const lower: FencePoint = { ...fence, lower: new FPNumber(5), side: 'low' };
    const series = { samples, first: 0, slots: 6, step: 3600000, unit: fiat };
    const peaks = largestDeviations(series, [upper, null, lower, upper, upper, upper]);
    expect(peaks.map((p) => p.index)).toEqual([4, 2, 0]);
    expect(peaks.map((p) => p.amount.toString())).toEqual(['6', '5', '4']);
    expect(peaks[0].width).toBe(100);
    expect(peaks[1].width).toBeCloseTo((100 * 5) / 6);
    expect(largestDeviations(series, [fence, null])).toEqual([]);
  });

  it('respects the cutoff when a modified score rounds to 3.5 in either direction', () => {
    const high: FencePoint = { ...fence, side: 'high', score: new FPNumber('3.5001') };
    expect(modifiedScore(high)).toBe('>3.5');
    expect(modifiedScore(high, true)).toBe('3.5001');
    expect(modifiedScore({ ...high, side: 'low', score: new FPNumber('-3.5001') })).toBe('<−3.5');
    expect(modifiedScore({ ...high, side: null, score: new FPNumber('3.5') })).toBe('3.5');
    expect(modifiedScore({ ...high, side: null, score: FPNumber.ZERO })).toBe('0');
    expect(modifiedScore(fence)).toBe('—');
    expect(modifiedScore(null)).toBe('—');
  });

  it('keeps both ribbons disconnected across missing slots and invalid windows, with stems to the crossed limits', () => {
    const paths = anomalyPaths(
      [0, 1, 2, 3, 4, 7, 8],
      10,
      [5, 10, 0, 5, 5, 5, 5].map((v) => new FPNumber(v)),
      [null, { ...fence, side: 'high' }, { ...fence, side: 'low' }, null, fence, fence, fence],
      token
    );
    expect(paths.above).toBe('M150.00 0.000h0.01');
    expect(paths.below).toBe('M250.00 100.000h0.01');
    expect(paths.stems).toBe('M150.00 0.000V10.000M250.00 100.000V90.000');
    expect(paths.median).toBe('M150.00 50.000L250.00 50.000M450.00 50.000M750.00 50.000L850.00 50.000');
    expect(paths.outer.match(/Z/g)).toHaveLength(6);
    expect(paths.inner.match(/Z/g)).toHaveLength(6);
    expect(paths.outer).toContain('M150.00 90.000L250.00 90.000L250.00 100.000L150.00 100.000Z');
    expect(paths.outer).toContain('M150.00 10.000L250.00 10.000');
    expect(paths.inner).toContain('M150.00 60.000L250.00 60.000');
    expect(paths.inner).toContain('M150.00 40.000L250.00 40.000');
    expect(paths.ends).toContain('M450.00 90.000h0.01M750.00');
  });

  it('expands the domain to both limits even when every observed level is the same', () => {
    const paths = anomalyPaths([0, 1], 2, [fence.median, fence.median], [null, fence], fiat);
    expect(paths.ticks).toEqual([
      { top: 100, text: '¥150' },
      { top: 0, text: '¥1.35K' },
    ]);
    expect(paths.tops).toEqual([50, 50]);
    expect(paths.edges).toBe('M750.00 100.000M750.00 0.000');
  });

  it('projects individual codec increments on a large baseline before converting to screen coordinates', () => {
    const base = new FPNumber('34968510');
    const levels = ['0', '1', '4'].map((n) => base.add(FPNumber.fromCodecValue(n)));
    const paths = anomalyPaths([0, 1, 2], 3, levels, [null, null, null], token);
    expect(paths.tops).toEqual([100, 75, 0]);
    expect(paths.ticks.map(({ text }) => text)).toEqual(['34,968,510 XOR', '34,968,510.000000000000000004 XOR']);
    expect(paths.outer).toBe('');
    expect(paths.inner).toBe('');
  });
});
