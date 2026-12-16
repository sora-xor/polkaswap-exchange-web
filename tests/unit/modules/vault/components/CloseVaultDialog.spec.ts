import { FPNumber } from '@/lib/substrate/sdk';
import { KUSD } from '@/lib/substrate/sdk/assets/consts';
import routeWhitelistBySymbol from '@/consts/routeWhitelistBySymbol.json';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const storeState = vi.hoisted(() => ({
  networkFees: {
    CloseVault: '1',
  },
  xor: {
    balance: { transferable: '1000000000000000000' },
    symbol: 'XOR',
  },
}));

const assetBalanceMock = vi.hoisted(() => ({
  value: '1000000000000000000',
}));

const withNotificationsMock = vi.hoisted(() =>
  vi.fn(async (handler: () => Promise<void> | void) => {
    await handler();
    return { submitted: true };
  })
);
const showAppAlertMock = vi.hoisted(() => vi.fn());
const closeVaultMock = vi.hoisted(() => vi.fn());

vi.mock('@tests/stubs/walletRuntime', async () => {
  const { createWalletMock } = await import('@tests/stubs/createWalletMock');
  return createWalletMock({
    components: {
      DialogBase: {
        name: 'DialogBaseStub',
        props: ['visible', 'title', 'tooltip'],
        emits: ['update:visible'],
        template: '<div class="dialog"><slot /></div>',
      },
      InfoLine: {
        name: 'InfoLineStub',
        template: '<div class="info-line"></div>',
      },
      ExternalLink: {
        name: 'ExternalLinkStub',
        props: ['href'],
        template: '<a class="external-link" :href="href"><slot /></a>',
      },
    },
    api: {
      kensetsu: {
        closeVault: (...args: unknown[]) => closeVaultMock(...args),
      },
    },
  });
});

vi.mock('@/modules/vault/components/CloseVaultDialog.vue?raw', () => ({}));

vi.mock('@/components/shared/PairTokenLogo.vue', () => ({
  default: {
    name: 'PairTokenLogoStub',
    props: ['firstToken', 'secondToken'],
    template: '<div class="pair-token-logo"></div>',
  },
}));

vi.mock('@/stores/wallet', () => ({
  __esModule: true,
  useWalletStore: () => ({
    get networkFees() {
      return storeState.networkFees;
    },
  }),
}));

vi.mock('@/stores/assets', () => ({
  __esModule: true,
  useAssetsStore: () => ({
    get xor() {
      return storeState.xor;
    },
  }),
}));

vi.mock('@/utils', () => ({
  __esModule: true,
  getAssetBalance: () => assetBalanceMock.value,
}));

vi.mock('@/composables/useTranslation', () => ({
  __esModule: true,
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
  }),
}));

vi.mock('@/composables/useFormattedAmount', () => ({
  __esModule: true,
  useFormattedAmount: () => ({
    Zero: FPNumber.ZERO,
    getFPNumberFromCodec: (value: string | number, decimals?: number) =>
      FPNumber.fromCodecValue(String(value), decimals),
    getFiatAmountByFPNumber: () => 'fiat-value',
    getFiatAmountByCodecString: () => 'fiat-fee',
    formatCodecNumber: (value: string) => `formatted-${value}`,
  }),
}));

vi.mock('@/composables/useTransaction', () => ({
  __esModule: true,
  useTransaction: () => ({
    loading: { value: false },
    withNotifications: withNotificationsMock,
  }),
}));

vi.mock('@/composables/useNotification', () => ({
  __esModule: true,
  useNotification: () => ({
    showAppAlert: showAppAlertMock,
  }),
}));

import CloseVaultDialog from '@/modules/vault/components/CloseVaultDialog.vue';

const baseVault = {
  lockedAmount: FPNumber.fromNatural(10),
  debt: FPNumber.fromNatural(5),
};

const baseAsset = {
  symbol: 'USD',
  decimals: 18,
};

const mountComponent = (overrides: Record<string, unknown> = {}) =>
  mount(CloseVaultDialog, {
    props: {
      visible: true,
      vault: baseVault,
      lockedAsset: baseAsset,
      debtAsset: baseAsset,
      ...overrides,
    },
    global: {
      stubs: {
        's-card': { template: '<div class="s-card-stub"><slot /></div>' },
        's-button': {
          props: {
            disabled: { type: Boolean, default: false },
          },
          emits: ['click'],
          template:
            '<button class="s-button-stub" :disabled="disabled" @click="$emit(\'click\', $event)"><slot /></button>',
        },
        's-icon': { template: '<i class="s-icon-stub"></i>' },
      },
    },
  });

describe('CloseVaultDialog.vue', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    storeState.networkFees.CloseVault = '1';
    storeState.xor.balance.transferable = '1000000000000000000';
    assetBalanceMock.value = '1000000000000000000';
  });

  it('shows alert when disabled due to insufficient fee balance', async () => {
    storeState.networkFees.CloseVault = '2000000000000000000'; // huge fee
    storeState.xor.balance.transferable = '100000000000000000'; // small balance

    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;

    await exposed.handleCloseVault();
    await flushPromises();

    expect(showAppAlertMock).toHaveBeenCalledTimes(1);
    expect(closeVaultMock).not.toHaveBeenCalled();
  });

  it('executes close vault when balances are sufficient', async () => {
    assetBalanceMock.value = '10000000000000000000';
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;

    await exposed.handleCloseVault();
    await flushPromises();

    expect(withNotificationsMock).toHaveBeenCalledTimes(1);
    expect(closeVaultMock).toHaveBeenCalledWith(baseVault, baseAsset, baseAsset);
    expect(wrapper.emitted('confirm')).toBeTruthy();
    expect(wrapper.emitted('update:visible')?.pop()?.[0]).toBe(false);
  });

  it('keeps the dialog open when transaction submission is rejected', async () => {
    assetBalanceMock.value = '10000000000000000000';
    withNotificationsMock.mockResolvedValueOnce({ submitted: false });
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;

    await exposed.handleCloseVault();
    await flushPromises();

    expect(closeVaultMock).not.toHaveBeenCalled();
    expect(wrapper.emitted('confirm')).toBeUndefined();
    expect(wrapper.emitted('update:visible')).toBeUndefined();
    expect(wrapper.props('visible')).toBe(true);
  });

  it('keeps the swap link scoped to the current IPFS base path', () => {
    const focus = vi.fn();
    const openedWindow = { focus, opener: window } as unknown as Window;
    const open = vi.spyOn(window, 'open').mockReturnValue(openedWindow);
    const wrapper = mountComponent({ debtAsset: KUSD });
    const exposed = (wrapper.vm as any).$?.exposed!;

    exposed.openSwap();

    expect(open).toHaveBeenCalledWith('#/swap/XOR/KUSD', '_blank', 'noopener,noreferrer');
    expect(openedWindow.opener).toBeNull();
    expect(focus).toHaveBeenCalledOnce();
    open.mockRestore();
  });

  it('links a shortfall to the current vault debt asset, including an unlisted asset with a familiar symbol', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const gold = { ...baseAsset, symbol: 'KGOLD', address: routeWhitelistBySymbol.KGOLD };
    const wrapper = mountComponent({ debtAsset: gold });
    expect(wrapper.get('a').attributes('href')).toBe('#/swap/XOR/KGOLD');
    await wrapper.get('.vault-close__error .vault-close__button').trigger('click');
    expect(open).toHaveBeenCalledWith('#/swap/XOR/KGOLD', '_blank', 'noopener,noreferrer');

    const address = `0x${'ab'.repeat(32)}`;
    await wrapper.setProps({ debtAsset: { ...gold, address } });
    expect(wrapper.get('a').attributes('href')).toBe(`#/swap/XOR/${address}`);
    await wrapper.setProps({ debtAsset: null });
    expect(wrapper.find('a').exists()).toBe(false);
    open.mockRestore();
  });
});
