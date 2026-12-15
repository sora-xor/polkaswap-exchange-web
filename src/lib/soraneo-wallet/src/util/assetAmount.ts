import { FPNumber } from '@/lib/substrate/math';
import { MaxTotalSupply } from '@/lib/substrate/sdk/assets/consts';

const maxBalance = (1n << 128n) - 1n;

/** Validate the unsigned chain balance before FPNumber can strip punctuation from it. */
export function isBalanceCodec(value: unknown): value is string {
  return typeof value === 'string' && /^\d{1,39}$/.test(value) && BigInt(value) <= maxBalance;
}

/** Parse a positive natural amount without truncating fractional base units or overflowing Balance. */
export function parseAssetAmount(value: string, decimals: number): FPNumber | null {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > FPNumber.DEFAULT_PRECISION) return null;
  const match = /^(\d+)(?:\.(\d*))?$/.exec(value);
  if (!match || /[1-9]/.test((match[2] ?? '').slice(decimals))) return null;
  const amount = FPNumber.fromNatural(value, decimals);
  return amount.isGtZero() && isBalanceCodec(amount.toCodecString()) ? amount : null;
}

/** Require a representable initial supply within the token creation limit. */
export function parseTokenSupply(value: string, decimals: number): FPNumber | null {
  const supply = parseAssetAmount(value, decimals);
  return supply && FPNumber.lte(supply, FPNumber.fromNatural(MaxTotalSupply, decimals)) ? supply : null;
}
