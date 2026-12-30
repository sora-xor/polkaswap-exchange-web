import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';

import { dialogBaseStub } from '@tests/stubs/walletComponents';
import { AccountActionTypes, DefaultPassphraseTimeout, PassphraseTimeout, PassphraseTimeoutDuration } from '@/consts';
import ActionsMenu from '@/lib/soraneo-wallet/src/components/Account/ActionsMenu.vue';
import ConfirmDialog from '@/lib/soraneo-wallet/src/components/Account/ConfirmDialog.vue';
import DeleteDialog from '@/lib/soraneo-wallet/src/components/Account/DeleteDialog.vue';
import RenameDialog from '@/lib/soraneo-wallet/src/components/Account/RenameDialog.vue';
import SettingsDialog from '@/lib/soraneo-wallet/src/components/Account/SettingsDialog.vue';
import SignatureOption from '@/lib/soraneo-wallet/src/components/Account/Settings/SignatureOption.vue';
import { lockAccountPair, unlockAccountPair } from '@/lib/soraneo-wallet/src/util/account';

const wallet = reactive({
  address: 'alice',
  getPassword: () => null,
  isExternal: false,
  isConfirmTxDialogDisabled: false,
  isSignTxDialogDisabled: true,
  accountPasswordTimestamp: {} as Record<string, number>,
  accountPasswordTimeout: DefaultPassphraseTimeout,
  setAccountPassphrase: vi.fn(),
  resetAccountPassphrase: vi.fn(),
  setPasswordTimeout: vi.fn(),
  setConfirmTxDialogDisabled: vi.fn(),
  setSignTxDialogDisabled: vi.fn(),
});
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => wallet }));
vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string) => key, dayjsLocale: { value: 'en' } }),
}));
vi.mock('@/lib/soraneo-wallet/src/composables/useWalletTranslation', () => ({
  useWalletTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@/composables/useLoading', () => ({
  useLoading: () => ({ loading: false, withLoading: (task: () => Promise<void>) => task() }),
}));
vi.mock('@/composables/useNotification', () => ({
  useNotification: () => ({ withAppNotification: (task: () => Promise<void>) => task() }),
}));
vi.mock('@/lib/soraneo-wallet/src/util', () => ({ delay: vi.fn() }));

const global = {
  directives: { button: {} },
  stubs: {
    DialogBase: dialogBaseStub,
    WalletAccount: true,
    SCard: { template: '<div><slot /></div>' },
    SForm: { template: '<form><slot /></form>' },
    SInput: {
      props: ['modelValue'],
      template: '<input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
    },
    STabs: { name: 'TimeoutTabs', props: ['modelValue'], template: '<div />' },
    STab: true,
  },
};

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  wallet.accountPasswordTimestamp = {};
});

describe('wallet account dialogs', () => {
  it('keeps the supplied action order and highlights only account deletion', () => {
    const actions = [AccountActionTypes.Delete, AccountActionTypes.Rename, AccountActionTypes.BookDelete];
    const wrapper = mount(ActionsMenu, {
      props: { actions },
      global: {
        stubs: {
          SDropdown: { template: '<div><slot name="menu" /></div>' },
          SDropdownItem: { template: '<button><slot /></button>' },
        },
      },
    });
    const buttons = wrapper.findAll('button');
    expect(buttons.map((item) => item.attributes('value'))).toEqual(actions);
    expect(buttons.map((item) => item.classes().includes('error'))).toEqual([true, false, false]);
  });

  it('trims names, blocks invalid or repeated submissions and clears a closed draft', async () => {
    const wrapper = mount(RenameDialog, { props: { visible: true }, global });
    await wrapper.get('input').setValue(' a ');
    await wrapper.get('form').trigger('submit');
    await wrapper.get('input').setValue('  Savings  ');
    await wrapper.get('form').trigger('submit');
    await wrapper.setProps({ loading: true });
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('confirm')).toEqual([['Savings']]);
    await wrapper.setProps({ visible: false });
    expect(wrapper.get('input').element.value).toBe('');
  });

  it('requires a password, clears manual input on close and accepts an existing passphrase', async () => {
    const wrapper = mount(ConfirmDialog, { props: { visible: true }, global });
    await wrapper.get('form').trigger('submit');
    await wrapper.get('input').setValue('typed');
    await wrapper.get('form').trigger('submit');
    await wrapper.setProps({ visible: false });
    expect(wrapper.find('input').exists()).toBe(false);
    await wrapper.setProps({ visible: true });
    expect(wrapper.get('input').element.value).toBe('');
    await wrapper.setProps({ passphrase: 'saved', loading: true });
    expect(wrapper.find('input').exists()).toBe(false);
    await wrapper.get('form').trigger('submit');
    await wrapper.setProps({ loading: false });
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('confirm')).toEqual([['typed'], ['saved']]);
  });

  it('opts out of future delete warnings only when selected and resets on close', async () => {
    const wrapper = mount(DeleteDialog, { props: { visible: true }, global });
    await wrapper.get('input').setValue(true);
    await wrapper.get('form').trigger('submit');
    await wrapper.setProps({ visible: false });
    await wrapper.setProps({ visible: true });
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('confirm')).toEqual([[false], [true]]);
  });

  it('keeps confirmation and signing preferences separate and relocks after saving', async () => {
    const wrapper = mount(SettingsDialog, { props: { visible: true }, global });
    const [confirmation, signing] = wrapper.findAll('input[type=checkbox]');
    await confirmation.setValue(true);
    expect(wallet.setConfirmTxDialogDisabled).toHaveBeenCalledWith(true);
    await wrapper.get('.account-settings-button').trigger('click');
    await wrapper.get('input[type=password]').setValue('typed');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(unlockAccountPair).toHaveBeenCalledWith(expect.anything(), 'typed');
    expect(wallet.setAccountPassphrase).toHaveBeenCalledWith({ address: 'alice', password: 'typed' });
    expect(lockAccountPair).toHaveBeenCalledOnce();
    await signing.setValue(false);
    expect(wallet.setSignTxDialogDisabled).toHaveBeenCalledWith(false);
    expect(wallet.resetAccountPassphrase).toHaveBeenCalledWith('alice');
  });

  it('maps the duration options, refreshes the saved countdown and releases its timer', async () => {
    vi.useFakeTimers();
    const initialTimers = vi.getTimerCount();
    const wrapper = mount(SignatureOption, { global });
    const tabs = wrapper.getComponent({ name: 'TimeoutTabs' });
    expect(tabs.props('modelValue')).toBe(PassphraseTimeout.FIFTEEN_MINUTES);
    tabs.vm.$emit('update:modelValue', PassphraseTimeout.ONE_HOUR);
    expect(wallet.setPasswordTimeout).toHaveBeenCalledWith(PassphraseTimeoutDuration[PassphraseTimeout.ONE_HOUR]);
    wallet.accountPasswordTimestamp.alice = Date.now();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(wrapper.text()).toContain('14 minutes');
    wrapper.unmount();
    expect(vi.getTimerCount()).toBe(initialTimers);
  });
});
