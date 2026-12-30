/** Encoded length of a signed swap, from the layout of transaction format 4 on runtime 142. */

/** `liquidityProxy.swap` with an empty source list. Amounts have a fixed width, so size and direction do not matter. */
export const SWAP_CALL_BYTES = 105;
/** Version, signer and signature with its type byte. */
const ENVELOPE_BYTES = 1 + 32 + 65;

/** Bytes of a SCALE compact integer. */
export function compactBytes(value: bigint): number {
  if (value < 0n) throw new Error('A compact integer cannot be negative');
  if (value < 1n << 6n) return 1;
  if (value < 1n << 14n) return 2;
  if (value < 1n << 30n) return 4;
  return 1 + Math.ceil(value.toString(16).length / 2);
}

export interface SwapShape {
  nonce: number;
  mortal: boolean;
  tip?: bigint;
  /** Number of entries in the list of liquidity sources. */
  sources?: number;
}

/** Encoded length of the whole signed transaction, including its length prefix. */
export function swapBytes({ nonce, mortal, tip = 0n, sources = 0 }: SwapShape): number {
  // The call without sources already holds a list length of one byte.
  const list = compactBytes(BigInt(sources)) - 1 + sources;
  const body =
    ENVELOPE_BYTES + (mortal ? 2 : 1) + compactBytes(BigInt(nonce)) + compactBytes(tip) + SWAP_CALL_BYTES + list;
  return compactBytes(BigInt(body)) + body;
}
