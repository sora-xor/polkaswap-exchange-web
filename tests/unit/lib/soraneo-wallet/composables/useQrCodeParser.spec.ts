import { beforeEach, describe, expect, it, vi } from 'vitest';

const navigate = vi.hoisted(() => vi.fn());
const showAppNotification = vi.hoisted(() => vi.fn());
const walletMockState = vi.hoisted(() => ({
  assetsDataTable: {} as Record<string, unknown>,
}));

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => ({
    get assetsDataTable() {
      return walletMockState.assetsDataTable;
    },
    navigate,
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/composables/useNotification', () => ({
  useNotification: () => ({
    showAppNotification,
    t: (key: string) => key,
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/api', () => ({
  api: {
    getPublicKeyByAddress: () => 'public-key',
  },
}));

vi.mock('@/lib/soraneo-wallet/src/util', () => ({
  formatAccountAddress: (value: string) => value,
}));

import { RouteNames } from '@/lib/soraneo-wallet/src/consts';
import { useQrCodeParser } from '@/lib/soraneo-wallet/src/composables/useQrCodeParser';

describe('useQrCodeParser', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    walletMockState.assetsDataTable = {};
  });

  it('routes plain addresses through the wallet store boundary', async () => {
    const state = useQrCodeParser();

    await state.parseQrCodeValue('cnRecipient');

    expect(navigate).toHaveBeenCalledWith({
      name: RouteNames.SelectAsset,
      params: { address: 'cnRecipient' },
    });
  });

  it('routes receive-by-qr flows through the wallet store boundary', () => {
    const asset = { address: 'xor', symbol: 'XOR' } as any;
    const state = useQrCodeParser();

    state.receiveByQrCode(asset);

    expect(navigate).toHaveBeenCalledWith({
      name: RouteNames.ReceiveToken,
      params: { asset },
    });
  });

  it('preserves an exact amount in the supported receive QR format', async () => {
    const asset = { address: 'asset', decimals: 6 };
    walletMockState.assetsDataTable = { asset };
    await useQrCodeParser().parseQrCodeValue('substrate:cnRecipient:0xpublic-key:Alice:asset:9007199254740993.012345');
    expect(navigate).toHaveBeenCalledWith({
      name: RouteNames.WalletSend,
      params: { address: 'cnRecipient', asset, amount: '9007199254740993.012345' },
    });
  });

  it.each(['', ':'])('accepts payment requests without a fixed amount (%s)', async (suffix) => {
    const asset = { address: 'asset', decimals: 6 };
    walletMockState.assetsDataTable = { asset };
    await useQrCodeParser().parseQrCodeValue('substrate:cnRecipient:0xpublic-key:Alice:asset' + suffix);
    expect(navigate).toHaveBeenCalledWith({
      name: RouteNames.WalletSend,
      params: { address: 'cnRecipient', asset, amount: suffix ? '' : undefined },
    });
  });

  it.each(['asset:2:5', 'asset:1.0000001', 'asset:340282366920938463463374607431768211456', 'constructor:2'])(
    'rejects malformed or unrepresentable payment fields %s before opening Send',
    async (fields) => {
      walletMockState.assetsDataTable = { asset: { address: 'asset', decimals: 6 } };
      await useQrCodeParser().parseQrCodeValue('substrate:cnRecipient:0xpublic-key:Alice:' + fields);
      expect(navigate).not.toHaveBeenCalled();
      expect(showAppNotification).toHaveBeenCalledWith('code.invalid', 'error');
    }
  );

  it('accepts blank or positive decimal amounts and rejects unsafe numeric forms', () => {
    const state = useQrCodeParser();

    expect(() => state.checkAmount()).not.toThrow();
    expect(() => state.checkAmount('')).not.toThrow();
    expect(() => state.checkAmount('000.0100')).not.toThrow();

    for (const amount of ['0', '-1', '1e3', '1abc', ' 1', '1.', 'Infinity', 'NaN']) {
      expect(() => state.checkAmount(amount)).toThrow(`[QR Code]: Invalid amount: ${amount}`);
    }
  });
});
