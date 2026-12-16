import { FPNumber, type CodecString } from '@/lib/substrate/math';

import type { Nullable } from '@/types/common';
import type { AccountAsset, RegisteredAccountAsset } from '@/lib/substrate/sdk/assets/types';
import type { AmountWithSuffix } from '@/types/formats';

type AssetWithBalance = AccountAsset | RegisteredAccountAsset;

const ZERO_STRING_VALUE = '0';

/** Treat blank, non-finite and zero inputs as empty for display and form checks. */
export const asZeroValue = (value: unknown): boolean => {
  const numericValue = Number(value);
  return !Number.isFinite(numericValue) || numericValue === 0;
};

const isObjectRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/**
 * Converts supported codec balance representations into a plain decimal integer string.
 * Accepts strings, bigint values, safe integer numbers, and codec-like objects
 * returned by the Polkadot API.
 */
export const normalizeCodecBalanceValue = (value: unknown): Nullable<CodecString> => {
  if (typeof value === 'bigint') {
    return value >= 0n ? value.toString() : null;
  }

  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? value.toString() : null;
  }

  if (typeof value !== 'string') {
    if (!isObjectRecord(value)) {
      return null;
    }

    const maybeToJson = value.toJSON;
    if (typeof maybeToJson === 'function') {
      const json = maybeToJson.call(value);

      if (isObjectRecord(json) && 'balance' in json) {
        return normalizeCodecBalanceValue(json.balance);
      }

      const normalizedJson = normalizeCodecBalanceValue(json);
      if (normalizedJson !== null) {
        return normalizedJson;
      }
    }

    const maybeToString = value.toString;
    if (typeof maybeToString === 'function' && maybeToString !== Object.prototype.toString) {
      return normalizeCodecBalanceValue(maybeToString.call(value));
    }

    return null;
  }

  const trimmed = value.trim();

  if (!trimmed) {
    return null;
  }

  if (/^0x[0-9a-f]+$/i.test(trimmed)) {
    try {
      return BigInt(trimmed).toString();
    } catch {
      return null;
    }
  }

  const compact = trimmed.replace(/[,\s]/g, '');

  return /^\d+$/.test(compact) ? compact : null;
};

type BalanceOptions = { internal?: boolean; isBondedBalance?: boolean };

/** Preserve missing or invalid balances so display callers can distinguish them from a real zero. */
const readAssetBalance = (
  asset: Nullable<AssetWithBalance>,
  { internal = true, isBondedBalance = false }: BalanceOptions
): Nullable<CodecString> => {
  if (!asset) return null;
  if (!internal) return 'externalBalance' in asset ? normalizeCodecBalanceValue(asset.externalBalance) : null;
  return normalizeCodecBalanceValue(isBondedBalance ? asset.balance?.bonded : asset.balance?.transferable);
};

/** Return the normalized codec balance with the existing zero fallback for arithmetic. */
export const getAssetBalance = (asset: Nullable<AssetWithBalance>, options: BalanceOptions = {}): CodecString =>
  readAssetBalance(asset, options) ?? ZERO_STRING_VALUE;

export const getAssetDecimals = (asset: Nullable<AssetWithBalance>, { internal = true } = {}): number | undefined => {
  if (!asset) return undefined;

  if (internal) return asset.decimals;
  return 'externalDecimals' in asset ? asset.externalDecimals : undefined;
};

export const formatAssetBalance = (
  asset: Nullable<AssetWithBalance>,
  { internal = true, formattedZero = '', showZeroBalance = true, isBondedBalance = false } = {}
): string => {
  const balance = readAssetBalance(asset, { internal, isBondedBalance });
  if (!balance || (!showZeroBalance && asZeroValue(balance))) return formattedZero;

  const decimals = getAssetDecimals(asset, { internal });

  return FPNumber.fromCodecValue(balance, decimals).toLocaleString();
};

export const formatAmountWithSuffix = (value: FPNumber, precision = 2): AmountWithSuffix => {
  if (value.isGtZero() && value.dp(precision).isZero()) {
    return { amount: value.toLocaleString(value.precision), suffix: '' };
  }
  const val = value.toNumber();
  const entries: Array<[number, string]> = [
    [3, 'K'],
    [6, 'M'],
    [9, 'B'],
    [12, 't'],
    [15, 'q'],
    [18, 'Q'],
  ];

  let suffix = '';
  let result = val;

  for (const [pow, symbol] of entries) {
    const res = val / Math.pow(10, pow);

    if (Math.trunc(res) > 0) {
      suffix = symbol;
      result = res;
    } else {
      break;
    }
  }

  const formatter = new Intl.NumberFormat(undefined, {
    maximumFractionDigits: precision,
    minimumFractionDigits: 0,
  });

  return {
    amount: formatter.format(Number(result.toFixed(precision))),
    suffix,
  };
};

export const isAmountValueIntegerOnly = (value: Nullable<string | number>): boolean => {
  if (value === null || value === undefined) return false;

  const normalized = String(value).trim();

  if (!normalized) return false;

  const [, decimal = ''] = normalized.split(FPNumber.DELIMITERS_CONFIG.decimal);

  return !decimal || /^0+$/.test(decimal);
};

export type AssetFormattingUtils = {
  asZeroValue: typeof asZeroValue;
  normalizeCodecBalanceValue: typeof normalizeCodecBalanceValue;
  getAssetBalance: typeof getAssetBalance;
  getAssetDecimals: typeof getAssetDecimals;
  formatAssetBalance: typeof formatAssetBalance;
  formatAmountWithSuffix: typeof formatAmountWithSuffix;
  isAmountValueIntegerOnly: typeof isAmountValueIntegerOnly;
};
