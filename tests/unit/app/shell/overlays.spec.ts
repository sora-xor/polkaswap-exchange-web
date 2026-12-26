import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, reactive, ref } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import BlockedDialog from '@/components/App/BrowserNotification/BlockedDialog.vue';
import EnableDialog from '@/components/App/BrowserNotification/EnableDialog.vue';
import { dialogBaseStub } from '@tests/stubs/walletComponents';

const showConfirmInviteUser = ref(true);
const showWalletOverlays = ref(true);
const showAlertSettingsPopup = ref(true);
const showSoraMobilePopup = ref(true);
const showBrowserNotifPopup = ref(true);
const showBrowserNotifBlockedPopup = ref(true);
const orientationWarningVisible = ref(true);
const showNotificationMST = ref(true);
const showNotifsDarkPage = ref(false);
const showErrorLocalStorageExceed = ref(true);
const isSignTxDialogVisible = ref(true);
const showSoraAccountDialog = ref(true);
const account = ref({ address: '5mock-account' });
const chainApi = ref<{ isReady: boolean } | null>({ isReady: true });

const clearLocalStorage = vi.fn();
const setDarkPage = (visible: boolean) => {
  showNotifsDarkPage.value = visible;
};
const settings = reactive({
  isBrowserNotificationApiAvailable: ref(true),
  setBrowserNotifsAgreement: vi.fn(),
  setBrowserNotifsPopupBlocked: (visible: boolean) => {
    showBrowserNotifBlockedPopup.value = visible;
  },
});
const setSignTxDialogVisibility = vi.fn();
const tMock = vi.fn((key: string) => key);

const createVisibleStub = (name: string, extraProps: string[] = []) =>
  defineComponent({
    name,
    props: ['visible', ...extraProps],
    emits: ['update:visible', 'delete-data-local-storage'],
    template: `<div :class="['${name}']"><slot /></div>`,
  });

vi.mock('@/app/shell/context', () => ({
  useAppShellContext: () => ({
    account,
    chainApi,
    clearLocalStorage,
    isSignTxDialogVisible,
    orientationWarningVisible,
    setDarkPage,
    setSignTxDialogVisibility,
    showAlertSettingsPopup,
    showBrowserNotifBlockedPopup,
    showBrowserNotifPopup,
    showConfirmInviteUser,
    showErrorLocalStorageExceed,
    showNotifsDarkPage,
    showNotificationMST,
    showSoraAccountDialog,
    showSoraMobilePopup,
    showWalletOverlays,
    t: tMock,
  }),
}));

vi.mock('@/components/App/Alerts/Alerts.vue', () => ({
  default: defineComponent({ name: 'AlertsStub', template: '<div class="alerts-stub" />' }),
}));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => settings }));
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: tMock }) }));
vi.mock('@/components/App/BrowserNotification/BlockedRotatePhone.vue', () => ({
  default: createVisibleStub('AppBrowserNotifsBlockedRotatePhoneStub'),
}));
vi.mock('@/components/App/BrowserNotification/LocalStorageOverride.vue', () => ({
  default: createVisibleStub('AppBrowserNotifsLocalStorageOverrideStub'),
}));
vi.mock('@/components/App/BrowserNotification/MstNotificationTrxs.vue', () => ({
  default: createVisibleStub('AppBrowserMstNotificationTrxsStub'),
}));
vi.mock('@/components/App/MobilePopup.vue', () => ({
  default: createVisibleStub('AppMobilePopupStub'),
}));
vi.mock('@/components/shared/Dialog/SelectSoraAccount.vue', () => ({
  default: defineComponent({
    name: 'SelectSoraAccountDialogStub',
    template: '<div class="select-sora-account-dialog-stub" />',
  }),
}));
vi.mock('@/app/shell/components', () => ({
  Alerts: defineComponent({ name: 'AlertsStub', template: '<div class="alerts-stub" />' }),
  AppBrowserNotifsBlockedDialog: BlockedDialog,
  AppBrowserNotifsBlockedRotatePhone: createVisibleStub('AppBrowserNotifsBlockedRotatePhoneStub'),
  AppBrowserNotifsEnableDialog: EnableDialog,
  AppBrowserNotifsLocalStorageOverride: createVisibleStub('AppBrowserNotifsLocalStorageOverrideStub'),
  AppBrowserMstNotificationTrxs: createVisibleStub('AppBrowserMstNotificationTrxsStub'),
  AppMobilePopup: createVisibleStub('AppMobilePopupStub'),
  BridgeTransferNotification: defineComponent({
    name: 'BridgeTransferNotificationStub',
    template: '<div class="bridge-transfer-notification-stub" />',
  }),
  ConfirmDialog: defineComponent({
    name: 'ConfirmDialogStub',
    props: ['chainApi', 'account', 'visibility', 'setVisibility'],
    template: '<div class="confirm-dialog-stub" />',
  }),
  NotificationEnablingPage: defineComponent({
    name: 'NotificationEnablingPageStub',
    template: '<div class="notification-enabling-page-stub"><slot /></div>',
  }),
  ReferralsConfirmInviteUser: createVisibleStub('ReferralsConfirmInviteUserStub'),
  SelectSoraAccountDialog: defineComponent({
    name: 'SelectSoraAccountDialogStub',
    template: '<div class="select-sora-account-dialog-stub" />',
  }),
  TemporaryWalletRequestDialog: defineComponent({
    name: 'TemporaryWalletRequestDialogStub',
    template: '<div class="temporary-wallet-request-dialog-stub" />',
  }),
}));
vi.mock('@/lib/soraneo-wallet/src/components/NotificationEnablingPage.vue', () => ({
  default: defineComponent({
    name: 'NotificationEnablingPageStub',
    template: '<div class="notification-enabling-page-stub"><slot /></div>',
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/components/ConfirmDialog.vue', () => ({
  default: defineComponent({
    name: 'ConfirmDialogStub',
    props: ['chainApi', 'account', 'visibility', 'setVisibility'],
    template: '<div class="confirm-dialog-stub" />',
  }),
}));

let AppShellOverlays: (typeof import('@/app/shell/AppShellOverlays.vue'))['default'];

/** Exercise the notification dialogs with the shell's real conditional mounting. */
const mountOverlays = () =>
  mount(AppShellOverlays, { global: { stubs: { DialogBase: dialogBaseStub, SImage: true } } });

afterEach(() => {
  vi.unstubAllGlobals();
});

beforeEach(async () => {
  showConfirmInviteUser.value = true;
  showWalletOverlays.value = true;
  showAlertSettingsPopup.value = true;
  showSoraMobilePopup.value = true;
  showBrowserNotifPopup.value = true;
  showBrowserNotifBlockedPopup.value = true;
  orientationWarningVisible.value = true;
  showNotificationMST.value = true;
  showNotifsDarkPage.value = false;
  showErrorLocalStorageExceed.value = true;
  isSignTxDialogVisible.value = true;
  showSoraAccountDialog.value = true;
  account.value = { address: '5mock-account' };
  chainApi.value = { isReady: true };
  clearLocalStorage.mockClear();
  settings.setBrowserNotifsAgreement.mockClear();
  setSignTxDialogVisibility.mockClear();
  tMock.mockClear();

  AppShellOverlays = (await import('@/app/shell/AppShellOverlays.vue')).default;
});

describe('AppShellOverlays', () => {
  it('renders wallet-scoped overlays and passes confirm dialog state through the shell context', () => {
    const wrapper = mountOverlays();

    expect(wrapper.findComponent({ name: 'ReferralsConfirmInviteUserStub' }).props('visible')).toBe(true);
    expect(wrapper.findComponent({ name: 'BridgeTransferNotificationStub' }).exists()).toBe(true);
    expect(wrapper.getComponent(EnableDialog).props('visible')).toBe(true);
    expect(wrapper.getComponent(BlockedDialog).props('visible')).toBe(true);
    expect(wrapper.findComponent({ name: 'AppBrowserNotifsBlockedRotatePhoneStub' }).props('visible')).toBe(true);
    expect(wrapper.findComponent({ name: 'AppBrowserMstNotificationTrxsStub' }).props('visible')).toBe(true);
    expect(wrapper.findComponent({ name: 'AppBrowserNotifsLocalStorageOverrideStub' }).props('visible')).toBe(true);
    expect(wrapper.findComponent({ name: 'AppMobilePopupStub' }).props('visible')).toBe(true);
    expect(wrapper.findComponent({ name: 'AlertsStub' }).exists()).toBe(true);
    expect(wrapper.findComponent({ name: 'SelectSoraAccountDialogStub' }).exists()).toBe(true);

    const confirmDialog = wrapper.findComponent({ name: 'ConfirmDialogStub' });
    expect(confirmDialog.props('chainApi')).toBe(chainApi.value);
    expect(confirmDialog.props('account')).toEqual({ address: '5mock-account' });
    expect(confirmDialog.props('visibility')).toBe(true);
    expect(confirmDialog.props('setVisibility')).toBe(setSignTxDialogVisibility);
  });

  it('keeps global overlays mounted while hiding wallet-bound overlays during wallet teardown', () => {
    showWalletOverlays.value = false;

    const wrapper = mountOverlays();

    expect(wrapper.findComponent({ name: 'ReferralsConfirmInviteUserStub' }).exists()).toBe(false);
    expect(wrapper.findComponent({ name: 'BridgeTransferNotificationStub' }).exists()).toBe(false);
    expect(wrapper.findComponent(EnableDialog).exists()).toBe(false);
    expect(wrapper.findComponent({ name: 'AppBrowserNotifsLocalStorageOverrideStub' }).exists()).toBe(false);
    expect(wrapper.findComponent({ name: 'AppMobilePopupStub' }).exists()).toBe(true);
    expect(wrapper.findComponent({ name: 'AlertsStub' }).exists()).toBe(true);
    expect(wrapper.findComponent({ name: 'ConfirmDialogStub' }).exists()).toBe(true);
  });

  it('mounts the temporary wallet approval dialog only while a transaction waits, even during wallet teardown', async () => {
    const { requestTemporaryWalletApproval, rejectTemporaryWalletRequest, temporaryWalletSession } =
      await import('@/utils/connection/evm/temporaryWalletSession');
    showWalletOverlays.value = false;
    const wrapper = mountOverlays();
    expect(wrapper.findComponent({ name: 'TemporaryWalletRequestDialogStub' }).exists()).toBe(false);

    const request = requestTemporaryWalletApproval(
      {
        from: '0xa',
        to: '0xb',
        value: '0',
        data: '0x',
        gasLimit: '1',
        maxFeePerGas: '1',
        estimatedFee: '1',
        maxFee: '1',
      },
      vi.fn()
    );
    request.catch(() => undefined);
    await wrapper.vm.$nextTick();
    expect(wrapper.findComponent({ name: 'TemporaryWalletRequestDialogStub' }).exists()).toBe(true);

    rejectTemporaryWalletRequest(temporaryWalletSession.request!.id);
    await wrapper.vm.$nextTick();
    expect(wrapper.findComponent({ name: 'TemporaryWalletRequestDialogStub' }).exists()).toBe(false);
  });

  it('waits for the chain API before mounting the signing dialog', () => {
    chainApi.value = null;

    const wrapper = mountOverlays();

    expect(wrapper.findComponent({ name: 'ConfirmDialogStub' }).exists()).toBe(false);
  });

  it.each(['denied', 'granted', 'default'] as const)(
    'clears the overlay when permission resolves to %s after the enable dialog unmounts',
    async (permission) => {
      const pending = Promise.withResolvers<NotificationPermission>();
      vi.stubGlobal('Notification', { permission: 'default', requestPermission: () => pending.promise });
      showBrowserNotifBlockedPopup.value = false;
      const wrapper = mountOverlays();

      await wrapper.getComponent(EnableDialog).get('button').trigger('click');
      expect(wrapper.findComponent(EnableDialog).exists()).toBe(false);
      expect(wrapper.get('.notification-enabling-page-stub').text()).toContain('browserNotificationDialog.pointer');

      pending.resolve(permission);
      await flushPromises();

      expect(wrapper.find('.notification-enabling-page-stub').exists()).toBe(false);
      expect(settings.setBrowserNotifsAgreement).toHaveBeenCalledWith(permission);
      expect(wrapper.findComponent(BlockedDialog).exists()).toBe(permission === 'denied');
      if (permission === 'denied') {
        await wrapper.getComponent(BlockedDialog).get('button').trigger('click');
        expect(wrapper.findComponent(BlockedDialog).exists()).toBe(false);
      }
    }
  );

  it('wires local-storage actions through the shell context', async () => {
    const wrapper = mountOverlays();
    await wrapper
      .findComponent({ name: 'AppBrowserNotifsLocalStorageOverrideStub' })
      .vm.$emit('delete-data-local-storage');

    expect(clearLocalStorage).toHaveBeenCalledTimes(1);
  });
});
