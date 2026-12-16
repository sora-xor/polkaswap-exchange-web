import { describe, expect, it } from 'vitest';

import { logMagnitude } from '@/components/shared/Chart/metricPaths';
import { longestShifts, shiftPaths, shiftRatio } from '@/components/shared/Chart/shiftPaths';
import type { ShiftPoint, ShiftRun } from '@/components/shared/Chart/volatilityShifts';
import { FPNumber } from '@/lib/substrate/math';

const unit = { currency: '$', rate: 2 };
const empty: ShiftPoint = { recent: null, prior: null, ratio: null, change: null, phase: null };

describe('shift labels and runs', () => {
  it('preserves missing, zero and exact boundaries including reciprocals that cannot be shown as finite decimals', () => {
    expect(shiftRatio(undefined, 2)).toBe('—');
    expect(shiftRatio(empty, 2)).toBe('—');
    expect(shiftRatio({ ...empty, ratio: FPNumber.ZERO, phase: 'low' }, 2)).toBe('0×');
    expect(shiftRatio({ ...empty, ratio: new FPNumber('0.4999'), phase: 'low' }, 2)).toBe('<0.5×');
    expect(shiftRatio({ ...empty, ratio: new FPNumber('0.66666'), phase: 'low' }, 1.5)).toBe('<⅔×');
    expect(shiftRatio({ ...empty, ratio: new FPNumber('0.33333'), phase: 'low' }, 3)).toBe('<⅓×');
    const above: ShiftPoint = { ...empty, ratio: new FPNumber('1.500001'), phase: 'high' };
    expect(shiftRatio(above, 1.5)).toBe('>1.5×');
    expect(shiftRatio(above, 1.5, true)).toBe('1.500001×');
    expect(shiftRatio({ ...empty, ratio: new FPNumber('2'), phase: 'steady' }, 2)).toBe('2×');
  });

  it('ranks observed runs by inclusive duration and breaks ties by time without reordering the input', () => {
    const runs: ShiftRun[] = [
      { start: 1, end: 1, phase: 'low' },
      { start: 3, end: 5, phase: 'high' },
      { start: 7, end: 9, phase: 'low' },
      { start: 11, end: 16, phase: 'high' },
    ];
    expect(longestShifts([])).toEqual([]);
    expect(longestShifts(runs)).toEqual([
      { ...runs[3], length: 6, width: 100 },
      { ...runs[1], length: 3, width: 50 },
      { ...runs[2], length: 3, width: 50 },
    ]);
    expect(runs[0].start).toBe(1);
  });
});

describe('shift geometry', () => {
  it('aligns the prior trace with its earlier σ and never bridges a missing UTC slot', () => {
    const first: ShiftPoint = { ...empty, recent: FPNumber.ONE };
    const high: ShiftPoint = { ...empty, recent: new FPNumber(10), prior: FPNumber.ONE, phase: 'high' };
    const points = [first, first, first, high, high, first, first, first, high, { ...high, phase: 'low' as const }];
    const p = shiftPaths([0, 1, 2, 3, 4, 6, 7, 8, 9, 10], 11, 3, points, unit);
    expect(p.prior.tops).toEqual([null, null, null, 90, 90, null, null, null, 90, 90]);
    expect(p.prior.line.match(/M/g)).toHaveLength(2);
    expect(p.ribbon.match(/Z/g)).toHaveLength(4);
    expect(p.bands.high.match(/M/g)).toHaveLength(3);
    expect(p.starts.high.match(/M/g)).toHaveLength(2);
    expect(p.starts.low.match(/M/g)).toHaveLength(1);
    expect(p.bands.steady).toBe('');
  });

  it('maps log magnitudes symmetrically and labels the intermediate σ tick in display units', () => {
    expect(logMagnitude(0)).toBe(0);
    expect(logMagnitude(-1)).toBe(-1);
    expect(logMagnitude(0.001)).toBeCloseTo(0.5, 3);
    const first = { ...empty, recent: FPNumber.ONE, change: FPNumber.ONE };
    const last: ShiftPoint = {
      ...empty,
      recent: new FPNumber(1000),
      change: new FPNumber(-1000),
      prior: FPNumber.ONE,
      phase: 'high',
    };
    const points = [first, { ...first, change: FPNumber.ZERO }, { ...first, change: new FPNumber(-1) }, last];
    const p = shiftPaths([0, 1, 2, 3], 4, 3, points, unit, true);
    expect(p.recent.ticks.at(-1)?.text).toBe('$2');
    expect(p.recent.ticks.at(-1)?.top).toBe(p.prior.tops[3]);
    expect(p.recent.tops[0]).toBeCloseTo(50, 1);
    expect(p.recent.tops[3]).toBe(0);
    expect(p.recent.changes[0]).toBeCloseTo(26, 1);
    expect(p.recent.changes[1]).toBe(50);
    expect(p.recent.changes[2]).toBeCloseTo(74, 1);
    expect(p.recent.changes[3]).toBe(98);
    const flat = shiftPaths([0], 1, 3, [{ ...empty, recent: FPNumber.ZERO }], unit, true);
    expect(flat.recent.ticks).toEqual([{ top: 50, text: '$0' }]);
    expect(flat.prior.line).toBe('');
    expect(flat.ribbon).toBe('');
  });
});
