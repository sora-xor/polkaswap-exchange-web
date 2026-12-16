import { describe, expect, it } from 'vitest';

import { shareText } from '@/components/shared/Chart/metricPaths';
import type { ShockPoint } from '@/components/shared/Chart/shockAnalysis';
import { shockLabels, shockMultiple, shockPaths, shockShares } from '@/components/shared/Chart/shockPaths';
import { FPNumber } from '@/lib/substrate/math';

const shock: ShockPoint = {
  change: new FPNumber(-8),
  prior: FPNumber.ONE,
  rms: new FPNumber(4),
  limit: new FPNumber(2),
  multiple: new FPNumber(8),
  side: 'low',
  upShare: new FPNumber('1.25'),
  downShare: new FPNumber('98.74999999'),
};

describe('adaptive shock chart', () => {
  it('keeps the amount and limit distinct on either side of a compact currency boundary', () => {
    const unit = { currency: '$', rate: 1 };
    const change = new FPNumber('-1081');
    const limit = new FPNumber('1080');
    expect(shockLabels({ ...shock, change, limit }, unit)).toEqual({ change: '−$1.081K', limit: '±$1.08K' });
    expect(shockLabels({ ...shock, change: change.mul(-1), limit, side: 'high' }, unit).change).toBe('+$1.081K');
    expect(shockLabels({ ...shock, change: FPNumber.ZERO, limit: null, side: null }, unit)).toEqual({
      change: '$0',
      limit: '—',
    });
    expect(shockLabels(undefined, unit)).toEqual({ change: '—', limit: '—' });
  });

  it('compresses large changes symmetrically while retaining the raw limits, isolated markers and contributions', () => {
    const points = [shock, { ...shock, change: new FPNumber('0.008') }, { ...shock, change: new FPNumber('-0.008') }];
    const unit = { token: 'XOR' };
    const log = shockPaths([0, 3, 4], 5, points, unit, true);
    const linear = shockPaths([0, 3, 4], 5, points, unit);
    expect(log.tops[0]).toBe(100);
    expect(log.tops[1]).toBeCloseTo(50 - (50 * Math.log1p(1_000)) / Math.log1p(1_000_000));
    expect(log.tops[1]! + log.tops[2]!).toBeCloseTo(100);
    expect(log.tick).toEqual({ top: log.tops[1], text: '0.008 XOR' });
    expect(linear.tick).toBeNull();
    expect(log.inner.marks).toContain('M100.00');
    expect(log.peak).toEqual(linear.peak);
    expect(log.columns).toEqual(linear.columns);
  });

  it('keeps exact totals distinct from rounded totals and reports tiny residuals', () => {
    const shares = shockShares(shock);
    expect(shares.total?.toString()).toBe('99.99999999');
    expect(shareText(shares.total)).toBe('<100%');
    expect(shareText(shares.total, true)).toBe('99.99999999%');
    expect(shares.other?.toString()).toBe('0.00000001');
    expect(shareText(shockShares({ ...shock, downShare: new FPNumber('98.75') }).total)).toBe('100%');
    expect(shareText(shockShares().other)).toBe('—');
  });

  it('keeps flagged multipliers beyond the selected threshold even after display rounding', () => {
    const tiny = { ...shock, multiple: new FPNumber('3.00001') };
    expect(shockMultiple(tiny, 3)).toBe('>3×');
    expect(shockMultiple(tiny, 3, true)).toBe('3.00001×');
    expect(shockMultiple({ ...tiny, side: null, multiple: new FPNumber(3) }, 3)).toBe('3×');
    expect(shockMultiple({ ...shock, multiple: null }, 3)).toBe('—');
  });

  it('breaks the envelope at gaps and aligns signed shocks and contributions on the same UTC cells', () => {
    const chart = shockPaths(
      [0, 1, 3, 5],
      10,
      [
        { ...shock, prior: null, limit: null, side: null, upShare: null, downShare: null },
        shock,
        { ...shock, change: new FPNumber(4), side: 'high' },
        { ...shock, change: FPNumber.ZERO, side: null },
      ],
      { currency: '€', rate: 2 }
    );
    expect(chart.peak).toBe('€16');
    expect(chart.tops).toEqual([100, 100, 25, 50]);
    expect(chart.outer.line.match(/M/g)).toHaveLength(3);
    expect(chart.inner.wash.match(/Z/g)).toHaveLength(3);
    expect(chart.flags.up).toBe('M350.000 25.0000h0.01');
    expect(chart.flags.down).toBe('M150.000 100.0000h0.01');
    expect(chart.stems.flat).toContain('M550.000');
    expect(chart.stems.warmup).toContain('M50.000');
    expect(chart.columns.down.match(/M/g)).toHaveLength(3);
    expect(chart.columns.up).toContain('M100.000 0.0000H200.000V1.2500');
  });

  it('leaves a missing change blank and draws a flat series without a share or a fictitious range', () => {
    const flat = {
      ...shock,
      side: null,
      change: FPNumber.ZERO,
      limit: FPNumber.ZERO,
      prior: FPNumber.ZERO,
      upShare: null,
      downShare: null,
    };
    const chart = shockPaths([0, 1], 2, [{ ...flat, change: null }, flat], { token: 'XOR' });
    expect(chart.tops).toEqual([null, 50]);
    expect(chart.columns).toEqual({ up: '', down: '', other: '' });
    expect(chart.peak).toBe('');
  });
});
