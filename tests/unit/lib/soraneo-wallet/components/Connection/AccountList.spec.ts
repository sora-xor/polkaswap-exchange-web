import { flushPromises, mount } from '@vue/test-utils';
import { nextTick, ref } from 'vue';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

vi.mock('@/lib/soraneo-wallet/src/composables/useLoading', () => ({
  useLoading: () => ({
    loading: ref(false),
    withLoading: vi.fn((handler: () => Promise<unknown>) => handler()),
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/composables/useNotification', () => ({
  useNotification: () => ({
    t: (key: string) => key,
    withAppNotification: vi.fn((handler: () => Promise<unknown>) => handler()),
  }),
}));

import AccountListStep from '@/lib/soraneo-wallet/src/components/Connection/Step/AccountList.vue';
import { AccountActionTypes, AppWallet } from '@/lib/soraneo-wallet/src/consts';
import { settingsStorage } from '@/lib/soraneo-wallet/src/util/storage';

import type { PolkadotJsAccount } from '@/lib/soraneo-wallet/src/types/common';
import type { WithKeyring } from '@/lib/substrate/sdk';

const account: PolkadotJsAccount = { address: 'address-1', name: 'Alice', source: AppWallet.Sora };

/** Exercise the list through the account menu slot and dialog events. */
function mountAccountList() {
  const renameAccount = vi.fn(async () => undefined);
  const logoutAccount = vi.fn(async () => undefined);
  const deleteAccount = vi.fn(async () => undefined);
  const wrapper = mount(AccountListStep, {
    props: {
      chainApi: {} as WithKeyring,
      isInternal: true,
      accounts: [account],
      renameAccount,
      logoutAccount,
      deleteAccount,
    },
    global: {
      directives: { button: {} },
      stubs: {
        AccountConnectionList: {
          inheritAttrs: false,
          props: ['accounts'],
          template: '<slot name="menu" v-bind="accounts[0]" />',
        },
        AccountActionsMenu: true,
        AccountRenameDialog: true,
        AccountExportDialog: true,
        AccountDeleteDialog: true,
        ConnectionItems: { template: '<div><slot /></div>' },
        SCard: { template: '<div><slot /></div>' },
        SIcon: true,
      },
    },
  });
  onTestFinished(() => wrapper.unmount());
  const menu = wrapper.getComponent({ name: 'AccountActionsMenu' });
  return { wrapper, menu, renameAccount, logoutAccount, deleteAccount };
}

describe('Wallet AccountListStep', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('renders a font-independent import icon that opens account recovery', async () => {
    const { wrapper } = mountAccountList();

    const icon = wrapper.get('.account-avatar svg.connection__button-icon');
    expect(icon.attributes('viewBox')).toBe('0 0 24 24');
    expect(icon.attributes('aria-hidden')).toBe('true');
    expect(icon.attributes('fill')).toBe('currentColor');
    expect(icon.get('path').attributes('d')).toBeTruthy();
    expect(icon.element.closest('.account')?.textContent).toContain('desktop.button.importAccount');
    await icon.trigger('click');
    expect(wrapper.emitted('import')).toEqual([[]]);
    expect(wrapper.emitted('create')).toBeUndefined();
  });

  it('renames a disconnected local account without exposing a logout action', async () => {
    const { wrapper, menu, renameAccount, logoutAccount } = mountAccountList();
    expect(menu.props('actions')).not.toContain(AccountActionTypes.Logout);
    menu.vm.$emit('select', AccountActionTypes.Logout);
    expect(logoutAccount).not.toHaveBeenCalled();

    menu.vm.$emit('select', AccountActionTypes.Rename);
    await nextTick();
    const dialog = wrapper.getComponent({ name: 'AccountRenameDialog' });
    expect(dialog.props()).toMatchObject({ account, visible: true });
    dialog.vm.$emit('confirm', 'Bob');
    await flushPromises();

    expect(renameAccount).toHaveBeenCalledWith({ address: account.address, name: 'Bob' });
    expect(dialog.props('visible')).toBe(false);
  });

  it('exports through the current connection callback', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const { wrapper, menu } = mountAccountList();
    const exportAccount = vi.fn(async () => undefined);
    menu.vm.$emit('select', AccountActionTypes.Export);
    await wrapper.setProps({ exportAccount });
    const dialog = wrapper.getComponent({ name: 'AccountExportDialog' });
    expect(dialog.props()).toMatchObject({ account, visible: true });
    dialog.vm.$emit('confirm', 'password');
    await vi.advanceTimersByTimeAsync(250);

    expect(exportAccount).toHaveBeenCalledWith({ address: account.address, password: 'password' });
    expect(dialog.props('visible')).toBe(false);
  });

  it.each(['', '{'])('opens delete confirmation for missing or corrupt preference %j', async (preference) => {
    vi.spyOn(settingsStorage, 'get').mockReturnValue(preference);
    const { wrapper, menu, deleteAccount } = mountAccountList();
    menu.vm.$emit('select', AccountActionTypes.Delete);
    await nextTick();

    expect(wrapper.getComponent({ name: 'AccountDeleteDialog' }).props('visible')).toBe(true);
    expect(deleteAccount).not.toHaveBeenCalled();
  });

  it('skips disabled confirmation and logs out before deleting the connected account', async () => {
    vi.spyOn(settingsStorage, 'get').mockReturnValue('false');
    const { wrapper, menu, logoutAccount, deleteAccount } = mountAccountList();
    await wrapper.setProps({ connectedAccount: account.address, connectedWallet: account.source });
    menu.vm.$emit('select', AccountActionTypes.Delete);
    await flushPromises();

    expect(wrapper.getComponent({ name: 'AccountDeleteDialog' }).props('visible')).toBe(false);
    expect(logoutAccount).toHaveBeenCalledBefore(deleteAccount);
    expect(deleteAccount).toHaveBeenCalledWith(account.address);
  });
});
