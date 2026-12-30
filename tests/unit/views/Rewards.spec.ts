import { flushPromises, shallowMount } from '@vue/test-utils';
import { reactive, ref } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import RewardsView from '@/features/rewards/pages/RewardsPage.vue';
import { FPNumber } from '@/lib/substrate/sdk';
import { KnownAssets, KnownSymbols } from '@/lib/substrate/sdk/assets/consts';
import { RewardType } from '@/lib/substrate/sdk/rewards/consts';
import { initialState } from '@/stores/rewards/state';
import type { BreakdownSegment } from '@/features/rewards/utils/analytics';
import type { RewardInfo } from '@/lib/substrate/sdk/rewards/types';
import type { RewardsAmountHeaderItem } from '@/types/rewards';

const connectSoraWalletMock = vi.fn();
const connectEvmWalletMock = vi.fn();
const isLoggedInRef = ref(false);
const soraAddressRef = ref('sora-address');
const evmAddressRef = ref('');
const setSelectedRewardsMock = vi.fn();
const getExternalRewardsMock = vi.fn();
const claimRewardsMock = vi.fn().mockResolvedValue(undefined);
const checkAccountIsConnectedMock = vi.fn().mockResolvedValue(true);
const subscribeOnFiatPriceMock = vi.fn().mockResolvedValue(undefined);
const pswap = KnownAssets.get(KnownSymbols.PSWAP);
const reward = { asset: pswap, amount: '1' };

/** Start with the actual store's empty state and expose the view's derived flags. */
const emptyRewards = () => ({
  ...initialState(),
  fee: '0',
  rewardsAvailable: false,
  externalRewardsAvailable: false,
  externalRewardsSelected: false,
  internalRewardsAvailable: false,
  vestedRewardsAvailable: false,
  rewardsByAssetsList: [] as RewardsAmountHeaderItem[],
});
const rewardsStoreMock = reactive({
  ...emptyRewards(),
  setSelectedRewards: setSelectedRewardsMock,
  getExternalRewards: getExternalRewardsMock,
  claimRewards: claimRewardsMock,
  subscribeOnRewards: vi.fn(),
  unsubscribeFromRewards: vi.fn(),
});

const walletStoreMock = reactive({
  fiatPriceObject: {} as Record<string, string>,
  indexerType: 'polkaswap',
  indexers: {
    polkaswap: {
      endpoint: 'https://indexer.test/graphql',
    },
  },
  subscribeOnFiatPrice: subscribeOnFiatPriceMock,
});

vi.mock('@/stores/rewards', () => ({
  useRewardsStore: () => rewardsStoreMock,
}));

vi.mock('@/stores/settings', () => ({ useSettingsStore: () => ({ libraryTheme: 'light' }) }));
vi.mock('@/stores/assets', () => ({ useAssetsStore: () => ({ xor: KnownAssets.get(KnownSymbols.XOR) }) }));
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => walletStoreMock }));
vi.mock('@/lib/soraneo-wallet/src/util', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/soraneo-wallet/src/util')>()),
  groupRewardsByAssetsList: (list: RewardInfo[]) => list,
}));

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
    tc: (key: string, count: number) => `${key}:${count}`,
    tOrdinal: (value: number | string) => `${value}`,
  }),
}));

vi.mock('@/composables/useInternalConnect', () => ({
  useInternalConnect: () => ({
    soraAddress: soraAddressRef,
    isLoggedIn: isLoggedInRef,
    connectSoraWallet: connectSoraWalletMock,
  }),
}));

vi.mock('@/composables/useWalletConnect', () => ({
  useWalletConnect: () => ({
    evmProvider: ref(null),
    evmAddress: evmAddressRef,
    connectEvmWallet: connectEvmWalletMock,
    disconnectEvmWallet: vi.fn(),
    disconnectExternalNetwork: vi.fn(),
    getEvmProviderIcon: vi.fn(),
  }),
}));

vi.mock('@/composables/useTransaction', () => ({
  useTransaction: () => ({
    loading: ref(false),
    withNotifications: (handler: () => Promise<void>) => handler(),
  }),
}));

vi.mock('@/composables/useSubscriptions', () => ({
  useSubscriptions: ({ startSubscriptions }: { startSubscriptions: Array<() => unknown> }) => {
    startSubscriptions.forEach((start) => start());
    return { subscriptionsDataLoading: ref(false) };
  },
}));

vi.mock('@/composables/useFormattedAmount', () => ({
  useFormattedAmount: () => ({
    formatCodecNumber: (value: string) => value,
    getFiatAmountByCodecString: (value: string) => `fiat-${value}`,
  }),
}));

vi.mock('@/utils', () => ({
  hasInsufficientXorForFee: () => false,
}));

vi.mock('@/utils/ethers-util', () => ({
  default: { checkAccountIsConnected: (address: string) => checkAccountIsConnectedMock(address) },
}));

const ORIGINAL_DELIMITERS = { ...FPNumber.DELIMITERS_CONFIG };
const endpoint = 'https://indexer.test/graphql';

const mountComponent = () =>
  shallowMount(RewardsView, {
    global: {
      stubs: {
        RewardsGradientBox: { template: '<div><slot /></div>' },
        RewardsAmountTable: {
          name: 'RewardsAmountTable',
          props: ['modelValue', 'source', 'items'],
          emits: ['update:modelValue'],
          template: '<div><slot /></div>',
        },
        's-button': { template: '<button><slot /></button>' },
        's-divider': true,
      },
    },
  });

describe('Rewards.vue', () => {
  afterEach(() => {
    Object.assign(FPNumber.DELIMITERS_CONFIG, ORIGINAL_DELIMITERS);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    isLoggedInRef.value = false;
    soraAddressRef.value = 'sora-address';
    evmAddressRef.value = '';
    Object.assign(rewardsStoreMock, emptyRewards());
    walletStoreMock.fiatPriceObject = {};
    walletStoreMock.indexers.polkaswap.endpoint = endpoint;
  });

  it('connects SORA wallet when user is not logged in', async () => {
    const wrapper = mountComponent();
    await flushPromises();

    expect(wrapper.find('.rewards-empty-state').exists()).toBe(false);
    expect(wrapper.find('.rewards-hero__hint').text()).toBe('rewards.hint.connectAccounts');
    expect(wrapper.find('[data-test-name="LoginAndGet"]').exists()).toBe(true);

    await wrapper.get('[data-test-name="LoginAndGet"]').trigger('click');
    await flushPromises();

    expect(connectSoraWalletMock).toHaveBeenCalledTimes(1);
    expect(claimRewardsMock).not.toHaveBeenCalled();
  });

  it('puts the connect action in the hero and explains the steps below it', async () => {
    const wrapper = mountComponent();
    await flushPromises();

    expect(wrapper.find('.rewards-hero [data-test-name="LoginAndGet"]').exists()).toBe(true);
    expect(wrapper.find('.rewards-claim [data-test-name="LoginAndGet"]').exists()).toBe(false);
    expect(wrapper.find('.rewards-hero__title').text()).toBe('rewards.hero.connectTitle');
    expect(wrapper.findAll('.rewards-howto li').map((step) => step.text())).toEqual([
      'rewards.howTo.connect',
      'rewards.howTo.choose',
      'rewards.action.signAndClaim',
    ]);
    expect(wrapper.find('rewards-amount-table-stub').exists()).toBe(false);
    expect(wrapper.find('rewards-amount-header-stub').exists()).toBe(false);
  });

  it('moves the claim action under the claim list once the user is connected', async () => {
    isLoggedInRef.value = true;
    rewardsStoreMock.rewardsAvailable = true;

    const wrapper = mountComponent();
    await flushPromises();

    expect(wrapper.find('.rewards-claim [data-test-name="LoginAndGet"]').exists()).toBe(true);
    expect(wrapper.find('.rewards-hero [data-test-name="LoginAndGet"]').exists()).toBe(false);
    expect(wrapper.find('.rewards-claim .rewards-hint').exists()).toBe(true);
    expect(wrapper.find('.rewards-howto').exists()).toBe(false);
    expect(wrapper.find('.rewards-grid').classes()).not.toContain('rewards-grid--solo');
  });

  it('reports what the page is doing in the status pill', async () => {
    const wrapper = mountComponent();
    const status = async () => {
      await flushPromises();

      return [wrapper.find('.rewards-status').classes(), wrapper.find('.rewards-status').text()] as const;
    };

    expect(await status()).toEqual([expect.arrayContaining(['rewards-status--connect']), 'rewards.status.connect']);

    isLoggedInRef.value = true;
    expect(await status()).toEqual([expect.arrayContaining(['rewards-status--empty']), 'rewards.status.empty']);

    rewardsStoreMock.rewardsAvailable = true;
    expect(await status()).toEqual([expect.arrayContaining(['rewards-status--ready']), 'rewards.status.ready']);

    rewardsStoreMock.rewardsClaiming = true;
    expect(await status()).toEqual([expect.arrayContaining(['rewards-status--claiming']), 'rewards.claiming.pending']);

    rewardsStoreMock.rewardsClaiming = false;
    rewardsStoreMock.transactionError = true;
    expect(await status()).toEqual([expect.arrayContaining(['rewards-status--error']), 'rewards.status.failed']);

    rewardsStoreMock.transactionError = false;
    rewardsStoreMock.receivedRewards = [reward];
    expect(await status()).toEqual([expect.arrayContaining(['rewards-status--success']), 'rewards.claiming.success']);
  });

  it('shows claim progress instead of the claim list while a claim is running', async () => {
    isLoggedInRef.value = true;
    rewardsStoreMock.rewardsAvailable = true;
    rewardsStoreMock.rewardsClaiming = true;
    rewardsStoreMock.externalRewardsSelected = true;
    rewardsStoreMock.transactionStep = 2;

    const wrapper = mountComponent();
    await flushPromises();

    const steps = wrapper.find('rewards-claim-steps-stub');

    expect(steps.exists()).toBe(true);
    expect(steps.attributes('total')).toBe('2');
    expect(steps.attributes('current')).toBe('2');
    expect(steps.attributes('status')).toBe('pending');
    expect(wrapper.find('.rewards-claiming-text').text()).toBe('rewards.claiming.pending');
    expect(wrapper.find('.rewards-claim').exists()).toBe(false);
    expect(wrapper.find('[data-test-name="LoginAndGet"]').exists()).toBe(false);
    // Without the claim card the analytics take the full width instead of leaving the second column empty.
    expect(wrapper.find('.rewards-grid').classes()).toContain('rewards-grid--solo');
  });

  it('offers a retry after a failed claim and hides the stale "Claiming" headline', async () => {
    isLoggedInRef.value = true;
    rewardsStoreMock.rewardsAvailable = true;
    rewardsStoreMock.transactionError = true;
    rewardsStoreMock.transactionStep = 2;

    const wrapper = mountComponent();
    await flushPromises();

    expect(wrapper.find('rewards-claim-steps-stub').attributes('status')).toBe('error');
    expect(wrapper.find('.rewards-claiming-text').exists()).toBe(false);
    expect(wrapper.find('.rewards-claiming-text--transaction').text()).toBe(
      'rewards.transactions.failed:{"order":"2","total":1}'
    );

    const retry = wrapper.find('[data-test-name="LoginAndGet"]');

    expect(retry.exists()).toBe(true);
    expect(retry.text()).toBe('retryText');
    expect(wrapper.find('.rewards-grid').classes()).not.toContain('rewards-grid--solo');

    await wrapper.get('[data-test-name="LoginAndGet"]').trigger('click');
    await flushPromises();

    expect(claimRewardsMock).toHaveBeenCalledTimes(1);
  });

  it('has no claim action once the rewards were received', async () => {
    isLoggedInRef.value = true;
    rewardsStoreMock.rewardsAvailable = true;
    rewardsStoreMock.receivedRewards = [reward];

    const wrapper = mountComponent();
    await flushPromises();

    expect(wrapper.find('rewards-claim-steps-stub').attributes('status')).toBe('done');
    expect(wrapper.find('.rewards-claiming-text').text()).toBe('rewards.claiming.success');
    expect(wrapper.find('[data-test-name="LoginAndGet"]').exists()).toBe(false);
    expect(wrapper.find('rewards-burst-stub').attributes('active')).toBe('true');
    expect(wrapper.find('.rewards-grid').classes()).toContain('rewards-grid--solo');
  });

  it('feeds the analytics cards and keeps the price card useful without rewards', async () => {
    isLoggedInRef.value = true;

    const wrapper = mountComponent();
    await flushPromises();

    expect(wrapper.find('rewards-breakdown-stub').attributes('connected')).toBe('true');
    expect(wrapper.find('rewards-vesting-stub').attributes('connected')).toBe('true');
    expect(wrapper.find('rewards-market-stub').exists()).toBe(true);
    expect(wrapper.find('rewards-reactor-stub').exists()).toBe(true);
  });

  it('hands the analytics cards the numbers it derives from the store', async () => {
    const codec = (value: number) => new FPNumber(value).toCodecString();

    isLoggedInRef.value = true;
    rewardsStoreMock.vestedRewardsAvailable = true;
    rewardsStoreMock.vestedRewards = { limit: codec(1000), total: codec(11000), rewards: [] };
    walletStoreMock.fiatPriceObject = { [pswap.address]: codec(2) };

    const wrapper = mountComponent();
    await flushPromises();

    const breakdown = wrapper.findComponent({ name: 'RewardsBreakdown' }).props('breakdown');
    const vesting = wrapper.findComponent({ name: 'RewardsVesting' }).props('vesting');

    expect(breakdown.segments.map(({ id, fiat }: BreakdownSegment) => [id, fiat?.toString()])).toEqual([
      ['strategic', '2000'],
    ]);
    expect(vesting.rows).toHaveLength(1);
    expect(vesting.rows[0].id).toBe('strategic');
    expect(vesting.rows[0].unlocked).toBeCloseTo(1000 / 11000, 3);
  });

  it('shows what is still locked with the delimiters of the app language', async () => {
    // The wallet amount component reads its value with these delimiters: `10000` would be read as 10, not 10,000.
    Object.assign(FPNumber.DELIMITERS_CONFIG, { thousand: '.', decimal: ',' });

    isLoggedInRef.value = true;
    rewardsStoreMock.vestedRewardsAvailable = true;
    rewardsStoreMock.vestedRewards = {
      limit: new FPNumber(1000).toCodecString(),
      total: new FPNumber(11000).toCodecString(),
      rewards: [],
    };
    walletStoreMock.fiatPriceObject = { [pswap.address]: new FPNumber(1).toCodecString() };

    const wrapper = mountComponent();
    await flushPromises();

    const locked = wrapper.findAll('.rewards-stat').find((stat) => stat.text().includes('rewards.stats.locked'));

    expect(locked?.find('formatted-amount-stub').attributes('value')).toBe('10.000');
  });

  it('claims rewards when user is logged in and rewards are available', async () => {
    isLoggedInRef.value = true;
    rewardsStoreMock.rewardsAvailable = true;

    const wrapper = mountComponent();
    await flushPromises();

    await wrapper.get('[data-test-name="LoginAndGet"]').trigger('click');
    await flushPromises();

    expect(claimRewardsMock).toHaveBeenCalledTimes(1);
    expect(claimRewardsMock).toHaveBeenCalledWith({
      internalAddress: 'sora-address',
      externalAddress: '',
    });
  });

  it('waits for a current fee before allowing a claim and accepts a quoted zero', async () => {
    isLoggedInRef.value = true;
    rewardsStoreMock.rewardsAvailable = true;
    rewardsStoreMock.fee = '';
    const wrapper = mountComponent();
    await flushPromises();

    const action = wrapper.get('[data-test-name="LoginAndGet"]');
    expect(action.attributes('disabled')).toBeDefined();
    rewardsStoreMock.fee = '0';
    await flushPromises();
    expect(action.attributes('disabled')).toBeUndefined();
  });

  it('stops when the external account changes during the provider check', async () => {
    isLoggedInRef.value = true;
    evmAddressRef.value = '0xold';
    rewardsStoreMock.rewardsAvailable = true;
    rewardsStoreMock.externalRewardsSelected = true;
    const connected = Promise.withResolvers<boolean>();
    checkAccountIsConnectedMock.mockReturnValueOnce(connected.promise);
    const wrapper = mountComponent();
    await flushPromises();
    expect(getExternalRewardsMock).toHaveBeenCalledWith('0xold');

    await wrapper.get('[data-test-name="LoginAndGet"]').trigger('click');
    expect(checkAccountIsConnectedMock).toHaveBeenCalledWith('0xold');
    evmAddressRef.value = '0xnew';
    connected.resolve(true);
    await flushPromises();
    expect(claimRewardsMock).not.toHaveBeenCalled();
  });

  it('submits current source amounts and drops vanished crowdloan tags on selection', async () => {
    isLoggedInRef.value = true;
    const internal: RewardInfo = { ...reward, type: [RewardType.Provision, 'LiquidityProvision'] };
    const vested = { limit: '1', total: '2', rewards: [internal] };
    const crowdloan = { A: [internal] };
    Object.assign(rewardsStoreMock, {
      internalRewards: internal,
      internalRewardsAvailable: true,
      vestedRewards: vested,
      vestedRewardsAvailable: true,
      crowdloanRewards: crowdloan,
      externalRewards: [internal],
    });
    const wrapper = mountComponent();
    await flushPromises();
    const tables = wrapper.findAllComponents({ name: 'RewardsAmountTable' });
    expect(tables.map((table) => table.props('source'))).toEqual(['liquidity', 'strategic', 'crowdloan', 'external']);
    expect(tables.map((table) => table.props('modelValue'))).toEqual([false, false, [], false]);
    for (const table of tables)
      table.vm.$emit('update:modelValue', table.props('source') === 'crowdloan' ? ['A', 'gone'] : true);
    expect(setSelectedRewardsMock.mock.calls).toEqual([
      [{ selectedInternal: internal }],
      [{ selectedVested: vested }],
      [{ selectedCrowdloan: crowdloan }],
      [{ selectedExternal: [internal] }],
    ]);

    setSelectedRewardsMock.mockClear();
    for (const table of tables) table.vm.$emit('update:modelValue', table.props('source') === 'crowdloan' ? [] : false);
    expect(setSelectedRewardsMock.mock.calls).toEqual([
      [{ selectedInternal: null }],
      [{ selectedVested: null }],
      [{ selectedCrowdloan: {} }],
      [{ selectedExternal: [] }],
    ]);
  });

  it('fetches external rewards when EVM address changes', async () => {
    isLoggedInRef.value = true;

    mountComponent();
    await flushPromises();
    getExternalRewardsMock.mockClear();

    evmAddressRef.value = '0x123';
    await flushPromises();

    expect(getExternalRewardsMock).toHaveBeenCalledWith('0x123');
  });

  it('connects an Ethereum account without forwarding the click event as a provider', async () => {
    isLoggedInRef.value = true;

    const wrapper = mountComponent();
    await flushPromises();

    await wrapper.find('.rewards-connect-button').trigger('click');

    expect(connectEvmWalletMock).toHaveBeenCalledTimes(1);
    expect(connectEvmWalletMock).toHaveBeenCalledWith();
  });

  it.each([
    { case: 'missing prices', loggedIn: true, priced: false, expected: 1 },
    { case: 'current prices', loggedIn: true, priced: true, expected: 0 },
    { case: 'a disconnected wallet', loggedIn: false, priced: false, expected: 0 },
  ])('requests fiat prices only when needed with $case', async ({ loggedIn, priced, expected }) => {
    isLoggedInRef.value = loggedIn;
    if (priced) walletStoreMock.fiatPriceObject = { [pswap.address]: '1' };
    rewardsStoreMock.rewardsByAssetsList = [reward];
    mountComponent();
    await flushPromises();
    expect(subscribeOnFiatPriceMock).toHaveBeenCalledTimes(expected);
  });

  it('waits for an indexer endpoint before refreshing reward fiat prices', async () => {
    isLoggedInRef.value = true;
    walletStoreMock.indexers.polkaswap.endpoint = '';
    rewardsStoreMock.rewardsByAssetsList = [reward];
    mountComponent();
    await flushPromises();
    expect(subscribeOnFiatPriceMock).not.toHaveBeenCalled();
    walletStoreMock.indexers.polkaswap.endpoint = endpoint;
    await flushPromises();
    expect(subscribeOnFiatPriceMock).toHaveBeenCalledTimes(1);
  });
});
