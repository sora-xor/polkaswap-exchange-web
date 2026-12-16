/** SORA v2 XYK deposit calculations. Pass balances in codec units, with the DEX base asset first. */
import { FPNumber, type NumberLike } from '@/lib/substrate/math';

import { MAX_POOL_BALANCE, withdrawalMinimum as depositMinimum } from './withdrawal';

/** Deposits use the same whole-unit slippage allowance as withdrawals. */
export { depositMinimum };

/** The runtime requires this much base currency for a new pool or a new provider. */
export const MIN_BASE_DEPOSIT = 700_000_000_000_000n;
const FIXED_SCALE = 10n ** 18n;
const MIN_LIQUIDITY = 1_000n;

/** Parse a positive deposit without rounding away fractional units or accepting indivisible assets. */
export function depositUnits(amount: NumberLike, decimals: number): bigint {
  if (!Number.isInteger(decimals) || decimals < 1 || decimals > 18) return 0n;
  const match = /^(\d{1,39})(?:\.(\d{0,18})0*)?$/.exec(String(amount));
  if (!match || /[1-9]/.test((match[2] ?? '').slice(decimals))) return 0n;
  const normalized = `${match[1]}.${match[2] || '0'}`;
  const units = BigInt(FPNumber.fromNatural(normalized, decimals).toCodecString());
  return units <= MAX_POOL_BALANCE ? units : 0n;
}

/** FixedWrapper256 truncates the product to 18 fractional places before the division. */
function fixedRatio(amount: bigint, multiplier: bigint, divisor: bigint): bigint {
  return (((amount * multiplier) / FIXED_SCALE) * FIXED_SCALE) / divisor;
}

/** Infer the other desired amount using the pallet's calculate_quote operation. */
export function depositCounterpart(desired: bigint, reserve: bigint, otherReserve: bigint): bigint {
  if ([desired, reserve, otherReserve].some((value) => value <= 0n || value > MAX_POOL_BALANCE)) return 0n;
  const units = fixedRatio(desired, otherReserve, reserve);
  return units <= MAX_POOL_BALANCE ? units : 0n;
}

/** Integer Newton iteration for the pallet's per-asset fixed-point square root. */
function fixedSqrt(amount: bigint): bigint {
  const scaled = amount * FIXED_SCALE;
  let root = scaled;
  let next = (root + 1n) / 2n;
  while (next < root) {
    root = next;
    next = (root + scaled / root) / 2n;
  }
  return root;
}

/** Quote the pallet's optimal deposit and marker issuance before applying user slippage bounds. */
export function depositQuote(base: bigint, target: bigint, reserveBase: bigint, reserveTarget: bigint, supply: bigint) {
  if (base <= 0n || target <= 0n || base > MAX_POOL_BALANCE || target > MAX_POOL_BALANCE) return null;
  if (!reserveBase && !reserveTarget) {
    if (supply || base < MIN_BASE_DEPOSIT) return null;
    const minted = (fixedSqrt(base) * fixedSqrt(target)) / FIXED_SCALE - MIN_LIQUIDITY;
    return { base, target, minted };
  }
  const issuance = supply + MIN_LIQUIDITY;
  if (supply <= 0n || issuance > MAX_POOL_BALANCE || reserveBase <= 0n || reserveTarget <= 0n) return null;
  const optimalBase = fixedRatio(target, reserveBase, reserveTarget);
  const optimalTarget = fixedRatio(base, reserveTarget, reserveBase);
  if (optimalBase > MAX_POOL_BALANCE || optimalTarget > MAX_POOL_BALANCE) return null;
  const actualBase = optimalTarget <= target ? base : optimalBase;
  const actualTarget = optimalTarget <= target ? optimalTarget : target;
  if (
    actualBase > base ||
    reserveBase + actualBase > MAX_POOL_BALANCE ||
    reserveTarget + actualTarget > MAX_POOL_BALANCE
  ) {
    return null;
  }
  const lhs = fixedRatio(actualBase, issuance, reserveBase);
  const rhs = fixedRatio(actualTarget, issuance, reserveTarget);
  const minted = lhs < rhs ? lhs : rhs;
  if (!minted || lhs > MAX_POOL_BALANCE || rhs > MAX_POOL_BALANCE || supply + minted > MAX_POOL_BALANCE) return null;
  return { base: actualBase, target: actualTarget, minted };
}

/** Return a usable quote only when the optimal amounts satisfy both submitted minimum bounds. */
export function checkedDepositQuote(
  base: bigint,
  target: bigint,
  reserveBase: bigint,
  reserveTarget: bigint,
  supply: bigint,
  slippagePercent: NumberLike
) {
  const quote = depositQuote(base, target, reserveBase, reserveTarget, supply);
  if (!quote) return null;
  const minimumBase = depositMinimum(base, slippagePercent);
  const minimumTarget = depositMinimum(target, slippagePercent);
  if (!minimumBase || !minimumTarget || quote.base < minimumBase || quote.target < minimumTarget) return null;
  return { ...quote, minimumBase, minimumTarget };
}
