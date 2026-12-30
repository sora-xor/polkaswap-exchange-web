import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';

import { SInput } from '@/lib/soramitsu-ui/components/Input';
import { mountSetup } from '@stubs/mountSetup';

vi.mock('@/lib/soraneo-wallet/src/composables/useWalletTranslation', () => ({
  useWalletTranslation: () => ({
    t: (key: string) => key,
  }),
}));

const wallet = reactive({
  address: '',
  source: 'sora',
  book: {} as Record<string, string>,
  setAddressToBook: vi.fn(),
  removeAddressFromBook: vi.fn(),
});

vi.mock('@/stores/wallet', () => ({ useWalletStore: () => wallet }));

vi.mock('@/lib/soraneo-wallet/src/api', () => ({
  api: {
    validateAddress: (address: string) => Boolean(address),
    formatAddress: (address: string) => address.replace('alternate-', ''),
  },
}));

const subscribeToWalletAccountsMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/soraneo-wallet/src/util/account', () => ({
  subscribeToWalletAccounts: subscribeToWalletAccountsMock,
}));

import AddressBookInput from '@/lib/soraneo-wallet/src/components/AddressBook/Input.vue';

/** Render the recipient name beside the actual address, as the wallet account card does. */
const mountRecipient = (modelValue: string) =>
  mount(AddressBookInput, {
    props: { modelValue, isValid: true },
    global: {
      stubs: {
        SInput: true,
        AddressBookContact: true,
        AddressBookList: true,
        WalletAccount: {
          props: ['polkadotAccount'],
          template: '<span class="recipient">{{ polkadotAccount.name }} {{ polkadotAccount.address }}</span>',
        },
      },
    },
  });

describe('Wallet AddressBookInput', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    wallet.book = {};
    wallet.source = 'sora';
    subscribeToWalletAccountsMock.mockResolvedValue(() => undefined);
  });

  it('tracks the recipient when a reused input switches between valid addresses', async () => {
    wallet.book = { alice: 'Alice', bob: 'Bob' };
    const wrapper = mountRecipient('alice');
    await flushPromises();
    expect(wrapper.get('.recipient').text()).toBe('Alice alice');

    await wrapper.setProps({ modelValue: 'alternate-bob' });
    expect(wrapper.get('.recipient').text()).toBe('Bob alternate-bob');
    expect(wrapper.emitted('update:name')?.at(-1)).toEqual(['Bob']);

    await wrapper.setProps({ modelValue: 'unknown' });
    expect(wrapper.find('.recipient').exists()).toBe(false);
    expect(wrapper.emitted('update:name')?.at(-1)).toEqual(['']);
    wrapper.unmount();
  });

  it('updates the selected name after a contact is renamed or deleted', async () => {
    wallet.book = { alice: 'Alice' };
    const wrapper = mountRecipient('alice');
    await flushPromises();
    expect(wrapper.get('.recipient').text()).toBe('Alice alice');

    wallet.book = { alice: 'Renamed' };
    await flushPromises();
    expect(wrapper.get('.recipient').text()).toBe('Renamed alice');
    expect(wrapper.emitted('update:name')?.at(-1)).toEqual(['Renamed']);

    wallet.book = {};
    await flushPromises();
    expect(wrapper.find('.recipient').exists()).toBe(false);
    expect(wrapper.emitted('update:name')?.at(-1)).toEqual(['']);
    wrapper.unmount();
  });

  it('falls back to the wallet account name only while that account is available', async () => {
    subscribeToWalletAccountsMock.mockImplementationOnce(async (_api, _source, publish) => {
      publish([{ address: 'alternate-alice', name: 'Wallet name' }]);
      return vi.fn();
    });
    wallet.book = { alice: 'Saved name' };
    const wrapper = mountRecipient('alice');
    await flushPromises();
    expect(wrapper.get('.recipient').text()).toBe('Saved name alice');

    wallet.book = {};
    await flushPromises();
    expect(wrapper.get('.recipient').text()).toBe('Wallet name alice');
    expect(wrapper.emitted('update:name')?.at(-1)).toEqual(['Wallet name']);

    wallet.source = 'extension';
    await flushPromises();
    expect(wrapper.find('.recipient').exists()).toBe(false);
    expect(wrapper.emitted('update:name')?.at(-1)).toEqual(['']);
    wrapper.unmount();
  });

  it('applies the wallet input surface class while preserving parent classes', () => {
    const wrapper = mount(AddressBookInput, {
      props: {
        modelValue: '',
        value: '',
        isValid: false,
      },
      attrs: {
        class: 'wallet-send-address',
      },
      global: {
        components: {
          's-input': SInput,
        },
        stubs: {
          AddressBookContact: true,
          AddressBookList: true,
          WalletAccount: true,
        },
      },
    });

    const inputRoot = wrapper.find('.s-input.address-input__field');

    expect(inputRoot.exists()).toBe(true);
    expect(inputRoot.classes()).toContain('wallet-send-address');
  });

  it('trims the emitted address from the computed proxy setter', () => {
    const emit = vi.fn();
    const { state } = mountSetup(
      AddressBookInput as any,
      {
        modelValue: '',
        value: '',
        isValid: false,
      },
      { emit }
    );

    state.address.value = '  address  ';

    expect(emit).toHaveBeenCalledWith('update:modelValue', 'address');
  });

  it('selects a record and propagates the resolved contact name', () => {
    const emit = vi.fn();
    const { state } = mountSetup(
      AddressBookInput as any,
      {
        modelValue: '',
        value: '',
        isValid: true,
      },
      { emit }
    );

    state.chooseRecord({
      name: 'Alice',
      address: 'address-1',
    });

    expect(state.name.value).toBe('Alice');
    expect(emit).toHaveBeenCalledWith('update:modelValue', 'address-1');
    expect(emit).toHaveBeenCalledWith('update:name', 'Alice');
  });

  it('disposes a subscription that resolves after the component unmounts', async () => {
    let publishAccounts!: (accounts: Array<{ address: string; name: string }>) => void;
    let resolveSubscription!: (unsubscribe: VoidFunction) => void;
    const unsubscribe = vi.fn();

    subscribeToWalletAccountsMock.mockImplementationOnce(
      (_api, _wallet, callback) =>
        new Promise<VoidFunction>((resolve) => {
          publishAccounts = callback;
          resolveSubscription = resolve;
        })
    );

    const { state, unmount } = mountSetup(
      AddressBookInput as any,
      {
        modelValue: '',
        value: '',
        isValid: false,
      },
      { emit: vi.fn() }
    );

    unmount();
    publishAccounts([{ address: 'stale-address', name: 'Stale' }]);
    resolveSubscription(unsubscribe);
    await flushPromises();

    expect(state.accountsRecords.value).toEqual([]);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});
