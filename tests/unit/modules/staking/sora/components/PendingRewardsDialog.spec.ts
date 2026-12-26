import { flushPromises, mount } from '@vue/test-utils';
import { computed, ref } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const pendingRewardsRef = ref([
  {
    era: '10',
    validators: [
      { address: 'validator-1', value: '1000000000000000000' },
      { address: 'validator-2', value: '500000000000000000' },
    ],
  },
]);

const validatorsRef = ref([
  {
    address: 'validator-1',
    identity: { info: { display: 'Validator One' } },
    apy: '0',
  },
  {
    address: 'validator-2',
    identity: { info: { display: 'Validator Two' } },
    apy: '0',
  },
]);

const rewardAssetRef = ref({ symbol: 'VAL', decimals: 18, address: 'val-address' });
const stakingAssetRef = ref({ symbol: 'XOR', decimals: 18, address: 'xor-address' });
const xorRef = ref({ symbol: 'XOR', decimals: 18, address: 'xor-address' });
const payoutMock = vi.fn();
const beforeSignMock = vi.fn();
const getPayoutNetworkFeeMock = vi.fn();
const getPendingRewardsMock = vi.fn();
const hideBalance = ref(false);
const fiatValue = ref<string | null>(null);

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => ({
    get shouldBalanceBeHidden() {
      return hideBalance.value;
    },
    fiatExchangeRateObject: {},
    currency: 'DAI',
  }),
}));

vi.mock('@/modules/staking/sora/composables/useSoraStaking', () => ({
  __esModule: true,
  useSoraStaking: () => ({
    pendingRewards: computed(() => pendingRewardsRef.value),
    rewardAsset: computed(() => rewardAssetRef.value),
    stakingAsset: computed(() => stakingAssetRef.value),
    validators: computed(() => validatorsRef.value),
    currentEra: computed(() => 20),
    formatCodecNumber: (value: string) => value,
    xor: computed(() => xorRef.value),
    getPayoutNetworkFee: getPayoutNetworkFeeMock,
    getPendingRewards: getPendingRewardsMock,
    payout: payoutMock,
  }),
}));

vi.mock('@/modules/staking/sora/composables/useValidatorsFormatting', () => ({
  __esModule: true,
  useValidatorsFormatting: () => ({
    historyDepth: computed(() => 28),
    formatName: (validator: { identity?: { info?: { display?: string } }; address: string }) =>
      validator.identity?.info?.display ?? validator.address,
  }),
}));

vi.mock('@/composables/useTransaction', () => ({
  __esModule: true,
  useTransaction: () => ({
    loading: ref(false),
    withNotifications: async (handler: () => Promise<void> | void) => {
      await beforeSignMock();
      await handler();
    },
    withApi: async (handler: () => Promise<void> | void) => {
      await handler();
    },
  }),
}));

vi.mock('@/composables/useFormattedAmount', () => ({
  __esModule: true,
  useFormattedAmount: () => ({
    getFiatAmountByFPNumber: () => fiatValue.value,
    getFiatAmountByCodecString: () => '10',
  }),
}));

vi.mock('@/utils', async () => {
  const actual = await vi.importActual<typeof import('@/utils')>('@/utils');
  return {
    __esModule: true,
    ...actual,
    hasInsufficientXorForFee: () => false,
  };
});

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n');
  return {
    __esModule: true,
    ...actual,
    useI18n: () => ({
      t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
    }),
  };
});

vi.mock('@/modules/staking/sora/components/ValidatorAvatar.vue', () => ({
  __esModule: true,
  default: {
    name: 'ValidatorAvatarStub',
    props: ['validator'],
    template: '<div class="sora-staking-lazy-component-stub"><slot name="icon" /></div>',
  },
}));

import PendingRewardsDialog from '@/modules/staking/sora/components/PendingRewardsDialog.vue';

const mountComponent = () =>
  mount(PendingRewardsDialog, {
    props: {
      visible: true,
      parentLoading: false,
    },
    global: {
      stubs: {
        DialogBase: { template: '<div class="dialog-base-stub"><slot /></div>' },
        InfoLine: { template: '<div class="info-line-stub"><slot /></div>' },
        ValidatorAvatar: { template: '<div class="validator-avatar-stub"><slot /></div>' },
        's-card': {
          emits: ['click'],
          template: '<div class="s-card-stub" @click="$emit(\'click\')"><slot /></div>',
        },
        's-scrollbar': { template: '<div class="scrollbar-stub"><slot /></div>' },
        's-button': { template: '<button class="button-stub"><slot /></button>' },
        's-icon': { template: '<i class="icon-stub"></i>' },
      },
    },
  });

describe('PendingRewardsDialog.vue', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    hideBalance.value = false;
    fiatValue.value = '42';
    pendingRewardsRef.value = [
      {
        era: '10',
        validators: [
          { address: 'validator-1', value: '1000000000000000000' },
          { address: 'validator-2', value: '500000000000000000' },
        ],
      },
    ];
    validatorsRef.value = [
      {
        address: 'validator-1',
        identity: { info: { display: 'Validator One' } },
        apy: '0',
      },
      {
        address: 'validator-2',
        identity: { info: { display: 'Validator Two' } },
        apy: '0',
      },
    ];
    rewardAssetRef.value = { symbol: 'VAL', decimals: 18, address: 'val-address' };
    stakingAssetRef.value = { symbol: 'XOR', decimals: 18, address: 'xor-address' };
    xorRef.value = { symbol: 'XOR', decimals: 18, address: 'xor-address' };
    getPayoutNetworkFeeMock.mockResolvedValue('123');
  });

  it('preserves small natural VAL rewards and hides both amounts with wallet privacy enabled', async () => {
    pendingRewardsRef.value[0].validators[0].value = '0.000001234567890123';
    fiatValue.value = '0.00000987654321';
    const wrapper = mountComponent();
    const row = wrapper.get('.reward');
    expect(row.get('.value').text()).toContain('0.000001234567890123');
    expect(row.get('.value').text()).toContain('VAL');
    expect(row.get('.value-fiat').text()).toContain('0.00000987654321');

    hideBalance.value = true;
    await flushPromises();
    expect(row.text()).not.toContain('123456789');
    expect(row.text()).not.toContain('987654321');
    expect(row.get('.value').text()).toContain('VAL');
    wrapper.unmount();
  });

  it('omits a missing reward price but displays a real zero', async () => {
    fiatValue.value = null;
    const wrapper = mountComponent();
    expect(wrapper.find('.value-fiat').exists()).toBe(false);
    fiatValue.value = '0';
    await flushPromises();
    expect(wrapper.get('.value-fiat').text()).toContain('0.00');
    wrapper.unmount();
  });

  it('quotes and pays only the selected validator in a multi-validator era', async () => {
    const wrapper = mountComponent();
    await flushPromises();

    expect(getPayoutNetworkFeeMock).not.toHaveBeenCalled();

    await wrapper.get('.reward').trigger('click');
    await flushPromises();

    const request = { payouts: [{ era: '10', validators: ['validator-1'] }] };
    expect(getPayoutNetworkFeeMock).toHaveBeenLastCalledWith(request);
    await wrapper.vm.handleConfirm();
    expect(payoutMock).toHaveBeenCalledWith(request);

    wrapper.unmount();
  });

  it('submits each selected validator once and closes the dialog on confirm', async () => {
    const wrapper = mountComponent();
    await flushPromises();

    for (const reward of wrapper.findAll('.reward')) await reward.trigger('click');
    await flushPromises();

    await wrapper.vm.handleConfirm();

    expect(payoutMock).toHaveBeenCalledWith({
      payouts: [{ era: '10', validators: ['validator-1', 'validator-2'] }],
    });
    expect(getPendingRewardsMock).toHaveBeenCalled();
    expect(wrapper.emitted('update:visible')?.some(([value]) => value === false)).toBe(true);
    expect(wrapper.emitted('close')).toBeTruthy();

    wrapper.unmount();
  });

  it('blocks confirmation until the updated selection has a fee, including a genuine zero fee', async () => {
    const wrapper = mountComponent();
    const [first, second] = wrapper.findAll('.reward');
    await first.trigger('click');
    await flushPromises();
    const fee = Promise.withResolvers<string>();
    getPayoutNetworkFeeMock.mockReturnValueOnce(fee.promise);
    await second.trigger('click');
    await wrapper.vm.handleConfirm();
    expect(payoutMock).not.toHaveBeenCalled();
    expect(wrapper.get('.action-button').attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain('noDataText');

    fee.resolve('0');
    await flushPromises();
    expect(wrapper.get('.action-button').attributes('disabled')).toBeUndefined();
    expect(wrapper.text()).not.toContain('noDataText');
    wrapper.unmount();
  });

  it('drops an old reward selection when the pending rewards are replaced', async () => {
    const fee = Promise.withResolvers<string>();
    getPayoutNetworkFeeMock.mockReturnValueOnce(fee.promise);
    const wrapper = mountComponent();
    await wrapper.get('.reward').trigger('click');
    await flushPromises();
    pendingRewardsRef.value = [{ era: '11', validators: [{ address: 'validator-2', value: '1' }] }];
    await flushPromises();
    fee.resolve('0');
    await flushPromises();
    expect(wrapper.vm.payoutNetworkFee).toBeNull();
    await wrapper.vm.handleConfirm();
    expect(payoutMock).not.toHaveBeenCalled();
    expect(wrapper.get('.action-button').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('keeps the confirmed payout unchanged if the selection changes during wallet authorization', async () => {
    const wrapper = mountComponent();
    const [first, second] = wrapper.findAll('.reward');
    await first.trigger('click');
    await flushPromises();
    const authorization = Promise.withResolvers<void>();
    beforeSignMock.mockReturnValueOnce(authorization.promise);
    const submission = wrapper.vm.handleConfirm();
    await second.trigger('click');
    authorization.resolve();
    await submission;
    expect(payoutMock).toHaveBeenCalledWith({ payouts: [{ era: '10', validators: ['validator-1'] }] });
    wrapper.unmount();
  });

  it('keeps a historical payout selectable without current validator metadata', async () => {
    validatorsRef.value = validatorsRef.value.slice(1);
    const wrapper = mountComponent();
    expect(wrapper.get('.reward .name').attributes('title')).toBe('validator-1');
    await wrapper.get('.reward').trigger('click');
    await flushPromises();
    await wrapper.vm.handleConfirm();
    expect(payoutMock).toHaveBeenCalledWith({ payouts: [{ era: '10', validators: ['validator-1'] }] });
    wrapper.unmount();
  });
});
