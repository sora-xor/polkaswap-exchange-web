import { mount } from '@vue/test-utils';
import { ref } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

describe('Wallet AccountListStep', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders a font-independent import icon that opens account recovery', async () => {
    const wrapper = mount(AccountListStep, {
      props: { chainApi: {} as WithKeyring, isInternal: true },
      global: {
        directives: { button: {} },
        stubs: {
          AccountConnectionList: { inheritAttrs: false, template: '<div />' },
          AccountRenameDialog: true,
          AccountExportDialog: true,
          AccountDeleteDialog: true,
          ConnectionItems: { template: '<div><slot /></div>' },
          SCard: { template: '<div><slot /></div>' },
          SIcon: true,
        },
      },
    });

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

  it('opens the delete dialog when the confirmation popup is enabled', () => {
    vi.spyOn(settingsStorage, 'get').mockReturnValue('');

    const account = {
      address: 'address-1',
      source: AppWallet.Sora,
    } as PolkadotJsAccount;
    const state = (AccountListStep as any).setup(
      {
        chainApi: {},
      },
      { attrs: {}, emit: vi.fn(), expose: vi.fn(), slots: {} }
    );

    state.handleAccountAction(AccountActionTypes.Delete, account);

    expect(state.selectedAccount.value).toEqual(account);
    expect(state.accountDeleteVisibility.value).toBe(true);
  });

  it('skips the delete dialog when the popup preference is disabled', async () => {
    vi.spyOn(settingsStorage, 'get').mockReturnValue('false');
    const deleteAccount = vi.fn(async () => undefined);
    const state = (AccountListStep as any).setup(
      {
        chainApi: {},
        deleteAccount,
      },
      { attrs: {}, emit: vi.fn(), expose: vi.fn(), slots: {} }
    );

    state.handleAccountAction(AccountActionTypes.Delete, {
      address: 'address-2',
      source: AppWallet.Sora,
    });
    await Promise.resolve();

    expect(state.accountDeleteVisibility.value).toBe(false);
    expect(deleteAccount).toHaveBeenCalledWith('address-2');
  });

  it('keeps delete confirmation enabled when its preference is corrupt', () => {
    vi.spyOn(settingsStorage, 'get').mockReturnValue('{');
    const state = (AccountListStep as any).setup(
      { chainApi: {} },
      { attrs: {}, emit: vi.fn(), expose: vi.fn(), slots: {} }
    );

    expect(() =>
      state.handleAccountAction(AccountActionTypes.Delete, {
        address: 'address-3',
        source: AppWallet.Sora,
      })
    ).not.toThrow();
    expect(state.accountDeleteVisibility.value).toBe(true);
  });
});
