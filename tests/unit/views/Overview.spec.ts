import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, reactive, ref } from 'vue';

import Overview from '@/features/staking/pages/SoraOverviewPage.vue';
import { FPNumber } from '@/lib/substrate/sdk';
import type { AccountStakingLedger } from '@/lib/substrate/sdk/staking/types';
import { SoraStakingPageNames, soraStaking, StakeDialogMode } from '@/modules/staking/sora/consts';
import { tokenLogoStub } from '@tests/stubs/walletComponents';

const isLoggedIn = ref(true);
const connect = vi.fn();
const push = vi.fn();
const fetchCount = vi.fn<() => Promise<number | null>>();
const wallet = reactive({
  shouldBalanceBeHidden: false,
  fiatExchangeRateObject: {},
  fiatPriceObject: {} as Record<string, string>,
  currency: 'DAI',
});
const spendable = ref<string | null>(null);
const empty = { activeStake: '0', totalStake: '0', redeemAmount: '0', myValidators: [] as string[] };
const bonded = { ...empty, activeStake: '42.25', totalStake: '42.25', myValidators: ['one', 'two'] };

/** Feed the real staking composable and wallet amount components with offline account data. */
function createStore() {
  return reactive({
    stash: 'alice',
    bondSubmitted: false,
    stakingInfo: { ...empty } as typeof empty | null,
    accountLedger: null as AccountStakingLedger | null,
    pendingRewards: [] as { sumRewards: string }[] | null,
    currentEra: 11 as number | null,
    activeEra: 10 as number | null,
    activeEraStart: 100,
    currentEraTotalStake: '100000000000000000000',
    unbondPeriod: 7,
    minNominatorBond: '0' as string | null,
    validatorsInfo: [{ apy: '12' }, { apy: '9' }],
    totalNominators: null as number | null,
    setTotalNominators(count: number) {
      this.totalNominators = count;
    },
  });
}
let store: ReturnType<typeof createStore>;

vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string) => key, language: ref('en') }),
}));
vi.mock('@/composables/useInternalConnect', () => ({
  useInternalConnect: () => ({ isLoggedIn, connectSoraWallet: connect }),
}));
vi.mock('@/indexer/queries/staking/nominators', () => ({ fetchData: () => fetchCount() }));
vi.mock('@/stores/staking', () => ({ useStakingStore: () => store }));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => ({}) }));
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => wallet }));
vi.mock('@/stores/assets', () => ({
  useAssetsStore: () => ({
    get xor() {
      return { ...soraStaking.asset, balance: { transferable: spendable.value } };
    },
    assetDataByAddress: () => soraStaking.rewardAsset,
  }),
}));
vi.mock('@/modules/staking/sora/components/BackButton.vue', () => ({
  default: { props: ['page'], template: '<button aria-label="back" />' },
}));

/** Click through each dialog's public events without invoking a transaction. */
const dialog = vi.hoisted(() => (name: string, event = 'confirm') => ({
  default: {
    props: ['visible', 'mode'],
    emits: ['update:visible', event],
    template: `<div v-if="visible" role="dialog" data-name="${name}" :data-mode="mode">
      <button @click="$emit('update:visible', false)">close</button>
      <button @click="$emit('${event}')">${event}</button>
    </div>`,
  },
}));
vi.mock('@/modules/staking/sora/components/StakeDialog.vue', () => dialog('stake'));
vi.mock('@/modules/staking/sora/components/ClaimRewardsDialog.vue', () => dialog('claim', 'show-rewards'));
vi.mock('@/modules/staking/sora/components/PendingRewardsDialog.vue', () => dialog('rewards'));
vi.mock('@/modules/staking/sora/components/ValidatorsDialog.vue', () => dialog('validators'));
vi.mock('@/modules/staking/sora/components/WithdrawDialog.vue', () => dialog('withdraw', 'show-all-withdraws'));
vi.mock('@/modules/staking/sora/components/AllWithdrawsDialog.vue', () => dialog('schedule'));

/** Locate actions by their visible label or accessible name, independent of layout. */
function mountOverview(parentLoading = false) {
  const page = mount(Overview, {
    props: { parentLoading },
    global: {
      stubs: { TokenLogo: tokenLogoStub, EraCountdown: true, SIcon: true, STooltip: true },
      directives: { loading: () => undefined },
    },
  });
  const button = (key: string) =>
    page.findAll('button').find((el) => el.text().startsWith(key) || el.attributes('aria-label') === key);
  const click = async (key: string) => {
    const control = button(key);
    if (!control) throw new Error(`Missing action ${key}`);
    await control.trigger('click');
  };
  const status = () => page.get('[role="status"]').text();
  const dialogs = () => page.findAll('[role="dialog"]').map((el) => el.attributes('data-name'));
  return { page, button, click, status, dialogs };
}

describe('SORA staking overview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store = createStore();
    spendable.value = null;
    isLoggedIn.value = true;
    wallet.shouldBalanceBeHidden = false;
    wallet.fiatPriceObject = {};
    fetchCount.mockResolvedValue(123);
  });

  it('offers a wallet connection without revealing a previous account', async () => {
    isLoggedIn.value = false;
    store.stakingInfo = bonded;
    store.pendingRewards = [{ sumRewards: '3.75' }];
    const { status, page, click } = mountOverview();
    expect(status()).toContain('soraStaking.overview.disconnected');
    expect(page.text()).not.toMatch(/42\.25|3\.75|soraStaking.actions/);
    await click('connectWalletText');
    expect(connect).toHaveBeenCalledOnce();
  });

  it('distinguishes loading from a failed read and emits refresh requests from both retry controls', async () => {
    store.stakingInfo = null;
    const { page, status, click, button } = mountOverview(true);
    expect(status()).toContain('mst.loading');
    expect(button('connection.action.refresh')?.attributes('disabled')).toBeDefined();
    expect(button('retryText')).toBeUndefined();
    await page.setProps({ parentLoading: false });
    expect(status()).toContain('soraStaking.overview.unavailable');
    expect(page.text()).not.toMatch(/soraStaking.newStake.title|soraStaking.actions/);
    await click('retryText');
    await click('connection.action.refresh');
    expect(page.emitted('refresh-staking')).toHaveLength(2);
  });

  it('shows the actual minimum and duration for an empty account and starts validator selection', async () => {
    store.unbondPeriod = 1.5;
    const { page, status, click, dialogs } = mountOverview();
    expect(status()).toContain('soraStaking.overview.empty');
    expect(page.text()).toMatch(/soraStaking\.info\.minimumStake\s*0\s*XOR/);
    expect(page.text()).toContain('1.5 days');
    expect(page.text()).not.toContain('soraStaking.actions');
    await click('soraStaking.newStake.title');
    expect(push).toHaveBeenCalledWith({ name: SoraStakingPageNames.ValidatorsType });
    expect(dialogs()).toEqual([]);
  });

  it('waits for the ledger before presenting a submitted bond as staked or offering another bond', async () => {
    store.bondSubmitted = true;
    store.stakingInfo = bonded;
    const { page, status } = mountOverview();
    expect(status()).toContain('transactionSubmittedText');
    expect(page.text()).not.toMatch(/42\.25|soraStaking.newStake.title|soraStaking.actions/);
    store.bondSubmitted = false;
    await nextTick();
    expect(status()).toContain('42.25');
  });

  it('only shows spendable XOR after wallet hydration and respects balance privacy', async () => {
    const { page } = mountOverview();
    expect(page.text()).not.toContain('assets.balance.transferable');
    spendable.value = FPNumber.fromNatural('19.75').toCodecString();
    await nextTick();
    expect(page.text()).toContain('assets.balance.transferable');
    expect(page.text()).toContain('19.75');
    wallet.shouldBalanceBeHidden = true;
    await nextTick();
    expect(page.text()).not.toContain('19.75');
  });

  it('opens the correct stake mode and validator editor directly for an active position', async () => {
    store.stakingInfo = bonded;
    const { page, status, click, dialogs, button } = mountOverview();
    expect(status()).toContain('soraStaking.validatorsList.staked');
    expect(status()).toContain('42.25');
    expect(status()).toContain('XOR');
    expect(button('soraStaking.actions.withdraw')).toBeUndefined();
    expect(button('soraStaking.actions.claim')).toBeUndefined();
    await click('soraStaking.actions.more');
    expect(page.get('[role="dialog"]').attributes('data-mode')).toBe(StakeDialogMode.ADD);
    await click('confirm');
    expect(dialogs()).toEqual([]);
    await click('soraStaking.actions.remove');
    expect(page.get('[role="dialog"]').attributes('data-mode')).toBe(StakeDialogMode.REMOVE);
    await click('close');
    expect(button('soraStaking.info.selectedValidators')?.text()).toContain('2');
    await click('soraStaking.info.selectedValidators');
    expect(dialogs()).toEqual(['validators']);
    await click('confirm');
    expect(dialogs()).toEqual([]);
    expect(push).not.toHaveBeenCalled();
    store.stakingInfo = { ...bonded, myValidators: [] };
    await nextTick();
    expect(button('soraStaking.info.selectedValidators')?.text()).toContain('soraStaking.validators.select');
  });

  it('keeps outstanding rewards accessible after the bond is gone and never offers a zero payout', async () => {
    store.pendingRewards = [{ sumRewards: '0.000000000000000001' }];
    const { page, click, dialogs, button } = mountOverview();
    expect(page.text()).toContain('0.000000000000000001');
    expect(page.text()).toContain('VAL');
    await click('soraStaking.actions.claim');
    expect(dialogs()).toEqual(['claim']);
    await click('show-rewards');
    expect(dialogs()).toEqual(['rewards']);
    await click('close');
    await click('soraStaking.pendingRewardsDialog.title');
    expect(dialogs()).toEqual(['rewards']);
    await click('close');
    store.pendingRewards = [{ sumRewards: '0' }];
    await nextTick();
    expect(button('soraStaking.actions.claim')).toBeUndefined();
    store.pendingRewards = null;
    await nextTick();
    expect(page.text()).toContain('noDataText');
    expect(button('soraStaking.actions.claim')).toBeUndefined();
  });

  it('shows staked, ready and future balances separately, including the withdrawal schedule', async () => {
    store.stakingInfo = bonded;
    store.accountLedger = {
      stash: 'alice',
      active: FPNumber.fromNatural('42.25').toCodecString(),
      total: FPNumber.fromNatural('50').toCodecString(),
      unlocking: [
        { era: 11, value: FPNumber.fromNatural('2.5').toCodecString() },
        { era: 13, value: FPNumber.fromNatural('5.25').toCodecString() },
      ],
    };
    const { page, click, dialogs, status, button } = mountOverview();
    expect(status()).toContain('42.25');
    expect(page.text()).toContain('soraStaking.overview.ready');
    expect(page.text()).toContain('2.5');
    expect(page.text()).toContain('soraStaking.info.unstaking');
    expect(page.text()).toContain('5.25');
    expect(page.get('era-countdown-stub').attributes('targetera')).toBe('13');
    await click('soraStaking.actions.withdraw');
    expect(dialogs()).toEqual(['withdraw']);
    await click('show-all-withdraws');
    expect(dialogs()).toEqual(['schedule']);
    await click('close');
    await click('soraStaking.allWithdrawsDialog.title');
    expect(dialogs()).toEqual(['schedule']);
    await click('close');
    store.currentEra = null;
    await nextTick();
    expect(button('soraStaking.actions.withdraw')).toBeUndefined();
    expect(page.text()).toContain('noDataText');
  });

  it('uses the existing bond while fully unstaking and offers withdrawal only when the chain reaches its era', async () => {
    const amount = FPNumber.fromNatural('3.25').toCodecString();
    store.accountLedger = { stash: 'alice', active: '0', total: amount, unlocking: [{ era: 12, value: amount }] };
    const { page, click, status, button, dialogs } = mountOverview();
    expect(status()).toContain('soraStaking.info.unstaking');
    expect(status()).toContain('3.25');
    expect(button('soraStaking.actions.withdraw')).toBeUndefined();
    expect(button('soraStaking.actions.remove')).toBeUndefined();
    expect(button('soraStaking.newStake.title')).toBeUndefined();
    await click('soraStaking.actions.more');
    expect(page.get('[role="dialog"]').attributes('data-mode')).toBe(StakeDialogMode.ADD);
    expect(push).not.toHaveBeenCalled();
    await click('close');
    store.currentEra = 12;
    await nextTick();
    expect(status()).toContain('soraStaking.overview.ready');
    expect(status()).toContain('3.25');
    expect(page.find('era-countdown-stub').exists()).toBe(false);
    await click('soraStaking.actions.withdraw');
    expect(dialogs()).toEqual(['withdraw']);
  });

  it('closes account dialogs on wallet changes and refreshes', async () => {
    store.stakingInfo = bonded;
    const { page, click, dialogs } = mountOverview();
    await click('soraStaking.actions.remove');
    store.stash = 'bob';
    await nextTick();
    expect(dialogs()).toEqual([]);
    await click('soraStaking.actions.more');
    await page.setProps({ parentLoading: true });
    await page.setProps({ parentLoading: false });
    expect(dialogs()).toEqual([]);
    await click('soraStaking.actions.more');
    isLoggedIn.value = false;
    await nextTick();
    isLoggedIn.value = true;
    await nextTick();
    expect(dialogs()).toEqual([]);
  });

  it('respects wallet privacy for the main position, pending rewards and their fiat values', async () => {
    store.stakingInfo = bonded;
    store.pendingRewards = [{ sumRewards: '3.75' }];
    wallet.fiatPriceObject = {
      [soraStaking.asset.address]: FPNumber.TWO.toCodecString(),
      [soraStaking.rewardAsset.address]: FPNumber.TWO.toCodecString(),
    };
    const { page } = mountOverview();
    expect(page.text()).toContain('84.50');
    expect(page.text()).toContain('7.50');
    expect(page.get('details').text()).toContain('$200');
    wallet.shouldBalanceBeHidden = true;
    await nextTick();
    expect(page.text()).not.toMatch(/42\.25|84\.50|3\.75|7\.50/);
  });

  it('keeps network figures optional and ignores obsolete era results', async () => {
    const delayed = Promise.withResolvers<number>();
    fetchCount.mockReturnValueOnce(delayed.promise).mockResolvedValueOnce(456);
    store.activeEra = null;
    store.minNominatorBond = null;
    const { page } = mountOverview();
    expect(fetchCount).not.toHaveBeenCalled();
    const details = page.get('details');
    expect(details.attributes('open')).toBeUndefined();
    await details.get('summary').trigger('click');
    expect(details.text()).toContain('12%');
    expect(details.text()).not.toContain('soraStaking.info.totalLiquidityStaked');
    expect(page.text()).not.toContain('soraStaking.info.minimumStake');
    store.activeEra = 10;
    await nextTick();
    store.currentEra = 12;
    await flushPromises();
    delayed.resolve(123);
    await flushPromises();
    expect(store.totalNominators).toBe(456);
    expect(details.text()).toContain('456');
  });

  it('keeps actions usable when the optional indexer read fails', async () => {
    fetchCount.mockRejectedValueOnce(new Error('unavailable'));
    const { page, click } = mountOverview();
    await flushPromises();
    expect(page.text()).not.toContain('soraStaking.info.nominators');
    await click('soraStaking.newStake.title');
    expect(push).toHaveBeenCalledOnce();
  });

  it('retries missing validator data without opening an empty picker or blocking existing funds', async () => {
    store.validatorsInfo = [];
    const { page, status, button, click } = mountOverview();
    expect(status()).toContain('soraStaking.overview.empty');
    expect(page.text()).toContain('noDataText');
    expect(button('soraStaking.newStake.title')).toBeUndefined();
    await click('retryText');
    expect(page.emitted('refresh-staking')).toHaveLength(1);
    store.stakingInfo = bonded;
    await nextTick();
    expect(button('soraStaking.info.selectedValidators')).toBeUndefined();
    expect(button('soraStaking.actions.remove')).toBeDefined();
  });
});
