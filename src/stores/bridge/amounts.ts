import { FPNumber } from '@/lib/substrate/sdk';

import type { CodecString } from '@/lib/substrate/sdk';
import type { RegisteredAccountAsset } from '@/lib/substrate/sdk/assets/types';
import type { SwapQuote } from '@/lib/substrate/liquidity-proxy/types';
import type { Nullable } from '@/types/common';

export type BridgeCounterAmountParams = {
  value?: Nullable<string>;
  externalTransferFee: CodecString;
  externalDecimals?: number;
  isEthDenominatedAsset: boolean;
  isSoraToEvm: boolean;
  denominator: string | number | FPNumber;
};

/** Both sides of the form must be representable at the coarser of the two network precisions. */
export const getBridgeAmountDecimals = (
  asset?: Nullable<Pick<RegisteredAccountAsset, 'decimals' | 'externalDecimals'>>
): number =>
  Math.min(asset?.decimals ?? FPNumber.DEFAULT_PRECISION, asset?.externalDecimals ?? FPNumber.DEFAULT_PRECISION);

/** Check the original digits before FPNumber can drop dust. Empty drafts and trailing zeroes are harmless. */
export const hasBridgeAmountPrecision = (amount: Nullable<string> | undefined, decimals: number): boolean => {
  if (amount == null || amount === '') return true;
  if (!Number.isSafeInteger(decimals) || decimals < 0 || !/^\d+(?:\.\d*)?$/.test(amount)) return false;

  const fraction = amount.split('.')[1] ?? '';
  return !/[1-9]/.test(fraction.slice(decimals));
};

/**
 * Checks whether a user-entered bridge amount is finite and greater than zero.
 */
export const isPositiveFiniteBridgeAmount = (amount?: Nullable<string>): boolean => {
  const normalized = amount?.trim();

  if (!normalized) return false;

  const value = new FPNumber(normalized);

  return value.isFinity() && value.isGtZero();
};

/**
 * Rejects invalid transaction amounts before they reach wallet signing helpers.
 */
export const assertPositiveBridgeTransactionAmount = (amount: string): void => {
  const value = new FPNumber(amount);

  if (!value.isFinity() || !value.isGtZero()) {
    throw new Error('TX amount must be greater than zero!');
  }
};

/**
 * Converts the USD transfer limit into the selected bridge asset amount.
 */
export const calculateBridgeOutgoingMaxLimit = (
  limitAsset: string,
  referenceAsset: string,
  usdLimit: CodecString,
  quote: SwapQuote
): Nullable<FPNumber> => {
  const outgoingLimitUSD = FPNumber.fromCodecValue(usdLimit);

  if (outgoingLimitUSD.isZero() || limitAsset === referenceAsset) return outgoingLimitUSD;

  try {
    const quoteAmount = FPNumber.ONE;
    const {
      result: { amount },
    } = quote(limitAsset, referenceAsset, quoteAmount.toString(), false, [], false);
    const assetPriceUSD = FPNumber.fromCodecValue(amount);

    if (!assetPriceUSD.isFinity() || assetPriceUSD.isZero()) return null;

    return outgoingLimitUSD.div(assetPriceUSD);
  } catch (error) {
    console.error(error);
    return null;
  }
};

const positiveOrZero = (value: FPNumber): FPNumber => {
  return FPNumber.isGreaterThan(value, FPNumber.ZERO) ? value : FPNumber.ZERO;
};

const resolveExternalTransferFee = (externalTransferFee: CodecString, externalDecimals?: number): FPNumber => {
  return FPNumber.fromCodecValue(externalTransferFee, externalDecimals);
};

const resolveDenominator = (denominator: BridgeCounterAmountParams['denominator']): FPNumber => {
  return new FPNumber(denominator || 1);
};

/**
 * Calculates the receive field after the user edits the send field.
 */
export const calculateBridgeReceivedAmount = ({
  value,
  externalTransferFee,
  externalDecimals,
  isEthDenominatedAsset,
  isSoraToEvm,
  denominator,
}: BridgeCounterAmountParams): string => {
  if (!value) return '';

  const sent = new FPNumber(value);
  const fee = resolveExternalTransferFee(externalTransferFee, externalDecimals);
  let received = positiveOrZero(sent.sub(fee));

  if (isEthDenominatedAsset) {
    const denomination = resolveDenominator(denominator);
    received = isSoraToEvm ? received.mul(denomination) : received.div(denomination);
  }

  return received.toString();
};

/**
 * Calculates the send field after the user edits the receive field.
 */
export const calculateBridgeSendAmount = ({
  value,
  externalTransferFee,
  externalDecimals,
  isEthDenominatedAsset,
  isSoraToEvm,
  denominator,
}: BridgeCounterAmountParams): string => {
  if (!value) return '';

  const received = new FPNumber(value);
  const fee = resolveExternalTransferFee(externalTransferFee, externalDecimals);
  let sent = positiveOrZero(received.add(fee));

  if (isEthDenominatedAsset) {
    const denomination = resolveDenominator(denominator);
    sent = isSoraToEvm ? sent.div(denomination) : sent.mul(denomination);
  }

  return sent.toString();
};
