import { BalanceType, ZeroBalance } from '@/lib/substrate/sdk/assets/consts';
import { describe, expect, it, vi } from 'vitest';

// Use the SDK's lowercase balance keys when indexing real account balances.
vi.unmock('@/lib/substrate/sdk/assets/consts');

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => ({ fiatPriceObject: { asset: '2000000000000000000' } }),
}));

import { useAssetFormatting } from '@/composables/useAssetFormatting';

describe('useAssetFormatting', () => {
  const asset = {
    address: 'asset',
    symbol: 'ASSET',
    name: 'Sample',
    isMintable: false,
    decimals: 18,
    balance: {
      ...ZeroBalance,
      transferable: '1000000000000000000', // 1
      [BalanceType.Locked]: '500000000000000000', // 0.5
    },
  };

  it('formats asset balances by balance type', () => {
    const { formatAssetBalance } = useAssetFormatting();

    expect(formatAssetBalance(asset)).toBe('1');
    expect(formatAssetBalance(asset, { balanceType: BalanceType.Locked })).toBe('0.5');
  });

  it('formats external balances when requested', () => {
    const registeredAsset = {
      ...asset,
      externalAddress: '0xexternal',
      externalBalance: '3000000000000000000',
      externalDecimals: 18,
    };

    const { formatAssetBalance } = useAssetFormatting();

    expect(formatAssetBalance(registeredAsset, { internal: false })).toBe('3');
  });

  it('computes fiat display helper', () => {
    const { formatAssetDisplay } = useAssetFormatting();

    expect(formatAssetDisplay(asset)).toEqual({ value: '1', fiat: '2' });
    expect(formatAssetDisplay(asset, { balanceType: BalanceType.Locked })).toEqual({ value: '0.5', fiat: '1' });
    expect(formatAssetDisplay(null, { formattedZero: '-' })).toEqual({ value: '-', fiat: null });
  });

  it('preserves true zero balances unless the caller hides them', () => {
    const { formatAssetBalance } = useAssetFormatting();
    const empty = { ...asset, balance: ZeroBalance };

    expect(formatAssetBalance(empty)).toBe('0');
    expect(formatAssetBalance(empty, { showZeroBalance: false, formattedZero: '-' })).toBe('-');
  });

  it('converts both natural and codec inputs using the token precision', () => {
    const { formatAmountWithFiat } = useAssetFormatting();
    const token = { ...asset, decimals: 6 };

    expect(formatAmountWithFiat('1.25', token)).toBe('2.5');
    expect(formatAmountWithFiat('1250000', token, true)).toBe('2.5');
    expect(formatAmountWithFiat('1.25', { ...token, address: 'unpriced' })).toBeNull();
  });

  it('formats amounts with suffixes', () => {
    const { formatAmountWithSuffix, getFPNumber } = useAssetFormatting();

    const formatted = formatAmountWithSuffix(getFPNumber(1234567), 2);

    expect(formatted.suffix).toBe('M');
  });
});
