import { describe, expect, it } from 'vitest';

import { firstFlowSlot, statsValueAxis } from '@/components/shared/Chart/statsAxis';
import { FPNumber } from '@/lib/substrate/math';

describe('Statistics chart coordinates', () => {
  it('only aligns a clipped start when a neighboring slot confirms the UTC step', () => {
    const hour = 3_600_000;
    const first = { timestamp: 2 * hour - 1000 };
    expect(firstFlowSlot([], hour)).toBeUndefined();
    expect(firstFlowSlot([first], hour)).toBe(first.timestamp);
    expect(firstFlowSlot([first, { timestamp: 2 * hour + 5000 }], hour)).toBe(first.timestamp);
    expect(firstFlowSlot([first, { timestamp: 2 * hour }], 0)).toBe(first.timestamp);
    expect(firstFlowSlot([first, { timestamp: 2 * hour }], hour)).toBe(hour);
  });

  it('preserves sub-unit tick spacing after converting a narrow USD range', () => {
    const points = [{ value: new FPNumber('10.01') }, { value: null }, { value: new FPNumber('10.05') }];
    const { formatter } = statsValueAxis(points, 0.5);
    expect([10.01, 10.02, 10.03].map(formatter)).toEqual(['5.005', '5.01', '5.015']);
    expect(points[0].value?.toString()).toBe('10.01');
  });

  it('keeps a zero-based axis compact and makes a fraction of one codec unit distinct from zero', () => {
    const { formatter } = statsValueAxis([{ value: new FPNumber('10000.01') }], 1, true);
    expect(formatter(10000)).toBe('10K');
    expect(formatter(0)).toBe('0');
    expect(formatter(5e-19)).toBe('5e-19');
    expect(formatter(1.5e-18)).toBe('1.5e-18');
    expect(formatter(NaN)).toBe('—');
    expect(statsValueAxis([], 0).formatter(1)).toBe('—');
  });
});
