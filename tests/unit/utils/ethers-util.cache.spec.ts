import { JsonRpcProvider, JsonRpcSigner, type BrowserProvider, type Contract } from 'ethers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ethersUtil from '@/utils/ethers-util';
import { IPFS_GATEWAY_BASE_URL } from '@/utils/ipfs';

const token = '0x00000000000000000000000000000000000000c3';
const rpc = {
  send: vi.fn(),
  getSigner: vi.fn(),
  getNetwork: vi.fn(async () => ({ chainId: 1 })),
  estimateGas: vi.fn(async () => 100000n),
  getRpcTransaction: JsonRpcProvider.prototype.getRpcTransaction,
};
const testProvider = rpc as unknown as BrowserProvider;

beforeEach(() => {
  vi.resetAllMocks();
  ethersUtil.__clearTokenDecimalsCache();
  ethersUtil.__setTestEthersProvider(testProvider);
});

afterEach(() => {
  vi.useRealTimers();
  ethersUtil.__resetTestEthersProvider();
  ethersUtil.__resetContractFactory();
  localStorage.removeItem('dexSettings.evmNetwork');
});

describe('ethers-util memoization and TTL', () => {
  it.each([
    ['ipfs://QmToken/logo.png', `${IPFS_GATEWAY_BASE_URL}/ipfs/QmToken/logo.png`],
    ['https://dweb.link/ipfs/QmToken/logo.png', `${IPFS_GATEWAY_BASE_URL}/ipfs/QmToken/logo.png`],
    ['https://dedicated.example/ipfs/QmToken/logo.png', 'https://dedicated.example/ipfs/QmToken/logo.png'],
  ])('addToken passes the migrated or maintained logo URL to the wallet: %s', async (image, expected) => {
    const request = vi.fn().mockResolvedValue(true);
    ethersUtil.__setTestEthersProvider(testProvider, { request });

    await ethersUtil.addToken('0xToken', 'TOKEN', 18, image);

    expect(request).toHaveBeenCalledWith({
      method: 'wallet_watchAsset',
      params: {
        type: 'ERC20',
        options: { address: '0xToken', symbol: 'TOKEN', decimals: 18, image: expected },
      },
    });
  });

  it('refuses a cached or fresh gas price when the wallet differs from the selected chain', async () => {
    rpc.send.mockImplementation((method: string) => (method === 'eth_chainId' ? '0x1' : '0xa'));
    await expect(ethersUtil.getEvmGasPrice(5)).rejects.toThrow(/different network/);
    await expect(ethersUtil.getEvmGasPrice(1)).resolves.toBe(1_500_000_013n);
    await expect(ethersUtil.getEvmGasPrice(5)).rejects.toThrow(/different network/);
  });

  // WalletConnect answers eth_chainId itself with a JavaScript number. Its other reads are hex quantities.
  it.each([
    ['WalletConnect number', 1],
    ['decimal string', '1'],
    ['padded hex', '0x01'],
  ])('estimates the gas price when the wallet reports its chain as a %s', async (_, chainId) => {
    rpc.send.mockImplementation((method: string) => (method === 'eth_chainId' ? chainId : '0xa'));
    await expect(ethersUtil.getEvmGasPrice(1)).resolves.toBe(1_500_000_013n);
    await expect(ethersUtil.getEvmGasPrice(5)).rejects.toThrow(/different network/);
  });

  it('getEvmGasPrice caches result within TTL', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(0));

    const gas = vi.fn().mockResolvedValue('0x3b9aca00');
    rpc.send.mockImplementation((method: string) => (method === 'eth_chainId' ? '0x1' : gas()));

    const gp1 = await ethersUtil.getEvmGasPrice();
    const gp2 = await ethersUtil.getEvmGasPrice();
    expect(gas).toHaveBeenCalledTimes(1);
    expect(gp1).toBe(2_855_000_000n);
    expect(gp2).toBe(gp1);

    // Advance time beyond TTL (5s) to force refresh
    vi.setSystemTime(new Date(6000));
    const gp3 = await ethersUtil.getEvmGasPrice();
    expect(gas).toHaveBeenCalledTimes(2);
    expect(typeof gp3).toBe('bigint');
  });

  it('preserves every gas price bit beyond the safe integer range', async () => {
    const wei = 0x20000000000001n;
    rpc.send.mockImplementation((method: string) => (method === 'eth_chainId' ? '0x1' : '0x20000000000001'));
    await expect(ethersUtil.getEvmGasPrice()).resolves.toBe((wei * 1355n) / 1000n + 1_500_000_000n);
    expect(rpc.send).toHaveBeenCalledWith('eth_gasPrice', []);
  });

  it.each([
    null,
    undefined,
    15,
    1n,
    '10',
    '0x',
    '0x0',
    '0x01',
    '0x-1',
    '0x1g',
    ' 0x1',
    '0x1 ',
    '0x1.5',
    '0x1' + '0'.repeat(64),
    '0x' + 'f'.repeat(64),
  ])('rejects an invalid or overflowing gas price %s without caching it', async (invalid) => {
    const gas = vi.fn().mockResolvedValueOnce(invalid).mockResolvedValueOnce('0xA');
    rpc.send.mockImplementation((method: string) => (method === 'eth_chainId' ? '0x1' : gas()));
    await expect(ethersUtil.getEvmGasPrice()).rejects.toThrow();
    await expect(ethersUtil.getEvmGasPrice()).resolves.toBe(1_500_000_013n);
    expect(gas).toHaveBeenCalledTimes(2);
  });

  it('rechecks chain and provider identity even with a warm quote', async () => {
    let chainId = '0x1';
    const gas = vi.fn().mockResolvedValueOnce('0xA').mockResolvedValueOnce('0x14').mockResolvedValueOnce('0x1E');
    rpc.send.mockImplementation((method: string) => (method === 'eth_chainId' ? chainId : gas()));
    await expect(ethersUtil.getEvmGasPrice()).resolves.toBe(1_500_000_013n);
    chainId = '0xaa36a7';
    await expect(ethersUtil.getEvmGasPrice()).resolves.toBe(1_500_000_027n);
    ethersUtil.__setTestEthersProvider({ ...rpc } as unknown as BrowserProvider);
    await expect(ethersUtil.getEvmGasPrice()).resolves.toBe(1_500_000_040n);
    ethersUtil.__resetTestEthersProvider();
    await expect(ethersUtil.getEvmGasPrice()).rejects.toThrow();
  });

  it('rejects a chain switch during eth_gasPrice without a wallet event', async () => {
    let chainId = '0x1';
    rpc.send.mockImplementation((method: string) => {
      if (method === 'eth_chainId') return chainId;
      chainId = '0xaa36a7';
      return '0xA';
    });
    await expect(ethersUtil.getEvmGasPrice()).rejects.toThrow();
    await expect(ethersUtil.getEvmGasPrice()).resolves.toBe(1_500_000_013n);
  });

  it('discards a stale provider response after a new provider has quoted on the same chain', async () => {
    const oldPrice = Promise.withResolvers<string>();
    const gas = vi.fn().mockReturnValueOnce(oldPrice.promise).mockResolvedValue('0x14');
    rpc.send.mockImplementation((method: string) => (method === 'eth_chainId' ? '0x1' : gas()));
    const pending = ethersUtil.getEvmGasPrice();
    await vi.waitFor(() => expect(gas).toHaveBeenCalledTimes(1));
    ethersUtil.__setTestEthersProvider({ ...rpc } as unknown as BrowserProvider);
    await expect(ethersUtil.getEvmGasPrice()).resolves.toBe(1_500_000_027n);
    oldPrice.resolve('0xA');
    await expect(pending).rejects.toThrow();
    await expect(ethersUtil.getEvmGasPrice()).resolves.toBe(1_500_000_027n);
    expect(gas).toHaveBeenCalledTimes(2);
  });

  it('invalidates a quote after switching away and back or disconnecting, and removes event handlers', async () => {
    const events = new Map<string, (value: unknown) => void>();
    const raw = { on: events.set.bind(events), off: events.delete.bind(events) };
    ethersUtil.__setTestEthersProvider(testProvider, raw);
    const handlers = { onAccountChange: vi.fn(), onNetworkChange: vi.fn(), onDisconnect: vi.fn() };
    const stop = await ethersUtil.watchEthereum(handlers);
    const gas = vi.fn().mockResolvedValueOnce('0xA').mockResolvedValueOnce('0x14').mockResolvedValueOnce('0x1E');
    rpc.send.mockImplementation((method: string) => (method === 'eth_chainId' ? '0x1' : gas()));
    await expect(ethersUtil.getEvmGasPrice()).resolves.toBe(1_500_000_013n);
    events.get('chainChanged')?.('0xaa36a7');
    events.get('chainChanged')?.('0x1');
    expect(handlers.onNetworkChange).toHaveBeenLastCalledWith('0x1');
    await expect(ethersUtil.getEvmGasPrice()).resolves.toBe(1_500_000_027n);
    events.get('disconnect')?.({ code: 1013 });
    expect(handlers.onDisconnect).toHaveBeenCalledWith({ code: 1013 });
    await expect(ethersUtil.getEvmGasPrice()).resolves.toBe(1_500_000_040n);
    stop();
    expect(events.size).toBe(0);
  });

  it('binds ERC20 approval to the selected account after an account switch', async () => {
    const firstAddress = '0x00000000000000000000000000000000000000a1';
    const selectedAddress = '0x00000000000000000000000000000000000000b2';
    const spender = '0x00000000000000000000000000000000000000d4';
    const firstSigner = new JsonRpcSigner(testProvider, firstAddress);
    const selectedSigner = new JsonRpcSigner(testProvider, selectedAddress);
    rpc.getSigner.mockResolvedValue(firstSigner);
    const first = await ethersUtil.getTokenContract(token);
    rpc.getSigner.mockResolvedValue(selectedSigner);
    const selected = await ethersUtil.getTokenContract(token);
    expect(selected).not.toBe(first);
    expect(selected.runner).toBe(selectedSigner);
    // Retain ethers' real from-address validation while keeping all RPCs mocked.
    rpc.send.mockResolvedValueOnce(`0x${'ab'.repeat(32)}`);
    const prepared = await selected.approve.populateTransaction(spender, 100n, { from: selectedAddress, chainId: 1 });
    await expect(selectedSigner.sendUncheckedTransaction(prepared)).resolves.toBe(`0x${'ab'.repeat(32)}`);
    expect(rpc.send).toHaveBeenLastCalledWith('eth_sendTransaction', [
      expect.objectContaining({
        from: selectedAddress,
        to: token,
        chainId: '0x1',
      }),
    ]);
  });

  it.each(['same', 'replacement'])('binds fresh ERC20 contracts to the %s provider', async (mode) => {
    const signer = new JsonRpcSigner(testProvider, '0x00000000000000000000000000000000000000a1');
    rpc.getSigner.mockResolvedValue(signer);
    const first = await ethersUtil.getTokenContract(token);
    const replacement = { ...rpc, getSigner: vi.fn() } as unknown as BrowserProvider;
    const current = mode === 'replacement' ? new JsonRpcSigner(replacement, signer.address) : signer;
    if (mode === 'replacement') {
      vi.mocked(replacement.getSigner).mockResolvedValue(current);
      ethersUtil.__setTestEthersProvider(replacement);
    }

    const second = await ethersUtil.getTokenContract(token);
    expect(first.runner).toBe(signer);
    expect(second.runner).toBe(current);
    expect(second).not.toBe(first);
    expect(rpc.getSigner).toHaveBeenCalledTimes(mode === 'replacement' ? 1 : 2);
  });

  it('falls back safely when the selected network cache is corrupt', () => {
    localStorage.setItem('dexSettings.evmNetwork', '{');
    expect(ethersUtil.getSelectedNetwork()).toBeNull();

    localStorage.setItem('dexSettings.evmNetwork', '[]');
    expect(ethersUtil.getSelectedNetwork()).toBeNull();

    localStorage.setItem('dexSettings.evmNetwork', '8453');
    expect(ethersUtil.getSelectedNetwork()).toBe(8453);
  });

  it('getTokenDecimals is memoized and avoids extra RPCs', async () => {
    const decimalsFn = vi.fn(async () => 6n);
    ethersUtil.__setContractFactory(() => ({ decimals: decimalsFn }) as unknown as Contract);

    const d1 = await ethersUtil.getTokenDecimals('0xDeCaf');

    ethersUtil.__setContractFactory(() => {
      throw new Error('decimals should be cached');
    });

    const d2 = await ethersUtil.getTokenDecimals('0xdecaf');

    expect(decimalsFn).toHaveBeenCalledTimes(1);
    expect(d1).toBe(6);
    expect(d2).toBe(6);
  });

  it.each(['synchronous', 'async'])('tolerates %s wallet disconnect failures', async (mode) => {
    const failure = new Error('Please call connect() before enable()');
    const disconnect = vi.fn(() => {
      if (mode === 'synchronous') throw failure;
      return Promise.reject(failure);
    });
    ethersUtil.__setTestEthersProvider(testProvider, { disconnect });

    expect(() => ethersUtil.disconnectEvmProvider()).not.toThrow();
    await Promise.resolve();
    expect(disconnect).toHaveBeenCalledOnce();
  });
});
