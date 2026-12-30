/**
 * The network fee of a swap, in base units of XOR, as the runtime computes it (`xor_fee_impls.rs` and
 * `pallets/xor-fee` at tag 4.8.15). The multiplier scales the flat part and the tip, not the length part.
 */
import { UNIT, XOR } from './amounts';
import { equal, type Check } from './verdict';

/** Flat fee class of `liquidityProxy.swap` before the multiplier: 0.0007 XOR. */
export const SWAP_BASE_FEE = 700_000_000_000_000n;
/** Length fee: 0.0000001 XOR for each encoded byte. */
export const BYTE_FEE = 100_000_000_000n;
/** `xorFee.multiplier` that the test plan sets (fixed point, 18 decimals). */
export const PLAN_MULTIPLIER = 142_856_875_128_153_322_858n;
/** `xorFee.multiplier` of mainnet at finalized block 28,834,335, as given by the coordinator. */
export const MAINNET_MULTIPLIER = 142_856_875_128_153_323_136n;
/** Value of a chain on which nobody has set the multiplier. */
export const DEFAULT_MULTIPLIER = 600_000n * UNIT;
/** The calibration of the test plan. */
export const CALIBRATION = { bytes: 208, fee: 100_020_612_589_707_326n } as const;

/** Product of a fixed-point multiplier and an integer amount, rounded down like `FixedU128::saturating_mul_int`. */
export const multiplyFixed = (multiplier: bigint, amount: bigint): bigint => (multiplier * amount) / UNIT;

export interface FeeInput {
  /** The multiplier in force in the block that charges the fee. */
  multiplier: bigint;
  /** Encoded length of the signed transaction, including its length prefix. */
  bytes: number;
  tip?: bigint;
}

/** What the source code charges for one ordinary swap. Each part is rounded down on its own. */
export function swapFee({ multiplier, bytes, tip = 0n }: FeeInput): bigint {
  if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new Error(`Not an encoded length: ${bytes}`);
  if (multiplier < 0n || tip < 0n) throw new Error('A fee needs a non-negative multiplier and tip');
  return multiplyFixed(multiplier, SWAP_BASE_FEE) + BYTE_FEE * BigInt(bytes) + multiplyFixed(multiplier, tip);
}

/** The formula as test c of the plan states it. It has no term for a tip. */
export const planFee = (bytes: number): bigint => 99_999_812_589_707_326n + BYTE_FEE * BigInt(bytes);

/** An included swap as far as its fee is concerned. */
export interface ChargedSwap {
  success: boolean;
  bytes: number;
  multiplier: bigint;
  /** Fee as the change of the account's own balance. */
  balanceFee: bigint;
  /** Fee by the events. */
  feeWithdrawn: readonly bigint[];
}

/** Difference to the plan's formula, with the tip itself added on top. The plan is falsified by one base unit. */
export const planDifference = ({ bytes, balanceFee }: ChargedSwap, tip = 0n): bigint =>
  balanceFee - planFee(bytes) - tip;

/** Test c: the fee of one swap against the plan, the source code and the event. */
export const feeChecks = (swap: ChargedSwap, tip = 0n): Check[] => [
  equal('swap succeeded', true, swap.success),
  equal(`fee by the plan's formula${tip ? ' plus the tip' : ''}`, planFee(swap.bytes) + tip, swap.balanceFee),
  equal('fee by the source code, from the multiplier in force', swapFee({ ...swap, tip }), swap.balanceFee),
  equal('fee in the event', [swap.balanceFee], swap.feeWithdrawn),
];

/** One filled swap, from the event `liquidityProxy.Exchange`. */
export interface Exchange {
  who: string;
  assetIn: string;
  assetOut: string;
  amountIn: bigint;
  amountOut: bigint;
  /** Liquidity sources that filled it. */
  sources: string[];
}

export interface FeeFromBalances {
  who: string;
  xorBefore: bigint;
  xorAfter: bigint;
  exchanges: readonly Exchange[];
  /** XOR that the same transaction sent to other accounts. */
  sent?: bigint;
}

/** Fee seen in an account's own XOR balance: everything that left it and is explained neither by a swap nor a transfer. */
export function feeFromBalances({ who, xorBefore, xorAfter, exchanges, sent = 0n }: FeeFromBalances): bigint {
  const swapped = exchanges
    .filter((exchange) => exchange.who === who)
    .reduce(
      (sum, { assetIn, assetOut, amountIn, amountOut }) =>
        sum + (assetOut === XOR ? amountOut : 0n) - (assetIn === XOR ? amountIn : 0n),
      0n
    );
  return xorBefore + swapped - sent - xorAfter;
}
