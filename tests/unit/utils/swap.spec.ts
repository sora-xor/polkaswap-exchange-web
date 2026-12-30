import { FPNumber } from '@/lib/substrate/sdk';
import { describe, expect, it } from 'vitest';

import { DifferenceStatus, calcFiatDifference, getDifferenceStatus, getVisibleSwapTokenBalance } from '@/utils/swap';

describe('swap utils', () => {
  it('cannot compare missing or invalid fiat values or a zero input', () => {
    for (const invalid of [null, undefined, new FPNumber('-1'), new FPNumber('NaN'), new FPNumber('Infinity')]) {
      expect(calcFiatDifference(invalid, FPNumber.ONE)).toBeNull();
      expect(calcFiatDifference(FPNumber.ONE, invalid)).toBeNull();
    }
    expect(calcFiatDifference(FPNumber.ZERO, FPNumber.ONE)).toBeNull();
  });

  it('distinguishes a zero output value from no change and a gain', () => {
    expect(calcFiatDifference(FPNumber.ONE, FPNumber.ZERO)?.toString()).toBe('-100');
    expect(calcFiatDifference(FPNumber.ONE, FPNumber.ONE)?.toString()).toBe('0');
    expect(calcFiatDifference(FPNumber.TWO, new FPNumber('2.25'))?.toString()).toBe('12.5');
  });

  it('resolves difference status thresholds', () => {
    expect(getDifferenceStatus(1)).toBe(DifferenceStatus.Success);
    expect(getDifferenceStatus(-2)).toBe(DifferenceStatus.Warning);
    expect(getDifferenceStatus(-11)).toBe(DifferenceStatus.Error);
    expect(getDifferenceStatus(0)).toBe('');
  });

  it('hides swap balance when user is not logged in', () => {
    const token = {
      balance: {
        transferable: '1230000000000000000',
      },
    } as any;

    expect(getVisibleSwapTokenBalance(token, false)).toBeNull();
    expect(getVisibleSwapTokenBalance(token, true)).toBe('1230000000000000000');
  });

  it('shows swap balance when the connected token balance is zero', () => {
    const token = {
      balance: {
        transferable: '0',
      },
    } as any;

    expect(getVisibleSwapTokenBalance(token, true)).toBe('0');
  });
});
