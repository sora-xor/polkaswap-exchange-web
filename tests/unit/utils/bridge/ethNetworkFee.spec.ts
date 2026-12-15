import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const allowanceMock = vi.fn();
const gasPriceMock = vi.fn();
const isNativeTokenMock = vi.fn();
const contractMock = vi.fn();

vi.mock('@/lib/substrate/sdk', async () => {
  const { FPNumber } = await import('@/lib/substrate/math');
  class MockStorage {
    constructor(_: string) {}
    set() {}
    get() {
      return null;
    }
    remove() {}
  }

  return {
    FPNumber,
    Storage: MockStorage,
    api: {
      setStorage: vi.fn(),
      shouldPairBeLocked: false,
      initKeyring: vi.fn(),
    },
    connection: {},
    Operation: {
      SwapAndSend: 'SwapAndSend',
      Transfer: 'Transfer',
      VestedTransfer: 'VestedTransfer',
      SwapTransferBatch: 'SwapTransferBatch',
      Mint: 'Mint',
    },
    TransactionStatus: {
      Finalized: 'Finalized',
      Pending: 'Pending',
      Failed: 'Failed',
    },
  };
});
vi.mock('@/lib/substrate/sdk/bridgeProxy/consts', () => ({
  BridgeTxStatus: { Ready: 'Ready', Pending: 'Pending', Failed: 'Failed' },
  BridgeNetworkType: { Eth: 'Eth', Evm: 'Evm', Sub: 'Sub' },
  BridgeTxDirection: { Outgoing: 'Outgoing', Incoming: 'Incoming' },
  EthCurrencyType: { TokenAddress: 'tokenAddress' },
}));
vi.mock('@/lib/substrate/sdk/bridgeProxy/eth/consts', () => ({
  EthAssetKind: { SidechainOwned: 'SidechainOwned', Thischain: 'Thischain', Sidechain: 'Sidechain' },
}));
vi.mock('@/lib/substrate/sdk/bridgeProxy/evm/consts', () => ({ EvmNetworkId: { EthereumMainnet: 1 } }));
vi.mock('@tests/stubs/walletRuntime', async () => {
  const { createWalletMock, withWalletMock } = await import('@tests/stubs/createWalletMock');
  const wallet = createWalletMock();

  return withWalletMock(wallet, {
    WALLET_CONSTS: {
      ...wallet.WALLET_CONSTS,
      ETH_BRIDGE_STATES: {
        ...(wallet.WALLET_CONSTS?.ETH_BRIDGE_STATES ?? {}),
        INITIAL: 0,
      },
    },
  });
});
vi.mock('@/utils/bridge/eth/api', () => ({ ethBridgeApi: {} }));
vi.mock('@/utils', () => ({ asZeroValue: (value: string) => Number(value) === 0 }));
vi.mock('@/utils/ethers-util', () => ({
  default: {
    accountAddressToHex: () => '0x' + '11'.repeat(32),
    getContract: contractMock,
    getAllowance: allowanceMock,
    getEvmGasPrice: gasPriceMock,
    isNativeEvmTokenAddress: isNativeTokenMock,
    calcEvmFee: (price: bigint, limit: bigint) => (price * limit).toString(),
  },
}));

let ethUtils: typeof import('@/utils/bridge/eth/utils');
let EthAssetKind: typeof import('@/lib/substrate/sdk/bridgeProxy/eth/consts').EthAssetKind;

beforeAll(async () => {
  ethUtils = await import('@/utils/bridge/eth/utils');
  ({ EthAssetKind } = await import('@/lib/substrate/sdk/bridgeProxy/eth/consts'));
});

afterEach(() => {
  vi.restoreAllMocks();
  contractMock.mockReset();
  allowanceMock.mockReset();
  gasPriceMock.mockReset();
  isNativeTokenMock.mockReset();
});

describe('getEthNetworkFee edge cases', () => {
  it('uses outgoing gas limit constants and multiplies by gas price', async () => {
    gasPriceMock.mockResolvedValue(100n);

    const result = await ethUtils.getEthNetworkFee(
      {
        externalAddress: '0x123',
        externalDecimals: 18,
      } as any,
      EthAssetKind.SidechainOwned,
      () => '0xBridge',
      '1',
      true,
      'sora',
      'evm'
    );

    expect(result).toBe((211000n * 100n).toString());
  });

  it('falls back to predefined gas limit when estimation fails for incoming transfer', async () => {
    allowanceMock.mockResolvedValue('0');
    isNativeTokenMock.mockReturnValue(false);
    gasPriceMock.mockResolvedValue(50n);

    const estimateGas = vi.fn().mockRejectedValue(new Error('fail'));
    contractMock.mockResolvedValue({
      runner: { estimateGas },
      sendERC20ToSidechain: { populateTransaction: vi.fn().mockResolvedValue({}) },
    });

    const result = await ethUtils.getEthNetworkFee(
      {
        externalAddress: '0xabc',
        externalDecimals: 18,
      } as any,
      EthAssetKind.Sidechain,
      () => '0xBridge',
      '1',
      false,
      'sora',
      '0xuser'
    );

    expect(estimateGas).toHaveBeenCalledOnce();
    expect(result).toBe(((53000n + 45000n) * 50n).toString());
  });

  it.each([
    [null, true, null, 26093n],
    [{}, false, '0', 53000n + 45000n],
    [{ estimateGas: async () => undefined }, false, '1', 53000n],
    [{ estimateGas: async () => 0n }, false, '1', 53000n],
    [{ estimateGas: async () => -1n }, false, '1', 53000n],
    [{ estimateGas: async () => 1n << 256n }, false, '1', 53000n],
    [{ estimateGas: async () => 87000n }, false, '0.999999999999999999', 87000n + 45000n],
  ] as const)(
    'uses the deposit gas limit for runner %o on native=%s with allowance %s',
    async (runner, native, allowance, limit) => {
      allowanceMock.mockResolvedValue(allowance);
      gasPriceMock.mockResolvedValue(10n);
      isNativeTokenMock.mockReturnValue(native);
      const populateTransaction = vi.fn().mockResolvedValue({});
      contractMock.mockResolvedValue({
        runner,
        [native ? 'sendEthToSidechain' : 'sendERC20ToSidechain']: { populateTransaction },
      });
      const result = await ethUtils.getEthNetworkFee(
        { externalAddress: '0xabc', externalDecimals: 18 } as Parameters<typeof ethUtils.getEthNetworkFee>[0],
        EthAssetKind.Sidechain,
        () => '0xBridge',
        '1',
        false,
        'sora',
        '0xuser'
      );
      expect(populateTransaction).toHaveBeenCalledOnce();
      expect(result).toBe((limit * 10n).toString());
    }
  );
});
