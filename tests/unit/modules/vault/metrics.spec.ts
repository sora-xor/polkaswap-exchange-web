import { FPNumber } from '@/lib/substrate/math';
import { VaultTypes } from '@/lib/substrate/sdk/kensetsu/consts';
import { describe, expect, it } from 'vitest';

import { calculateVaultMetrics } from '@/modules/vault/utils/metrics';

import type { Collateral, Vault } from '@/lib/substrate/sdk/kensetsu/types';

const createVault = (overrides: Partial<Vault> = {}): Vault => ({
  id: 1,
  vaultType: VaultTypes.V2,
  lockedAssetId: 'locked',
  debtAssetId: 'debt',
  lockedAmount: new FPNumber(100),
  debt: new FPNumber(25),
  internalDebt: FPNumber.ZERO,
  interestCoefficient: FPNumber.ONE,
  ...overrides,
});

const createCollateral = (overrides: Partial<Collateral> = {}): Collateral => ({
  lockedAssetId: 'locked',
  debtAssetId: 'debt',
  debtSupply: new FPNumber(100),
  totalLocked: new FPNumber(200),
  lastFeeUpdateTimeSecs: Date.now(),
  interestCoefficient: FPNumber.ONE,
  riskParams: {
    hardCap: new FPNumber(1000),
    liquidationRatioReversed: 50,
    liquidationRatio: 2,
    maxLiquidationLot: FPNumber.ONE,
    stabilityFeeSecs: FPNumber.ONE,
    stabilityFeeAnnual: new FPNumber(3),
    minDeposit: FPNumber.ONE,
    ...overrides.riskParams,
  },
  ...overrides,
});

describe('calculateVaultMetrics', () => {
  it.each([
    ['maxSafeDebt', '20'],
    ['remainingCapacity', '22.5'],
  ] as const)('computes available credit with tax on %s', (borrowTaxBasis, expected) => {
    const metrics = calculateVaultMetrics({
      vault: createVault(),
      collateral: createCollateral(),
      averageCollateralPrice: FPNumber.ONE,
      borrowTax: 0.1,
      borrowTaxBasis,
    });

    expect(metrics.maxSafeDebt.toString()).toBe('50');
    expect(metrics.ltv?.toString()).toBe('50');
    expect(metrics.adjustedLtv?.toString()).toBe('25');
    expect(metrics.available.toString()).toBe(expected);
  });

  it.each(['maxSafeDebt', 'remainingCapacity'] as const)(
    'limits %s by the remaining hard cap and rounds down only after applying tax',
    (borrowTaxBasis) => {
      const metrics = calculateVaultMetrics({
        vault: createVault(),
        collateral: createCollateral({ debtSupply: new FPNumber('989.981') }),
        averageCollateralPrice: FPNumber.ONE,
        borrowTax: 0.1,
        borrowTaxBasis,
      });

      expect(metrics.available.toString()).toBe('9.01');
    }
  );

  it('falls back to zeroed values when collateral data is missing', () => {
    const vault = createVault();
    const metrics = calculateVaultMetrics({
      vault,
      collateral: null,
      averageCollateralPrice: FPNumber.ZERO,
      borrowTax: 0.15,
    });

    expect(metrics.maxSafeDebt.toNumber()).toBe(0);
    expect(metrics.ltv).toBeNull();
    expect(metrics.adjustedLtv).toBeNull();
    expect(metrics.available.toNumber()).toBe(0);
  });
});
