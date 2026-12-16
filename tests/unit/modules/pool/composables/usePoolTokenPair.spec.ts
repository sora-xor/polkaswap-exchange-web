import { Operation } from '@/lib/substrate/sdk';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { usePoolTokenPair } from '@/modules/pool/composables/usePoolTokenPair';

vi.mock('@tests/stubs/walletRuntime', async () => {
  const { createWalletMock } = await import('@tests/stubs/createWalletMock');
  return createWalletMock();
});

const formatStringValue = vi.hoisted(() => vi.fn((value: string) => `string:${value}`));

vi.mock('@/composables/useFormattedAmount', () => ({
  useFormattedAmount: () => ({
    formatStringValue,
  }),
}));

const settingsStateMock = vi.hoisted(() => ({
  networkFees: {},
}));

const poolStoreMock = vi.hoisted(() => ({
  addLiquidityFirstTokenValue: '1',
  addLiquiditySecondTokenValue: '2',
  addLiquidityIsAvailable: true,
  addLiquidityReady: true,
  addLiquidityFirstToken: { symbol: 'A', decimals: 18 },
  addLiquiditySecondToken: { symbol: 'B', decimals: 6 },
  addLiquidityPrice: '3',
  addLiquidityPriceReversed: '4',
}));

const initialNetworkFees = {
  [Operation.AddLiquidity]: '10',
  [Operation.CreatePair]: '20',
};

const settingsStoreMock = {
  get networkFees() {
    return settingsStateMock.networkFees;
  },
};

vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => settingsStoreMock,
}));

vi.mock('@/stores/pool', () => ({
  usePoolStore: () => poolStoreMock,
}));

describe('usePoolTokenPair', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    formatStringValue.mockClear();

    poolStoreMock.addLiquidityFirstTokenValue = '1';
    poolStoreMock.addLiquiditySecondTokenValue = '2';
    poolStoreMock.addLiquidityIsAvailable = true;
    poolStoreMock.addLiquidityReady = true;
    poolStoreMock.addLiquidityPrice = '3';
    poolStoreMock.addLiquidityPriceReversed = '4';
    settingsStateMock.networkFees = { ...initialNetworkFees };
  });

  it('provides formatted values and detects empty assets', () => {
    const { formattedPrice, formattedPriceReversed, emptyAssets } = usePoolTokenPair();
    expect(formattedPrice.value).toBe('string:3');
    expect(formattedPriceReversed.value).toBe('string:4');
    expect(emptyAssets.value).toBe(false);
  });

  it('falls back to create pair fee when liquidity is unavailable and detects empty assets', () => {
    poolStoreMock.addLiquidityIsAvailable = false;
    poolStoreMock.addLiquidityFirstTokenValue = '';
    poolStoreMock.addLiquiditySecondTokenValue = '';

    const { emptyAssets, networkFee } = usePoolTokenPair();
    expect(networkFee.value).toBe('20');
    expect(emptyAssets.value).toBe(true);
  });
  it.each(['-1', '0.0000001', '1e2', '340282366920938463463374607431768211456'])(
    'rejects %s on the six-decimal side',
    (value) => {
      poolStoreMock.addLiquiditySecondTokenValue = value;
      expect(usePoolTokenPair().emptyAssets.value).toBe(true);
    }
  );

  it('distinguishes a quoted zero from missing or malformed fees and pending pool data', () => {
    for (const fee of [undefined, '-1', '1.2', 'NaN']) {
      settingsStateMock.networkFees = { [Operation.AddLiquidity]: fee };
      expect(usePoolTokenPair().hasNetworkFee.value).toBe(false);
    }
    settingsStateMock.networkFees = { [Operation.AddLiquidity]: '0' };
    expect(usePoolTokenPair().hasNetworkFee.value).toBe(true);
    poolStoreMock.addLiquidityReady = false;
    expect(usePoolTokenPair().hasNetworkFee.value).toBe(false);
  });
});
