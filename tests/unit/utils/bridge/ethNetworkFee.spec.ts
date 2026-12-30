import { beforeEach, describe, expect, it, vi } from 'vitest';

import { EthAssetKind } from '@/lib/substrate/sdk/bridgeProxy/eth/consts';
import { getEthNetworkFee } from '@/utils/bridge/eth/utils';

const { allowanceMock, gasPriceMock, isNativeTokenMock, contractMock } = vi.hoisted(() => ({
  allowanceMock: vi.fn(),
  gasPriceMock: vi.fn(),
  isNativeTokenMock: vi.fn(),
  contractMock: vi.fn(),
}));

vi.mock('@/utils/bridge/eth/api', () => ({ ethBridgeApi: {} }));
vi.mock('@/utils', () => import('@/utils/asset-formatting'));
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

beforeEach(() => {
  vi.resetAllMocks();
});

/** Estimate one token on the selected chain, using mocked contract and provider reads. */
function fee(outgoing = false) {
  return getEthNetworkFee(
    { externalAddress: '0xabc', externalDecimals: 18 } as Parameters<typeof getEthNetworkFee>[0],
    outgoing ? EthAssetKind.SidechainOwned : EthAssetKind.Sidechain,
    () => '0xBridge',
    '1',
    outgoing,
    'sora',
    '0xuser',
    1
  );
}

describe('getEthNetworkFee edge cases', () => {
  it('uses outgoing gas limit constants and multiplies by gas price', async () => {
    gasPriceMock.mockResolvedValue(100n);

    const result = await fee(true);

    expect(gasPriceMock).toHaveBeenCalledWith(1);
    expect(allowanceMock).not.toHaveBeenCalled();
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

    const result = await fee();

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
      const result = await fee();
      expect(gasPriceMock).toHaveBeenCalledWith(1);
      expect(populateTransaction).toHaveBeenCalledOnce();
      expect(result).toBe((limit * 10n).toString());
    }
  );
});
