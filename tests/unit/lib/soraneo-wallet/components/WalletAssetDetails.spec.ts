import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, ref } from 'vue';

import { mountSetup } from '@stubs/mountSetup';
import { dialogBaseStub, formattedAmountStub, tokenLogoStub } from '@stubs/walletComponents';
import routeWhitelistBySymbol from '@/consts/routeWhitelistBySymbol.json';
import SButton from '@/lib/soramitsu-ui/components/Button/SButton.vue';
import SDropdown from '@/lib/soramitsu-ui/components/Select/SDropdown.vue';
import SDropdownItem from '@/lib/soramitsu-ui/components/Select/SDropdownItem.vue';
import STooltip from '@/lib/soramitsu-ui/components/Tooltip/STooltip.vue';

const receiveByQrCode = vi.hoisted(() => vi.fn());
const setAssetHidden = vi.hoisted(() => vi.fn());
const kbtcAddress = routeWhitelistBySymbol.KBTC;

const { formatCodecNumber, getFiatAmountByCodecString, isCodecZero, navigate, xorAsset } = vi.hoisted(() => {
  const total = '2590170178834271700758';

  return {
    formatCodecNumber: vi.fn((value: string) => value),
    getFiatAmountByCodecString: vi.fn((value: string) => `fiat:${value}`),
    isCodecZero: vi.fn((value: string) => value === '0'),
    navigate: vi.fn(),
    xorAsset: {
      address: '0x0200000000000000000000000000000000000000000000000000000000000000',
      symbol: 'XOR',
      name: 'SORA',
      content: '',
      balance: {
        bonded: '0',
        free: '1282912800090570272557',
        frozen: '9500000000000000000000',
        // A balance produced before saturating subtraction was added.
        transferable: '-8217087199909429727443',
        reserved: '1307257378743701428201',
        locked: '10807257378743701428201',
        total,
      },
      decimals: 18,
    },
  };
});

// This suite exercises the production balance field names and native XOR id.
// The shared lightweight SDK stub intentionally uses simplified placeholders.
vi.mock('@/lib/substrate/sdk/assets/consts', () => import('@/lib/substrate/sdk/assets/consts'));

vi.mock('@/platform/wallet/navigation', () => ({
  getWalletCurrentParams: vi.fn(() => ({
    asset: xorAsset,
  })),
}));

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => ({
    permissions: { sendAssets: true, swapAssets: true, addLiquidity: true, bridgeAssets: true },
    accountAssets: [],
    history: {},
    selectedTransaction: null,
    navigate,
    setAssetHidden,
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/composables/useOperations', () => ({
  useOperations: () => ({
    t: (key: string) => key,
    getTitle: vi.fn(() => ''),
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/composables/useFormattedAmount', () => ({
  useFormattedAmount: () => ({
    getAssetFiatPrice: vi.fn(() => '1'),
    formatCodecNumber,
    isCodecZero,
    getFiatAmountByCodecString,
    FontSizeRate: {},
    FontWeightRate: {},
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/composables/useQrCodeParser', () => ({
  useQrCodeParser: () => ({
    parseQrCodeValue: vi.fn(),
    receiveByQrCode,
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/composables/useWalletTranslation', () => ({
  useWalletTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@/lib/soraneo-wallet/src/composables/useCameraPermission', () => ({
  useCameraPermission: () => ({ permissionDialogVisibility: ref(false), checkMediaDevicesAllowance: vi.fn() }),
}));

vi.mock('@/lib/soraneo-wallet/src/api', () => ({
  api: {
    assets: {
      isNft: vi.fn(() => false),
    },
  },
}));

import WalletAssetDetails from '@/lib/soraneo-wallet/src/components/WalletAssetDetails.vue';
import { getWalletCurrentParams } from '@/platform/wallet/navigation';
import { api } from '@/lib/soraneo-wallet/src/api';
import { Operations } from '@/lib/soraneo-wallet/src/types/common';
import { BalanceType } from '@/lib/substrate/sdk/assets/consts';

/** Keep the real buttons, captions and teleported menus in the wallet asset view. */
function mountAssetActions() {
  return mount(WalletAssetDetails, {
    attachTo: document.body,
    global: {
      components: { SDropdown, SDropdownItem },
      stubs: {
        's-button': SButton,
        's-tooltip': STooltip,
        's-popover-panel': false,
        WalletBase: { template: '<div><slot /></div>' },
        SCard: { template: '<div><slot /></div>' },
        SSelect: true,
        DialogBase: dialogBaseStub,
        FormattedAmount: formattedAmountStub,
        TokenLogo: tokenLogoStub,
        WalletHistory: true,
      },
    },
  });
}

describe('Wallet WalletAssetDetails', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    xorAsset.content = '';
  });

  afterEach(() => vi.useRealTimers());

  it('keeps the same balance panel and history list when reversing the disclosure', async () => {
    const wrapper = mountAssetActions();
    const toggle = wrapper.get('[aria-controls="asset-balance-breakdown"]');
    const panel = wrapper.get('#asset-balance-breakdown');
    const history = wrapper.get('wallet-history-stub').element;

    expect(panel.isVisible()).toBe(false);
    expect(panel.element.childElementCount).toBe(1);
    expect(panel.findAll('.asset-details-balance-info > .balance')).toHaveLength(6);

    for (const expanded of [true, false, true]) {
      await toggle.trigger('click');
      expect(toggle.attributes('aria-expanded')).toBe(String(expanded));
      expect(wrapper.get('#asset-balance-breakdown').element).toBe(panel.element);
      expect(panel.isVisible()).toBe(expanded);
      expect(wrapper.get('wallet-history-stub').element).toBe(history);
    }
  });

  it('offers a visible Hide asset action for KBTC and returns to Account after hiding it', async () => {
    vi.mocked(getWalletCurrentParams).mockReturnValueOnce({
      asset: { ...xorAsset, name: 'KBTC', symbol: 'KBTC', address: kbtcAddress },
    });
    const wrapper = mountAssetActions();
    const hide = wrapper.get('.asset-details-hide');
    expect(hide.text()).toBe('asset.hide');
    await hide.trigger('click');
    expect(setAssetHidden).toHaveBeenCalledExactlyOnceWith(kbtcAddress, true);
    expect(navigate).toHaveBeenCalledExactlyOnceWith({ name: 'Wallet' });
  });

  it('keeps XOR visible even if the hide handler is invoked directly', () => {
    const wrapper = mountAssetActions();
    expect(wrapper.find('.asset-details-hide').exists()).toBe(false);
    wrapper.vm.handleHideAsset();
    expect(setAssetHidden).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('gives each action a matching caption, accessible name and hover tooltip, including disabled Send', async () => {
    vi.useFakeTimers();
    const wrapper = mountAssetActions();
    const actions = wrapper.findAll('.wallet-asset-action');
    const labels = ['assets.send', 'assets.swap', 'assets.liquidity', 'assets.bridge', 'code.upload', 'code.receive'];
    expect(actions.map((action) => action.get('label').text())).toEqual(labels);
    expect(document.querySelector('[role="tooltip"]')).toBeNull();

    for (const [index, action] of actions.entries()) {
      const button = action.get('button');
      expect(button.attributes('aria-label')).toBe(labels[index]);
      expect(action.get('label').attributes('for')).toBe(button.attributes('id'));
      const trigger = action.get('[data-testid="tooltip-trigger"]');
      await trigger.trigger('mouseenter');
      await vi.runOnlyPendingTimersAsync();
      expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(labels[index]);
      await trigger.trigger('mouseleave');
      await vi.runOnlyPendingTimersAsync();
      expect(document.querySelector('[role="tooltip"]')).toBeNull();
    }
  });

  it('routes caption clicks through the enabled buttons and preserves the selected asset', async () => {
    const wrapper = mountAssetActions();
    const [send, swap, liquidity, bridge, , receive] = wrapper.findAll('.wallet-asset-action label');
    await send.trigger('click');
    expect(navigate).not.toHaveBeenCalled();
    for (const label of [swap, liquidity, bridge, receive]) await label.trigger('click');
    for (const type of [Operations.Swap, Operations.Liquidity, Operations.Bridge]) {
      expect(wrapper.emitted(type)).toEqual([[xorAsset]]);
    }
    expect(receiveByQrCode).toHaveBeenCalledExactlyOnceWith(xorAsset);
  });

  it('opens a single QR menu from the caption and hides the focused tooltip while choosing a source', async () => {
    const wrapper = mountAssetActions();
    const scan = wrapper.get('.qr-code-container');
    const button = scan.get('button');
    button.element.focus();
    await nextTick();
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe('code.upload');
    await scan.get('label').trigger('click');
    await nextTick();
    expect(button.attributes('aria-expanded')).toBe('true');
    expect(document.querySelectorAll('[role="menuitem"]')).toHaveLength(2);
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
  });

  it('keeps NFT details usable when chain content is malformed', () => {
    xorAsset.content = '../api/v0/version';
    vi.mocked(api.assets.isNft).mockReturnValueOnce(true);
    const { state } = mountSetup(WalletAssetDetails as any, {});

    expect(state.isNft.value).toBe(true);
    expect(state.nftContentLink.value).toBe('');
    expect(state.displayedNftContentLink.value).toBe('');
  });

  it('navigates to send for the send action and emits the rest', () => {
    const emit = vi.fn();
    const { state } = mountSetup(WalletAssetDetails as any, {}, { emit });

    state.handleOperation(Operations.Send);
    state.handleOperation(Operations.Swap);

    expect(navigate).toHaveBeenCalledWith({ name: 'WalletSend', params: { asset: state.asset.value } });
    expect(emit).toHaveBeenCalledWith(Operations.Swap, state.asset.value);
  });

  it('shows total ownership while safely treating a legacy negative transferable balance as zero', () => {
    const { state } = mountSetup(WalletAssetDetails as any, {});

    expect(state.asset.value).toEqual(xorAsset);
    expect(state.balance.value).toBe(xorAsset.balance.total);
    expect(state.spendableBalance.value).toBe('0');
    expect(state.getBalanceValue(BalanceType.Total)).toBe(xorAsset.balance.total);
    expect(state.getBalanceValue(BalanceType.Transferable)).toBe('0');
    expect(formatCodecNumber).toHaveBeenCalledWith(xorAsset.balance.total, xorAsset.decimals);
    expect(state.operations.value).toContainEqual({ type: Operations.Send, icon: 'finance-send-24' });
    expect(state.isOperationDisabled(Operations.Send)).toBe(true);
    expect(isCodecZero).toHaveBeenCalledWith('0', xorAsset.decimals);
  });

  it('identifies XOR whose entire owned balance is restricted', () => {
    const { state } = mountSetup(WalletAssetDetails as any, {});

    expect(state.asset.value.address).toBe(xorAsset.address);
    expect(state.isXorFullyRestricted.value).toBe(true);
    expect(state.isXor.value).toBe(true);
  });

  it('uses total ownership for fiat and exposes only non-overlapping balance breakdown fields', () => {
    const { state } = mountSetup(WalletAssetDetails as any, {});

    expect(state.balanceTypes).toEqual([
      BalanceType.Total,
      BalanceType.Transferable,
      [BalanceType.Free, BalanceType.Frozen, BalanceType.Reserved, BalanceType.Bonded],
    ]);

    expect(state.getSafeFiatBalance(BalanceType.Total)).toBe(`fiat:${xorAsset.balance.total}`);
    expect(getFiatAmountByCodecString).toHaveBeenCalledWith(xorAsset.balance.total, state.asset.value);
  });
});
