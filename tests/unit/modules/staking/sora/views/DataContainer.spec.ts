import { flushPromises, mount } from '@vue/test-utils';
import { computed, defineComponent, h, ref } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ValidatorsFilter } from '@/modules/staking/sora/types';

const RouterViewStub = defineComponent({
  name: 'RouterViewStub',
  props: {
    parentLoading: { type: Boolean, default: false },
  },
  setup(props, { attrs, slots }) {
    return () => {
      const attrsObject = { ...(attrs as Record<string, unknown>) };
      const classAttr = attrsObject.class;

      if (classAttr !== undefined) {
        delete attrsObject.class;
      }

      const classes = ['router-view-stub'];
      if (classAttr) {
        classes.push(String(classAttr));
      }

      return h(
        'div',
        {
          class: classes.join(' '),
          ...attrsObject,
        },
        slots.default?.() ?? `parent-loading:${props.parentLoading}`
      );
    };
  },
});

const ValidatorsFilterDialogStub = defineComponent({
  name: 'ValidatorsFilterDialogStub',
  props: {
    visible: { type: Boolean, default: false },
    parentLoading: { type: Boolean, default: false },
    filter: { type: Object, default: () => ({}) },
  },
  emits: ['update:visible', 'save'],
  setup(props) {
    return () =>
      h(
        'div',
        {
          class: 'validators-filter-dialog-stub',
          'data-visible': String(props.visible),
          'data-parent-loading': String(props.parentLoading),
        },
        JSON.stringify(props.filter)
      );
  },
});

let routerPushMock: ReturnType<typeof vi.fn>;
let routeNameRef: ReturnType<typeof ref<string>>;
let showFilterDialogRef: ReturnType<typeof ref<boolean>>;
let validatorsFilterRef: ReturnType<typeof ref<ValidatorsFilter>>;
let setShowFilterMock: ReturnType<typeof vi.fn<(value: boolean) => void>>;
let setValidatorsFilterMock: ReturnType<typeof vi.fn<(filter: ValidatorsFilter) => void>>;
let newStakeValidatorsModeRef: ReturnType<typeof ref<boolean>>;
let currentEraRef: ReturnType<typeof ref<number | null>>;
let dispatchStakingMocks: Record<string, ReturnType<typeof createDispatchMock>>;
let commitStakingMocks: Record<string, ReturnType<typeof vi.fn<() => void>>>;
let updateSubscriptionsSpy: ReturnType<typeof vi.fn<() => void>>;
let resetHandlers: Array<() => Promise<unknown>>;

const createDispatchMock = () => vi.fn<() => Promise<void>>().mockResolvedValue(undefined);

vi.mock('vue-router', () => ({
  __esModule: true,
  useRouter: () => ({
    push: routerPushMock,
  }),
  useRoute: () => ({
    get name() {
      return routeNameRef.value;
    },
  }),
}));

vi.mock('@/modules/staking/sora/consts', () => ({
  __esModule: true,
  SoraStakingPageNames: {
    Overview: 'Overview',
  },
}));

vi.mock('@/modules/staking/sora/components/ValidatorsFilterDialog.vue', () => ({
  __esModule: true,
  default: {
    name: 'ValidatorsFilterDialogStub',
    props: {
      visible: { type: Boolean, default: false },
      parentLoading: { type: Boolean, default: false },
      filter: { type: Object, default: () => ({}) },
    },
    emits: ['update:visible', 'save'],
    template:
      '<div class="validators-filter-dialog-stub" :data-visible="String(visible)" :data-parent-loading="String(parentLoading)">{{ JSON.stringify(filter) }}</div>',
  },
}));

vi.mock('@/modules/staking/sora/composables/useSoraStaking', () => ({
  __esModule: true,
  useSoraStaking: () => ({
    validatorsFilter: computed(() => validatorsFilterRef.value),
    showValidatorsFilterDialog: computed(() => showFilterDialogRef.value),
    setValidatorsFilter: (filter: ValidatorsFilter) => setValidatorsFilterMock(filter),
    setShowValidatorsFilterDialog: (value: boolean) => setShowFilterMock(value),
    newStakeValidatorsMode: computed(() => newStakeValidatorsModeRef.value),
    currentEra: computed(() => currentEraRef.value),
    getStakingInfo: () => dispatchStakingMocks.getStakingInfo(),
    getValidatorsInfo: () => dispatchStakingMocks.getValidatorsInfo(),
    getMinNominatorBond: () => dispatchStakingMocks.getMinNominatorBond(),
    getUnbondPeriod: () => dispatchStakingMocks.getUnbondPeriod(),
    getMaxNominations: () => dispatchStakingMocks.getMaxNominations(),
    getHistoryDepth: () => dispatchStakingMocks.getHistoryDepth(),
    getPendingRewards: () => dispatchStakingMocks.getPendingRewards(),
    subscribeOnActiveEra: () => dispatchStakingMocks.subscribeOnActiveEra(),
    subscribeOnCurrentEra: () => dispatchStakingMocks.subscribeOnCurrentEra(),
    subscribeOnController: () => dispatchStakingMocks.subscribeOnController(),
    subscribeOnPayee: () => dispatchStakingMocks.subscribeOnPayee(),
    subscribeOnNominations: () => dispatchStakingMocks.subscribeOnNominations(),
    subscribeOnAccountLedger: () => dispatchStakingMocks.subscribeOnAccountLedger(),
    subscribeOnCurrentEraTotalStake: () => dispatchStakingMocks.subscribeOnCurrentEraTotalStake(),
    resetAccountData: () => commitStakingMocks.resetAccountData(),
    resetActiveEraUpdates: () => commitStakingMocks.resetActiveEraUpdates(),
    resetCurrentEraUpdates: () => commitStakingMocks.resetCurrentEraUpdates(),
    resetCurrentEraTotalStakeUpdates: () => commitStakingMocks.resetCurrentEraTotalStakeUpdates(),
    resetControllerUpdates: () => commitStakingMocks.resetControllerUpdates(),
    resetPayeeUpdates: () => commitStakingMocks.resetPayeeUpdates(),
    resetNominationsUpdates: () => commitStakingMocks.resetNominationsUpdates(),
    resetAccountLedgerUpdates: () => commitStakingMocks.resetAccountLedgerUpdates(),
  }),
}));

vi.mock('@/composables/useSubscriptions', () => ({
  __esModule: true,
  useSubscriptions: ({
    parentLoading,
    startSubscriptions = [],
    resetSubscriptions = [],
    autoStart,
  }: {
    parentLoading?: Readonly<{ value: boolean }> | (() => boolean);
    startSubscriptions?: Array<() => Promise<unknown>>;
    resetSubscriptions?: Array<() => Promise<unknown>>;
    autoStart?: boolean;
  }) => {
    resetHandlers = resetSubscriptions;
    const loading = ref(false);
    const resolveParent = () => {
      if (!parentLoading) return false;
      if (typeof parentLoading === 'function') {
        return Boolean(parentLoading());
      }
      return Boolean(parentLoading.value);
    };
    const subscriptionsDataLoading = computed(() => loading.value || resolveParent());
    const updateSubscriptions = vi.fn(async () => {
      updateSubscriptionsSpy();
      for (const handler of startSubscriptions) {
        await handler?.();
      }
    });

    if (autoStart) {
      void updateSubscriptions();
    }

    return {
      loading,
      subscriptionsDataLoading,
      updateSubscriptions,
    };
  },
}));

import DataContainer from '@/features/staking/pages/SoraDataContainerPage.vue';

const mountComponent = async (options?: { parentLoading?: boolean; attrs?: Record<string, string> }) => {
  const wrapper = mount(DataContainer, {
    props: options?.parentLoading !== undefined ? { parentLoading: options.parentLoading } : {},
    attrs: options?.attrs,
    global: {
      stubs: {
        RouterView: RouterViewStub,
      },
      directives: {
        loading: vi.fn<() => void>(),
      },
    },
  });

  await flushPromises();

  return wrapper;
};

describe('DataContainer.vue', () => {
  beforeEach(() => {
    routerPushMock = vi.fn();
    routeNameRef = ref('AnotherStakingRoute');
    showFilterDialogRef = ref(false);
    validatorsFilterRef = ref({
      hasIdentity: false,
      notSlashed: false,
      notOversubscribed: false,
      twoValidatorsPerIdentity: false,
    });
    setShowFilterMock = vi.fn((value: boolean) => {
      showFilterDialogRef.value = value;
    });
    setValidatorsFilterMock = vi.fn((filter: ValidatorsFilter) => {
      validatorsFilterRef.value = filter;
    });
    newStakeValidatorsModeRef = ref(false);
    currentEraRef = ref(1);
    dispatchStakingMocks = {
      getStakingInfo: createDispatchMock(),
      getValidatorsInfo: createDispatchMock(),
      getMinNominatorBond: createDispatchMock(),
      getUnbondPeriod: createDispatchMock(),
      getMaxNominations: createDispatchMock(),
      getHistoryDepth: createDispatchMock(),
      getPendingRewards: createDispatchMock(),
      subscribeOnActiveEra: createDispatchMock(),
      subscribeOnCurrentEra: createDispatchMock(),
      subscribeOnController: createDispatchMock(),
      subscribeOnPayee: createDispatchMock(),
      subscribeOnNominations: createDispatchMock(),
      subscribeOnAccountLedger: createDispatchMock(),
      subscribeOnCurrentEraTotalStake: createDispatchMock(),
    };
    commitStakingMocks = {
      resetAccountData: vi.fn(),
      resetActiveEraUpdates: vi.fn(),
      resetCurrentEraUpdates: vi.fn(),
      resetCurrentEraTotalStakeUpdates: vi.fn(),
      resetControllerUpdates: vi.fn(),
      resetPayeeUpdates: vi.fn(),
      resetNominationsUpdates: vi.fn(),
      resetAccountLedgerUpdates: vi.fn(),
    };
    updateSubscriptionsSpy = vi.fn();
  });

  it('loads staking data and redirects when validators mode is disabled', async () => {
    await mountComponent();

    expect(updateSubscriptionsSpy).toHaveBeenCalledTimes(1);
    expect(dispatchStakingMocks.getStakingInfo).toHaveBeenCalledTimes(1);
    expect(dispatchStakingMocks.getValidatorsInfo).toHaveBeenCalledTimes(1);
    expect(dispatchStakingMocks.getPendingRewards).toHaveBeenCalledTimes(1);
    expect(dispatchStakingMocks.subscribeOnActiveEra).toHaveBeenCalledTimes(1);
    expect(dispatchStakingMocks.subscribeOnCurrentEraTotalStake).toHaveBeenCalledTimes(1);
    expect(routerPushMock).toHaveBeenCalledWith({ name: 'Overview' });
  });

  it('clears account-owned data when subscriptions are reset for an account change', async () => {
    await mountComponent();
    commitStakingMocks.resetAccountData.mockClear();
    await Promise.all(resetHandlers.map((reset) => reset()));
    expect(commitStakingMocks.resetAccountData).toHaveBeenCalledTimes(1);
    expect(commitStakingMocks.resetActiveEraUpdates).toHaveBeenCalledTimes(1);
    expect(commitStakingMocks.resetCurrentEraUpdates).toHaveBeenCalledTimes(1);
  });

  it('does not recreate subscriptions when old initial reads finish after reset', async () => {
    let finishOldRead!: () => void;
    dispatchStakingMocks.getStakingInfo.mockReturnValueOnce(new Promise<void>((resolve) => (finishOldRead = resolve)));
    const wrapper = await mountComponent();
    await Promise.all(resetHandlers.map((reset) => reset()));
    finishOldRead();
    await flushPromises();
    expect(dispatchStakingMocks.subscribeOnCurrentEraTotalStake).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('rechecks account data on refresh even when the previous rewards read failed', async () => {
    dispatchStakingMocks.getPendingRewards.mockRejectedValueOnce(new Error('offline'));
    const wrapper = await mountComponent();
    expect(dispatchStakingMocks.subscribeOnCurrentEraTotalStake).toHaveBeenCalledTimes(1);

    wrapper.findComponent(RouterViewStub).vm.$emit('refresh-staking');
    await flushPromises();

    expect(commitStakingMocks.resetAccountData).toHaveBeenCalledTimes(2);
    expect(dispatchStakingMocks.getStakingInfo).toHaveBeenCalledTimes(2);
    expect(dispatchStakingMocks.getPendingRewards).toHaveBeenCalledTimes(2);
  });

  it('does not request totals without a known era', async () => {
    currentEraRef.value = null;
    dispatchStakingMocks.getStakingInfo.mockRejectedValueOnce(new Error('offline'));
    await mountComponent();
    expect(dispatchStakingMocks.subscribeOnCurrentEraTotalStake).not.toHaveBeenCalled();
  });

  it('handles validators filter dialog interactions', async () => {
    showFilterDialogRef.value = true;
    const wrapper = await mountComponent();

    const dialog = wrapper.findComponent({ name: 'ValidatorsFilterDialogStub' });
    expect(dialog.exists()).toBe(true);
    expect(dialog.props('visible')).toBe(true);

    dialog.vm.$emit('update:visible', false);
    expect(setShowFilterMock).toHaveBeenCalledWith(false);

    const nextFilter: ValidatorsFilter = {
      hasIdentity: true,
      notSlashed: true,
      notOversubscribed: false,
      twoValidatorsPerIdentity: true,
    };

    dialog.vm.$emit('save', nextFilter);
    expect(setShowFilterMock).toHaveBeenCalledWith(false);
    expect(setValidatorsFilterMock).toHaveBeenCalledWith(nextFilter);
  });

  it('re-subscribes to total stake when era changes', async () => {
    await mountComponent();
    dispatchStakingMocks.subscribeOnCurrentEraTotalStake.mockClear();

    currentEraRef.value = 5;
    await flushPromises();

    expect(dispatchStakingMocks.subscribeOnCurrentEraTotalStake).toHaveBeenCalledTimes(1);
  });

  it('applies parent loading state to the validators dialog', async () => {
    showFilterDialogRef.value = true;
    const wrapper = await mountComponent({ parentLoading: true });
    const dialog = wrapper.findComponent({ name: 'ValidatorsFilterDialogStub' });

    expect(dialog.exists()).toBe(true);
    expect(dialog.props('parentLoading')).toBe(true);
  });
});
