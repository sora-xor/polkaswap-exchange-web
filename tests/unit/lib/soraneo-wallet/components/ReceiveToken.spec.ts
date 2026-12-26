import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const navigate = vi.hoisted(() => vi.fn());
const svgSaveAs = vi.hoisted(() => vi.fn());
const previousRoute = vi.hoisted(() => vi.fn<() => string | null>());
const account = vi.hoisted(() => ({ address: 'account-address', name: 'Primary' }));
const asset = vi.hoisted(() => ({ address: 'asset-address', symbol: 'XOR', decimals: 18 }));

vi.mock('@/platform/wallet/navigation', () => ({
  getWalletCurrentParams: () => ({ asset }),
  getWalletPreviousRoute: previousRoute,
  getWalletPreviousParams: () => ({ assetId: 'asset-address' }),
}));

vi.mock('@zxing/browser', () => ({
  BrowserQRCodeSvgWriter: class {
    /** Represent the payload on an SVG so the download test can inspect the most recent render. */
    write(value: string) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('data-value', value);
      return svg;
    }
  },
}));

vi.mock('@/lib/soraneo-wallet/src/util/image', () => ({ svgSaveAs, IMAGE_EXTENSIONS: { JPEG: '.jpeg' } }));

vi.mock('@/lib/soraneo-wallet/src/api', () => ({
  api: {
    getPublicKeyByAddress: vi.fn(() => 'abcd'),
  },
}));

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => ({
    account,
    navigate,
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/composables/useNotification', () => ({
  useNotification: () => ({
    t: (key: string) => key,
    withAppNotification: vi.fn((handler: () => Promise<unknown>) => handler()),
  }),
}));

import ReceiveToken from '@/lib/soraneo-wallet/src/components/ReceiveToken.vue';
import { RouteNames } from '@/lib/soraneo-wallet/src/consts';
import SFloatInput from '@/lib/soramitsu-ui/components/Input/SFloatInput.vue';
import { FPNumber } from '@/lib/substrate/sdk';

/** Mount the real numeric input and QR renderer, with wallet actions and external output stubbed. */
function mountReceiveToken() {
  return mount(ReceiveToken, {
    global: {
      components: { SFloatInput },
      stubs: {
        WalletBase: { template: '<section><slot name="actions" /><slot /></section>' },
        WalletAccount: true,
        SButton: { template: '<button><slot /></button>' },
        SIcon: true,
        TokenLogo: true,
      },
    },
  });
}

describe('Wallet ReceiveToken', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    previousRoute.mockReturnValue(RouteNames.Wallet);
    account.name = 'Primary';
    asset.decimals = 18;
  });

  it('keeps the requested amount exact when a comma-decimal field loses focus', async () => {
    const original = { ...FPNumber.DELIMITERS_CONFIG };
    Object.assign(FPNumber.DELIMITERS_CONFIG, { decimal: ',', thousand: '.' });
    const wrapper = mountReceiveToken();
    try {
      const input = wrapper.get('input');
      await input.trigger('focus');
      await input.setValue('1,25');
      expect(wrapper.get('svg').attributes('data-value')).toMatch(/:1\.25$/);
      await input.trigger('blur');
      expect(wrapper.get('svg').attributes('data-value')).toMatch(/:1\.25$/);
    } finally {
      Object.assign(FPNumber.DELIMITERS_CONFIG, original);
      wrapper.unmount();
    }
  });

  it('downloads the latest rendered request with one account-name field and exact amounts', async () => {
    account.name = 'Primary: savings';
    const wrapper = mountReceiveToken();
    try {
      await wrapper.get('input').setValue('0.000000000000000001');
      const svg = wrapper.get('svg');
      await wrapper.get('button').trigger('click');
      expect(svgSaveAs).toHaveBeenCalledWith(svg.element, 'XOR_account-address', '.jpeg');
      expect(svg.attributes('data-value')?.split(':')).toEqual([
        'substrate',
        'account-address',
        '0xabcd',
        expect.stringContaining('Primary'),
        'asset-address',
        '0.000000000000000001',
      ]);
      await wrapper.get('input').setValue('-1');
      expect(wrapper.find('svg').exists()).toBe(false);
      expect(wrapper.get('button').attributes('disabled')).toBeDefined();
      await wrapper.get('input').setValue('');
      expect(wrapper.get('svg').attributes('data-value')).toMatch(/:asset-address:$/);
    } finally {
      wrapper.unmount();
    }
  });

  it('keeps delimiters in account names from changing the scanned asset and amount', () => {
    account.name = 'Wallet: exchange';
    const state = (ReceiveToken as any).setup({}, { attrs: {}, emit: vi.fn(), expose: vi.fn(), slots: {} });
    state.amount.value = '9007199254740993.000001';
    expect(state.code.value.split(':').slice(4)).toEqual(['asset-address', '9007199254740993.000001']);
  });

  it('refuses invalid QR amounts and encodes a completed whole number without a trailing dot', () => {
    asset.decimals = 0;
    const state = (ReceiveToken as any).setup({}, { attrs: {}, emit: vi.fn(), expose: vi.fn(), slots: {} });
    for (const invalid of ['-1', '0', '1.5', (1n << 128n).toString()]) {
      state.amount.value = invalid;
      expect(state.code.value).toBeFalsy();
    }
    state.amount.value = '1.';
    expect(state.code.value).toMatch(/:asset-address:1$/);
  });

  it('builds the qr payload from the selected asset, account, and amount', () => {
    const state = (ReceiveToken as any).setup({}, { attrs: {}, emit: vi.fn(), expose: vi.fn(), slots: {} });

    state.amount.value = '12.5';

    expect(state.code.value).toBe('substrate:account-address:0xabcd:Primary:asset-address:12.5');
  });

  it('navigates back to the previous wallet route', () => {
    previousRoute.mockReturnValue(RouteNames.SelectAsset);
    const state = (ReceiveToken as any).setup({}, { attrs: {}, emit: vi.fn(), expose: vi.fn(), slots: {} });

    state.handleBack();

    expect(navigate).toHaveBeenCalledWith({
      name: RouteNames.SelectAsset,
      params: { assetId: 'asset-address' },
    });
  });

  it('returns to the wallet when there is no previous route', () => {
    previousRoute.mockReturnValue(null);
    const state = (ReceiveToken as any).setup({}, { attrs: {}, emit: vi.fn(), expose: vi.fn(), slots: {} });
    state.handleBack();
    expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ name: RouteNames.Wallet }));
  });
});
