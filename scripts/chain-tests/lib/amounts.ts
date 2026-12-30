/** Assets and amounts of the local-chain tests. An amount is always a `bigint` in base units (18 decimals). */

export const XOR = '0x0200000000000000000000000000000000000000000000000000000000000000';
export const DAI = '0x0200060000000000000000000000000000000000000000000000000000000000';
export const ETH = '0x0200070000000000000000000000000000000000000000000000000000000000';
/** Polkaswap's main exchange, with XOR as the base asset. */
export const DEX_ID = 0;
export const DECIMALS = 18;
export const UNIT = 10n ** BigInt(DECIMALS);

/** Reads a decimal text such as `0.05` exactly. Refuses signs, exponents and digits below one base unit. */
export function parseAmount(text: string): bigint {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  const fraction = match?.[2] ?? '';
  if (!match || fraction.length > DECIMALS) throw new Error(`Not an exact amount: ${text}`);
  return BigInt(match[1]) * UNIT + BigInt(fraction.padEnd(DECIMALS, '0'));
}

/** Writes base units as an exact decimal text without trailing zeros. */
export function formatAmount(units: bigint): string {
  const digits = (units < 0n ? -units : units).toString().padStart(DECIMALS + 1, '0');
  const fraction = digits.slice(-DECIMALS).replace(/0+$/, '');
  return `${units < 0n ? '-' : ''}${digits.slice(0, -DECIMALS)}${fraction && `.${fraction}`}`;
}

/** `amount × numerator / denominator`, rounded down. For limits a given share above or below a quote. */
export function scaleAmount(amount: bigint, numerator: bigint, denominator: bigint): bigint {
  if (amount < 0n || numerator < 0n || denominator <= 0n) throw new Error('scaleAmount needs non-negative values');
  return (amount * numerator) / denominator;
}
