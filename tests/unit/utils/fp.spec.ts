import { FPNumber } from '@/lib/substrate/sdk';
import { describe, expect, it } from 'vitest';

import { chartPriceRatio, toPrecision } from '@/utils/fp';

describe('utils/fp', () => {
  it('retains a positive price even when the ratio is below the precision of either asset', () => {
    const price = chartPriceRatio(new FPNumber('0.000000000000000001'), new FPNumber(((1n << 128n) - 1n).toString()));
    expect(price.value.toExponential()).toBe('2.9387358e-57');
    expect(chartPriceRatio(FPNumber.ONE, FPNumber.ZERO).isZero()).toBe(true);
    expect(chartPriceRatio(FPNumber.ONE, FPNumber.TWO).toString()).toBe('0.5');
  });

  it('rounds values using FPNumber.toFixed and returns a new FPNumber', () => {
    const source = new FPNumber('1.2399');

    const result = toPrecision(source, 2);

    expect(result).toBeInstanceOf(FPNumber);
    expect(result).not.toBe(source);
    expect(result.toFixed(2)).toBe(source.toFixed(2));
  });

  it('preserves trailing zero precision for whole numbers', () => {
    const result = toPrecision(new FPNumber('5'), 4);

    expect(result.toFixed(4)).toBe('5.0000');
  });
});
