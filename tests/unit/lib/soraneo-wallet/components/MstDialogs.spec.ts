import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, reactive } from 'vue';

import MstOnboardingDialog from '@/lib/soraneo-wallet/src/components/MST/MstOnboardingDialog.vue';
import MultisigChangeNameDialog from '@/lib/soraneo-wallet/src/components/MST/MultisigChangeNameDialog.vue';
import { SInput } from '@/lib/soramitsu-ui/components/Input';

const mst = vi.hoisted(() => ({
  address: 'owner',
  createMST: vi.fn(() => 'multisig'),
  getMstAddress: vi.fn(() => 'multisig'),
  getMstAccount: vi.fn(() => ({ address: 'multisig' })),
  getMSTName: vi.fn(() => 'Treasury'),
  switchAccount: vi.fn(),
  forgetMSTAccount: vi.fn(),
}));
const showAppNotification = vi.hoisted(() => vi.fn());
const wallet = reactive({
  account: { address: 'owner' },
  isMSTAvailable: true,
  isMstAddressExist: false,
  isMstAccount: false,
  setIsMstAddressExist: vi.fn(),
  setIsMstAccount: vi.fn(),
  syncAccountWithStorage: vi.fn(),
  initMultisigAddress: vi.fn(),
  afterLogin: vi.fn(async (): Promise<void> => {}),
  trackPendingMstTxs: vi.fn(),
  navigate: vi.fn(),
});

vi.mock('@/lib/soraneo-wallet/src/api', () => ({
  api: {
    mst,
    get address() {
      return mst.address;
    },
    connected: true,
    api: { consts: { multisig: { maxSignatories: { toNumber: () => 3 } } } },
    validateAddress: (address: string) => /^(other-)?\w+$/.test(address),
    formatAddress: (address: string) => address.replace(/^other-/, ''),
  },
}));
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => wallet }));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => wallet }));
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/composables/useNotification', () => ({ useNotification: () => ({ showAppNotification }) }));

const slot = { template: '<div><slot /></div>' };
const global = {
  components: { SInput },
  stubs: {
    // Like SModal's default lazy mode, destroy the slot when a modal closes.
    SModal: { props: ['show'], template: '<div v-if="show"><slot /></div>' },
    SButton: { template: '<button><slot /></button>' },
    FormattedAddress: { props: ['value'], template: '<span>{{ value }}</span>' },
    AddressBookInput: {
      props: ['modelValue', 'canRemove', 'onRemove'],
      template: `<div><input class="signer" :value="modelValue" @input="$emit('update:modelValue', $event.target.value)" />
        <button v-if="canRemove" class="remove" @click="onRemove" /></div>`,
    },
    AccountCard: slot,
    SCard: slot,
    SScrollbar: slot,
    SDivider: true,
    SIcon: true,
    STabs: true,
    STab: true,
    SSwitch: true,
    STooltip: true,
  },
};

/** Reach the signer form through the same onboarding button as the wallet. */
async function openForm() {
  const wrapper = mount(MstOnboardingDialog, { props: { visible: true }, global });
  await wrapper.get('.mst-info button').trigger('click');
  await wrapper.get('input[placeholder="mst.enterName"]').setValue('Treasury');
  await wrapper.get('.signer').setValue('alice');
  await wrapper.get('input[type="number"]').setValue('2');
  return wrapper;
}

const review = '.multisig-wallet > button';
const create = '.data-multisig > button';

describe('Multisig wallet dialogs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mst.address = 'owner';
    mst.switchAccount.mockImplementation(() => {
      mst.address = 'multisig';
    });
    mst.forgetMSTAccount.mockImplementation(() => {
      mst.address = 'owner';
    });
    wallet.account.address = 'owner';
    wallet.isMstAccount = false;
    wallet.isMstAddressExist = false;
    wallet.isMSTAvailable = true;
    wallet.syncAccountWithStorage.mockImplementation(() => {
      wallet.account.address = mst.address;
    });
    wallet.setIsMstAccount.mockImplementation((value: boolean) => (wallet.isMstAccount = value));
    wallet.setIsMstAddressExist.mockImplementation((value: boolean) => (wallet.isMstAddressExist = value));
  });

  it.each(['1.5', '0', '1', '3'])('does not silently approve an invalid threshold of %s', async (value) => {
    const wrapper = await openForm();
    await wrapper.get('input[type="number"]').setValue(value);
    expect(wrapper.get(review).attributes('disabled')).toBeDefined();
  });

  it('stops at the runtime signer limit including the connected account', async () => {
    const wrapper = await openForm();
    await wrapper.get('.add-multisig-address button').trigger('click');
    expect(wrapper.get('.add-multisig-address button').attributes('disabled')).toBeDefined();
    await wrapper.get('.remove').trigger('click');
    expect(wrapper.get('.add-multisig-address button').attributes('disabled')).toBeUndefined();
  });

  it('requires a new valid threshold after removing a signer', async () => {
    const wrapper = await openForm();
    await wrapper.get('.add-multisig-address button').trigger('click');
    await wrapper.findAll('.signer')[1].setValue('bob');
    await wrapper.get('input[type="number"]').setValue('3');
    expect(wrapper.get(review).attributes('disabled')).toBeUndefined();
    await wrapper.get('.remove').trigger('click');
    expect(wrapper.get(review).attributes('disabled')).toBeDefined();
    await wrapper.get('input[type="number"]').setValue('2');
    expect(wrapper.get(review).attributes('disabled')).toBeUndefined();
  });

  it.each(['owner', 'alice'])('detects another SS58 representation of %s', async (signer) => {
    const wrapper = await openForm();
    await wrapper.get('.add-multisig-address button').trigger('click');
    await wrapper.findAll('.signer')[1].setValue('other-' + signer);
    expect(wrapper.get(review).attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain('mst.addressEntered');
  });

  it('keeps the confirmation mounted and returns to the same draft on Back', async () => {
    const wrapper = await openForm();
    await wrapper.get(review).trigger('click');
    expect(wrapper.get('.data-multisig').text()).toContain('2/2');
    await wrapper.get('[aria-label="backText"]').trigger('click');
    expect(wrapper.find(create).exists()).toBe(false);
    expect(wrapper.get<HTMLInputElement>('.signer').element.value).toBe('alice');
    expect(wrapper.get<HTMLInputElement>('input[type="number"]').element.value).toBe('2');
    expect(wrapper.emitted('close')).toBeUndefined();
  });

  it('creates the reviewed setup once and leaves pending transaction tracking to afterLogin', async () => {
    const wrapper = await openForm();
    await wrapper.get(review).trigger('click');
    const confirm = wrapper.get(create);
    await Promise.all([confirm.trigger('click'), confirm.trigger('click')]);
    await flushPromises();
    expect(mst.createMST).toHaveBeenCalledExactlyOnceWith(['owner', 'alice'], 2, 'Treasury', 100800);
    expect(wallet.afterLogin).toHaveBeenCalledTimes(1);
    expect(wallet.trackPendingMstTxs).not.toHaveBeenCalled();
    expect(wrapper.emitted('close')).toHaveLength(1);
    expect(showAppNotification).toHaveBeenCalledExactlyOnceWith('mst.successMstSetUp', 'success');
  });

  it('shows the forget confirmation before removing a multisig wallet', async () => {
    wallet.isMstAddressExist = true;
    const wrapper = mount(MultisigChangeNameDialog, { props: { visible: true }, global });
    await wrapper.get('.multisig-change-forget button:last-child').trigger('click');
    expect(mst.forgetMSTAccount).not.toHaveBeenCalled();
    const confirm = wrapper.get('.forget-multisig button');
    await Promise.all([confirm.trigger('click'), confirm.trigger('click')]);
    await flushPromises();
    expect(mst.forgetMSTAccount).toHaveBeenCalledTimes(1);
    expect(mst.switchAccount).toHaveBeenCalledWith(true);
    expect(wallet.afterLogin).toHaveBeenCalledTimes(1);
  });

  it('does not forget an account selected after the confirmation opened', async () => {
    wallet.isMstAddressExist = true;
    const wrapper = mount(MultisigChangeNameDialog, { props: { visible: true }, global });
    await wrapper.get('.multisig-change-forget button:last-child').trigger('click');
    const confirm = wrapper.get('.forget-multisig button');
    wallet.account.address = 'bob';
    await nextTick();
    await confirm.trigger('click');
    expect(mst.forgetMSTAccount).not.toHaveBeenCalled();
    expect(mst.switchAccount).not.toHaveBeenCalled();
  });

  it('never forgets the active signer if the SDK did not switch to the multisig', async () => {
    wallet.isMstAddressExist = true;
    mst.switchAccount.mockImplementationOnce(() => undefined);
    const wrapper = mount(MultisigChangeNameDialog, { props: { visible: true }, global });
    await wrapper.get('.multisig-change-forget button:last-child').trigger('click');
    await wrapper.get('.forget-multisig button').trigger('click');
    expect(mst.forgetMSTAccount).not.toHaveBeenCalled();
    expect(wallet.setIsMstAddressExist).not.toHaveBeenCalled();
    expect(showAppNotification).toHaveBeenCalledWith(expect.any(String), 'error');
  });

  it('forgets the active multisig directly when it is already selected', async () => {
    wallet.isMstAddressExist = true;
    wallet.isMstAccount = true;
    wallet.account.address = mst.address = 'multisig';
    mst.getMstAddress.mockReturnValueOnce('other-multisig');
    const wrapper = mount(MultisigChangeNameDialog, { props: { visible: true }, global });
    await wrapper.get('.multisig-change-forget button:last-child').trigger('click');
    await wrapper.get('.forget-multisig button').trigger('click');
    expect(mst.switchAccount).not.toHaveBeenCalled();
    expect(mst.forgetMSTAccount).toHaveBeenCalledTimes(1);
    expect(wallet.account.address).toBe('owner');
  });
});
