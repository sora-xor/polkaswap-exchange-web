import { describe, expect, it } from 'vitest';

import { jointPaths, jointProfile, jointTimeline, liftLabel } from '@/components/shared/Chart/jointPaths';
import { jointShocks } from '@/components/shared/Chart/jointShocks';
import { FPNumber } from '@/lib/substrate/math';

/** Synthetic contiguous hourly readings, with a jump just after the first baseline. */
function source(values: string[]) {
  const step = 3_600_000;
  return {
    step,
    first: 0,
    slots: values.length,
    unit: { token: 'XOR' },
    samples: values.map((v, i) => ({ timestamp: i * step, value: new FPNumber(v) })),
  };
}

const x = source(['10', '10', '10', '10', '11', '11', '7', '7', '7', '23', '23', '23']);
const y = source(['0', '0', '0', '0', '1', '5', '21', '21', '21', '21', '85', '85']);
const rows = jointShocks(x, y, 3, 2);

describe('joint shock projection', () => {
  it('trims only the calendar edges excluded by an offset', () => {
    expect(jointTimeline(rows[3])).toBe(rows[3]);
    expect(jointTimeline(rows[1])).toMatchObject({ first: 2 * x.step, slots: 10 });
    expect(jointTimeline(rows[5])).toMatchObject({ first: 0, slots: 10 });
    expect(jointTimeline(rows[1]).pairs[0].otherTime).toBe(0);
  });

  it('uses one vertical count scale and separates undefined markers from zero', () => {
    const bars = jointProfile([
      rows[3],
      { ...rows[3], both: 0, expected: FPNumber.ZERO },
      { ...rows[3], tests: 0, both: 0, expected: null },
    ]);
    expect(bars.map((b) => b.height)).toEqual([100, 0, 0]);
    expect(bars.map((b) => b.marker)).toEqual([75, 0, null]);
    expect(jointProfile([{ ...rows[3], expected: new FPNumber(4) }])[0]).toMatchObject({ height: 50, marker: 100 });
  });

  it('marks zero baselines separately, preserves gaps, and connects aligned and opposed flags', () => {
    const plot = jointPaths(
      rows[3],
      rows[3].pairs.map((_, i) => i),
      2
    );
    expect(plot.left.tops.slice(0, 5)).toEqual([null, null, null, null, null]);
    expect(plot.left.flat).toContain('375.000 100');
    expect(plot.left.tops[6]).toBe(0);
    expect(rows[3].pairs[6].left.multiple!.value.gt(4)).toBe(true);
    expect(plot.left.flags).toContain('541.667 0.000');
    expect(plot.together).toBe('M375.000 100.000V124.000');
    expect(plot.opposed).toContain('M541.667');
    expect(plot.joins.match(/M/g)).toHaveLength(2);
    const gap = jointPaths({ ...rows[3], pairs: rows[3].pairs.slice(6, 8) }, [6, 8], 2);
    expect(gap.right.line.match(/M/g)).toHaveLength(2);
  });

  it('preserves the position of a lift very close to one and never fabricates an undefined ratio', () => {
    expect(liftLabel(null)).toBe('—');
    expect(liftLabel(FPNumber.ZERO)).toBe('0×');
    expect(liftLabel(new FPNumber('0.9999'))).toBe('<1×');
    expect(liftLabel(new FPNumber('1.0001'))).toBe('>1×');
    expect(liftLabel(new FPNumber('1.0001'), true)).toBe('1.0001×');
  });
});
