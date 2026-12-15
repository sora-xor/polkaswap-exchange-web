import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';

const createMST = vi.hoisted(() => vi.fn());
const session = vi.hoisted(() => ({ address: 'cn1' }));
const switchAccount = vi.hoisted(() => vi.fn());
const navigate = vi.hoisted(() => vi.fn());
const showAppNotification = vi.hoisted(() => vi.fn());
const walletStore = vi.hoisted(() => ({
  account: { address: 'cn1' },
  isMSTAvailable: true,
  isMstAccount: false,
  isMstAddressExist: false,
  setIsMstAddressExist: vi.fn(),
  setIsMstAccount: vi.fn(),
  syncAccountWithStorage: vi.fn(),
  afterLogin: vi.fn(async (): Promise<void> => {}),
  trackPendingMstTxs: vi.fn(async () => undefined),
  navigate,
}));

vi.mock('@/lib/soraneo-wallet/src/api', () => ({
  api: {
    get address() {
      return session.address;
    },
    mst: {
      createMST,
      switchAccount,
    },
  },
}));

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => reactive(walletStore),
}));

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock('@/composables/useNotification', () => ({
  useNotification: () => ({
    showAppNotification,
  }),
}));

import MultisigCreateDialog from '@/lib/soraneo-wallet/src/components/MST/MultisigCreateDialog.vue';
import { RouteNames } from '@/consts';

/** Mount the final review with the connected owner first in the signer list. */
function mountReview() {
  return mount(MultisigCreateDialog, {
    props: {
      visible: true,
      mstData: {
        addresses: ['cn1', 'cn2'],
        multisigName: 'Treasury',
        threshold: 2,
        duration: 7,
      },
    },
    global: {
      stubs: {
        DialogBase: { template: '<div><slot /></div>' },
        FormattedAddress: { template: '<div />' },
        SScrollbar: { template: '<div><slot /></div>' },
        SCard: { template: '<div><slot /></div>' },
        SDivider: { template: '<div />' },
        SButton: { template: '<button><slot /></button>' },
        SIcon: true,
      },
    },
  });
}

describe('Wallet MultisigCreateDialog', () => {
  const wallet = reactive(walletStore);

  beforeEach(() => {
    vi.clearAllMocks();
    session.address = 'cn1';
    switchAccount.mockImplementation(() => {
      session.address = 'multisig';
    });
    wallet.account.address = 'cn1';
    wallet.isMSTAvailable = true;
    wallet.isMstAccount = false;
    wallet.isMstAddressExist = false;
    createMST.mockReturnValue('multisig');
    wallet.syncAccountWithStorage.mockImplementation(() => {
      wallet.account.address = session.address;
    });
  });

  it('routes back to wallet through the wallet store boundary after MST creation', async () => {
    const wrapper = mountReview();
    await wrapper.get('button').trigger('click');
    await flushPromises();

    expect(createMST).toHaveBeenCalledWith(['cn1', 'cn2'], 2, 'Treasury', 7);
    expect(navigate).toHaveBeenCalledWith({ name: RouteNames.Wallet });
    expect(showAppNotification).toHaveBeenCalled();
  });

  it('ignores duplicate confirmation clicks while the account is loading', async () => {
    const pending = Promise.withResolvers<void>();
    wallet.afterLogin.mockReturnValueOnce(pending.promise);
    const wrapper = mountReview();
    const button = wrapper.get('button');
    await Promise.all([button.trigger('click'), button.trigger('click')]);
    pending.resolve();
    await flushPromises();
    expect(createMST).toHaveBeenCalledTimes(1);
    expect(switchAccount).toHaveBeenCalledTimes(1);
    expect(wallet.trackPendingMstTxs).not.toHaveBeenCalled();
  });

  it('refuses a setup reviewed for a different wallet', async () => {
    const wrapper = mountReview();
    wallet.account.address = 'cn3';
    await wrapper.get('button').trigger('click');
    expect(createMST).not.toHaveBeenCalled();
    expect(switchAccount).not.toHaveBeenCalled();
  });

  it('does not write the reviewed setup into a different active keyring account', async () => {
    const wrapper = mountReview();
    session.address = 'cn3';
    await wrapper.get('button').trigger('click');
    expect(createMST).not.toHaveBeenCalled();
    expect(switchAccount).not.toHaveBeenCalled();
  });

  it('keeps the local setup but does not claim the switch succeeded when the SDK stays on the signer', async () => {
    const wrapper = mountReview();
    switchAccount.mockImplementationOnce(() => undefined);
    await wrapper.get('button').trigger('click');
    expect(wallet.setIsMstAddressExist).toHaveBeenCalledWith(true);
    expect(wallet.setIsMstAccount).not.toHaveBeenCalled();
    expect(wallet.afterLogin).not.toHaveBeenCalled();
    expect(showAppNotification).toHaveBeenCalledWith(expect.any(String), 'error');
  });

  it('does not navigate or report success for another wallet after login settles', async () => {
    const pending = Promise.withResolvers<void>();
    wallet.afterLogin.mockReturnValueOnce(pending.promise);
    const wrapper = mountReview();
    await wrapper.get('button').trigger('click');
    wallet.account.address = 'cn3';
    pending.resolve();
    await flushPromises();
    expect(navigate).not.toHaveBeenCalled();
    expect(showAppNotification).not.toHaveBeenCalled();
    expect(wallet.trackPendingMstTxs).not.toHaveBeenCalled();
  });

  it('does not reopen the wallet after leaving during a delayed login', async () => {
    const pending = Promise.withResolvers<void>();
    wallet.afterLogin.mockReturnValueOnce(pending.promise);
    const wrapper = mountReview();
    await wrapper.get('button').trigger('click');
    wrapper.unmount();
    pending.resolve();
    await flushPromises();
    expect(navigate).not.toHaveBeenCalled();
    expect(showAppNotification).not.toHaveBeenCalled();
  });

  it('blocks a reviewed setup when the connected wallet loses multisig support', async () => {
    const wrapper = mountReview();
    wallet.isMSTAvailable = false;
    await wrapper.get('button').trigger('click');
    expect(createMST).not.toHaveBeenCalled();
    expect(switchAccount).not.toHaveBeenCalled();
  });

  it('reports a failed local creation and allows a retry without switching the wallet early', async () => {
    createMST.mockImplementationOnce(() => {
      throw new Error('keyring unavailable');
    });
    const wrapper = mountReview();
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(showAppNotification).toHaveBeenCalledWith(expect.any(String), 'error');
    expect(wallet.setIsMstAddressExist).not.toHaveBeenCalled();
    expect(switchAccount).not.toHaveBeenCalled();
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(switchAccount).toHaveBeenCalledTimes(1);
  });
});
