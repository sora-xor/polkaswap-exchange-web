import { flushPromises, mount } from '@vue/test-utils';
import { FPNumber } from '@/lib/substrate/sdk';
import { BalanceType, VXOR } from '@/lib/substrate/sdk/assets/consts';
import { computed, reactive, ref } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import loading from '@/directives/loading';

const loginState = ref(false);
const connectSpy = vi.fn();
const subscribeOnList = vi.fn().mockResolvedValue(undefined);
const subscribeOnUpdates = vi.fn().mockResolvedValue(undefined);
const getAccountReferralRewards = vi.fn().mockResolvedValue(undefined);
const fetchAccountMetaMock = vi.fn();

const settingsStoreMock = {
  isWalletLoaded: true,
};

const walletStoreMock = reactive({
  account: { address: '5mock' },
  accountAssets: [] as Array<any>,
  fiatPriceObject: {} as Record<string, string>,
});

const referralsStoreMock = {
  referralRewards: null as any,
  getAccountReferralRewards,
};

const poolStoreMock = reactive({
  accountLiquidity: [] as Array<any>,
  subscribeOnAccountLiquidityList: subscribeOnList,
  subscribeOnAccountLiquidityUpdates: subscribeOnUpdates,
  unsubscribeAccountLiquidityListAndUpdates: vi.fn().mockResolvedValue(undefined),
});

const assetsStoreMock = {
  assetDataByAddress: vi.fn((address?: string) => ({
    address: address ?? '0x00',
    symbol: (address ?? 'asset').toUpperCase(),
    decimals: 18,
    balance: {
      transferable: '0',
    },
  })),
};

vi.mock('@/stores/wallet', () => ({
  __esModule: true,
  useWalletStore: () => walletStoreMock,
}));

vi.mock('@/stores/settings', () => ({
  __esModule: true,
  useSettingsStore: () => settingsStoreMock,
}));

vi.mock('@/stores/referrals', () => ({
  __esModule: true,
  useReferralsStore: () => referralsStoreMock,
}));

vi.mock('@/stores/pool', () => ({
  __esModule: true,
  usePoolStore: () => poolStoreMock,
}));

vi.mock('@/stores/assets', () => ({
  __esModule: true,
  useAssetsStore: () => assetsStoreMock,
}));

vi.mock('@/composables/useInternalConnect', () => ({
  __esModule: true,
  useInternalConnect: () => ({
    connectSoraWallet: connectSpy,
    isLoggedIn: computed(() => loginState.value),
  }),
}));

vi.mock('@/composables/useTranslation', () => ({
  __esModule: true,
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock('@tests/stubs/walletRuntime', async () => {
  const { createWalletMock } = await import('@tests/stubs/createWalletMock');
  return createWalletMock();
});

vi.mock('@/lib/soraneo-wallet/src/util', () => ({
  __esModule: true,
  delay: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/features/rewards/components/point-system/PointCard.vue', () => ({
  __esModule: true,
  default: {
    name: 'PointCardStub',
    template: '<div class="point-card-stub"><slot /></div>',
  },
}));

vi.mock('@/features/rewards/components/point-system/TaskCard.vue', () => ({
  __esModule: true,
  default: {
    name: 'TaskCardStub',
    template: '<div class="task-card-stub"><slot /></div>',
  },
}));

vi.mock('@/features/rewards/components/point-system/FirstTxCard.vue', () => ({
  __esModule: true,
  default: {
    name: 'FirstTxCardStub',
    template: '<div class="first-tx-card-stub"><slot /></div>',
  },
}));

vi.mock('@/indexer/queries/pointOwnership', () => ({
  __esModule: true,
  fetchOwnedPointMetadata: fetchAccountMetaMock,
}));

const PointSystemV2 = (await import('@/features/rewards/pages/PointSystemV2Page.vue')).default;

type PointSystemV2Vm = InstanceType<typeof PointSystemV2> & {
  pointsForCards: Record<string, { points: number }>;
  loading: boolean;
  formattedTotalPoints: string;
};

const buildWrapper = () =>
  mount(PointSystemV2, {
    global: {
      stubs: {
        's-card': {
          template: '<div class="s-card"><slot /><slot name="header" /></div>',
        },
        's-button': {
          name: 'SButtonStub',
          emits: ['click'],
          template: '<button class="s-button" @click="$emit(\'click\')"><slot /></button>',
        },
        's-tabs': {
          props: ['modelValue'],
          emits: ['update:modelValue'],
          template: '<div class="s-tabs"><slot /></div>',
        },
        's-tab': {
          template: '<div class="s-tab"><slot /></div>',
        },
        's-scrollbar': {
          template: '<div class="s-scrollbar"><slot /></div>',
        },
        's-divider': true,
        RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
      },
      directives: { loading },
    },
  });

describe('PointSystemV2.vue', () => {
  beforeEach(() => {
    capabilityFixture.allowed = true;
    loginState.value = false;
    connectSpy.mockClear();
    subscribeOnList.mockClear();
    subscribeOnUpdates.mockClear();
    getAccountReferralRewards.mockClear();
    fetchAccountMetaMock.mockReset();

    referralsStoreMock.referralRewards = null;
    poolStoreMock.accountLiquidity = [];
    walletStoreMock.accountAssets = [];
    walletStoreMock.fiatPriceObject = {};
    walletStoreMock.account = { address: '5mock' };
    assetsStoreMock.assetDataByAddress.mockClear();
  });

  it('prompts the user to connect the wallet when logged out', async () => {
    const wrapper = buildWrapper();

    await flushPromises();

    expect(wrapper.findAll('.points__activity-list li')).toHaveLength(13);
    expect(wrapper.get('.points__activity-list a[href="/pool"]').text()).toBe(
      'points.liquidityProvision.titleProgress'
    );
    expect(wrapper.get('a[href="https://t.me/soratopia_bot/app"]').text()).toContain('Soratopia');
    expect(wrapper.text()).toContain('points.historyRequirement');
    expect(wrapper.text()).not.toContain('points.loginText');
    expect(wrapper.find('.points__header-heading h3').exists()).toBe(false);
    expect(fetchAccountMetaMock).not.toHaveBeenCalled();
    expect(subscribeOnList).toHaveBeenCalledTimes(1);
    expect(subscribeOnUpdates).toHaveBeenCalledTimes(1);

    wrapper.findComponent({ name: 'SButtonStub' }).vm.$emit('click');
    await wrapper.vm.$nextTick();

    expect(connectSpy).toHaveBeenCalledTimes(1);
    expect(wrapper.vm.pointsForCards).toBeNull();
  });

  it('does not render the deprecated airdrop promotion in the header', async () => {
    const wrapper = buildWrapper();

    await flushPromises();

    expect(wrapper.text()).not.toContain('points.airdrop');
  });

  it('loads point-system data after the login state flips to true', async () => {
    const zero = FPNumber.ZERO;
    fetchAccountMetaMock.mockResolvedValue({
      createdAt: { timestamp: 1, block: 1 },
      points: [
        {
          version: 1,
          startedAtBlock: 1,
          bridge: { incomingUSD: zero, outgoingUSD: zero },
          fees: { amount: zero, amountUSD: zero },
          burned: { amount: zero, amountUSD: zero },
          kensetsu: { created: zero, closed: zero, amountUSD: zero },
          orderBook: { created: zero, closed: zero, amountUSD: zero },
          staking: { amount: zero, amountUSD: zero },
          governance: { votes: zero, amount: zero, amountUSD: zero },
        },
      ],
    });

    const wrapper = buildWrapper();

    await flushPromises();
    expect(fetchAccountMetaMock).not.toHaveBeenCalled();

    loginState.value = true;

    await wrapper.vm.$nextTick();
    await flushPromises();

    expect(getAccountReferralRewards).toHaveBeenCalled();
    expect(fetchAccountMetaMock).toHaveBeenCalledWith('5mock', {});
    expect(wrapper.vm.pointsForCards).not.toBeNull();
    expect(wrapper.vm.totalPoints).toBeGreaterThanOrEqual(0);
    expect(wrapper.find('.points__activity-list').exists()).toBe(false);
    expect(wrapper.find('.task-card-stub').exists()).toBe(true);
    expect(wrapper.get('.points__header-heading h3').text()).toBe(wrapper.vm.formattedTotalPoints);
  });

  it('does not block point loading on long-lived account liquidity subscriptions', async () => {
    loginState.value = true;
    subscribeOnList.mockReturnValueOnce(new Promise(() => undefined));
    fetchAccountMetaMock.mockResolvedValue({
      createdAt: { timestamp: 1, block: 1 },
      points: [],
    });

    const wrapper = buildWrapper();

    await flushPromises();

    expect(subscribeOnList).toHaveBeenCalledTimes(1);
    expect(fetchAccountMetaMock).toHaveBeenCalledWith('5mock', {});
    expect((wrapper.vm as unknown as PointSystemV2Vm).loading).toBe(false);
  });

  it('recalculates liquidity-provision points when account liquidity arrives after metadata', async () => {
    loginState.value = true;
    const firstAddress = '0xfirst';
    const secondAddress = '0xsecond';

    walletStoreMock.fiatPriceObject = {
      [firstAddress]: FPNumber.fromNatural('2', 18).toCodecString(),
      [secondAddress]: FPNumber.fromNatural('3', 18).toCodecString(),
    };
    fetchAccountMetaMock.mockResolvedValue({
      createdAt: { timestamp: 1, block: 1 },
      points: [],
    });

    const wrapper = buildWrapper();

    await flushPromises();

    expect(wrapper.vm.pointsForCards?.liquidityProvision.currentProgress).toBe(0);

    poolStoreMock.accountLiquidity = [
      {
        firstAddress,
        secondAddress,
        firstBalance: FPNumber.fromNatural('100', 18).toCodecString(),
        secondBalance: FPNumber.fromNatural('50', 18).toCodecString(),
      },
    ];

    await wrapper.vm.$nextTick();

    expect(wrapper.vm.pointsForCards?.liquidityProvision.currentProgress).toBe(350);
  });

  it('keeps the status readable and activities available while verifying account history', async () => {
    loginState.value = true;
    const metadata = Promise.withResolvers<null>();
    fetchAccountMetaMock.mockReturnValueOnce(metadata.promise);
    const wrapper = buildWrapper();
    await flushPromises();

    expect(wrapper.find('.el-loading-mask').exists()).toBe(false);
    expect(wrapper.get('[role="status"]').text()).toBe('mst.loading');
    expect(wrapper.find('[data-testid="points-unavailable"]').exists()).toBe(false);
    expect(wrapper.find('.points__activity-list a[href="/pool"]').exists()).toBe(true);
    expect(wrapper.find('.points__header-heading h3').exists()).toBe(false);

    metadata.resolve(null);
    await flushPromises();

    expect(wrapper.get('[role="status"]').text()).toBe('points.personalUnavailable');
    expect(wrapper.find('.el-loading-mask').exists()).toBe(false);
    wrapper.unmount();
  });

  it('does not render a placeholder first-transaction date without point metadata', async () => {
    loginState.value = true;
    fetchAccountMetaMock.mockResolvedValue(null);

    const wrapper = buildWrapper();

    await flushPromises();

    expect(wrapper.vm.pointsForCards).toBeNull();
    expect(wrapper.find('.first-tx-card-stub').exists()).toBe(false);
  });

  it('keeps point progress in numeric fiat values instead of parsing formatted strings', async () => {
    loginState.value = true;
    walletStoreMock.fiatPriceObject = {
      [VXOR.address]: FPNumber.fromNatural('1', 18).toCodecString(),
    };
    walletStoreMock.accountAssets = [
      {
        address: VXOR.address,
        symbol: VXOR.symbol,
        decimals: 18,
        balance: {
          [BalanceType.Transferable]: FPNumber.fromNatural('2000', 18).toCodecString(),
        },
      },
    ];
    fetchAccountMetaMock.mockResolvedValue({
      createdAt: { timestamp: 1, block: 1 },
      points: [],
    });

    const wrapper = buildWrapper();

    await flushPromises();

    expect(wrapper.vm.pointsForCards?.VXORHoldings.currentProgress).toBe(2000);
  });

  it('formats large total point values for the dashboard header', async () => {
    const wrapper = buildWrapper();
    const vm = wrapper.vm as unknown as PointSystemV2Vm;

    vm.pointsForCards = {
      bridge: { points: 35000 },
      fees: { points: 450 },
    };
    await wrapper.vm.$nextTick();

    expect(vm.formattedTotalPoints).toBe('35,450');
  });
  it('clears the prior account cards and rejects metadata arriving after an account switch', async () => {
    loginState.value = true;
    let finishOld!: (value: unknown) => void;
    fetchAccountMetaMock.mockImplementation((address) =>
      address === '5mock'
        ? new Promise((resolve) => {
            finishOld = resolve;
          })
        : Promise.resolve({ createdAt: { timestamp: 2, block: 2 }, points: [] })
    );
    const wrapper = buildWrapper();
    await flushPromises();

    walletStoreMock.account = { address: '5next' };
    expect(wrapper.vm.pointsForCards).toBeNull();
    await flushPromises();
    expect(fetchAccountMetaMock).toHaveBeenCalledWith('5next', {});
    expect(subscribeOnList).toHaveBeenCalledTimes(2);
    expect(subscribeOnUpdates).toHaveBeenCalledTimes(2);
    expect(wrapper.vm.firstTxTimestamp).toBe(2);

    finishOld({ createdAt: { timestamp: 99, block: 99 }, points: [] });
    await flushPromises();
    expect(wrapper.vm.firstTxTimestamp).toBe(2);
  });

  it('recalculates account holdings when balances arrive after point metadata', async () => {
    loginState.value = true;
    walletStoreMock.fiatPriceObject = { [VXOR.address]: FPNumber.fromNatural('1', 18).toCodecString() };
    fetchAccountMetaMock.mockResolvedValue({ createdAt: { timestamp: 1, block: 1 }, points: [] });
    const wrapper = buildWrapper();
    await flushPromises();
    expect(wrapper.vm.pointsForCards?.VXORHoldings.currentProgress).toBe(0);

    walletStoreMock.accountAssets = [
      {
        address: VXOR.address,
        symbol: VXOR.symbol,
        decimals: 18,
        balance: { [BalanceType.Transferable]: FPNumber.fromNatural('25', 18).toCodecString() },
      },
    ];
    await wrapper.vm.$nextTick();
    expect(wrapper.vm.pointsForCards?.VXORHoldings.currentProgress).toBe(25);
  });
  it('keeps every live category hidden when ownership metadata is unavailable', async () => {
    loginState.value = true;
    fetchAccountMetaMock.mockResolvedValue(null);
    const wrapper = buildWrapper();
    await flushPromises();
    walletStoreMock.accountAssets = [
      {
        address: VXOR.address,
        symbol: VXOR.symbol,
        decimals: 18,
        balance: { [BalanceType.Transferable]: FPNumber.fromNatural('2000', 18).toCodecString() },
      },
    ];
    walletStoreMock.fiatPriceObject = { [VXOR.address]: FPNumber.ONE.toCodecString() };
    poolStoreMock.accountLiquidity = [
      {
        firstAddress: VXOR.address,
        secondAddress: VXOR.address,
        firstBalance: FPNumber.ONE.toCodecString(),
        secondBalance: FPNumber.ONE.toCodecString(),
      },
    ];
    referralsStoreMock.referralRewards = { rewards: new FPNumber(900), invitedUserRewards: {} };
    await flushPromises();
    expect(wrapper.vm.pointsForCards).toBeNull();
    expect(wrapper.find('[data-testid="points-unavailable"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('points.personalUnavailable');
    expect(wrapper.get('.points__activity-list a[href="/burn"]').text()).toBe('points.XORBurned.titleProgress');
    expect(wrapper.text()).not.toContain('points.firstTxAccount.descriptionTask');
    expect(wrapper.find('.point-card-stub').exists()).toBe(false);
    expect(wrapper.find('.task-card-stub').exists()).toBe(false);
    expect(wrapper.find('.points__header-heading h3').exists()).toBe(false);
    expect(getAccountReferralRewards).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('preserves replacement metadata and scoring after ownership admission', async () => {
    loginState.value = true;
    const metadata = {
      accountId: '0x' + 'ab'.repeat(32),
      recoveryPolicyHash: '0x' + 'cd'.repeat(32),
      createdAt: { timestamp: 12345, block: 456 },
      points: [],
      recoveryReferralRewards: new FPNumber(12),
    };
    fetchAccountMetaMock.mockResolvedValue(metadata);
    const wrapper = buildWrapper();
    await flushPromises();
    expect((wrapper.vm as any).accountPointSystems).toEqual(metadata);
    expect(getAccountReferralRewards).not.toHaveBeenCalled();
    expect(wrapper.vm.pointsForCards?.referralRewards.currentProgress).toBe(12);
    referralsStoreMock.referralRewards = { rewards: new FPNumber(999999), invitedUserRewards: {} };
    walletStoreMock.fiatPriceObject = {};
    await flushPromises();
    expect(wrapper.vm.pointsForCards?.referralRewards.currentProgress).toBe(12);
    expect((wrapper.vm as any).pointsReady).toBe(true);
    expect(wrapper.vm.pointsForCards).not.toBeNull();
    wrapper.unmount();
  });

  it('does not load metadata or score local balances when capability is denied', async () => {
    loginState.value = true;
    capabilityFixture.allowed = false;
    fetchAccountMetaMock.mockResolvedValue({ createdAt: { timestamp: 1, block: 1 }, points: [] });
    const wrapper = buildWrapper();
    await flushPromises();
    expect(fetchAccountMetaMock).not.toHaveBeenCalled();
    expect(getAccountReferralRewards).not.toHaveBeenCalled();
    expect(wrapper.vm.pointsForCards).toBeNull();
    expect(wrapper.find('[data-testid="points-unavailable"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('freshly checks before recalculation and clears admitted cards after revocation', async () => {
    loginState.value = true;
    fetchAccountMetaMock.mockResolvedValue({ createdAt: { timestamp: 1, block: 1 }, points: [] });
    const wrapper = buildWrapper();
    await flushPromises();
    expect(wrapper.vm.pointsForCards).not.toBeNull();
    const priorChecks = capabilityFixture.calls.mock.calls.length;
    const recheck = Promise.withResolvers<never>();
    capabilityFixture.calls.mockReturnValueOnce(recheck.promise);
    walletStoreMock.accountAssets = [
      {
        address: VXOR.address,
        symbol: VXOR.symbol,
        decimals: 18,
        balance: { [BalanceType.Transferable]: FPNumber.fromNatural('2000', 18).toCodecString() },
      },
    ];
    await flushPromises();
    expect(capabilityFixture.calls.mock.calls.length).toBeGreaterThan(priorChecks);
    expect(wrapper.vm.pointsForCards).toBeNull();
    expect(wrapper.get('[role="status"]').text()).toBe('mst.loading');
    expect(wrapper.find('.points__header-heading h3').exists()).toBe(false);
    expect(wrapper.find('.el-loading-mask').exists()).toBe(false);

    recheck.reject(new Error('uncertified'));
    await flushPromises();
    expect(wrapper.find('.point-card-stub').exists()).toBe(false);
    expect(wrapper.find('[data-testid="points-unavailable"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('discards metadata admitted before a capability is revoked in flight', async () => {
    loginState.value = true;
    fetchAccountMetaMock.mockImplementation(async () => {
      capabilityFixture.allowed = false;
      return { createdAt: { timestamp: 1, block: 1 }, points: [] };
    });
    const wrapper = buildWrapper();
    await flushPromises();
    expect(wrapper.vm.pointsForCards).toBeNull();
    expect(wrapper.find('[data-testid="points-unavailable"]').exists()).toBe(true);
    wrapper.unmount();
  });
});

const capabilityFixture = vi.hoisted(() => ({ allowed: true, calls: vi.fn() }));
vi.mock('@/indexer/queries/capabilities', async () => {
  const { allowedLegacyCapabilities } = await import('@tests/fixtures/entitlementCapabilities');
  return {
    requireEntitlements: capabilityFixture.calls.mockImplementation(async (indexer = {}) => {
      if (!capabilityFixture.allowed) throw Error('uncertified');
      return { indexer, capabilities: allowedLegacyCapabilities };
    }),
  };
});
