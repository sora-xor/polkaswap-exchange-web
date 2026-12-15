import { flushPromises, mount } from '@vue/test-utils';
import { FPNumber } from '@/lib/substrate/sdk';
import { computed, reactive, ref } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import loading from '@/directives/loading';

const loginState = ref(false);
const connectSpy = vi.fn();
const getAccountReferralRewards = vi.fn().mockResolvedValue(undefined);
const fetchBurnXorDataMock = vi.fn();
const fetchBridgeDataMock = vi.fn();
const fetchCountMock = vi.fn();
const fetchPointOwnershipMock = vi.fn();

const settingsStoreMock = {
  blockNumber: 100,
  networkFees: {
    Swap: '1000000000000000000',
    EthBridgeOutgoing: '500000000000000000',
    AddLiquidity: '700000000000000000',
    RemoveLiquidity: '400000000000000000',
  },
  libraryTheme: 'dark',
};

const walletStoreMock = reactive({
  account: { address: '5mock' },
  currencySymbol: '$',
  accountAssets: [] as Array<any>,
});

const referralsStoreMock = {
  referralRewards: {
    rewards: FPNumber.ZERO,
    invitedUserRewards: {},
  },
  getAccountReferralRewards,
};

const poolStoreMock = {
  accountLiquidity: [] as Array<any>,
};

const assetsStoreMock = {
  xor: {
    address: 'xor',
    symbol: 'XOR',
    decimals: 18,
  },
  assetDataByAddress: vi.fn(),
};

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

vi.mock('@/stores/wallet', () => ({
  __esModule: true,
  useWalletStore: () => walletStoreMock,
}));

vi.mock('@/stores/assets', () => ({
  __esModule: true,
  useAssetsStore: () => assetsStoreMock,
}));

vi.mock('@tests/stubs/walletRuntime', async () => {
  const { createWalletMock } = await import('@tests/stubs/createWalletMock');
  return createWalletMock({
    WALLET_CONSTS: {
      FontSizeRate: { MEDIUM: 'MEDIUM' },
      FontWeightRate: { MEDIUM: 'MEDIUM' },
      LogoSize: { SMALL: 'SMALL' },
    },
  });
});

vi.mock('@/lib/soraneo-wallet/src/util', () => ({
  __esModule: true,
  delay: vi.fn().mockResolvedValue(undefined),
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

vi.mock('@/indexer/queries/burnXor', () => ({
  __esModule: true,
  fetchData: fetchBurnXorDataMock,
}));

vi.mock('@/indexer/queries/pointSystem', () => ({
  __esModule: true,
  fetchAccountMeta: vi.fn(),
  fetchBridgeData: fetchBridgeDataMock,
  fetchCount: fetchCountMock,
  CountType: {
    Swap: 'swap',
    PoolDeposit: 'poolDeposit',
    PoolWithdraw: 'poolWithdraw',
  },
}));

vi.mock('@/indexer/queries/pointOwnership', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/indexer/queries/pointOwnership')>()),
  fetchPointOwnership: fetchPointOwnershipMock,
}));

const PointSystem = (await import('@/features/rewards/pages/PointSystemPage.vue')).default;

const buildWrapper = () =>
  mount(PointSystem, {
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
        's-divider': true,
        'formatted-amount': {
          template: '<div class="formatted-amount-stub"><slot /><slot name="prefix" /></div>',
        },
        'token-logo': {
          template: '<div class="token-logo-stub" />',
        },
      },
      directives: { loading },
    },
  });

describe('PointSystem.vue', () => {
  beforeEach(() => {
    capabilityFixture.allowed = true;
    loginState.value = false;
    connectSpy.mockClear();
    getAccountReferralRewards.mockClear();
    fetchBurnXorDataMock.mockReset();
    fetchBridgeDataMock.mockReset();
    fetchCountMock.mockReset();
    fetchPointOwnershipMock.mockReset().mockResolvedValue({ status: 'legacy', ready: true });

    referralsStoreMock.referralRewards = {
      rewards: FPNumber.ZERO,
      invitedUserRewards: {},
    };
    poolStoreMock.accountLiquidity = [];
    settingsStoreMock.blockNumber = 100;
    settingsStoreMock.networkFees = {
      Swap: '1000000000000000000',
      EthBridgeOutgoing: '500000000000000000',
      AddLiquidity: '700000000000000000',
      RemoveLiquidity: '400000000000000000',
    };
    settingsStoreMock.libraryTheme = 'dark';
    walletStoreMock.account = { address: '5mock' };
    walletStoreMock.currencySymbol = '$';
    walletStoreMock.accountAssets = [];
    assetsStoreMock.xor = {
      address: 'xor',
      symbol: 'XOR',
      decimals: 18,
    };
    assetsStoreMock.assetDataByAddress.mockReset();
  });

  afterEach(() => {
    window.history.replaceState({}, '', '/');
  });

  it('offers wallet connection controls while logged out', async () => {
    const wrapper = buildWrapper();

    await flushPromises();

    expect(getAccountReferralRewards).not.toHaveBeenCalled();

    wrapper.findComponent({ name: 'SButtonStub' }).vm.$emit('click');
    await wrapper.vm.$nextTick();

    expect(connectSpy).toHaveBeenCalledTimes(1);
    expect((wrapper.vm as any).bridgeData).toHaveLength(0);
  });

  it('shows an unobscured loading status until the ownership check finishes', async () => {
    loginState.value = true;
    const ownership = Promise.withResolvers<null>();
    fetchPointOwnershipMock.mockReturnValueOnce(ownership.promise);
    const wrapper = buildWrapper();
    await flushPromises();

    expect(wrapper.find('.el-loading-mask').exists()).toBe(false);
    expect(wrapper.get('[role="status"]').text()).toBe('mst.loading');
    expect(wrapper.find('[data-testid="points-unavailable"]').exists()).toBe(false);

    ownership.resolve(null);
    await flushPromises();

    expect(wrapper.get('[role="status"]').text()).toBe('points.personalUnavailable');
    expect(wrapper.find('.el-loading-mask').exists()).toBe(false);
    wrapper.unmount();
  });

  it('keeps legacy card backgrounds inside an IPFS path gateway', async () => {
    window.history.replaceState({}, '', '/ipfs/bafy-test/#/points');
    loginState.value = true;
    fetchBurnXorDataMock.mockResolvedValue([]);
    fetchBridgeDataMock.mockResolvedValue([]);
    fetchCountMock.mockResolvedValue(0);

    const wrapper = buildWrapper();
    await flushPromises();

    expect(wrapper.find('.points__card-bridge').attributes('style')).toContain(
      '/ipfs/bafy-test/points/dark/bridge.png'
    );
    expect(wrapper.find('.points__card-referrals').attributes('style')).toContain(
      '/ipfs/bafy-test/points/dark/referrals.png'
    );

    wrapper.unmount();
  });

  it('fetches point metrics when the wallet logs in', async () => {
    const one = FPNumber.ONE;

    fetchBurnXorDataMock.mockResolvedValue([{ amount: one }, { amount: one }]);

    fetchBridgeDataMock.mockResolvedValue([
      { amount: one, assetId: '0xbridge', type: 'incoming' },
      { amount: one, assetId: '0xbridge', type: 'outgoing' },
    ]);

    fetchCountMock.mockImplementation(async (_start, _end, _account, type) => {
      if (type === 'swap') return 10;
      if (type === 'poolDeposit') return 4;
      if (type === 'poolWithdraw') return 2;
      return 0;
    });

    const wrapper = buildWrapper();

    await flushPromises();
    expect(fetchBurnXorDataMock).not.toHaveBeenCalled();

    loginState.value = true;

    await wrapper.vm.$nextTick();
    await flushPromises();

    expect(getAccountReferralRewards).toHaveBeenCalled();
    expect(fetchBurnXorDataMock).toHaveBeenCalledWith(0, 100, '5mock', {});
    expect(fetchBridgeDataMock).toHaveBeenCalled();
    expect(fetchCountMock).toHaveBeenCalledWith(0, 100, '5mock', 'swap', {});
    expect(fetchCountMock).toHaveBeenCalledWith(0, 100, '5mock', 'poolDeposit', {});
    expect(fetchCountMock).toHaveBeenCalledWith(0, 100, '5mock', 'poolWithdraw', {});

    const vm = wrapper.vm as any;
    expect(vm.bridgeData).toHaveLength(2);
    expect(vm.totalBridgeTxs).toBe(2);
    expect(vm.totalPoolTxs).toBe(6);
    expect(vm.totalSwapTxs).toBe(10);
    expect(vm.xorBurned.amount).not.toBeUndefined();
  });
  it('refreshes on account switches and ignores a late response from the previous account', async () => {
    loginState.value = true;
    let finishOld!: (value: Array<{ amount: FPNumber }>) => void;
    fetchBurnXorDataMock.mockImplementation((_start, _end, address) =>
      address === '5mock'
        ? new Promise((resolve) => {
            finishOld = resolve;
          })
        : Promise.resolve([{ amount: new FPNumber(7) }])
    );
    fetchBridgeDataMock.mockResolvedValue([]);
    fetchCountMock.mockImplementation(async (_start, _end, address) => (address === '5mock' ? 99 : 2));
    const wrapper = buildWrapper();
    await flushPromises();

    walletStoreMock.account = { address: '5next' };
    expect((wrapper.vm as any).burnData).toBeNull();
    await flushPromises();
    expect(fetchBurnXorDataMock).toHaveBeenCalledWith(0, 100, '5next', {});
    expect((wrapper.vm as any).burnData.toString()).toBe('7');
    expect((wrapper.vm as any).totalSwapTxs).toBe(2);

    finishOld([{ amount: new FPNumber(99) }]);
    await flushPromises();
    expect((wrapper.vm as any).burnData.toString()).toBe('7');
    expect((wrapper.vm as any).totalSwapTxs).toBe(2);
  });
  it.each(['retired', 'extinguished', 'active', 'replacement'])(
    'hides all V1 scores and avoids legacy reads for %s recovery ownership',
    async (status) => {
      loginState.value = true;
      fetchPointOwnershipMock.mockResolvedValue({ status, ready: true });
      referralsStoreMock.referralRewards = {
        rewards: new FPNumber(123),
        invitedUserRewards: { stale: new FPNumber(1) },
      };
      const wrapper = buildWrapper();
      await flushPromises();
      expect(wrapper.find('[data-testid="points-unavailable"]').exists()).toBe(true);
      expect(wrapper.find('.points__card-referrals').exists()).toBe(false);
      expect(fetchBurnXorDataMock).not.toHaveBeenCalled();
      expect(fetchBridgeDataMock).not.toHaveBeenCalled();
      expect(fetchCountMock).not.toHaveBeenCalled();
      expect(getAccountReferralRewards).not.toHaveBeenCalled();
      expect((wrapper.vm as any).totalReferrals).toBe(0);
      wrapper.unmount();
    }
  );

  it.each([null, { status: 'active', ready: false }])(
    'fails V1 closed for missing/incomplete ownership %j',
    async (ownership) => {
      loginState.value = true;
      fetchPointOwnershipMock.mockResolvedValue(ownership);
      const wrapper = buildWrapper();
      await flushPromises();
      expect(wrapper.find('[data-testid="points-unavailable"]').exists()).toBe(true);
      expect(fetchBurnXorDataMock).not.toHaveBeenCalled();
      wrapper.unmount();
    }
  );

  it('does not revive an old score after switching to a retired account during ownership loading', async () => {
    loginState.value = true;
    let finishOld!: (value: unknown) => void;
    fetchPointOwnershipMock.mockImplementation((address) =>
      address === '5mock'
        ? new Promise((resolve) => {
            finishOld = resolve;
          })
        : Promise.resolve({ status: 'retired', ready: true })
    );
    const wrapper = buildWrapper();
    await flushPromises();
    walletStoreMock.account = { address: '5retired' };
    await flushPromises();
    finishOld({ status: 'legacy', ready: true });
    await flushPromises();
    expect(fetchBurnXorDataMock).not.toHaveBeenCalled();
    expect((wrapper.vm as any).pointsReady).toBe(false);
    wrapper.unmount();
  });

  it('blocks ownership, history, referral and score work before a denied capability', async () => {
    loginState.value = true;
    capabilityFixture.allowed = false;
    const wrapper = buildWrapper();
    await flushPromises();
    expect(fetchPointOwnershipMock).not.toHaveBeenCalled();
    expect(fetchBurnXorDataMock).not.toHaveBeenCalled();
    expect(fetchBridgeDataMock).not.toHaveBeenCalled();
    expect(fetchCountMock).not.toHaveBeenCalled();
    expect(getAccountReferralRewards).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="points-unavailable"]').exists()).toBe(true);
    wrapper.unmount();
  });
});

const capabilityFixture = vi.hoisted(() => ({ allowed: true, calls: vi.fn() }));
vi.mock('@/indexer/queries/capabilities', async () => {
  const { allowedLegacyCapabilities } = await import('@tests/fixtures/entitlementCapabilities');
  return {
    requireEntitlements: async (indexer = {}) => {
      capabilityFixture.calls();
      if (!capabilityFixture.allowed) throw Error('uncertified');
      return { indexer, capabilities: allowedLegacyCapabilities };
    },
  };
});
