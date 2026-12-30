import { FPNumber } from '@/lib/substrate/math';

import type { Nullable } from '@/types/common';

import type { Collateral, Vault } from '@/lib/substrate/sdk/kensetsu/types';

export type VaultMetricsInput = {
  vault: Vault;
  collateral: Nullable<Collateral>;
  averageCollateralPrice: FPNumber;
  borrowTax: number;
  /** Cards tax the full limit. The detail view taxes the unused capacity. */
  borrowTaxBasis?: 'maxSafeDebt' | 'remainingCapacity';
};

export type VaultMetrics = {
  maxSafeDebt: FPNumber;
  ltvCoefficient: Nullable<FPNumber>;
  ltv: Nullable<FPNumber>;
  adjustedLtv: Nullable<FPNumber>;
  available: FPNumber;
};

/**
 * Calculates derived vault metrics shared between the vault list and detail views.
 */
export function calculateVaultMetrics({
  vault,
  collateral,
  averageCollateralPrice,
  borrowTax,
  borrowTaxBasis = 'maxSafeDebt',
}: VaultMetricsInput): VaultMetrics {
  const zero = FPNumber.ZERO;
  const riskParams = collateral?.riskParams;

  const collateralVolume = averageCollateralPrice.mul(vault.lockedAmount);
  const ratio = riskParams?.liquidationRatioReversed ?? 0;
  const maxSafeDebt = collateralVolume.mul(ratio).div(FPNumber.HUNDRED);

  const coefficient = maxSafeDebt.isZero() ? null : vault.debt.div(maxSafeDebt);
  const ltvCoefficient = coefficient?.isFinity() ? coefficient : null;

  /** Subtract the tax at the input amount's precision before rounding availability. */
  const afterTax = (amount: FPNumber) => amount.sub(amount.mul(borrowTax));
  const totalAvailable = afterTax((riskParams?.hardCap ?? zero).sub(collateral?.debtSupply ?? zero));
  const capacity =
    borrowTaxBasis === 'remainingCapacity'
      ? afterTax(maxSafeDebt.sub(vault.debt))
      : afterTax(maxSafeDebt).sub(vault.debt);
  const available = totalAvailable.lt(capacity) ? totalAvailable : capacity;

  return {
    maxSafeDebt,
    ltvCoefficient,
    ltv: ltvCoefficient?.mul(FPNumber.HUNDRED) ?? null,
    adjustedLtv: ltvCoefficient?.mul(ratio) ?? null,
    available: !available.isFinity() || available.isLteZero() ? zero : available.dp(2),
  };
}
