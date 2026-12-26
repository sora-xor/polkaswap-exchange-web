import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';

import AddressBookContact from '@/lib/soraneo-wallet/src/components/AddressBook/Contact.vue';
import { SInput } from '@/lib/soramitsu-ui/components/Input';

const getAccountIdentity = vi.hoisted(() => vi.fn());
const network = ref('main');
vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => ({
    get soraNetwork() {
      return network.value;
    },
  }),
}));
vi.mock('@/util', () => ({
  getAccountIdentity,
  validateAddress: (value: string) => !!value,
  formatAccountAddress: (value: string) => value.replace(/^alternate-/, ''),
}));
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/composables/useCopyAddress', () => ({
  useCopyAddress: () => ({ copyTooltip: (text: string) => text, handleCopyAddress: vi.fn() }),
}));

/** Open the same persistent dialog used to edit or create saved recipients. */
async function openDialog() {
  const wrapper = mount(AddressBookContact, {
    props: { visible: false, book: { cnAlice: 'Alice' } },
    global: {
      components: { SInput },
      stubs: {
        DialogBase: { props: ['visible'], template: '<div v-if="visible"><slot /></div>' },
        SButton: { template: '<button><slot /></button>' },
        STooltip: true,
      },
    },
  });
  await wrapper.setProps({ visible: true });
  return wrapper;
}

describe('Saved recipient dialog', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    getAccountIdentity.mockReset().mockResolvedValue(null);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('prevents another SS58 spelling from overwriting an existing contact', async () => {
    const wrapper = await openDialog();
    await wrapper.get('[placeholder="nameText"]').setValue('Bob');
    await wrapper.get('[placeholder="addressText"]').setValue('alternate-cnAlice');
    expect(wrapper.get('button').text()).toBe('addressBook.btn.present');
    await wrapper.get('button').trigger('click');
    expect(wrapper.emitted('add')).toBeUndefined();
  });

  it('stores a new recipient using the same normalized key as the duplicate check', async () => {
    const wrapper = await openDialog();
    await wrapper.get('[placeholder="nameText"]').setValue(' Bob ');
    await wrapper.get('[placeholder="addressText"]').setValue('alternate-cnBob');
    await wrapper.get('button').trigger('click');
    expect(wrapper.emitted('add')).toEqual([[{ address: 'cnBob', name: 'Bob' }]]);
  });

  it('never replaces the current identity with an older lookup', async () => {
    const previous = Promise.withResolvers<{ name: string }>();
    getAccountIdentity.mockReturnValueOnce(previous.promise).mockResolvedValueOnce({ name: 'Bob' });
    const wrapper = await openDialog();
    const input = wrapper.get('[placeholder="addressText"]');
    const identity = wrapper.get<HTMLInputElement>('[placeholder="addressBook.identity"]');
    await input.setValue('cnAlice');
    await vi.advanceTimersByTimeAsync(500);
    await input.setValue('cnBob');
    await vi.advanceTimersByTimeAsync(500);
    expect(identity.element.value).toBe('Bob');
    previous.resolve({ name: 'Alice' });
    await vi.advanceTimersByTimeAsync(0);
    expect(identity.element.value).toBe('Bob');
    await input.setValue('');
    expect(identity.element.value).toBe('addressBook.none');
  });

  it('discards a pending identity from another network even when the recipient is unchanged', async () => {
    const first = Promise.withResolvers<{ name: string }>();
    getAccountIdentity.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ name: 'New network' });
    const wrapper = await openDialog();
    await wrapper.get('[placeholder="addressText"]').setValue('cnAlice');
    const identity = wrapper.get<HTMLInputElement>('[placeholder="addressBook.identity"]');
    await vi.advanceTimersByTimeAsync(500);
    network.value = 'test';
    await vi.advanceTimersByTimeAsync(500);
    first.resolve({ name: 'Old network' });
    await vi.advanceTimersByTimeAsync(0);
    expect(identity.element.value).toBe('New network');
    network.value = 'main';
    await vi.advanceTimersByTimeAsync(0);
    expect(identity.element.value).toBe('addressBook.none');
  });

  it('cancels a pending lookup on close and checks a prefilled address when editing', async () => {
    const wrapper = await openDialog();
    await wrapper.get('[placeholder="addressText"]').setValue('cnBob');
    await wrapper.setProps({ visible: false });
    await vi.advanceTimersByTimeAsync(500);
    expect(getAccountIdentity).not.toHaveBeenCalled();
    getAccountIdentity.mockResolvedValueOnce({ name: 'Alice identity' });
    await wrapper.setProps({ visible: true, isEditMode: true, prefilledAddress: 'cnAlice' });
    await vi.advanceTimersByTimeAsync(500);
    expect(wrapper.get<HTMLInputElement>('[placeholder="addressBook.identity"]').element.value).toBe('Alice identity');
    await wrapper.get('[placeholder="nameText"]').setValue('Renamed');
    await wrapper.get('button').trigger('click');
    expect(wrapper.emitted('add')).toEqual([[{ address: 'cnAlice', name: 'Renamed' }]]);
  });
});
