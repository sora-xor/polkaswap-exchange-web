import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';

import button from '@/directives/button';
import AddressBookList from '@/lib/soraneo-wallet/src/components/AddressBook/List.vue';
import SDropdown from '@/lib/soramitsu-ui/components/Select/SDropdown.vue';
import SDropdownItem from '@/lib/soramitsu-ui/components/Select/SDropdownItem.vue';

const network = ref('main');
vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => ({
    get soraNetwork() {
      return network.value;
    },
  }),
}));
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => ({ account: null }) }));
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/composables/useLoading', () => ({
  useLoading: () => ({ withApi: (callback: VoidFunction) => callback() }),
}));
const getAccountIdentity = vi.hoisted(() => vi.fn(async (): Promise<{ name: string } | null> => null));
vi.mock('@/util', () => ({
  formatAccountAddress: (value: string) => value.replace(/^alternate-/, ''),
  getAccountIdentity,
}));

const recipient = { address: 'cnAlice', name: 'Alice', source: 'wallet' };

/** Exercise native bubbling through WalletAccount, AccountCard, and the production dropdown. */
function openBook(excludedAddress = '') {
  return mount(AddressBookList, {
    attachTo: document.body,
    props: { visible: true, records: [recipient], excludedAddress },
    global: {
      directives: { button },
      components: { SDropdown, SDropdownItem },
      stubs: {
        's-popover-panel': false,
        DialogBase: { template: '<div><slot /></div>' },
        SScrollbar: { template: '<div><slot /></div>' },
        SCard: { template: '<div><slot /></div>' },
        SIcon: true,
        SButton: true,
        FormattedAddress: true,
        WalletAvatar: true,
        Identity: { props: ['identity'], template: '<span>{{ identity.name }}</span>' },
        SearchInput: { template: '<input @input="$emit(\'update:modelValue\', $event.target.value)" />' },
      },
    },
  });
}

describe('Address book recipients', () => {
  it.each([
    ['edit', 'open', ['cnAlice', true]],
    ['delete', 'remove', ['cnAlice']],
    ['send', 'select', [recipient]],
  ] as const)('opens the action menu without selecting a recipient before %s', async (action, event, args) => {
    const wrapper = openBook();
    await wrapper.get('.account-actions').trigger('click');
    await flushPromises();
    expect(wrapper.emitted('select')).toBeUndefined();
    expect(wrapper.emitted('close')).toBeUndefined();
    const options = Array.from(document.body.querySelectorAll<HTMLElement>('.account-actions__item'));
    const item = options.find((option) => option.textContent?.trim() === 'addressBook.options.' + action);
    expect(item).toBeDefined();
    item?.click();
    expect(wrapper.emitted(event)).toEqual([args]);
    if (action !== 'send') expect(wrapper.emitted('select')).toBeUndefined();
  });

  it('allows direct selection by clicking the contact row', async () => {
    const wrapper = openBook();
    await wrapper.get('.account').trigger('click');
    expect(wrapper.emitted('select')).toEqual([[recipient]]);
    expect(wrapper.emitted('close')).toHaveLength(1);
  });

  it('keeps an open menu attached to its recipient when a new contact sorts above it', async () => {
    const wrapper = openBook();
    await wrapper.get('.account-actions').trigger('click');
    await flushPromises();
    await wrapper.setProps({ records: [recipient, { address: 'cnAaron', name: 'Aaron', source: 'wallet' }] });
    await flushPromises();
    const options = Array.from(document.body.querySelectorAll<HTMLElement>('.account-actions__item'));
    expect(options).toHaveLength(3);
    const item = options.find((option) => option.textContent?.trim() === 'addressBook.options.delete');
    item?.click();
    expect(wrapper.emitted('remove')).toEqual([['cnAlice']]);
  });

  it('finds a saved contact by identity when the search precedes the lookup response', async () => {
    const pending = Promise.withResolvers<{ name: string }>();
    getAccountIdentity.mockReturnValueOnce(pending.promise);
    const wrapper = openBook();
    await wrapper.get('input').setValue('on-chain');
    expect(wrapper.find('.address-book__no-found-records').exists()).toBe(true);
    pending.resolve({ name: 'On-chain' });
    await flushPromises();
    expect(wrapper.get('.account').isVisible()).toBe(true);
    expect(wrapper.get('.account').text()).toContain('On-chain');
    await wrapper.get('.account').trigger('click');
    expect(wrapper.emitted('select')?.[0][0]).toMatchObject(recipient);
  });

  it('stops matching a previous network identity while the replacement read is pending', async () => {
    const pending = Promise.withResolvers<{ name: string }>();
    const wrapper = openBook();
    await flushPromises();
    getAccountIdentity.mockResolvedValueOnce({ name: 'First label' }).mockReturnValueOnce(pending.promise);
    await wrapper.setProps({ records: [], accounts: [recipient] });
    await flushPromises();
    await wrapper.get('input').setValue('first label');
    expect(wrapper.get('.account').isVisible()).toBe(true);
    network.value = 'test';
    await flushPromises();
    expect(wrapper.find('.address-book__no-found-records').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('First label');
    pending.resolve({ name: 'Second label' });
    await flushPromises();
    await wrapper.get('input').setValue('second label');
    expect(wrapper.get('.account').isVisible()).toBe(true);
    expect(wrapper.get('.account').text()).toContain('Second label');
    network.value = 'main';
  });

  it('excludes the connected wallet even if it uses another SS58 prefix', () => {
    const wrapper = openBook('alternate-cnAlice');
    expect(wrapper.find('.account').exists()).toBe(false);
  });
});
