import { flushPromises, mount } from '@vue/test-utils';
import { reactive } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Operation } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';

vi.mock('@/lib/substrate/sdk', async () => ({
  ...(await import('@tests/stubs/sora-sdk')),
  Operation: (await import('@/lib/substrate/sdk/types')).Operation,
}));

const createStorageStub = () => ({
  get: vi.fn((key: string) =>
    key === 'filters' ? JSON.stringify({ option: null, verifiedOnly: false, zeroBalance: false }) : null
  ),
  set: vi.fn(),
  remove: vi.fn(),
});

const storageStub = createStorageStub();
const settingsStorageStub = createStorageStub();
const runtimeStorageStub = createStorageStub();
const layoutsStorageStub = createStorageStub();

vi.mock('@/utils/storage', () => ({
  __esModule: true,
  default: storageStub,
  storage: storageStub,
  settingsStorage: settingsStorageStub,
  runtimeStorage: runtimeStorageStub,
  layoutsStorage: layoutsStorageStub,
  calculateStorageUsagePercentage: vi.fn(() => 0),
  clearLocalStorage: vi.fn(),
}));

vi.mock('@/lib/soraneo-wallet/src/util/storage', () => ({
  __esModule: true,
  storage: storageStub,
  settingsStorage: settingsStorageStub,
  runtimeStorage: runtimeStorageStub,
}));

const reserveXorMock = vi.fn((amount: string) => ({ method: 'reserve', amount }));
const unreserveXorMock = vi.fn((amount: string) => ({ method: 'unreserve', amount }));
const submitExtrinsicMock = vi.fn(async () => undefined);
const beforeSignMock = vi.fn();
const notificationErrors: unknown[] = [];
const pushMock = vi.fn();
const routeMock = reactive({ name: 'ReferralBonding' });
const accountPair = { address: 'referral-test-account' };
const walletStore = reactive({
  address: accountPair.address,
  accountSource: 'extension',
  soraNetwork: 'mainnet',
  isLoggedIn: true,
  fiatPriceObject: {},
});

const infoLineStub = {
  name: 'InfoLine',
  props: ['label', 'value', 'fiatValue', 'assetSymbol'],
  template: '<div class="info-line"><slot /></div>',
};

const genericPageHeaderStub = {
  name: 'GenericPageHeader',
  emits: ['back'],
  template: '<header class="generic-page-header"><slot /></header>',
};

const tokenInputStub = {
  name: 'ReferralTokenInputStub',
  props: ['modelValue', 'balance', 'token', 'title', 'isMaxAvailable'],
  emits: ['update:modelValue', 'max'],
  template:
    '<div class="token-input"><input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" /><button class="max-btn" @click="$emit(\'max\')">max</button></div>',
};

const referralsConfirmBondingStub = {
  props: ['visible'],
  emits: ['update:visible', 'confirm'],
  template:
    '<div v-if="visible" class="confirm-dialog"><slot /><button class="confirm-btn" @click="$emit(\'confirm\')"></button></div>',
};

vi.mock('@/lib/soraneo-wallet/src/api', async () => {
  const { ReferralSystemModule } = await import('@/lib/substrate/sdk/referralSystem');

  return {
    api: {
      get address() {
        return accountPair.address;
      },
      referralSystem: new ReferralSystemModule({
        account: { pair: accountPair },
        api: { tx: { referrals: { reserve: reserveXorMock, unreserve: unreserveXorMock } } },
        submitExtrinsic: submitExtrinsicMock,
      } as never),
    },
  };
});

vi.mock('vue-router', () => ({
  useRoute: () => routeMock,
  useRouter: () => ({ push: pushMock }),
}));

const storeMocks = (() => {
  const referralsStore = reactive({
    amount: '0',
    setAmount: vi.fn(),
    resetAmount: vi.fn(),
  });

  const settingsStore = reactive({
    shouldBalanceBeHidden: false,
    networkFees: {
      [Operation.ReferralReserveXor]: '5000000000',
      [Operation.ReferralUnreserveXor]: '1000000000',
    } as Partial<Record<Operation, string>>,
  });

  const assetsStore = reactive({
    xor: {
      ...XOR,
      balance: {
        transferable: '10000000000000000000',
        bonded: '5000000000000000000',
      },
    },
  });

  return { referralsStore, settingsStore, assetsStore };
})();

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => walletStore,
}));

vi.mock('@/stores/referrals', () => ({
  __esModule: true,
  useReferralsStore: () => storeMocks.referralsStore,
}));

vi.mock('@/stores/settings', () => ({
  __esModule: true,
  useSettingsStore: () => storeMocks.settingsStore,
}));

vi.mock('@/stores/assets', () => ({
  __esModule: true,
  useAssetsStore: () => storeMocks.assetsStore,
}));

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, string>) => (params?.tokenSymbol ? `${key}:${params.tokenSymbol}` : key),
  }),
}));

vi.mock('@/composables/useTransaction', () => ({
  useTransaction: () => ({
    loading: { value: false },
    withNotifications: async (handler: () => Promise<void>) => {
      try {
        await beforeSignMock();
        await handler();
      } catch (error) {
        notificationErrors.push(error);
      }
    },
  }),
}));

let ReferralBondingView: typeof import('@/features/referrals/pages/ReferralBondingPage.vue').default;

const mountView = async () => {
  if (!ReferralBondingView) {
    ({ default: ReferralBondingView } = await import('@/features/referrals/pages/ReferralBondingPage.vue'));
  }

  return mount(ReferralBondingView, {
    props: {
      parentLoading: false,
    },
    global: {
      stubs: {
        's-form': { template: '<form><slot /></form>' },
        's-button': {
          props: ['disabled', 'loading', 'type'],
          emits: ['click'],
          template:
            '<button class="s-button" :type="type" :disabled="disabled" @click="$emit(\'click\')"><slot /></button>',
        },
        'generic-page-header': genericPageHeaderStub,
        'token-input': tokenInputStub,
        'referrals-confirm-bonding': referralsConfirmBondingStub,
        'info-line': infoLineStub,
      },
      directives: {
        loading: () => undefined,
      },
    },
  });
};

describe('ReferralBonding view', () => {
  beforeEach(() => {
    pushMock.mockClear();
    reserveXorMock.mockClear();
    unreserveXorMock.mockClear();
    submitExtrinsicMock.mockReset();
    submitExtrinsicMock.mockResolvedValue(undefined);
    notificationErrors.length = 0;
    routeMock.name = 'ReferralBonding';
    accountPair.address = 'referral-test-account';
    walletStore.address = accountPair.address;
    beforeSignMock.mockReset();
    storeMocks.settingsStore.networkFees = {
      [Operation.ReferralReserveXor]: '5000000000',
      [Operation.ReferralUnreserveXor]: '1000000000',
    };
    storeMocks.assetsStore.xor.balance.transferable = '10000000000000000000';
    storeMocks.assetsStore.xor.balance.bonded = '5000000000000000000';
    storeMocks.referralsStore.setAmount.mockImplementation((value: string) => {
      storeMocks.referralsStore.amount = value;
    });
    storeMocks.referralsStore.resetAmount.mockClear();
    storeMocks.referralsStore.amount = '0';
  });

  it('disables action button when amount is zero', async () => {
    const wrapper = await mountView();

    const actionButton = wrapper.find('.action-button');
    expect(actionButton.attributes('disabled')).toBeDefined();
    expect(actionButton.text()).toContain('buttons.enterAmount');
  });

  it.each(['ReferralBonding', 'ReferralUnbonding'])('rejects a negative XOR amount on %s', async (route) => {
    routeMock.name = route;
    const wrapper = await mountView();
    await wrapper.get('.token-input input').setValue('-1');
    expect(wrapper.get('.action-button').attributes('disabled')).toBeDefined();
    await wrapper.get('.action-button').trigger('click');
    expect(wrapper.find('.confirm-dialog').exists()).toBe(false);
  });

  it('distinguishes a missing bond fee from a zero quote and applies the exact maximum', async () => {
    storeMocks.referralsStore.amount = '1';
    delete storeMocks.settingsStore.networkFees[Operation.ReferralReserveXor];
    const wrapper = await mountView();
    expect(wrapper.get('.action-button').attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain('noDataText');
    storeMocks.settingsStore.networkFees[Operation.ReferralReserveXor] = '0';
    await wrapper.vm.$nextTick();
    expect(wrapper.get('.action-button').attributes('disabled')).toBeUndefined();
    const tokenInput = wrapper.getComponent({ name: 'ReferralTokenInputStub' });
    expect(tokenInput.props('isMaxAvailable')).toBe(true);
    await wrapper.get('.max-btn').trigger('click');
    expect(storeMocks.referralsStore.amount).toBe('10');
    expect(tokenInput.props('isMaxAvailable')).toBe(false);
  });

  it('allows full unbonding when the transferable balance exactly covers the fee', async () => {
    routeMock.name = 'ReferralUnbonding';
    storeMocks.assetsStore.xor.balance.transferable = '1000000000';
    const wrapper = await mountView();
    const tokenInput = wrapper.getComponent({ name: 'ReferralTokenInputStub' });
    expect(tokenInput.props('isMaxAvailable')).toBe(true);
    await wrapper.get('.max-btn').trigger('click');
    expect(storeMocks.referralsStore.amount).toBe('5');
    expect(wrapper.get('.action-button').attributes('disabled')).toBeUndefined();
    expect(tokenInput.props('isMaxAvailable')).toBe(false);
  });

  it('closes a stale unbond confirmation when the bonded balance drops below the amount', async () => {
    routeMock.name = 'ReferralUnbonding';
    storeMocks.referralsStore.amount = '3';
    const wrapper = await mountView();
    await wrapper.get('.action-button').trigger('click');
    expect(wrapper.find('.confirm-dialog').exists()).toBe(true);
    storeMocks.assetsStore.xor.balance.bonded = '2000000000000000000';
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.confirm-dialog').exists()).toBe(false);
    expect(wrapper.get('.action-button').attributes('disabled')).toBeDefined();
    expect(submitExtrinsicMock).not.toHaveBeenCalled();
  });

  it.each(['account', 'signer', 'route', 'fee', 'amount', 'balance'])(
    'cancels a reviewed bond if the %s changes during wallet authorization',
    async (change) => {
      const authorization = Promise.withResolvers<void>();
      beforeSignMock.mockReturnValueOnce(authorization.promise);
      storeMocks.referralsStore.amount = '2';
      const wrapper = await mountView();
      await wrapper.get('.action-button').trigger('click');
      await wrapper.get('.confirm-btn').trigger('click');
      expect(beforeSignMock).toHaveBeenCalledTimes(1);
      if (change === 'signer') accountPair.address = 'different-signer';
      if (change === 'account') walletStore.address = 'another-account';
      if (change === 'route') routeMock.name = 'ReferralUnbonding';
      if (change === 'fee') storeMocks.settingsStore.networkFees[Operation.ReferralReserveXor] = '6000000000';
      if (change === 'amount') storeMocks.referralsStore.amount = '3';
      if (change === 'balance') storeMocks.assetsStore.xor.balance.transferable = '0';
      authorization.resolve();
      await flushPromises();
      expect(submitExtrinsicMock).not.toHaveBeenCalled();
      expect(storeMocks.referralsStore.resetAmount).not.toHaveBeenCalled();
      expect(pushMock).not.toHaveBeenCalled();
    }
  );

  it.each([
    { route: 'ReferralBonding', method: 'reserve', operation: Operation.ReferralReserveXor, action: 'bond' },
    { route: 'ReferralUnbonding', method: 'unreserve', operation: Operation.ReferralUnreserveXor, action: 'unbond' },
  ])('submits $action through the real SDK module with the exact XOR amount', async ({ route, method, operation }) => {
    routeMock.name = route;
    storeMocks.referralsStore.amount = '1.234567890123456789';
    const wrapper = await mountView();

    expect(wrapper.find('.action-button').attributes('disabled')).toBeUndefined();
    await wrapper.find('.action-button').trigger('click');
    await flushPromises();

    await wrapper.find('.confirm-btn').trigger('click');
    await flushPromises();

    expect(notificationErrors).toEqual([]);
    expect(submitExtrinsicMock).toHaveBeenCalledExactlyOnceWith(
      { method, amount: '1234567890123456789' },
      accountPair,
      { symbol: 'XOR', amount: '1.234567890123456789', assetAddress: XOR.address, type: operation }
    );
    expect(method === 'reserve' ? unreserveXorMock : reserveXorMock).not.toHaveBeenCalled();
    expect(storeMocks.referralsStore.resetAmount).toHaveBeenCalled();
    expect(pushMock).toHaveBeenCalledWith({
      name: 'ReferralProgram',
    });
    expect(wrapper.findComponent({ name: 'referrals-confirm-bonding' })).toBeTruthy();
  });

  it.each(['ReferralBonding', 'ReferralUnbonding'])(
    'retains the entered amount after a failed %s submission',
    async (route) => {
      routeMock.name = route;
      storeMocks.referralsStore.amount = '1.25';
      const submissionError = new Error('Wallet declined the transaction');
      submitExtrinsicMock.mockRejectedValueOnce(submissionError);
      const wrapper = await mountView();

      await wrapper.find('.action-button').trigger('click');
      await wrapper.find('.confirm-btn').trigger('click');
      await flushPromises();

      expect(notificationErrors).toEqual([submissionError]);
      expect(storeMocks.referralsStore.amount).toBe('1.25');
      expect(storeMocks.referralsStore.resetAmount).not.toHaveBeenCalled();
      expect(pushMock).not.toHaveBeenCalled();
    }
  );

  it.each(['ReferralBonding', 'ReferralUnbonding'])(
    'returns from %s to the canonical referral dashboard URL',
    async (route) => {
      routeMock.name = route;
      const wrapper = await mountView();

      wrapper.findComponent({ name: 'GenericPageHeader' }).vm.$emit('back');
      await flushPromises();

      expect(pushMock).toHaveBeenCalledExactlyOnceWith({ name: 'ReferralProgram' });
      expect(submitExtrinsicMock).not.toHaveBeenCalled();
    }
  );
});
