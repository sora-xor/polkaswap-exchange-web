import BigNumber from 'bignumber.js';
import { describe, expect, it } from 'vitest';

import { changeVolatility } from '@/components/shared/Chart/changeVolatility';
import type { ClosedSeries } from '@/components/shared/Chart/relationshipSources';
import { volatilityShifts } from '@/components/shared/Chart/volatilityShifts';
import { FPNumber } from '@/lib/substrate/math';

/** Omit missing observations but preserve their UTC slots. */
function series(levels: (string | null)[], step = 3_600_000): ClosedSeries {
  const first = Date.UTC(2025, 0, 1);
  return {
    first,
    step,
    slots: levels.length,
    unit: { currency: '€', rate: 2 },
    samples: levels.flatMap((level, i) =>
      level === null ? [] : [{ timestamp: first + step * i, value: FPNumber.fromNatural(level) }]
    ),
  };
}

/** Each three-change window has deviations proportional to its final atomic change. */
function scaledWindows(prior: bigint, recent: bigint): ClosedSeries {
  const data = series(Array<string>(7).fill('0'));
  [0n, 0n, 0n, prior, prior, prior, prior + recent].forEach((units, index) => {
    data.samples[index].value = FPNumber.fromCodecValue(units, 18);
  });
  return data;
}

describe('volatilityShifts', () => {
  it('exposes signed changes immediately, each rolling deviation after n changes, then both after 2n', () => {
    const data = series(['10', '12', '10', '10', '11', '13', '17']);
    const result = volatilityShifts(data, 3, 1.5);
    const { points } = result;
    expect(points.map((p) => p.change?.toString() ?? null)).toEqual([null, '2', '-2', '0', '1', '2', '4']);
    expect(points.map((p) => p.recent)).toEqual(changeVolatility(data, 3, false).map((p) => p.sigma));
    expect(points.slice(0, 6).every((p) => p.phase === null && p.prior === null && p.ratio === null)).toBe(true);
    expect(points[6].prior).toBe(points[3].recent);
    // Independent Decimal calculations on [2, -2, 0] and [1, 2, 4] give a ratio of √(7/12).
    expect(points[6].prior?.value.toFixed(36)).toBe('1.632993161855452065464856049803927595');
    expect(points[6].recent?.value.toFixed(36)).toBe('1.247219128924647128527916244105516434');
    expect(points[6].ratio?.value.toFixed(36)).toBe('0.763762615825973334431341198954668081');
    expect(points[6].phase).toBe('steady');
    expect(result).toMatchObject({ tests: 1, high: 0, low: 0, runs: [] });
  });

  it.each([1.5, 2, 3] as const)(
    'uses a strict %d× boundary in both directions, even one atomic unit away',
    (factor) => {
      const config = BigNumber.config();
      const unit = 10n ** 80n;
      const smaller = 2n * unit;
      const boundary = BigInt(factor * 2) * unit;
      for (const extra of [-1n, 0n, 1n]) {
        const larger = boundary + extra;
        const up = volatilityShifts(scaledWindows(smaller, larger), 3, factor).points[6];
        const down = volatilityShifts(scaledWindows(larger, smaller), 3, factor).points[6];
        expect(up.ratio?.value.toFixed(2)).toBe(factor.toFixed(2));
        expect(up.phase).toBe(extra > 0n ? 'high' : 'steady');
        expect(down.phase).toBe(extra > 0n ? 'low' : 'steady');
      }
      expect(BigNumber.config()).toEqual(config);
    }
  );

  it('distinguishes a zero prior, a zero recent deviation and two flat windows', () => {
    const high = volatilityShifts(scaledWindows(0n, 1n), 3, 3).points[6];
    expect(high.phase).toBe('high');
    expect(high.ratio).toBeNull();
    expect(high.recent?.isGtZero()).toBe(true);
    const low = volatilityShifts(scaledWindows(1n, 0n), 3, 3).points[6];
    expect(low.phase).toBe('low');
    expect(low.ratio?.isZero()).toBe(true);
    const flat = volatilityShifts(series(['0', '1', '2', '3', '5', '7', '9']), 3, 2);
    expect(flat.tests).toBe(1);
    expect(flat.points[6].phase).toBe('steady');
    expect(flat.points[6].ratio).toBeNull();
    expect(flat.runs).toEqual([]);
  });

  it('separates consecutive extremes by direction and ends runs at steady readings', () => {
    const data = series([...Array<string>(6).fill('0'), ...Array<string>(7).fill('4'), ...Array<string>(9).fill('6')]);
    const result = volatilityShifts(data, 3, 2);
    expect(result).toMatchObject({ tests: 16, high: 6, low: 6 });
    expect(result.runs).toEqual([
      { start: 6, end: 8, phase: 'high' },
      { start: 9, end: 11, phase: 'low' },
      { start: 13, end: 15, phase: 'high' },
      { start: 16, end: 18, phase: 'low' },
    ]);
  });

  it('requires two new contiguous windows after a gap and keeps run indices aligned with actual samples', () => {
    const pulse = ['0', '0', '0', '0', '0', '0', '1'];
    const { points, runs, tests } = volatilityShifts(series([...pulse, null, ...pulse]), 3, 2);
    expect(points).toHaveLength(14);
    expect(tests).toBe(2);
    expect(points[7].change).toBeNull();
    expect(points[10].recent?.isZero()).toBe(true);
    expect(points.slice(7, 13).every((p) => p.prior === null)).toBe(true);
    expect(runs).toEqual([
      { start: 6, end: 6, phase: 'high' },
      { start: 13, end: 13, phase: 'high' },
    ]);
  });

  it('rejects invalid readings and duplicate timestamps on both sides of the shared boundary', () => {
    for (const invalid of ['-1', 'NaN', 'Infinity']) {
      const { points, tests } = volatilityShifts(series(['0', '1', '2', invalid, '4', '5', '6']), 3, 2);
      expect(tests).toBe(0);
      expect(points[3].change).toBeNull();
      expect(points[4].change).toBeNull();
    }
    const data = series(['0', '1', '2', '3', '4', '5', '6', '7']);
    data.samples[7].timestamp = data.samples[1].timestamp;
    expect(volatilityShifts(data, 3, 2).tests).toBe(0);
  });

  it('keeps every comparison steady over a leap year of linearly increasing changes', () => {
    const levels = Array.from({ length: 366 }, (_, i) => String(BigInt(i) ** 2n));
    const result = volatilityShifts(series(levels, 86_400_000), 90, 1.5);
    expect(result).toMatchObject({ tests: 186, high: 0, low: 0, runs: [] });
    expect(result.points.slice(180).every((point) => point.ratio?.eq(FPNumber.ONE))).toBe(true);
  });

  it('withholds comparisons for malformed presets or timestamps and leaves short inputs aligned', () => {
    const data = series(['0', '1', '2', '3', '4', '5', '6']);
    for (const size of [0, 2, 3.5, 4, 91, NaN, Infinity]) {
      const result = volatilityShifts(data, size, 2);
      expect(result.points).toHaveLength(7);
      expect(result.tests).toBe(0);
    }
    expect(volatilityShifts(data, 3, 4 as 2).tests).toBe(0);
    expect(volatilityShifts({ ...data, step: 0 }, 3, 2).tests).toBe(0);
    expect(volatilityShifts(series([]), 3, 2)).toEqual({ points: [], runs: [], tests: 0, high: 0, low: 0 });
  });
});
