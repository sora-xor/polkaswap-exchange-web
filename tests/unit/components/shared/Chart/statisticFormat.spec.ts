import { describe, expect, it } from 'vitest';

import { formatDistinct, formatStatistic } from '@/components/shared/Chart/statisticFormat';
import { FPNumber } from '@/lib/substrate/math';

describe('formatStatistic', () => {
  it('converts USD once and rounds only after conversion, without scaling token units or scores', () => {
    const amount = FPNumber.fromNatural('1234.56789');
    expect(formatStatistic(amount, { currency: '¥', rate: 150 })).toBe('¥185.19K');
    expect(formatStatistic(amount, { currency: '¥', rate: 150 }, true)).toBe('¥185,185.1835');
    expect(formatStatistic(amount, { token: 'XOR' })).toBe('1.23K XOR');
    expect(formatStatistic(FPNumber.fromNatural('-1.005'))).toBe('-1.01');
    expect(formatStatistic(FPNumber.ZERO)).toBe('0');
  });

  it('shows nonzero fractions of a base unit and distinguishes close edges on large balances', () => {
    const unit = { token: 'XOR' };
    const tiny = FPNumber.fromNatural('0.00000000000000000005', 20);
    expect(formatStatistic(tiny, unit)).toBe('5.00e-20 XOR');
    expect(formatStatistic(FPNumber.fromNatural('1000000.00000000000000000005', 20), unit, true)).toBe(
      '1,000,000.00000000000000000005 XOR'
    );
    expect(formatStatistic(FPNumber.fromNatural('1000000000000000000000000'), unit)).toBe('1.00e+24 XOR');
    expect(formatStatistic(FPNumber.fromNatural('0.000168192'))).toBe('0.00017');
  });
});

describe('formatDistinct', () => {
  it('preserves differing amounts on a narrow scale, including single codec units', () => {
    const unit = { token: 'XOR' };
    expect(formatDistinct(new FPNumber('34968510'), new FPNumber('34969852'), unit)).toEqual([
      '34.969M XOR',
      '34.97M XOR',
    ]);
    const large = new FPNumber('34968510');
    expect(formatDistinct(large, large.add(FPNumber.fromCodecValue('1')), unit)).toEqual([
      '34,968,510 XOR',
      '34,968,510.000000000000000001 XOR',
    ]);
    expect(formatDistinct(large, large, unit)).toEqual(['34.97M XOR', '34.97M XOR']);
  });
});
