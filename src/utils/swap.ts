import { FPNumber } from '@/lib/substrate/sdk';
import { getAssetBalance } from '@/utils/asset-formatting';

import type { Nullable } from '@/types/common';
import type { CodecString } from '@/lib/substrate/sdk';
import type { AccountAsset } from '@/lib/substrate/sdk/assets/types';

export enum DifferenceStatus {
  Success = 'success',
  Warning = 'warning',
  Error = 'error',
}

/** Compare a route source's fiat values, including fees already reflected in its output. */
export const calcFiatDifference = (from: Nullable<FPNumber>, to: Nullable<FPNumber>): FPNumber | null => {
  if (!from?.isFinity() || !from.isGtZero() || !to?.isFinity() || to.isLtZero()) return null;

  return to.sub(from).div(from).mul(FPNumber.HUNDRED);
};

export const getDifferenceStatus = (value: number): string => {
  if (value > 0) return DifferenceStatus.Success;
  if (value < -10) return DifferenceStatus.Error;
  if (value < -1) return DifferenceStatus.Warning;
  return '';
};

/**
 * Returns the selected swap token balance for authenticated users.
 * Logged-out state should not render stale or synthetic balance rows, but
 * connected zero balances are still useful account state and should remain visible.
 */
export const getVisibleSwapTokenBalance = (
  token: Nullable<AccountAsset>,
  isLoggedIn: boolean
): Nullable<CodecString> => {
  if (!isLoggedIn || !token) return null;
  return getAssetBalance(token);
};
