import { describe, expect, it } from 'vitest';

import { chartChange } from '@/components/shared/Chart/statsValues';
import { FPNumber } from '@/lib/substrate/math';

describe('Statistics percentage change', () => {
  it('rejects missing, invalid and zero baselines and distinguishes a genuine zero change', () => {
    for (const baseline of [null, undefined, FPNumber.ZERO, new FPNumber('-1'), new FPNumber('Infinity')]) {
      expect(chartChange(FPNumber.ONE, baseline)).toBeNull();
    }
    expect(chartChange(null, FPNumber.ONE)).toBeNull();
    expect(chartChange(FPNumber.ZERO, FPNumber.ZERO)).toBeNull();
    expect(chartChange(FPNumber.ONE, FPNumber.ONE)?.isZero()).toBe(true);
    expect(chartChange(FPNumber.ZERO, FPNumber.ONE)?.toString()).toBe('-100');
  });

  it('resolves a one-codec-unit change against large supplies in either direction', () => {
    const baseline = new FPNumber('100000000');
    const unit = FPNumber.fromCodecValue('1');
    expect(chartChange(baseline.add(unit), baseline)?.value.toFixed()).toBe('0.000000000000000000000001');
    expect(chartChange(baseline.sub(unit), baseline)?.value.toFixed()).toBe('-0.000000000000000000000001');
  });

  it('keeps fractional changes on indivisible balances and leaves dashboard behavior intact', () => {
    const previous = FPNumber.fromNatural('1000000', 0);
    const current = FPNumber.fromNatural('999962', 0);
    expect(chartChange(current, previous)?.toString()).toBe('-0.0038');
    expect(chartChange(current, previous, false)?.toString()).toBe('-0.0038');
  });
});
