import { describe, expect, it } from 'vitest';

import { correlationScale, historyPaths, slotCenter, trendPaths } from '@/components/shared/Chart/historyPaths';
import { analyzeTimeTrend } from '@/components/shared/Chart/timeTrend';
import { FPNumber } from '@/lib/substrate/math';

describe('UTC history paths', () => {
  it('places the cursor at each slot center, leaving half a slot at either edge', () => {
    expect(slotCenter(0, 1)).toBe(50);
    expect([0, 1, 4, 7].map((slot) => slotCenter(slot, 8))).toEqual([6.25, 18.75, 56.25, 93.75]);
    expect(slotCenter(0, 365) + slotCenter(364, 365)).toBeCloseTo(100);
  });

  it('breaks the stroke and closes the fill on both null windows and absent UTC slots', () => {
    const paths = historyPaths([0, 1, 2, 3, 4, 7, 8], 10, [30, 20, null, 50, 60, 0, 35], 90);
    const first = 'M50.00 30.000L150.00 20.000';
    const middle = 'M350.00 50.000L450.00 60.000';
    const last = 'M750.00 0.000L850.00 35.000';
    expect(paths.line).toBe(first + middle + last);
    expect(paths.wash).toBe(
      first +
        'L150.00 90.000L50.00 90.000Z' +
        middle +
        'L450.00 90.000L350.00 90.000Z' +
        last +
        'L850.00 90.000L750.00 90.000Z'
    );
    expect(paths.marks.match(/h0\.01/g)).toHaveLength(6);
    expect(paths.marks).not.toContain('M250.00');
  });

  it('preserves isolated marks even when a dense chart omits the other point markers', () => {
    const paths = historyPaths([0, 1, 2, 3, 7, 8, 9, 13], 100, [10, 20, null, 50, 55, 65, 15, 66]);
    expect(paths.marks).toBe('M35.00 50.000h0.01M135.00 66.000h0.01');
    expect(paths.line.match(/M/g)).toHaveLength(4);
    expect(paths.wash.match(/Z/g)).toHaveLength(4);
    expect(historyPaths([0, 1], 48, [10, 20]).marks.match(/h0\.01/g)).toHaveLength(2);
    expect(historyPaths([0, 1], 49, [10, 20]).marks).toBe('');
  });

  it('leaves wholly unavailable histories blank', () => {
    const empty = { line: '', wash: '', marks: '' };
    expect(historyPaths([], 10, [])).toEqual(empty);
    expect(historyPaths([1, 2, 5], 10, [null, null, null])).toEqual(empty);
  });
});

describe('rolling correlation scale', () => {
  it('centers a constant zero and defaults to the signed range without any values', () => {
    expect(correlationScale([0, 0]).ticks).toEqual([0.25, 0, -0.25]);
    expect(correlationScale([]).ticks).toEqual([1, 0.5, 0, -0.5, -1]);
  });

  it('projects the signed range from +1 at the top to −1 at the bottom', () => {
    const { ticks, project } = correlationScale([-1, 1, 0]);
    expect(ticks).toEqual([1, 0.5, 0, -0.5, -1]);
    expect(ticks.map(project)).toEqual([0, 25, 50, 75, 100]);
  });

  it.each([-1, -0.5, 0, 0.42, 1])('gives constant coefficients of %s a finite, bounded scale', (value) => {
    const { ticks, project } = correlationScale([value, value, value]);
    expect(ticks[0]).toBeLessThanOrEqual(1);
    expect(ticks.at(-1)).toBeGreaterThanOrEqual(-1);
    expect(ticks[0] - ticks.at(-1)!).toBeCloseTo(0.5);
    expect(ticks.map(project)).toEqual([0, 50, 100]);
    expect(project(value)).toBeGreaterThanOrEqual(0);
    expect(project(value)).toBeLessThanOrEqual(100);
  });

  it('encloses a narrow signed interval between quarter ticks without hiding zero', () => {
    const { ticks, project } = correlationScale([-0.03, 0.21]);
    expect(ticks).toEqual([0.25, 0, -0.25]);
    expect(project(-0.03)).toBeCloseTo(56);
    expect(project(0.21)).toBeCloseTo(8);
  });
});

describe('time trend paths', () => {
  const slots = [1, 4, 5, 8];
  const step = 3_600_000;
  const matched = {
    first: 0,
    step,
    slots: 10,
    xUnit: { token: 'XOR' },
    yUnit: { currency: '$', rate: 1 },
    pairs: slots.map((slot, i) => ({
      timestamp: slot * step,
      x: i < 2 ? FPNumber.ZERO : FPNumber.ONE,
      y: FPNumber.ONE,
    })),
  };

  it('fits the full RMSE band but never extrapolates past the first and last observed slots', () => {
    const trend = analyzeTimeTrend(matched, 'x')!;
    const paths = trendPaths(slots, matched.slots, trend);
    // The line ranges from −0.06 to 1.06. RMSE 0.3 expands the plotted domain to [−0.36, 1.36].
    expect(paths.high).toBeCloseTo((100 * 0.36) / 1.72);
    expect(paths.low).toBeCloseTo((100 * 1.36) / 1.72);
    expect(paths.tops).toEqual([paths.low, paths.low, paths.high, paths.high]);
    expect(paths.fittedTops[0]).toBeCloseTo(82.558, 3);
    expect(paths.fittedTops[1]).toBeCloseTo((100 * (1.36 - 0.42)) / 1.72);
    expect(paths.fittedTops[3]).toBeCloseTo(17.442, 3);
    expect(paths.fit).toBe('M150.00 82.558L850.00 17.442');
    expect(paths.band).toBe('M150.00 65.116L850.00 0.000L850.00 34.884L150.00 100.000Z');
    expect(paths.line).toBe('M150.00 79.070M450.00 79.070L550.00 20.930M850.00 20.930');
    expect(paths.wash.match(/Z/g)).toHaveLength(3);
  });

  it('keeps the flat trend at the midpoint with a zero-width band', () => {
    const paths = trendPaths(slots, matched.slots, analyzeTimeTrend(matched, 'y')!);
    expect(paths.tops).toEqual([50, 50, 50, 50]);
    expect(paths.fit).toBe('M150.00 50.000L850.00 50.000');
    expect(paths.band).toBe('M150.00 50.000L850.00 50.000L850.00 50.000L150.00 50.000Z');
  });
});
