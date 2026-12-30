import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';

import { allowedLegacyCapabilities } from '@tests/fixtures/entitlementCapabilities';
import { BalanceType, VXOR } from '@/lib/substrate/sdk/assets/consts';
import loading from '@/directives/loading';
import { FPNumber } from '@/lib/substrate/sdk';

import {
  cardStub,
  connectSpy,
  getAccountReferralRewards,
  loginState,
  referralsStoreMock,
  requireEntitlements,
  walletStoreMock,
} from './pointSystemFixture';

const subscribeOnList = vi.fn().mockResolvedValue(undefined);
const subscribeOnUpdates = vi.fn().mockResolvedValue(undefined);
const fetchAccountMetaMock = vi.fn();

/** Simulate a balance arriving independently of the history and fiat price reads. */
function setVxorBalance(amount: string) {
  walletStoreMock.accountAssets = [
    {
      address: VXOR.address,
      symbol: VXOR.symbol,
      decimals: VXOR.decimals,
      balance: { [BalanceType.Transferable]: FPNumber.fromNatural(amount, VXOR.decimals).toCodecString() },
    },
  ];
}

const poolStoreMock = reactive({
  accountLiquidity: [] as {
    firstAddress: string;
    secondAddress: string;
    firstBalance: string;
    secondBalance: string;
  }[],
  subscribeOnAccountLiquidityList: subscribeOnList,
  subscribeOnAccountLiquidityUpdates: subscribeOnUpdates,
  unsubscribeAccountLiquidityListAndUpdates: vi.fn().mockResolvedValue(undefined),
});

vi.mock('@/stores/pool', () => ({ usePoolStore: () => poolStoreMock }));

vi.mock('@/features/rewards/components/point-system/PointCard.vue', () => ({
  default: {
    name: 'PointCardStub',
    template: '<div class="point-card-stub"><slot /></div>',
  },
}));

vi.mock('@/features/rewards/components/point-system/TaskCard.vue', () => ({
  default: {
    name: 'TaskCardStub',
    template: '<div class="task-card-stub"><slot /></div>',
  },
}));

vi.mock('@/features/rewards/components/point-system/FirstTxCard.vue', () => ({
  default: {
    name: 'FirstTxCardStub',
    template: '<div class="first-tx-card-stub"><slot /></div>',
  },
}));

vi.mock('@/indexer/queries/pointOwnership', () => ({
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
        's-card': cardStub,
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
        RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
      },
      directives: { loading },
    },
  });

describe('PointSystemV2.vue', () => {
  beforeEach(() => {
    subscribeOnList.mockClear();
    subscribeOnUpdates.mockClear();
    fetchAccountMetaMock.mockReset().mockResolvedValue({ createdAt: { timestamp: 1, block: 1 }, points: [] });
    poolStoreMock.accountLiquidity = [];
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

    await wrapper.get('.points__connect-action').trigger('click');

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
    const activity = {
      bridge: { incomingUSD: new FPNumber('1.5'), outgoingUSD: new FPNumber('2.5') },
      fees: { amount: zero, amountUSD: new FPNumber('3.5') },
      burned: { amount: zero, amountUSD: new FPNumber(4) },
      kensetsu: { created: zero, closed: zero, amountUSD: new FPNumber(5) },
      orderBook: { created: zero, closed: zero, amountUSD: new FPNumber(6) },
      staking: { amount: zero, amountUSD: new FPNumber(7) },
      governance: { votes: zero, amount: zero, amountUSD: new FPNumber(8) },
    };
    fetchAccountMetaMock.mockResolvedValue({
      createdAt: { timestamp: 1, block: 1 },
      points: [
        { version: 1, startedAtBlock: 1, ...activity },
        { version: 2, startedAtBlock: 2, ...activity },
      ],
    });

    const wrapper = buildWrapper();

    await flushPromises();
    expect(fetchAccountMetaMock).not.toHaveBeenCalled();

    loginState.value = true;

    await flushPromises();

    expect(getAccountReferralRewards).toHaveBeenCalled();
    expect(fetchAccountMetaMock).toHaveBeenCalledWith('5mock', {});
    expect(wrapper.vm.pointsForCards).not.toBeNull();
    expect(wrapper.vm.totalPoints).toBeGreaterThanOrEqual(0);
    expect(wrapper.vm.pointsForCards).toMatchObject({
      depositVolumeBridges: { currentProgress: 6 },
      networkFeeSpent: { currentProgress: 5.25 },
      XORBurned: { currentProgress: 6 },
      kensetsuVolumeRepaid: { currentProgress: 7.5 },
      orderbookVolume: { currentProgress: 9 },
      nativeXorStaking: { currentProgress: 10.5 },
      governanceLockedXOR: { currentProgress: 12 },
    });
    expect(wrapper.find('.points__activity-list').exists()).toBe(false);
    expect(wrapper.find('.task-card-stub').exists()).toBe(true);
    expect(wrapper.get('.points__header-heading h3').text()).toBe(wrapper.vm.formattedTotalPoints);
  });

  it('does not block point loading on long-lived account liquidity subscriptions', async () => {
    loginState.value = true;
    subscribeOnList.mockReturnValueOnce(new Promise(() => undefined));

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
    setVxorBalance('2000');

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
    const previous = Promise.withResolvers<unknown>();
    fetchAccountMetaMock
      .mockReturnValueOnce(previous.promise)
      .mockResolvedValue({ createdAt: { timestamp: 2, block: 2 }, points: [] });
    const wrapper = buildWrapper();
    await flushPromises();

    walletStoreMock.account = { address: '5next' };
    expect(wrapper.vm.pointsForCards).toBeNull();
    await flushPromises();
    expect(fetchAccountMetaMock).toHaveBeenCalledWith('5next', {});
    expect(subscribeOnList).toHaveBeenCalledTimes(2);
    expect(subscribeOnUpdates).toHaveBeenCalledTimes(2);
    expect(wrapper.vm.firstTxTimestamp).toBe(2);

    previous.resolve({ createdAt: { timestamp: 99, block: 99 }, points: [] });
    await flushPromises();
    expect(wrapper.vm.firstTxTimestamp).toBe(2);
  });

  it('discards a delayed check even when the wallet returns to the same endpoint', async () => {
    loginState.value = true;
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof requireEntitlements>>>();
    requireEntitlements.mockReturnValueOnce(pending.promise);
    const wrapper = buildWrapper();
    await flushPromises();

    walletStoreMock.indexers.explorer.endpoint = 'second';
    await flushPromises();
    expect(wrapper.vm.showPoints).toBe(true);
    walletStoreMock.indexers.explorer.endpoint = 'first';
    expect(wrapper.vm.snapshot).toBeNull();
    expect(wrapper.vm.pointsForCards).toBeNull();
    await flushPromises();
    expect(fetchAccountMetaMock).toHaveBeenCalledTimes(2);

    pending.resolve({ indexer: {}, capabilities: allowedLegacyCapabilities });
    await flushPromises();
    expect(wrapper.vm.showPoints).toBe(true);
    expect(fetchAccountMetaMock).toHaveBeenCalledTimes(2);
  });

  it('recalculates account holdings when balances arrive after point metadata', async () => {
    loginState.value = true;
    walletStoreMock.fiatPriceObject = { [VXOR.address]: FPNumber.fromNatural('1', 18).toCodecString() };
    const wrapper = buildWrapper();
    await flushPromises();
    expect(wrapper.vm.pointsForCards?.VXORHoldings.currentProgress).toBe(0);

    setVxorBalance('25');
    await wrapper.vm.$nextTick();
    expect(wrapper.vm.pointsForCards?.VXORHoldings.currentProgress).toBe(25);
  });

  it('keeps every live category hidden when ownership metadata is unavailable', async () => {
    loginState.value = true;
    fetchAccountMetaMock.mockResolvedValue(null);
    const wrapper = buildWrapper();
    await flushPromises();
    setVxorBalance('2000');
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
    expect(wrapper.vm.snapshot.metadata).toEqual(metadata);
    expect(getAccountReferralRewards).not.toHaveBeenCalled();
    expect(wrapper.vm.pointsForCards?.referralRewards.currentProgress).toBe(12);
    referralsStoreMock.referralRewards = { rewards: new FPNumber(999999), invitedUserRewards: {} };
    walletStoreMock.fiatPriceObject = {};
    await flushPromises();
    expect(wrapper.vm.pointsForCards?.referralRewards.currentProgress).toBe(12);
    expect(wrapper.vm.showPoints).toBe(true);
    expect(wrapper.vm.pointsForCards).not.toBeNull();
    wrapper.unmount();
  });

  it('does not load metadata or score local balances when capability is denied', async () => {
    loginState.value = true;
    requireEntitlements.mockRejectedValue(new Error('uncertified'));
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
    const wrapper = buildWrapper();
    await flushPromises();
    expect(wrapper.vm.pointsForCards).not.toBeNull();
    const priorChecks = requireEntitlements.mock.calls.length;
    const recheck = Promise.withResolvers<never>();
    requireEntitlements.mockReturnValueOnce(recheck.promise);
    setVxorBalance('2000');
    await flushPromises();
    expect(requireEntitlements.mock.calls.length).toBeGreaterThan(priorChecks);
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
      requireEntitlements.mockRejectedValue(new Error('uncertified'));
      return { createdAt: { timestamp: 1, block: 1 }, points: [] };
    });
    const wrapper = buildWrapper();
    await flushPromises();
    expect(wrapper.vm.pointsForCards).toBeNull();
    expect(wrapper.find('[data-testid="points-unavailable"]').exists()).toBe(true);
    wrapper.unmount();
  });
});
