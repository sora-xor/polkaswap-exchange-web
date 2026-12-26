/**
 * Reads the answer to `eth_chainId` from a wallet.
 *
 * EIP-1193 wallets normally return a hex quantity. WalletConnect, used by most mobile wallets, answers locally with a
 * JavaScript number, and some in-app browsers return a decimal string. All name the same chain, as in ethers.
 * Use this for chain IDs only: balances, nonces and gas prices must remain strict hex quantities.
 *
 * @throws when the value is not a positive integer
 */
export function parseEvmChainId(value: unknown): bigint {
  const isNumber = typeof value === 'number' && Number.isSafeInteger(value);
  const isText = typeof value === 'string' && /^(?:0x[0-9a-f]{1,64}|\d{1,78})$/i.test(value);
  const chainId = isNumber || isText ? BigInt(value) : 0n;
  if (chainId <= 0n) throw new Error('Invalid EVM chain ID');

  return chainId;
}

/** Whether a wallet's `eth_chainId` answer names the expected chain. Malformed answers never match. */
export function isEvmChain(value: unknown, expected: number): boolean {
  try {
    return parseEvmChainId(value) === BigInt(expected);
  } catch {
    return false;
  }
}
