import { BalanceType } from '@/lib/substrate/sdk/assets/consts';

import { useFormattedAmount } from '@/composables/useFormattedAmount';
import type { Nullable } from '@/types/common';
import {
  asZeroValue,
  formatAmountWithSuffix,
  formatAssetBalance as baseFormatAssetBalance,
} from '@/utils/asset-formatting';

import type { CodecString } from '@/lib/substrate/sdk';
import type { AccountAsset, Asset, RegisteredAccountAsset } from '@/lib/substrate/sdk/assets/types';

type AssetWithBalance = AccountAsset | RegisteredAccountAsset;

export type FormatAssetBalanceOptions = {
  internal?: boolean;
  formattedZero?: string;
  showZeroBalance?: boolean;
  balanceType?: BalanceType;
};

export type AssetDisplay = {
  value: string;
  fiat: Nullable<string>;
};

/** Format account and external balances alongside their fiat values. */
export function useAssetFormatting() {
  const formattedAmount = useFormattedAmount();

  const formatAssetBalance = (asset: Nullable<AssetWithBalance>, options: FormatAssetBalanceOptions = {}): string => {
    if (!asset) return options.formattedZero ?? '';

    const {
      internal = true,
      formattedZero = '',
      showZeroBalance = true,
      balanceType = BalanceType.Transferable,
    } = options;

    if (!internal) {
      return baseFormatAssetBalance(asset, { internal, formattedZero, showZeroBalance });
    }

    const balance = asset.balance?.[balanceType];
    if (!balance || (!showZeroBalance && asZeroValue(balance))) {
      return formattedZero;
    }

    return formattedAmount.formatCodecNumber(balance, asset.decimals);
  };

  const formatAssetDisplay = (asset: Nullable<AccountAsset>, options: FormatAssetBalanceOptions = {}): AssetDisplay => {
    const value = formatAssetBalance(asset, options);
    const balanceType = options.balanceType ?? BalanceType.Transferable;
    const fiat = asset ? formattedAmount.getFiatBalance(asset, balanceType) : null;

    return { value, fiat };
  };

  const formatAmountWithFiat: (
    amount: string | CodecString,
    asset: Asset | AccountAsset,
    isCodecString?: boolean
  ) => Nullable<string> = formattedAmount.getFiatAmount;

  return {
    ...formattedAmount,
    formatAssetBalance,
    formatAssetDisplay,
    formatAmountWithFiat,
    formatAmountWithSuffix,
  };
}

export type AssetFormattingComposable = ReturnType<typeof useAssetFormatting>;
