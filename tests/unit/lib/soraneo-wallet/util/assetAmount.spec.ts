import { describe, expect, it, vi } from 'vitest';
import { isBalanceCodec, parseAssetAmount, parseTokenSupply } from '@/lib/soraneo-wallet/src/util/assetAmount';

vi.mock('@/lib/substrate/sdk/assets/consts', () => ({ MaxTotalSupply: '100000000000000000000' }));

describe('asset amount validation', () => {
  it('preserves exact codec units across token precisions', () => {
    expect(parseAssetAmount('9007199254740993.000001', 6)?.toCodecString()).toBe('9007199254740993000001');
    expect(parseAssetAmount('1.000', 0)?.toCodecString()).toBe('1');
    expect(parseAssetAmount('0.000000000000000001', 18)?.toCodecString()).toBe('1');
    expect(parseAssetAmount('340282366920938463463.374607431768211455', 18)?.toCodecString()).toBe(
      ((1n << 128n) - 1n).toString()
    );
    expect(parseAssetAmount('340282366920938463463.374607431768211456', 18)).toBeNull();
  });
  it.each(['-1', '0', '1e6', '0.0000011', '1.1.1', '1,000', ' 1', 'Infinity', 'NaN'])('rejects %s', (value) => {
    expect(parseAssetAmount(value, 6)).toBeNull();
  });
  it('does not silently cap a supply or accept an invalid precision', () => {
    expect(parseTokenSupply('100000000000000000000', 18)?.toString()).toBe('100000000000000000000');
    expect(parseTokenSupply('100000000000000000001', 18)).toBeNull();
    expect(parseTokenSupply('1.01', 0)).toBeNull();
    for (const decimals of [-1, 0.5, NaN, 255]) expect(parseAssetAmount('1', decimals)).toBeNull();
  });
  it('distinguishes a real zero quote from unavailable or malformed fees', () => {
    expect(isBalanceCodec('0')).toBe(true);
    for (const value of [0, undefined, '', '-2', '0.0', '1e3', (1n << 128n).toString()])
      expect(isBalanceCodec(value)).toBe(false);
  });
});
