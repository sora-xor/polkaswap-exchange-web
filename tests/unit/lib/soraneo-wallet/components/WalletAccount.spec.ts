import { flushPromises, shallowMount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ref } from 'vue';

import WalletAccount from '@/lib/soraneo-wallet/src/components/Account/WalletAccount.vue';

const getMstAddressMock = vi.hoisted(() => vi.fn(() => ''));
const getMstAccountMock = vi.hoisted(() => vi.fn());
const getAccountIdentity = vi.hoisted(() => vi.fn());
const formatAccountAddressMock = vi.hoisted(() => vi.fn((address: string) => address));
const walletStoreMock = vi.hoisted(() => ({
  account: null as any,
}));
const network = ref('main');
const settingsStoreMock = vi.hoisted(() => ({
  get soraNetwork() {
    return network.value;
  },
  isWalletLoaded: false,
}));

vi.mock('@/lib/soraneo-wallet/src/api', () => ({
  api: {
    connected: false,
    mst: {
      getMstAddress: getMstAddressMock,
      getMstAccount: getMstAccountMock,
    },
  },
}));

vi.mock('@/composables/useLoading', () => ({
  useLoading: () => ({
    withApi: async (handler: () => Promise<void>) => await handler(),
  }),
}));

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => walletStoreMock,
}));

vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => settingsStoreMock,
}));

vi.mock('@/util', () => ({
  formatAccountAddress: formatAccountAddressMock,
  getAccountIdentity,
}));

/** Render the identity that the user sees alongside a selected recipient. */
function mountRecipient(address: string) {
  return shallowMount(WalletAccount, {
    props: { polkadotAccount: { address, name: '' }, withIdentity: true },
    global: {
      stubs: {
        AccountCard: { template: '<div><slot name="name" /></div>' },
        Identity: { props: ['identity'], template: '<span>{{ identity.name }}</span>' },
      },
    },
  });
}

describe('WalletAccount', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    formatAccountAddressMock.mockImplementation((address: string) => address);
    walletStoreMock.account = null;
    settingsStoreMock.isWalletLoaded = false;
    getAccountIdentity.mockReset().mockResolvedValue(null);
    getMstAccountMock.mockReset().mockReturnValue(null);
  });

  it('re-reads identity for the same address when its network changes during a lookup', async () => {
    const first = Promise.withResolvers<{ name: string }>();
    getAccountIdentity.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ name: 'New network' });
    const wrapper = mountRecipient('alice');
    await flushPromises();
    network.value = 'test';
    await flushPromises();
    first.resolve({ name: 'Old network' });
    await flushPromises();
    expect(wrapper.text()).toBe('New network');
    expect(wrapper.emitted('identity')).toEqual([[{ name: 'New network' }]]);
    wrapper.unmount();
    network.value = 'main';
  });

  it('clears the previous identity immediately and ignores out-of-order results for reused recipient rows', async () => {
    const delayed = Promise.withResolvers<{ name: string }>();
    getAccountIdentity
      .mockResolvedValueOnce({ name: 'Alice' })
      .mockReturnValueOnce(delayed.promise)
      .mockResolvedValueOnce({ name: 'Carol' });
    const wrapper = mountRecipient('alice');
    await flushPromises();
    expect(wrapper.text()).toBe('Alice');
    await wrapper.setProps({ polkadotAccount: { address: 'bob', name: 'Bob' } });
    expect(wrapper.text()).toBe('Bob');
    await wrapper.setProps({ polkadotAccount: { address: 'carol', name: '' } });
    await flushPromises();
    delayed.resolve({ name: 'Bob on chain' });
    await flushPromises();
    expect(wrapper.text()).toBe('Carol');
    expect(wrapper.emitted('identity')?.at(-1)).toEqual([{ name: 'Carol' }]);
  });

  it('does not publish an earlier recipient identity after that row is reused', async () => {
    const delayed = Promise.withResolvers<{ name: string }>();
    getAccountIdentity.mockReturnValueOnce(delayed.promise).mockResolvedValueOnce({ name: 'Bob' });
    const wrapper = mountRecipient('alice');
    await wrapper.setProps({ polkadotAccount: { address: 'bob', name: '' } });
    await flushPromises();
    delayed.resolve({ name: 'Alice' });
    await flushPromises();
    expect(wrapper.text()).toBe('Bob');
    expect(wrapper.emitted('identity')).toEqual([[{ name: 'Bob' }]]);
  });

  it('does not label an unnamed recipient with the connected multisig name', () => {
    getMstAddressMock.mockReturnValueOnce('multisig');
    getMstAccountMock.mockReturnValueOnce({ meta: { name: 'Treasury' } });
    const wrapper = mountRecipient('other');
    expect(wrapper.text()).toBe('<unknown>');
  });

  it('mounts with wallet/settings facades without runtime reference errors', () => {
    const wrapper = shallowMount(WalletAccount, {
      global: {
        stubs: {
          AccountCard: {
            template:
              '<div><slot name="avatar"></slot><slot name="name"></slot><slot name="description"></slot><slot></slot></div>',
          },
          WalletAvatar: true,
          Identity: true,
          FormattedAddress: true,
        },
      },
    });

    expect(wrapper.vm.name).toBe('<unknown>');
    expect(getMstAddressMock).toHaveBeenCalled();
  });

  it('falls back to raw account address when formatter returns empty string', () => {
    const accountAddress = 'cnRXua6zs8TaE87BQFL6uWVbT2g6GXsUjwk6PTvL6UHcHDCvo';
    walletStoreMock.account = {
      address: accountAddress,
      name: 'E2E Wallet',
      source: 'polkadot-js',
    };
    formatAccountAddressMock.mockReturnValueOnce('');

    const wrapper = shallowMount(WalletAccount, {
      global: {
        stubs: {
          AccountCard: {
            template:
              '<div><slot name="avatar"></slot><slot name="name"></slot><slot name="description"></slot><slot></slot></div>',
          },
          WalletAvatar: true,
          Identity: true,
          FormattedAddress: true,
        },
      },
    });

    expect(wrapper.vm.address).toBe(accountAddress);
    expect(formatAccountAddressMock).toHaveBeenCalledWith(accountAddress, true, expect.any(Object));
  });
});
