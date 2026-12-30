import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { allowedLegacyCapabilities } from '@tests/fixtures/entitlementCapabilities';
import loading from '@/directives/loading';
import { FPNumber } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';

import {
  cardStub,
  delay,
  settingsStoreMock,
  connectSpy,
  getAccountReferralRewards,
  loginState,
  referralsStoreMock,
  requireEntitlements,
  walletStoreMock,
} from './pointSystemFixture';

const fetchBurnXorDataMock = vi.fn();
const fetchBridgeDataMock = vi.fn();
const fetchCountMock = vi.fn();
const fetchPointOwnershipMock = vi.fn();

vi.mock('@/indexer/queries/burnXor', () => ({
  fetchData: fetchBurnXorDataMock,
}));

vi.mock('@/indexer/queries/pointSystem', () => ({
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
        's-card': cardStub,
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
    fetchBurnXorDataMock.mockReset();
    fetchBridgeDataMock.mockReset();
    fetchCountMock.mockReset();
    fetchPointOwnershipMock.mockReset().mockResolvedValue({ status: 'legacy', ready: true });
  });

  afterEach(() => {
    window.history.replaceState({}, '', '/');
  });

  it('offers wallet connection controls while logged out', async () => {
    const wrapper = buildWrapper();

    await flushPromises();

    expect(getAccountReferralRewards).not.toHaveBeenCalled();

    await wrapper.get('.points__connect-action').trigger('click');

    expect(connectSpy).toHaveBeenCalledTimes(1);
    expect(wrapper.vm.stats).toBeNull();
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

  it('waits for wallet readiness even if startup changes the endpoint', async () => {
    const ready = Promise.withResolvers<void>();
    delay.mockReturnValue(ready.promise);
    loginState.value = true;
    settingsStoreMock.isWalletLoaded = false;
    settingsStoreMock.blockNumber = 0;
    fetchBurnXorDataMock.mockResolvedValue([]);
    fetchBridgeDataMock.mockResolvedValue([]);
    fetchCountMock.mockResolvedValue(1);
    const wrapper = buildWrapper();
    walletStoreMock.indexers.explorer.endpoint = 'second';
    await flushPromises();
    expect(requireEntitlements).not.toHaveBeenCalled();

    settingsStoreMock.blockNumber = 123;
    settingsStoreMock.isWalletLoaded = true;
    ready.resolve();
    await flushPromises();
    expect(fetchPointOwnershipMock).toHaveBeenCalledTimes(1);
    expect(fetchBurnXorDataMock).toHaveBeenCalledWith(0, 123, '5mock', {});
    expect(wrapper.get('.swap .points__block-value').text()).toBe('1');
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
    walletStoreMock.fiatPriceObject = { [XOR.address]: new FPNumber(2).toCodecString() };
    referralsStoreMock.referralRewards = { rewards: new FPNumber('1.25'), invitedUserRewards: {} };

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

    await flushPromises();

    expect(getAccountReferralRewards).toHaveBeenCalled();
    expect(fetchBurnXorDataMock).toHaveBeenCalledWith(0, 100, '5mock', {});
    expect(fetchBridgeDataMock).toHaveBeenCalled();
    expect(fetchCountMock).toHaveBeenCalledWith(0, 100, '5mock', 'swap', {});
    expect(fetchCountMock).toHaveBeenCalledWith(0, 100, '5mock', 'poolDeposit', {});
    expect(fetchCountMock).toHaveBeenCalledWith(0, 100, '5mock', 'poolWithdraw', {});

    expect(wrapper.vm.stats.bridges).toHaveLength(2);
    expect(wrapper.findAll('.points__block-value').map((item) => item.text())).toEqual(['10', '2', '6']);
    expect(wrapper.vm.totalFees.toString()).toBe('14.1');
    expect(wrapper.findAll('.item-title').map((item) => item.text())).toEqual([
      'points.feesSpent',
      'points.xorBurned',
      'points.yourRewards',
    ]);
    expect(wrapper.findAll('.item-value__tokens').map((item) => item.attributes('value'))).toEqual([
      '14.1',
      '2',
      '1.25',
    ]);
    expect(wrapper.findAll('.item-value__fiat').map((item) => item.attributes('value'))).toEqual(['28.2', '4', '2.5']);
  });

  it('refreshes on account switches and ignores a late response from the previous account', async () => {
    loginState.value = true;
    const previous = Promise.withResolvers<{ amount: FPNumber }[]>();
    fetchBurnXorDataMock.mockReturnValueOnce(previous.promise).mockResolvedValue([{ amount: new FPNumber(7) }]);
    fetchBridgeDataMock.mockResolvedValue([]);
    fetchCountMock.mockImplementation(async (_start, _end, address) => (address === '5mock' ? 99 : 2));
    const wrapper = buildWrapper();
    await flushPromises();

    walletStoreMock.account = { address: '5next' };
    expect(wrapper.vm.stats).toBeNull();
    await flushPromises();
    expect(fetchBurnXorDataMock).toHaveBeenCalledWith(0, 100, '5next', {});
    expect(wrapper.vm.stats.burned.toString()).toBe('7');
    expect(wrapper.vm.stats.swaps).toBe(2);

    previous.resolve([{ amount: new FPNumber(99) }]);
    await flushPromises();
    expect(wrapper.vm.stats.burned.toString()).toBe('7');
    expect(wrapper.vm.stats.swaps).toBe(2);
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
      expect(wrapper.vm.totalReferrals).toBe(0);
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
    const previous = Promise.withResolvers<{ status: string; ready: boolean }>();
    fetchPointOwnershipMock.mockReturnValueOnce(previous.promise).mockResolvedValue({ status: 'retired', ready: true });
    const wrapper = buildWrapper();
    await flushPromises();
    walletStoreMock.account = { address: '5retired' };
    await flushPromises();
    previous.resolve({ status: 'legacy', ready: true });
    await flushPromises();
    expect(fetchBurnXorDataMock).not.toHaveBeenCalled();
    expect(wrapper.vm.stats).toBeNull();
    wrapper.unmount();
  });

  it('keeps all legacy metrics hidden if entitlement is revoked during history loading', async () => {
    loginState.value = true;
    const indexer = { endpoint: 'first' };
    requireEntitlements
      .mockResolvedValueOnce({ indexer, capabilities: allowedLegacyCapabilities })
      .mockRejectedValueOnce(new Error('revoked'));
    fetchBurnXorDataMock.mockResolvedValue([{ amount: FPNumber.ONE }]);
    fetchBridgeDataMock.mockResolvedValue([]);
    fetchCountMock.mockResolvedValue(1);
    const wrapper = buildWrapper();
    await flushPromises();

    expect(fetchPointOwnershipMock).toHaveBeenCalledWith('5mock', indexer);
    expect(fetchBurnXorDataMock).toHaveBeenCalledWith(0, 100, '5mock', indexer);
    expect(requireEntitlements).toHaveBeenLastCalledWith(indexer);
    expect(wrapper.vm.stats).toBeNull();
    expect(wrapper.get('[role="status"]').text()).toBe('points.personalUnavailable');
  });

  it('blocks ownership, history, referral and score work before a denied capability', async () => {
    loginState.value = true;
    requireEntitlements.mockRejectedValue(new Error('uncertified'));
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
