import { flushPromises, mount } from '@vue/test-utils';
import { nextTick, ref } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { dialogBaseStub, infoLineStub } from '@tests/stubs/walletComponents';
import ValidatorsDialog from '@/modules/staking/sora/components/ValidatorsDialog.vue';

const stakingInfoRef = ref({ myValidators: ['validator-1'] });
const validatorsRef = ref([{ address: 'validator-1' }, { address: 'validator-2' }]);
const selectedValidatorsRef = ref([{ address: 'validator-2' }]);
const maxNominationsRef = ref(4);
const xorRef = ref({ symbol: 'XOR', decimals: 18, balance: { transferable: '100' } });
const stashRef = ref('stash-1');

const nominateMock = vi.fn();
const getNominateNetworkFeeMock = vi.fn();
const setStakingInfoMock = vi.fn();

vi.mock('@/modules/staking/sora/composables/useSoraStaking', () => ({
  useSoraStaking: () => ({
    stakingInfo: stakingInfoRef,
    validators: validatorsRef,
    selectedValidators: selectedValidatorsRef,
    selectValidators: (value: Array<{ address: string }>) => {
      selectedValidatorsRef.value = value;
    },
    maxNominations: maxNominationsRef,
    xor: xorRef,
    stash: stashRef,
    formatCodecNumber: (value: string) => value,
    nominate: nominateMock,
    getNominateNetworkFee: getNominateNetworkFeeMock,
    setStakingInfo: setStakingInfoMock,
  }),
}));

vi.mock('@/composables/useTransaction', () => ({
  useTransaction: () => ({
    loading: ref(false),
    withNotifications: (handler: () => Promise<void>) => handler(),
    withApi: (handler: () => Promise<unknown>) => handler(),
  }),
}));

vi.mock('@/composables/useFormattedAmount', () => ({
  useFormattedAmount: () => ({
    getFiatAmountByCodecString: () => '1',
  }),
}));

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, string | number>) => {
      if (params) return `${key}:${JSON.stringify(params)}`;
      return key;
    },
  }),
}));

vi.mock('@/modules/staking/sora/components/StakingHeader.vue', () => ({
  default: {
    name: 'StakingHeaderStub',
    props: ['mode'],
    emits: ['back'],
    template: '<div class="stakingheader-stub" :data-mode="mode"><slot /></div>',
  },
}));

vi.mock('@/modules/staking/sora/components/ValidatorsList.vue', () => ({
  default: {
    name: 'ValidatorsListStub',
    props: ['mode'],
    emits: ['update:selected'],
    template: '<div class="validatorslist-stub" :data-mode="mode"><slot /></div>',
  },
}));

vi.mock('@/modules/staking/sora/components/SelectValidatorsMode.vue', () => ({
  default: {
    name: 'SelectValidatorsModeStub',
    emits: ['recommended', 'selected'],
    template: '<div class="selectvalidatorsmode-stub"><slot /></div>',
  },
}));

const mountComponent = () =>
  mount(ValidatorsDialog, {
    props: {
      visible: true,
      parentLoading: false,
    },
    global: {
      stubs: {
        DialogBase: dialogBaseStub,
        InfoLine: infoLineStub,
        's-tabs': { template: '<div class="tabs-stub"><slot /></div>' },
        's-tab': { template: '<div class="tab-stub"><slot /></div>' },
        's-button': {
          props: {
            disabled: { type: Boolean, default: false },
          },
          emits: ['click'],
          template: '<button class="s-button-stub" :disabled="disabled" @click="$emit(\'click\')"><slot /></button>',
        },
      },
    },
  });

/** Enter a nomination flow through the same controls as the user. */
async function enterMode(wrapper: ReturnType<typeof mountComponent>, mode: 'selected' | 'recommended') {
  await wrapper.get('.confirm').trigger('click');
  wrapper.getComponent({ name: 'SelectValidatorsModeStub' }).vm.$emit(mode);
  await nextTick();
}

describe('ValidatorsDialog.vue', () => {
  beforeEach(() => {
    stakingInfoRef.value = { myValidators: ['validator-1'] };
    validatorsRef.value = [{ address: 'validator-1' }, { address: 'validator-2' }];
    selectedValidatorsRef.value = [{ address: 'validator-2' }];
    maxNominationsRef.value = 4;
    xorRef.value = { symbol: 'XOR', decimals: 18, balance: { transferable: '100' } };
    stashRef.value = 'stash-1';
    nominateMock.mockReset();
    getNominateNetworkFeeMock.mockReset();
    setStakingInfoMock.mockReset();
    getNominateNetworkFeeMock.mockResolvedValue('7');
  });

  it('fetches nominate fee on mount', async () => {
    mountComponent();
    await flushPromises();

    expect(getNominateNetworkFeeMock).toHaveBeenCalledTimes(1);
  });

  it('distinguishes an unavailable nomination fee from a reported zero', async () => {
    getNominateNetworkFeeMock.mockResolvedValueOnce(null).mockResolvedValueOnce('0');
    const wrapper = mountComponent();
    await flushPromises();
    await enterMode(wrapper, 'selected');
    expect(wrapper.text()).toContain('noDataText');
    expect(wrapper.get('.confirm').attributes('disabled')).toBeDefined();

    selectedValidatorsRef.value = [{ address: 'validator-1' }, { address: 'validator-2' }];
    await flushPromises();
    expect(wrapper.text()).not.toContain('noDataText');
    expect(wrapper.get('.confirm').attributes('disabled')).toBeUndefined();
  });

  it('nominates and stores the updated validator set in recommended mode', async () => {
    const wrapper = mountComponent();
    await flushPromises();

    await enterMode(wrapper, 'recommended');
    expect(wrapper.get('.confirm').text()).toBe('soraStaking.validators.save');
    await wrapper.get('.confirm').trigger('click');
    await flushPromises();

    expect(nominateMock).toHaveBeenCalledTimes(1);
    expect(setStakingInfoMock).toHaveBeenCalledWith({
      myValidators: ['validator-2'],
    });
    expect(wrapper.emitted('confirm')).toBeTruthy();
  });

  it.each(['selection', 'account', 'address'])('drops superseded fees when the %s changes', async (field) => {
    const first = Promise.withResolvers<string>();
    const second = Promise.withResolvers<string>();
    const wrapper = mountComponent();
    await flushPromises();
    await enterMode(wrapper, 'selected');
    getNominateNetworkFeeMock.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    if (field === 'selection') {
      selectedValidatorsRef.value = [{ address: 'validator-1' }, { address: 'validator-2' }];
      await nextTick();
      selectedValidatorsRef.value = [{ address: 'validator-2' }];
    } else if (field === 'account') {
      stashRef.value = 'stash-2';
      await nextTick();
      stashRef.value = 'stash-3';
    } else {
      selectedValidatorsRef.value[0].address = 'validator-3';
      await nextTick();
      selectedValidatorsRef.value[0].address = 'validator-4';
    }
    await nextTick();
    expect(wrapper.text()).toContain('noDataText');
    expect(wrapper.get('.confirm').attributes('disabled')).toBeDefined();
    second.resolve('200');
    await flushPromises();
    expect(wrapper.get('.info-line-stub').text()).toContain('200');
    expect(wrapper.get('.confirm').attributes('disabled')).toBeDefined();

    first.resolve('10');
    await flushPromises();
    expect(wrapper.get('.info-line-stub').text()).toContain('200');
    expect(wrapper.get('.confirm').attributes('disabled')).toBeDefined();
    expect(wrapper.get('.confirm').text()).toContain('insufficientBalanceText');
  });

  it('keeps unchanged and oversized selections disabled until a valid change', async () => {
    const wrapper = mountComponent();
    await flushPromises();
    await enterMode(wrapper, 'selected');
    selectedValidatorsRef.value = [{ address: 'validator-1' }];
    await flushPromises();
    expect(wrapper.get('.confirm').text()).toBe('soraStaking.validators.alreadyNominated');
    expect(wrapper.get('.confirm').attributes('disabled')).toBeDefined();
    maxNominationsRef.value = 1;
    selectedValidatorsRef.value = validatorsRef.value;
    await flushPromises();
    expect(wrapper.get('.confirm').text()).toBe('soraStaking.validators.tooManyValidators');
    expect(wrapper.get('.confirm').attributes('disabled')).toBeDefined();
    maxNominationsRef.value = 2;
    await nextTick();
    expect(wrapper.get('.confirm').text()).toContain('soraStaking.validators.selected');
    expect(wrapper.get('.confirm').attributes('disabled')).toBeUndefined();
    expect(nominateMock).not.toHaveBeenCalled();
  });
});
