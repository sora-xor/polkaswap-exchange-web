import { FPNumber } from '@/lib/substrate/sdk';

import { POLKAMARKT_COLLATERAL_ASSET } from '../consts';

import type { CodecString } from '@/lib/substrate/sdk';

const FULL_PERCENT_CODEC = BigInt(new FPNumber('100').toCodecString());
const ZERO_CODEC = '0';
const MAX_SLIPPAGE_PERCENT = new FPNumber('10');
const NON_NEGATIVE_DECIMAL_PATTERN = /^\d+(?:\.\d+)?$/;

/**
 * Parses user-entered Polkamarkt amounts into SORA codec strings.
 */
export function parsePolkamarktAmount(value: string, decimals = POLKAMARKT_COLLATERAL_ASSET.decimals): CodecString {
  const normalized = value.trim();
  if (!normalized) return ZERO_CODEC;
  if (!/^\d+(\.\d+)?$/.test(normalized)) {
    throw new Error('Amount must be a non-negative decimal number.');
  }

  return new FPNumber(normalized, decimals).toCodecString();
}

/**
 * Formats a runtime codec amount as a compact natural amount string.
 */
export function formatPolkamarktCodec(
  value?: Nullable<CodecString>,
  decimals = POLKAMARKT_COLLATERAL_ASSET.decimals,
  precision = 4
): string {
  return FPNumber.fromCodecValue(value || ZERO_CODEC, decimals).toLocaleString(precision);
}

/**
 * Returns true when a runtime codec amount is greater than zero.
 */
export function isPositiveCodec(value?: Nullable<CodecString>): boolean {
  if (!value) return false;
  try {
    return BigInt(value) > 0n;
  } catch {
    return false;
  }
}

/**
 * Returns whether a slippage percentage is a finite decimal within the ticket's safe range.
 */
export function isValidPolkamarktSlippage(slippagePercent: string | number): boolean {
  const normalized = String(slippagePercent).trim();
  if (!NON_NEGATIVE_DECIMAL_PATTERN.test(normalized)) return false;

  const parsed = new FPNumber(normalized);
  return parsed.isFinity() && !parsed.isLtZero() && parsed.lte(MAX_SLIPPAGE_PERCENT);
}

/**
 * Round the permitted loss down to whole codec units. Rounding the output down
 * instead could discard the last unit or exceed the requested slippage.
 */
export function applySlippageMinimum(value: CodecString, slippagePercent: string | number): CodecString {
  if (!isValidPolkamarktSlippage(slippagePercent)) {
    throw new Error('Slippage must be a decimal percentage between 0 and 10.');
  }

  const amount = BigInt(value || ZERO_CODEC);
  const slippage = BigInt(new FPNumber(String(slippagePercent).trim()).toCodecString());
  return (amount - (amount * slippage) / FULL_PERCENT_CODEC).toString();
}

/**
 * Writes a codec amount as plain digits for an amount field: every decimal kept, no grouping and no exponent.
 */
export function codecToAmountInput(value: CodecString, decimals = POLKAMARKT_COLLATERAL_ASSET.decimals): string {
  const digits = BigInt(value || ZERO_CODEC)
    .toString()
    .padStart(decimals + 1, '0');
  const fraction = digits.slice(-decimals).replace(/0+$/, '');
  return `${digits.slice(0, -decimals)}${fraction && `.${fraction}`}`;
}

/**
 * Converts a codec amount to a natural string used in transaction history metadata.
 */
export function codecToNaturalString(value: CodecString, decimals = POLKAMARKT_COLLATERAL_ASSET.decimals): string {
  return FPNumber.fromCodecValue(value || ZERO_CODEC, decimals).toString();
}
