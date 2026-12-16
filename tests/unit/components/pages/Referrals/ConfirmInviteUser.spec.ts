import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive, ref, watch } from 'vue';

const signer = vi.hoisted(() => ({ address: 'cn-user' }));
const setInvitedUser = vi.fn<(referrer: string) => Promise<void>>();
const approveReferrer = vi.fn();
const resetStorageReferrer = vi.fn();
const beforeSign = vi.fn();
const withNotifications = vi.fn(async (handler: () => Promise<void>) => {
  try {
    await beforeSign();
    await handler();
    return { submitted: true };
  } catch (error) {
    return { submitted: false, error };
  }
});

vi.mock('@/lib/soraneo-wallet/src/api', async () => {
  const { createWalletMock } = await import('@tests/stubs/createWalletMock');
  const wallet = createWalletMock();
  return {
    api: {
      ...wallet.api,
      get address() {
        return signer.address;
      },
      referralSystem: { ...wallet.api.referralSystem, setInvitedUser },
    },
  };
});

vi.mock('@/composables/useTransaction', () => ({
  useTransaction: () => ({
    loading: ref(false),
    withNotifications,
  }),
}));

const walletStore = reactive({
  address: 'cn-user',
  accountSource: 'extension',
  soraNetwork: 'mainnet',
  isLoggedIn: true,
  networkFees: { ReferralSetInvitedUser: '1' } as { ReferralSetInvitedUser?: string },
});

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => walletStore,
}));

const referralsStoreMock = reactive({
  referrer: '',
  storageReferrer: '0x123',
  approveReferrer,
  resetStorageReferrer,
});

vi.mock('@/stores/referrals', () => ({
  useReferralsStore: () => referralsStoreMock,
}));

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

const stubs = {
  's-button': { template: '<button><slot /></button>' },
  's-icon': { template: '<i />' },
  's-modal': { template: '<div><slot /></div>' },
};

const mountComponent = (visible = true) =>
  import('@/features/referrals/components/ConfirmInviteUser.vue').then(({ default: component }) =>
    mount(component, {
      props: { visible },
      global: { stubs },
    })
  );

describe('ReferralsConfirmInviteUser.vue', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    walletStore.address = 'cn-user';
    signer.address = 'cn-user';
    walletStore.networkFees.ReferralSetInvitedUser = '1';
    referralsStoreMock.referrer = '';
    referralsStoreMock.storageReferrer = '0x123';
    resetStorageReferrer.mockImplementation(() => {
      referralsStoreMock.storageReferrer = '';
    });
    setInvitedUser.mockResolvedValue(undefined);
  });

  it('can retry the same invitation after closing the unavailable dialog in the shell', async () => {
    delete walletStore.networkFees.ReferralSetInvitedUser;
    const { default: ConfirmInviteUser } = await import('@/features/referrals/components/ConfirmInviteUser.vue');
    const wrapper = mount(
      {
        components: { ConfirmInviteUser },
        setup() {
          const visible = ref(true);
          watch(
            () => referralsStoreMock.storageReferrer,
            (referrer) => {
              if (referrer) visible.value = true;
            }
          );
          return { visible };
        },
        template: '<ConfirmInviteUser v-if="visible" v-model:visible="visible" />',
      },
      { global: { stubs } }
    );
    await wrapper.get('button.dialog-card__close').trigger('click');
    expect(wrapper.findComponent(ConfirmInviteUser).exists()).toBe(false);
    expect(referralsStoreMock.storageReferrer).toBe('');
    walletStore.networkFees.ReferralSetInvitedUser = '1';
    referralsStoreMock.storageReferrer = '0x123';
    await wrapper.vm.$nextTick();
    await wrapper.get('button.s-typography-button--large').trigger('click');
    await flushPromises();
    expect(setInvitedUser).toHaveBeenCalledExactlyOnceWith('0x123');
  });

  it('keeps a pending invitation when the overlay is unmounted without dismissal', async () => {
    const wrapper = await mountComponent();
    wrapper.unmount();
    expect(resetStorageReferrer).not.toHaveBeenCalled();
    expect(referralsStoreMock.storageReferrer).toBe('0x123');
  });

  it('waits for a quoted invitation fee and accepts a genuine zero', async () => {
    delete walletStore.networkFees.ReferralSetInvitedUser;
    const wrapper = await mountComponent();
    expect(wrapper.get('button.s-typography-button--large').attributes('disabled')).toBeDefined();
    await wrapper.vm.handleConfirmInviteUser();
    expect(withNotifications).not.toHaveBeenCalled();
    walletStore.networkFees.ReferralSetInvitedUser = '0';
    await wrapper.vm.$nextTick();
    expect(wrapper.get('button.s-typography-button--large').attributes('disabled')).toBeUndefined();
    await wrapper.vm.handleConfirmInviteUser();
    expect(setInvitedUser).toHaveBeenCalledWith('0x123');
  });

  it.each(['account', 'signer', 'referrer', 'fee', 'existing'])(
    'aborts an invitation when the %s changes during authorization',
    async (change) => {
      const pending = Promise.withResolvers<void>();
      beforeSign.mockReturnValueOnce(pending.promise);
      const wrapper = await mountComponent();
      const confirmation = wrapper.vm.handleConfirmInviteUser();
      if (change === 'signer') signer.address = 'cn-other';
      if (change === 'account') walletStore.address = 'cn-other';
      if (change === 'referrer') referralsStoreMock.storageReferrer = '0x456';
      if (change === 'fee') walletStore.networkFees.ReferralSetInvitedUser = '2';
      if (change === 'existing') referralsStoreMock.referrer = '0x789';
      pending.resolve();
      await confirmation;
      expect(setInvitedUser).not.toHaveBeenCalled();
      expect(resetStorageReferrer).not.toHaveBeenCalled();
      expect(wrapper.emitted('confirm')).toBeUndefined();
    }
  );

  it('approves and confirms referral when invitation succeeds', async () => {
    const wrapper = await mountComponent();
    await (wrapper.vm as { handleConfirmInviteUser: () => Promise<void> }).handleConfirmInviteUser();
    await wrapper.vm.$nextTick();

    expect(approveReferrer).toHaveBeenNthCalledWith(1, true);
    expect(withNotifications).toHaveBeenCalledTimes(1);
    expect(setInvitedUser).toHaveBeenCalledWith('0x123');
  });

  it('rolls back approval when invitation fails', async () => {
    setInvitedUser.mockRejectedValueOnce(new Error('fail'));
    const wrapper = await mountComponent();
    await (wrapper.vm as { handleConfirmInviteUser: () => Promise<void> }).handleConfirmInviteUser();
    await wrapper.vm.$nextTick();

    expect(approveReferrer).toHaveBeenNthCalledWith(1, true);
    expect(approveReferrer).toHaveBeenNthCalledWith(2, false);
    expect((wrapper.vm as any).isVisible).toBe(true);
    expect(resetStorageReferrer).not.toHaveBeenCalled();
    expect(wrapper.emitted('confirm')).toBeUndefined();
  });

  it('skips invitation request when referrer already exists', async () => {
    referralsStoreMock.referrer = '0xabc';
    const wrapper = await mountComponent();
    await (wrapper.vm as { handleConfirmInviteUser: () => Promise<void> }).handleConfirmInviteUser();
    await wrapper.vm.$nextTick();

    expect(setInvitedUser).not.toHaveBeenCalled();
  });
});
