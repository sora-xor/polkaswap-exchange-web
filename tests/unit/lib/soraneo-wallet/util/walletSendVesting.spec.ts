import { describe, expect, it } from 'vitest';

import { vestingStartBlock } from '@/lib/soraneo-wallet/src/util/walletSendVesting';

describe('wallet send vesting start block', () => {
  const now = new Date(2026, 0, 12, 14, 34, 12, 456);
  const today = new Date(2026, 0, 12).getTime();
  const tomorrow = new Date(2026, 0, 13).getTime();

  it('preserves the quote time of day when converting a calendar date into blocks', () => {
    expect(vestingStartBlock(today, 1234, now)).toBe(1234);
    expect(vestingStartBlock(tomorrow, 1234, now)).toBe(1234 + 14_400);
  });

  it('refuses past dates, invalid chain heights and starts beyond the block number limit', () => {
    expect(vestingStartBlock(new Date(2026, 0, 11).getTime(), 1, now)).toBeNull();
    expect(vestingStartBlock(Number.NaN, 1, now)).toBeNull();
    expect(vestingStartBlock(today, 0, now)).toBeNull();
    expect(vestingStartBlock(today, 1.5, now)).toBeNull();
    expect(vestingStartBlock(today, 0xffff_ffff, now)).toBe(0xffff_ffff);
    expect(vestingStartBlock(tomorrow, 0xffff_ffff, now)).toBeNull();
  });
});
