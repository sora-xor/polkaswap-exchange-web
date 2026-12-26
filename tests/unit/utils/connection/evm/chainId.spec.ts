import { describe, expect, it } from 'vitest';

import { isEvmChain, parseEvmChainId } from '@/utils/connection/evm/chainId';

describe('wallet chain IDs', () => {
  it.each([
    ['0x1', 1n],
    ['0x01', 1n],
    ['0xAA36A7', 11155111n],
    [1, 1n],
    [11155111, 11155111n],
    ['1', 1n],
    ['8217', 8217n],
  ])('reads %j, as returned by extensions, WalletConnect or in-app browsers', (value, expected) => {
    expect(parseEvmChainId(value)).toBe(expected);
    expect(isEvmChain(value, Number(expected))).toBe(true);
    expect(isEvmChain(value, Number(expected) + 1)).toBe(false);
  });

  it.each([
    null,
    undefined,
    '',
    ' ',
    '0x',
    '0x0',
    '0',
    0,
    -1,
    1.5,
    NaN,
    Infinity,
    2 ** 53,
    true,
    [1],
    { chainId: 1 },
    '-1',
    '1.0',
    '1e3',
    ' 1',
    '0x1 ',
    '0x1g',
    'eip155:1',
    `0x1${'0'.repeat(64)}`,
  ])('rejects malformed answer %j', (value) => {
    expect(() => parseEvmChainId(value)).toThrow('Invalid EVM chain ID');
    expect(isEvmChain(value, 1)).toBe(false);
  });
});
