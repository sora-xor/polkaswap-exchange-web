/** SORA v2 represents reserve balances and pool token issuance as u128 values. */
export const MAX_POOL_BALANCE = (1n << 128n) - 1n;
const FIXED_SCALE = 10n ** 18n;
const MIN_LIQUIDITY = 1_000n;

/**
 * Mirror the SORA v2 XYK pallet in codec units. Only a partial burn includes
 * locked liquidity, and FixedWrapper256 truncates the product before division.
 */
export function withdrawalOutput(burn: bigint, reserve: bigint, supply: bigint): bigint {
  if (burn <= 0n || burn > supply || reserve <= 0n || reserve > MAX_POOL_BALANCE || supply > MAX_POOL_BALANCE) {
    return 0n;
  }
  if (burn === supply) return reserve;
  const product = (reserve * burn) / FIXED_SCALE;
  return (product * FIXED_SCALE) / (supply + MIN_LIQUIDITY);
}

/** Subtract only whole codec units of permitted loss for a slippage tolerance of 0.01–10 percent. */
export function withdrawalMinimum(output: bigint, slippagePercent: string | number): bigint {
  if (output <= 0n || output > MAX_POOL_BALANCE) return 0n;
  const match = /^(\d{1,2})(?:\.(\d{0,18})0*)?$/.exec(String(slippagePercent));
  if (!match) return 0n;
  const rate = BigInt(match[1]) * FIXED_SCALE + BigInt((match[2] ?? '').padEnd(18, '0'));
  if (rate < FIXED_SCALE / 100n || rate > 10n * FIXED_SCALE) return 0n;
  return output - (output * rate) / (100n * FIXED_SCALE);
}
