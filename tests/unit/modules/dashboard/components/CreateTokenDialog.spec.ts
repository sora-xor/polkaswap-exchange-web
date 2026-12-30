import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { expectFeeRequired, resetDialog, wallet, withNotifications } from './assetDialog';
import { TokenTabs } from '@/consts';
import { Operation } from '@/lib/substrate/sdk';
import CreateTokenDialog from '@/modules/dashboard/components/CreateTokenDialog.vue';

const registerAsset = vi.hoisted(() => vi.fn());
const tabComponentStub = vi.hoisted(() => ({
  name: 'TabComponentStub',
  props: ['loading'],
  setup: () => ({ isCreateDisabled: false, buttonTitle: 'Create from form', registerAsset, resetForm: vi.fn() }),
  template: '<div class="tab-component-stub" />',
}));

vi.mock('@/modules/dashboard/components/CreateSimpleToken.vue', () => ({ default: tabComponentStub }));
vi.mock('@/modules/dashboard/components/CreateNftToken.vue', () => ({ default: tabComponentStub }));

/** Keep tab selection and transaction review real while stubbing the individual token forms. */
const mountComponent = () =>
  mount(CreateTokenDialog, {
    props: { visible: true },
    global: {
      stubs: {
        's-tabs': { props: ['value'], emits: ['update:modelValue'], template: '<div><slot /></div>' },
        's-tab': { props: ['label', 'name'], template: '<div>{{ label }}</div>' },
      },
    },
  });

describe('CreateTokenDialog.vue', () => {
  beforeEach(() => resetDialog(Operation.RegisterAsset));

  it('enables create button when fee is affordable', () => {
    expect(mountComponent().vm.disabled).toBe(false);
  });

  it('renders the selected token tab through the component map', () => {
    expect(mountComponent().find('.tab-component-stub').exists()).toBe(true);
  });

  it('disables create button when xor balance is insufficient', () => {
    wallet.networkFees.RegisterAsset = '20';
    expect(mountComponent().vm.disabled).toBe(true);
  });

  it('updates current tab via handler', () => {
    const { vm } = mountComponent();
    expect(vm.currentTab).toBe('CreateSimpleToken');
    vm.handleChangeTab(TokenTabs.NonFungibleToken);
    expect(vm.currentTab).toBe('CreateNftToken');
  });

  it('submits the active form through transaction notifications and closes dialog', async () => {
    const wrapper = mountComponent();
    await wrapper.vm.handleCreate();

    expect(withNotifications).toHaveBeenCalledTimes(1);
    expect(registerAsset).toHaveBeenCalledTimes(1);
    expect(wrapper.vm.isVisible).toBe(false);
    expect(wrapper.emitted('update:visible')).toEqual([[false]]);
  });

  it('keeps the dialog open when asset registration is not submitted', async () => {
    withNotifications.mockImplementationOnce(async (submit) => {
      await submit();
      return { submitted: false };
    });
    const wrapper = mountComponent();
    await wrapper.vm.handleCreate();

    expect(registerAsset).toHaveBeenCalledTimes(1);
    expect(wrapper.vm.isVisible).toBe(true);
    expect(wrapper.emitted('update:visible')).toBeUndefined();
  });

  it('blocks a missing RegisterAsset quote and permits an explicit zero', () => {
    expectFeeRequired(Operation.RegisterAsset, () => mountComponent().vm);
  });

  it('does not submit the other tab while waiting for the wallet', async () => {
    const { vm } = mountComponent();
    withNotifications.mockImplementationOnce(async (submit) => {
      vm.handleChangeTab(TokenTabs.NonFungibleToken);
      await expect(submit()).rejects.toMatchObject({ key: 'ux.swap.status.reviewChanged' });
      return { submitted: false };
    });
    await vm.handleCreate();
    expect(withNotifications).toHaveBeenCalledTimes(1);
    expect(registerAsset).not.toHaveBeenCalled();
  });
});
