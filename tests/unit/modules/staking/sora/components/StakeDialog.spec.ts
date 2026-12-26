import { flushPromises, mount } from '@vue/test-utils';
import { FPNumber, Operation } from '@/lib/substrate/sdk';
import { computed, defineComponent, h, ref } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import StakeDialog from '@/modules/staking/sora/components/StakeDialog.vue';
import stakeDialogSource from '@/modules/staking/sora/components/StakeDialog.vue?raw';
import { StakeDialogMode } from '@/modules/staking/sora/consts';

const stakingAssetRef = ref({ symbol: 'VAL', decimals: 18, address: 'val' });
const rewardAssetRef = ref({ symbol: 'REWARD', decimals: 18, address: 'reward' });
const xorRef = ref({ symbol: 'XOR', decimals: 18, address: 'xor', balance: { transferable: '0' } });
const validatorsRef = ref([{ address: 'validator-1', apy: '0' }]);
const selectedValidatorsRef = ref([{ address: 'validator-1' }]);
const stakeAmountRef = ref('0');
const minimumBondRef = ref<string | null>(null);
const lockedFundsRef = ref(new FPNumber(0));
const availableFundsRef = ref(new FPNumber(10));
const bondAndNominateMock = vi.fn();
const bondExtraMock = vi.fn();
const unbondMock = vi.fn();
const getBondAndNominateNetworkFeeMock = vi.fn();
const withNotificationsMock = vi.hoisted(() => vi.fn());
const networkFees = ref<Partial<Record<Operation, string>>>({});

vi.mock('@/lib/substrate/sdk', async () => ({
  ...(await import('@stubs/sora-sdk')),
  Operation: (await import('@/lib/substrate/sdk/types')).Operation,
}));

vi.mock('@/modules/staking/sora/composables/useSoraStaking', () => ({
  __esModule: true,
  useSoraStaking: () => ({
    stakingAsset: computed(() => stakingAssetRef.value),
    rewardAsset: computed(() => rewardAssetRef.value),
    xor: computed(() => xorRef.value),
    validators: computed(() => validatorsRef.value),
    selectedValidators: computed({
      get: () => selectedValidatorsRef.value,
      set: (value) => {
        selectedValidatorsRef.value = value as typeof selectedValidatorsRef.value;
      },
    }),
    selectValidators: (value: unknown) => {
      selectedValidatorsRef.value = value as typeof selectedValidatorsRef.value;
    },
    lockedFunds: computed(() => lockedFundsRef.value),
    minNominatorBond: minimumBondRef,
    minNominatorBondAvailable: computed(() => minimumBondRef.value !== null),
    minNominatorBondFormatted: computed(() => FPNumber.fromCodecValue(minimumBondRef.value ?? '0').toString()),
    availableFunds: computed(() => availableFundsRef.value),
    stakeAmount: computed({
      get: () => stakeAmountRef.value,
      set: (value: string) => {
        stakeAmountRef.value = value;
      },
    }),
    formatCodecNumber: (value: string) => value,
    bondAndNominate: bondAndNominateMock,
    bondExtra: bondExtraMock,
    unbond: unbondMock,
    getBondAndNominateNetworkFee: getBondAndNominateNetworkFeeMock,
  }),
}));

vi.mock('@/stores/settings', () => ({
  __esModule: true,
  useSettingsStore: () => ({
    networkFees: networkFees.value,
    shouldBalanceBeHidden: false,
  }),
}));

vi.mock('@/components/shared/Input/TokenInput.vue', () => ({
  __esModule: true,
  default: {
    name: 'TokenInputStub',
    template: '<div class="token-input-stub"><slot /></div>',
    props: ['value', 'balance', 'isMaxAvailable', 'title', 'token', 'modelValue'],
    emits: ['update:modelValue', 'max'],
  },
}));

vi.mock('@/composables/useTransaction', () => ({
  __esModule: true,
  useTransaction: () => ({
    loading: ref(false),
    withNotifications: withNotificationsMock,
    withApi: async (handler: () => Promise<void> | void) => {
      await handler();
    },
  }),
}));

vi.mock('@/composables/useFormattedAmount', () => ({
  __esModule: true,
  useFormattedAmount: () => ({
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
      t: (key: string) => key,
    }),
  };
});

vi.mock('@tests/stubs/walletRuntime', async () => {
  const { createWalletMock } = await import('@tests/stubs/createWalletMock');
  return createWalletMock({
    components: {
      DialogBase: defineComponent({
        name: 'DialogBaseStub',
        props: {
          visible: { type: Boolean, default: false },
          title: { type: String, default: '' },
        },
        emits: ['update:visible'],
        setup(_, { slots }) {
          return () => h('div', { class: 'dialog-base-stub' }, slots.default?.());
        },
      }),
      InfoLine: defineComponent({
        name: 'InfoLineStub',
        setup(_, { slots }) {
          return () => h('div', { class: 'info-line-stub' }, slots.default?.());
        },
      }),
    },
  });
});

const mountComponent = (mode: StakeDialogMode) =>
  mount(StakeDialog, {
    props: {
      visible: true,
      parentLoading: false,
      mode,
    },
    global: {
      stubs: {
        DialogBase: {
          props: {
            visible: { type: Boolean, default: false },
            title: { type: String, default: '' },
          },
          emits: ['update:visible'],
          template: '<div class="dialog-base-stub" :data-title="title"><slot /></div>',
        },
        's-card': { template: '<div class="s-card-stub"><slot /></div>' },
        's-button': { template: '<button class="s-button-stub"><slot /></button>' },
        's-form': { template: '<form class="s-form-stub"><slot /></form>' },
      },
    },
  });

describe('StakeDialog.vue', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    withNotificationsMock.mockImplementation(async (handler: () => Promise<void> | void) => {
      await handler();
      return { submitted: true };
    });
    selectedValidatorsRef.value = [{ address: 'validator-1' }];
    stakeAmountRef.value = '0';
    minimumBondRef.value = null;
    lockedFundsRef.value = new FPNumber(0);
    availableFundsRef.value = new FPNumber(10);
    networkFees.value = { [Operation.StakingBondExtra]: '5', [Operation.StakingUnbond]: '6' };
    getBondAndNominateNetworkFeeMock.mockResolvedValue('1');
  });

  it('renders the validator count, reward and fee as separate summary rows', async () => {
    const wrapper = mountComponent(StakeDialogMode.NEW);
    await flushPromises();

    const rows = wrapper.findAll('.stake-dialog__summary > .info-line');
    expect(rows.map((row) => row.get('.info-line-label').text())).toEqual([
      'soraStaking.info.selectedValidators',
      'soraStaking.info.rewardToken',
      'networkFeeText',
    ]);
    expect(rows[1].text()).toContain(rewardAssetRef.value.symbol);
    expect(rows[2].text()).toContain(xorRef.value.symbol);
  });

  it('lets narrow summaries, translated titles and balance warnings wrap', () => {
    expect(stakeDialogSource).toMatch(/&__summary \.info-line\s*\{[^}]*flex-wrap:\s*wrap;/);
    expect(stakeDialogSource).toMatch(/\.dialog-card__title-text\s*\{[^}]*white-space:\s*normal;/);
    expect(stakeDialogSource).toMatch(/\.action-button\s*\{[^}]*height:\s*auto;/);
    expect(stakeDialogSource).toMatch(/:deep\(\.s-button__text\)\s*\{[^}]*white-space:\s*normal;/);
    expect(stakeDialogSource).not.toContain('s-typography-button--large');
  });

  it('fetches bond and nominate fee when mounted in NEW mode and submits nomination', async () => {
    const wrapper = mountComponent(StakeDialogMode.NEW);
    await flushPromises();

    expect(getBondAndNominateNetworkFeeMock).toHaveBeenCalledTimes(1);

    (wrapper.vm as any).handleValue('1');
    await (wrapper.vm as any).handleConfirm();

    expect(bondAndNominateMock).toHaveBeenCalledTimes(1);
    expect(wrapper.emitted('confirm')).toBeTruthy();

    wrapper.unmount();
  });

  it('keeps the add-to-bond title when the whole position is unstaking', () => {
    const wrapper = mountComponent(StakeDialogMode.ADD);
    expect(wrapper.get('.dialog-base-stub').attributes('data-title')).toBe('soraStaking.actions.more');
    wrapper.unmount();
  });

  it('shows and enforces the initial nomination minimum down to the smallest token unit', async () => {
    minimumBondRef.value = '1000000000000000001';
    const wrapper = mountComponent(StakeDialogMode.NEW);
    await flushPromises();
    const input = wrapper.getComponent({ name: 'TokenInputStub' });
    input.vm.$emit('update:modelValue', '1');
    await wrapper.vm.$nextTick();
    const button = wrapper.get('.action-button');
    expect(button.text()).toContain('soraStaking.info.minimumStake 1.000000000000000001');
    expect(button.attributes('disabled')).toBeDefined();
    input.vm.$emit('update:modelValue', '1.000000000000000001');
    await wrapper.vm.$nextTick();
    expect(button.attributes('disabled')).toBeUndefined();
    wrapper.unmount();
  });

  it('submits unbond transaction in REMOVE mode', async () => {
    lockedFundsRef.value = new FPNumber(5);
    availableFundsRef.value = new FPNumber(0);

    const wrapper = mountComponent(StakeDialogMode.REMOVE);
    await flushPromises();

    (wrapper.vm as any).handleValue('1');
    await (wrapper.vm as any).handleConfirm();

    expect(unbondMock).toHaveBeenCalledTimes(1);
    expect(wrapper.emitted('confirm')).toBeTruthy();

    wrapper.unmount();
  });

  it.each([
    [StakeDialogMode.ADD, '-1'],
    [StakeDialogMode.REMOVE, '-'],
    [StakeDialogMode.NEW, '-1'],
  ] as const)('blocks an invalid amount in %s mode (%s)', async (mode, value) => {
    lockedFundsRef.value = new FPNumber(5);
    const wrapper = mountComponent(mode);
    await flushPromises();
    wrapper.getComponent({ name: 'TokenInputStub' }).vm.$emit('update:modelValue', value);
    await wrapper.vm.$nextTick();
    await wrapper.get('.action-button').trigger('click');
    expect(withNotificationsMock).not.toHaveBeenCalled();
    expect(wrapper.get('.action-button').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('waits for the updated validator fee and disallows an empty nomination', async () => {
    const wrapper = mountComponent(StakeDialogMode.NEW);
    await flushPromises();
    wrapper.getComponent({ name: 'TokenInputStub' }).vm.$emit('update:modelValue', '1');
    const fee = Promise.withResolvers<string>();
    getBondAndNominateNetworkFeeMock.mockReturnValueOnce(fee.promise);
    selectedValidatorsRef.value = [{ address: 'validator-2' }];
    await wrapper.vm.$nextTick();
    expect(wrapper.get('.action-button').attributes('disabled')).toBeDefined();
    fee.resolve('0');
    await flushPromises();
    expect(wrapper.get('.action-button').attributes('disabled')).toBeUndefined();
    selectedValidatorsRef.value = [];
    await flushPromises();
    expect(wrapper.get('.action-button').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('keeps the maximum stake and confirmation unavailable without a bond fee quote', async () => {
    const oldFee = Promise.withResolvers<string>();
    getBondAndNominateNetworkFeeMock.mockReturnValueOnce(oldFee.promise).mockResolvedValueOnce(null);
    const wrapper = mountComponent(StakeDialogMode.NEW);
    selectedValidatorsRef.value = [{ address: 'validator-2' }];
    await flushPromises();
    oldFee.resolve('0');
    await flushPromises();
    const input = wrapper.getComponent({ name: 'TokenInputStub' });
    input.vm.$emit('update:modelValue', '1');
    await wrapper.vm.$nextTick();
    expect(wrapper.text()).toContain('noDataText');
    expect(input.props('isMaxAvailable')).toBe(false);
    expect(wrapper.get('.action-button').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it.each([
    [StakeDialogMode.ADD, Operation.StakingBondExtra],
    [StakeDialogMode.REMOVE, Operation.StakingUnbond],
  ] as const)('blocks %s while the static fee is absent and recovers on a zero quote', async (mode, operation) => {
    lockedFundsRef.value = new FPNumber(5);
    const wrapper = mountComponent(mode);
    const input = wrapper.getComponent({ name: 'TokenInputStub' });
    input.vm.$emit('update:modelValue', '1');
    await flushPromises();
    expect(wrapper.get('.action-button').attributes('disabled')).toBeUndefined();
    delete networkFees.value[operation];
    await wrapper.vm.$nextTick();
    expect(wrapper.get('.action-button').attributes('disabled')).toBeDefined();
    expect(input.props('isMaxAvailable')).toBe(false);
    expect(wrapper.text()).toContain('noDataText');
    networkFees.value[operation] = '0';
    await wrapper.vm.$nextTick();
    expect(wrapper.get('.action-button').attributes('disabled')).toBeUndefined();
    expect(wrapper.text()).not.toContain('noDataText');
    wrapper.unmount();
  });

  it('does not emit completion when transaction submission is rejected', async () => {
    const wrapper = mountComponent(StakeDialogMode.NEW);
    await flushPromises();

    (wrapper.vm as any).handleValue('1');
    withNotificationsMock.mockResolvedValueOnce({ submitted: false });
    await (wrapper.vm as any).handleConfirm();

    expect(bondAndNominateMock).not.toHaveBeenCalled();
    expect(wrapper.emitted('confirm')).toBeUndefined();
    expect(wrapper.emitted('update:visible')).toBeUndefined();
    expect(wrapper.props('visible')).toBe(true);

    wrapper.unmount();
  });
});
