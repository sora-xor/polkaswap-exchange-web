import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { kensetsu, networkFees, showAppAlert, withNotifications, xor } from './vaultDialog';
import { dialogBaseStub, infoLineStub } from '@tests/stubs/walletComponents';
import routeWhitelistBySymbol from '@/consts/routeWhitelistBySymbol.json';
import { FPNumber, Operation } from '@/lib/substrate/sdk';
import { KUSD } from '@/lib/substrate/sdk/assets/consts';
import CloseVaultDialog from '@/modules/vault/components/CloseVaultDialog.vue';

const vault = { lockedAmount: FPNumber.fromNatural('10'), debt: FPNumber.fromNatural('5') };
const lockedAsset = { symbol: 'COLL', decimals: 18 };
const debtToken = { symbol: 'USD', decimals: 18, balance: { transferable: vault.debt.toCodecString() } };

/** Default to the exact debt balance and keep the real shortfall link in the rendered dialog. */
const mountDialog = (debtAsset: Partial<typeof debtToken> & { address?: string } = debtToken) =>
  mount(CloseVaultDialog, {
    props: { visible: true, vault, lockedAsset, debtAsset },
    global: {
      stubs: {
        DialogBase: dialogBaseStub,
        InfoLine: infoLineStub,
        PairTokenLogo: true,
        's-card': { template: '<div><slot name="header" /><slot /></div>' },
      },
    },
  });

describe('CloseVaultDialog.vue', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('alerts if the XOR balance falls one base unit below the closing fee', async () => {
    const { vm } = mountDialog();
    xor.balance.transferable = networkFees[Operation.CloseVault];
    expect(vm.disabled).toBe(false);
    xor.balance.transferable = '0';
    expect(vm.disabled).toBe(true);
    await vm.handleCloseVault();

    expect(showAppAlert).toHaveBeenCalledExactlyOnceWith('insufficientBalanceText:XOR', 'errorText');
    expect(kensetsu.closeVault).not.toHaveBeenCalled();
  });

  it('keeps a one-base-unit debt shortfall separate from the network fee', async () => {
    const { vm } = mountDialog({ ...debtToken, balance: { transferable: '4999999999999999999' } });
    expect(vm.isInsufficientBalance).toBe(true);
    expect(vm.isInsufficientXorForFee).toBe(false);
    await vm.handleCloseVault();

    expect(showAppAlert).toHaveBeenCalledExactlyOnceWith('insufficientBalanceText:USD', 'errorText');
    expect(withNotifications).not.toHaveBeenCalled();
  });

  it('closes when the debt asset balance exactly covers the vault', async () => {
    const wrapper = mountDialog();
    await wrapper.vm.handleCloseVault();

    expect(withNotifications).toHaveBeenCalledOnce();
    expect(kensetsu.closeVault).toHaveBeenCalledExactlyOnceWith(vault, lockedAsset, debtToken);
    expect(wrapper.emitted('confirm')).toEqual([[]]);
    expect(wrapper.emitted('update:visible')).toEqual([[false]]);
  });

  it('keeps the dialog open when transaction submission is rejected', async () => {
    withNotifications.mockResolvedValueOnce({ submitted: false });
    const wrapper = mountDialog();
    await wrapper.vm.handleCloseVault();

    expect(withNotifications).toHaveBeenCalledOnce();
    expect(kensetsu.closeVault).not.toHaveBeenCalled();
    expect(wrapper.emitted('confirm')).toBeUndefined();
    expect(wrapper.emitted('update:visible')).toBeUndefined();
    expect(wrapper.props('visible')).toBe(true);
  });

  it('keeps the swap link scoped to the current IPFS base path', () => {
    const focus = vi.fn();
    const openedWindow = { focus, opener: window } as unknown as Window;
    const open = vi.spyOn(window, 'open').mockReturnValue(openedWindow);
    mountDialog(KUSD).vm.openSwap();

    expect(open).toHaveBeenCalledWith('#/swap/XOR/KUSD', '_blank', 'noopener,noreferrer');
    expect(openedWindow.opener).toBeNull();
    expect(focus).toHaveBeenCalledOnce();
  });

  it('links a shortfall to the current vault debt asset, including an unlisted asset with a familiar symbol', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const gold = { symbol: 'KGOLD', decimals: 18, address: routeWhitelistBySymbol.KGOLD };
    const wrapper = mountDialog(gold);
    expect(wrapper.get('a').attributes('href')).toBe('#/swap/XOR/KGOLD');
    await wrapper.get('.vault-close__error .vault-close__button').trigger('click');
    expect(open).toHaveBeenCalledWith('#/swap/XOR/KGOLD', '_blank', 'noopener,noreferrer');

    const address = `0x${'ab'.repeat(32)}`;
    await wrapper.setProps({ debtAsset: { ...gold, address } });
    expect(wrapper.get('a').attributes('href')).toBe(`#/swap/XOR/${address}`);
    await wrapper.setProps({ debtAsset: null });
    expect(wrapper.find('a').exists()).toBe(false);
  });
});
