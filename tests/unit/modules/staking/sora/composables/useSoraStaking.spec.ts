import type { AccountStakingLedger, MyStakingInfo } from '@/lib/substrate/sdk/staking/types';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';

const shared = vi.hoisted(() => {
  const stakingStore = {
    stakingInfo: null as MyStakingInfo | null,
    newStakeValidatorsMode: 'recommended' as any,
    minNominatorBond: null as string | null,
    unbondPeriod: 2,
    stakeAmount: '10',
    validatorsInfo: [
      { address: 'validator-1', apy: '12' },
      { address: 'validator-2', apy: '15' },
    ] as any[],
    selectedValidators: [{ address: 'validator-2', apy: '15' }] as any[],
    activeEra: 10,
    activeEraStart: 100,
    currentEra: null as number | null,
    currentEraTotalStake: null as string | null,
    maxNominations: 16,
    historyDepth: 84,
    accountLedger: null as AccountStakingLedger | null,
    accountLedgerUpdates: null as { unsubscribe: () => void } | null,
    pendingRewards: [{ sumRewards: '3', validators: [] }] as any,
    validatorsFilter: {
      hasIdentity: false,
      notSlashed: false,
      notOversubscribed: false,
      twoValidatorsPerIdentity: false,
    },
    showValidatorsFilterDialog: false,
    payee: 'Staked',
    controller: 'controller-1',
    totalNominators: 99,
    stash: 'stash-1',
    setStakeAmount: vi.fn(),
    setValidatorsFilter: vi.fn(),
    setShowValidatorsFilterDialog: vi.fn(),
    setValidatorsType: vi.fn(),
    selectValidators: vi.fn(),
    setStakingInfo: vi.fn(),
    setTotalNominators: vi.fn(),
    resetAccountData: vi.fn(),
    resetActiveEraUpdates: vi.fn(),
    resetCurrentEraUpdates: vi.fn(),
    resetCurrentEraTotalStakeUpdates: vi.fn(),
    resetControllerUpdates: vi.fn(),
    resetPayeeUpdates: vi.fn(),
    resetNominationsUpdates: vi.fn(),
    resetAccountLedgerUpdates: vi.fn(),
    nominate: vi.fn(async () => undefined),
    bondAndNominate: vi.fn(async () => undefined),
    getBondAndNominateNetworkFee: vi.fn(async () => '1'),
    getNominateNetworkFee: vi.fn(async () => '2'),
    bondExtra: vi.fn(async () => undefined),
    unbond: vi.fn(async () => undefined),
    withdraw: vi.fn(async () => undefined),
    payout: vi.fn(async () => undefined),
    getPayoutNetworkFee: vi.fn(async () => '3'),
    getPendingRewards: vi.fn(async () => undefined),
    getStakingInfo: vi.fn(async () => undefined),
    getValidatorsInfo: vi.fn(async () => undefined),
    getMinNominatorBond: vi.fn(async () => undefined),
    getUnbondPeriod: vi.fn(async () => undefined),
    getMaxNominations: vi.fn(async () => undefined),
    getHistoryDepth: vi.fn(async () => undefined),
    subscribeOnActiveEra: vi.fn(async () => undefined),
    subscribeOnCurrentEra: vi.fn(async () => undefined),
    subscribeOnController: vi.fn(async () => undefined),
    subscribeOnPayee: vi.fn(async () => undefined),
    subscribeOnNominations: vi.fn(async () => undefined),
    subscribeOnAccountLedger: vi.fn(async () => undefined),
    subscribeOnCurrentEraTotalStake: vi.fn(async () => undefined),
  };

  return { stakingStore, quote: null as string | null };
});

vi.mock('@/stores/staking', () => ({
  useStakingStore: () => shared.stakingStore,
}));

vi.mock('@/composables/useFormattedAmount', () => ({
  useFormattedAmount: () => ({
    getAssetFiatPrice: () => shared.quote,
    getFiatAmountByFPNumber: () => '10',
    formatCodecNumber: (value: string) => value,
  }),
}));

vi.mock('@/stores/assets', () => ({
  useAssetsStore: () => ({
    xor: { symbol: 'XOR', decimals: 18, balance: { transferable: '100' } },
    assetDataByAddress: (address?: string) => {
      if (!address) return null;
      return {
        address,
        symbol: address === 'reward' ? 'REWARD' : 'ASSET',
        decimals: 18,
        balance: { transferable: '10' },
      };
    },
  }),
}));

vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => ({
    networkFees: {
      StakingBond: '1',
    },
  }),
}));

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => ({
    fiatPriceObject: {
      xor: '1',
    },
  }),
}));

vi.mock('@/utils', async () => {
  const actual = await vi.importActual<typeof import('@/utils')>('@/utils');

  return {
    __esModule: true,
    ...actual,
    getAssetBalance: () => '10',
    hasInsufficientXorForFee: () => false,
  };
});

import { useSoraStaking } from '@/modules/staking/sora/composables/useSoraStaking';

describe('useSoraStaking', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    shared.quote = '2000000000000000000';
    shared.stakingStore = reactive({
      ...shared.stakingStore,
      minNominatorBond: '1',
      currentEra: 11,
      currentEraTotalStake: '1000000000000000000',
      stakingInfo: {
        totalStake: '100',
        activeStake: '50',
        redeemAmount: '5',
        myValidators: ['validator-1'],
        controller: 'stash-1',
        payee: 'Stash',
        unbond: { sum: '50', unlocking: [] },
      },
      accountLedger: {
        stash: 'stash-1',
        active: '5',
        total: '6',
        unlocking: [{ era: 12, value: '1' }],
      },
      accountLedgerUpdates: null,
    });
    Object.values(shared.stakingStore).forEach((value) => {
      if (typeof value === 'function' && 'mockClear' in value) {
        value.mockClear();
      }
    });
  });

  it('reads staking data and derived values through the staking store facade', () => {
    const staking = useSoraStaking();

    expect(staking.stash.value).toBe('stash-1');
    expect(staking.stakeAmount.value).toBe('10');
    expect(staking.validators.value).toHaveLength(2);
    expect(staking.selectedValidators.value).toEqual([{ address: 'validator-2', apy: '15' }]);
    expect(staking.maxApy.value).toBe(15);
    expect(staking.unbondPeriodHours.value).toBe(48);
    expect(staking.nextWithdrawalEra.value).toBe(12);
    expect(staking.stakingInitialized.value).toBe(true);
  });

  it('keeps the minimum nominator bond display aligned with the live staking overview when the bond is zero', () => {
    shared.stakingStore.minNominatorBond = '0';

    const staking = useSoraStaking();

    expect(staking.minNominatorBondAvailable.value).toBe(true);
    expect(staking.minNominatorBondFormatted.value).toBe('0');
  });

  it('distinguishes missing network data from actual zero and retains sub-cent totals', () => {
    const store = shared.stakingStore;
    store.minNominatorBond = null;
    shared.quote = null;
    const unavailable = useSoraStaking();
    expect(unavailable.minNominatorBondAvailable.value).toBe(false);
    expect(unavailable.totalStakedAvailable.value).toBe(false);

    shared.quote = '1';
    const staking = useSoraStaking();
    expect(staking.totalStakedAvailable.value).toBe(true);
    expect(staking.totalStakedFormatted.value).toBe('$0.000000000000000001');
    store.currentEraTotalStake = null;
    expect(staking.totalStakedAvailable.value).toBe(false);
    store.currentEraTotalStake = '0';
    expect(staking.totalStakedAvailable.value).toBe(true);
    expect(staking.totalStakedFormatted.value).toBe('$0');
  });

  it('distinguishes missing data, empty accounts and a single bonded base unit', () => {
    const store = shared.stakingStore;
    const snapshot = store.stakingInfo!;
    store.accountLedger = null;
    store.stakingInfo = null;
    const staking = useSoraStaking();
    expect(staking.positionAvailable.value).toBe(false);
    expect(staking.withdrawalsAvailable.value).toBe(false);
    expect(staking.stakingInitialized.value).toBe(false);

    store.stakingInfo = { ...snapshot, activeStake: '0', totalStake: '0.00', redeemAmount: '0' };
    expect(staking.positionAvailable.value).toBe(true);
    expect(staking.withdrawalsAvailable.value).toBe(true);
    expect(staking.stakingInitialized.value).toBe(false);
    store.stakingInfo.activeStake = '0.000000000000000001';
    store.stakingInfo.totalStake = '0.000000000000000001';
    expect(staking.stakingInitialized.value).toBe(true);
    expect(staking.lockedFunds.value.toCodecString()).toBe('1');
  });

  it('uses the live ledger and moves each chunk exactly once as the current era advances', () => {
    const store = shared.stakingStore;
    store.stakingInfo = null;
    store.accountLedger = {
      stash: 'stash-1',
      active: '9007199254740993000000000000000001',
      total: '9007199254740993000000000000000016',
      unlocking: [
        { era: 13, value: '5' },
        { era: 11, value: '1' },
        { era: 12, value: '4' },
        { era: 10, value: '2' },
        { era: 12, value: '3' },
      ],
    };
    const staking = useSoraStaking();
    expect(staking.positionAvailable.value).toBe(true);
    expect(staking.stakingInitialized.value).toBe(true);
    expect(staking.lockedFunds.value.toString()).toBe('9007199254740993.000000000000000001');
    expect(staking.withdrawalsAvailable.value).toBe(true);
    expect(
      staking.withdrawalSchedule.value.map(({ era, value, ready }) => [era, value.toCodecString(), ready])
    ).toEqual([
      [10, '2', true],
      [11, '1', true],
      [12, '7', false],
      [13, '5', false],
    ]);
    expect(staking.nextWithdrawalEra.value).toBe(12);
    expect(staking.withdrawableFunds.value.toCodecString()).toBe('3');
    expect(staking.withdrawableFundsFormatted.value).toBe('0.000000000000000003');
    expect(staking.unlockingFunds.value.toCodecString()).toBe('12');

    store.currentEra = 12;
    expect(staking.nextWithdrawalEra.value).toBe(13);
    expect(staking.withdrawableFunds.value.toCodecString()).toBe('10');
    expect(staking.unlockingFunds.value.toCodecString()).toBe('5');
    store.currentEra = 13;
    expect(staking.nextWithdrawalEra.value).toBeNull();
    expect(staking.withdrawableFunds.value.toCodecString()).toBe('15');
    expect(staking.unlockingFunds.value.isZero()).toBe(true);
  });

  it('retains an all-unstaking position and waits for a fresh snapshot after ledger removal', () => {
    const store = shared.stakingStore;
    store.accountLedgerUpdates = { unsubscribe: vi.fn() };
    store.accountLedger = { stash: 'stash-1', active: '0', total: '1', unlocking: [{ era: 11, value: '1' }] };
    const staking = useSoraStaking();
    expect(staking.stakingInitialized.value).toBe(true);
    expect(staking.lockedFunds.value.isZero()).toBe(true);
    expect(staking.withdrawableFunds.value.toCodecString()).toBe('1');
    store.accountLedger = null;
    store.stakingInfo = null;
    expect(staking.positionAvailable.value).toBe(false);
    expect(staking.stakingInitialized.value).toBe(false);
    expect(staking.withdrawableFunds.value.isZero()).toBe(true);
  });

  it('does not interpret an initial null ledger as proof that the existing snapshot is empty', () => {
    shared.stakingStore.accountLedgerUpdates = { unsubscribe: vi.fn() };
    shared.stakingStore.accountLedger = null;
    expect(useSoraStaking().lockedFunds.value.toString()).toBe('50');
  });

  it('uses natural snapshot amounts for a separate controller without counting redeemable funds twice', () => {
    const store = shared.stakingStore;
    store.accountLedger = null;
    store.accountLedgerUpdates = { unsubscribe: vi.fn() };
    store.stakingInfo!.controller = 'controller-1';
    const staking = useSoraStaking();
    expect(staking.stakingInitialized.value).toBe(true);
    expect(staking.lockedFunds.value.toString()).toBe('50');
    expect(staking.withdrawableFunds.value.toString()).toBe('5');
    expect(staking.unlockingFunds.value.toString()).toBe('45');
    expect(staking.withdrawalSchedule.value).toEqual([]);
    expect(staking.nextWithdrawalEra.value).toBeNull();
  });

  it('withholds an uncertain withdrawal split and rejects invalid balances', () => {
    const store = shared.stakingStore;
    store.currentEra = null;
    const staking = useSoraStaking();
    expect(staking.positionAvailable.value).toBe(true);
    expect(staking.withdrawalsAvailable.value).toBe(false);
    expect(staking.withdrawalSchedule.value).toEqual([]);
    expect(staking.withdrawableFunds.value.isZero()).toBe(true);
    store.currentEra = 11;
    store.accountLedger!.unlocking[0].value = '2';
    expect(staking.withdrawalsAvailable.value).toBe(false);
    store.accountLedger!.unlocking[0].value = '1.5';
    expect(staking.withdrawalsAvailable.value).toBe(false);
    store.accountLedger!.active = '7';
    expect(staking.positionAvailable.value).toBe(false);
    store.accountLedger = null;
    store.stakingInfo!.redeemAmount = '51';
    expect(staking.withdrawalsAvailable.value).toBe(false);
    store.stakingInfo!.totalStake = '-1';
    expect(staking.positionAvailable.value).toBe(false);
    expect(staking.stakingInitialized.value).toBe(false);
  });

  it('formats a minimum nominator bond without converting its codec value to a number', () => {
    const minNominatorBond = '1000000000000000000000000000000';
    shared.stakingStore.minNominatorBond = minNominatorBond;

    const staking = useSoraStaking();

    expect(staking.minNominatorBond.value).toBe(minNominatorBond);
    expect(staking.minNominatorBondFormatted.value).toBe(minNominatorBond);
  });

  it('proxies mutations and actions to the staking store facade', async () => {
    const staking = useSoraStaking();
    const validators = [{ address: 'validator-3', apy: '17' }] as any;

    staking.setStakeAmount('20');
    staking.setValidatorsFilter({
      hasIdentity: true,
      notSlashed: true,
      notOversubscribed: false,
      twoValidatorsPerIdentity: true,
    });
    staking.setShowValidatorsFilterDialog(true);
    staking.setValidatorsType('recommended' as any);
    staking.selectValidators(validators);
    staking.setStakingInfo({ totalStake: '20' } as any);
    staking.setTotalNominators(111);
    await staking.withdraw('9007199254740993');
    await staking.getBondAndNominateNetworkFee();
    await staking.getNominateNetworkFee();
    await staking.nominate();
    await staking.subscribeOnCurrentEraTotalStake();
    staking.resetCurrentEraTotalStakeUpdates();

    expect(shared.stakingStore.setStakeAmount).toHaveBeenCalledWith('20');
    expect(shared.stakingStore.setValidatorsFilter).toHaveBeenCalledTimes(1);
    expect(shared.stakingStore.setShowValidatorsFilterDialog).toHaveBeenCalledWith(true);
    expect(shared.stakingStore.setValidatorsType).toHaveBeenCalledWith('recommended');
    expect(shared.stakingStore.selectValidators).toHaveBeenCalledWith(validators);
    expect(shared.stakingStore.setStakingInfo).toHaveBeenCalled();
    expect(shared.stakingStore.setTotalNominators).toHaveBeenCalledWith(111);
    expect(shared.stakingStore.withdraw).toHaveBeenCalledWith('9007199254740993');
    expect(shared.stakingStore.getBondAndNominateNetworkFee).toHaveBeenCalledTimes(1);
    expect(shared.stakingStore.getNominateNetworkFee).toHaveBeenCalledTimes(1);
    expect(shared.stakingStore.nominate).toHaveBeenCalledTimes(1);
    expect(shared.stakingStore.subscribeOnCurrentEraTotalStake).toHaveBeenCalledTimes(1);
    expect(shared.stakingStore.resetCurrentEraTotalStakeUpdates).toHaveBeenCalledTimes(1);
    staking.resetAccountData();
    expect(shared.stakingStore.resetAccountData).toHaveBeenCalledTimes(1);
  });
});
