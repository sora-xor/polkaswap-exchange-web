import { FPNumber, Operation } from '@/lib/substrate/sdk';
import { computed } from 'vue';

import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { ZeroStringValue } from '@/consts';
import { DAY_HOURS, rewardAsset, ValidatorsListMode } from '@/modules/staking/sora/consts';
import { useAssetsStore } from '@/stores/assets';
import { useSettingsStore } from '@/stores/settings';
import { useStakingStore } from '@/stores/staking';
import { useWalletStore } from '@/stores/wallet';
import type { Nullable } from '@/types/common';
import { getAssetBalance, hasInsufficientXorForFee } from '@/utils';

import type { NumberLike } from '@/lib/substrate/math';
import type { NetworkFeesObject, CodecString } from '@/lib/substrate/sdk';
import type { AccountAsset, RegisteredAccountAsset } from '@/lib/substrate/sdk/assets/types';
import type {
  AccountStakingLedger,
  MyStakingInfo,
  NominatorReward,
  Payouts,
  ValidatorInfoFull,
} from '@/lib/substrate/sdk/staking/types';
import type { ComputedRef } from 'vue';

function asCodec(value?: CodecString | string | null): CodecString {
  return (value ?? ZeroStringValue) as CodecString;
}

/** Accept only unsigned integer chain balances. FPNumber would otherwise coerce an empty string to zero. */
function isCodecAmount(value: Nullable<string>): value is string {
  return typeof value === 'string' && /^\d+$/.test(value);
}

/** Decode live ledger units and already-denominated SDK account snapshots exactly once. */
function readStakeAmount(value: Nullable<string>, decimals: number | undefined, codec: boolean): Nullable<FPNumber> {
  if (codec) return isCodecAmount(value) ? FPNumber.fromCodecValue(value, decimals) : null;
  if (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value)) return null;
  return FPNumber.fromNatural(value, decimals);
}

type Withdrawal = { era: number; value: FPNumber; ready: boolean };

/** Group live unlocks by era using the same current-era boundary as the SDK's redeemable balance. */
function groupWithdrawals(
  ledger: AccountStakingLedger,
  currentEra: Nullable<number>,
  decimals?: number
): Nullable<Withdrawal[]> {
  if (!ledger.unlocking.length) return [];
  if (currentEra == null || !Number.isSafeInteger(currentEra) || currentEra < 0) return null;

  const byEra = new Map<number, FPNumber>();
  for (const { era, value } of ledger.unlocking) {
    if (!Number.isSafeInteger(era) || era < 0 || !isCodecAmount(value)) return null;
    const amount = FPNumber.fromCodecValue(value, decimals);
    if (!amount.isZero()) byEra.set(era, (byEra.get(era) ?? FPNumber.ZERO).add(amount));
  }
  return Array.from(byEra, ([era, value]) => ({ era, value, ready: era <= currentEra })).sort((a, b) => a.era - b.era);
}

/** Provide chain-backed staking balances, availability, and transaction actions to the staking screens. */
export function useSoraStaking() {
  const { getAssetFiatPrice, getFiatAmountByFPNumber, formatCodecNumber } = useFormattedAmount();
  const assetsStore = useAssetsStore();
  const stakingStore = useStakingStore();

  const stakingInfo = computed(() => stakingStore.stakingInfo as Nullable<MyStakingInfo>);
  const bondSubmitted = computed(() => stakingStore.bondSubmitted);
  const newStakeValidatorsMode = computed(() => stakingStore.newStakeValidatorsMode);
  const minNominatorBondAvailable = computed(() => isCodecAmount(stakingStore.minNominatorBond));
  const minNominatorBond = computed<CodecString>(() => asCodec(stakingStore.minNominatorBond));
  const unbondPeriod = computed(() => stakingStore.unbondPeriod);
  const stakeAmount = computed({
    get: () => stakingStore.stakeAmount,
    set: (value: string) => stakingStore.setStakeAmount(value),
  });
  const validators = computed(() => stakingStore.validatorsInfo as ValidatorInfoFull[]);
  const selectedValidators = computed({
    get: () => stakingStore.selectedValidators as ValidatorInfoFull[],
    set: (value: ValidatorInfoFull[]) => stakingStore.selectValidators(value),
  });
  const activeEra = computed(() => stakingStore.activeEra as Nullable<number>);
  const activeEraStart = computed(() => stakingStore.activeEraStart as Nullable<number>);
  const currentEra = computed(() => stakingStore.currentEra);
  const currentEraTotalStake = computed(() => stakingStore.currentEraTotalStake);
  const maxNominations = computed(() => stakingStore.maxNominations);
  const accountLedger = computed(() => stakingStore.accountLedger as Nullable<AccountStakingLedger>);
  const pendingRewards = computed(() => stakingStore.pendingRewards as Nullable<NominatorReward>);
  const validatorsFilter = computed({
    get: () => stakingStore.validatorsFilter,
    set: (value) => stakingStore.setValidatorsFilter(value),
  });
  const showValidatorsFilterDialog = computed({
    get: () => stakingStore.showValidatorsFilterDialog,
    set: (value: boolean) => stakingStore.setShowValidatorsFilterDialog(value),
  });
  const payee = computed(() => stakingStore.payee as string);
  const controller = computed(() => stakingStore.controller as string);
  const totalNominators = computed(() => stakingStore.totalNominators as Nullable<number>);

  const settingsStore = useSettingsStore();
  const walletStore = useWalletStore();
  const networkFees = computed(() => settingsStore.networkFees as NetworkFeesObject);
  const networkFee: ComputedRef<CodecString> = computed(() => asCodec(networkFees.value?.[Operation.StakingBond]));
  const networkFeeFormatted = computed(() => formatCodecNumber(networkFee.value));

  const xor = computed(() => assetsStore.xor as Nullable<AccountAsset>);
  const getAsset = assetsStore.assetDataByAddress as (addr?: string) => Nullable<RegisteredAccountAsset>;
  const stash = computed(() => stakingStore.stash);

  const pricesAvailable = computed(() => Object.keys(walletStore.fiatPriceObject ?? {}).length > 0);
  const stakingAsset = xor;
  const stakingAssetQuote = computed(() => (stakingAsset.value ? getAssetFiatPrice(stakingAsset.value) : null));
  const stakingAssetPrice = computed(() => asCodec(stakingAssetQuote.value));
  const rewardAssetData = computed(() => getAsset(rewardAsset));

  const totalStakedAvailable = computed(
    () => isCodecAmount(currentEraTotalStake.value) && isCodecAmount(stakingAssetQuote.value)
  );
  const totalStaked = computed(() =>
    FPNumber.fromCodecValue(asCodec(currentEraTotalStake.value), stakingAsset.value?.decimals).mul(
      FPNumber.fromCodecValue(stakingAssetPrice.value)
    )
  );
  const totalStakedFormatted = computed(() => `$${totalStaked.value.toLocaleString(2)}`);

  const position = computed(() => {
    const ledger = accountLedger.value;
    const info = stakingInfo.value;
    if (bondSubmitted.value || (!ledger && !info)) return null;

    const decimals = stakingAsset.value?.decimals;
    const active = readStakeAmount(ledger ? ledger.active : info?.activeStake, decimals, Boolean(ledger));
    const total = readStakeAmount(ledger ? ledger.total : info?.totalStake, decimals, Boolean(ledger));
    if (!active || !total || active.gt(total)) return null;
    return { active, total };
  });
  const positionAvailable = computed(() => position.value !== null);
  const stakingInitialized = computed(() => position.value?.total.isGtZero() ?? false);
  const lockedFunds = computed(() => position.value?.active ?? FPNumber.ZERO);
  const lockedFundsFiat = computed(() =>
    stakingAsset.value ? getFiatAmountByFPNumber(lockedFunds.value, stakingAsset.value) : null
  );

  const withdrawals = computed(() => {
    if (!position.value) return null;
    const { active, total } = position.value;
    const unbonded = total.sub(active);
    const decimals = stakingAsset.value?.decimals;
    const ledger = accountLedger.value;
    if (ledger) {
      const schedule = groupWithdrawals(ledger, currentEra.value, decimals);
      if (!schedule) return null;
      let ready = FPNumber.ZERO;
      let pending = FPNumber.ZERO;
      for (const entry of schedule) {
        if (entry.ready) ready = ready.add(entry.value);
        else pending = pending.add(entry.value);
      }
      return ready.add(pending).eq(unbonded) ? { ready, pending, schedule } : null;
    }

    // The SDK's unbond.sum can overlap redeemAmount when the current era leads the active era.
    const ready = unbonded.isZero() ? FPNumber.ZERO : readStakeAmount(stakingInfo.value?.redeemAmount, decimals, false);
    if (!ready || ready.gt(unbonded)) return null;
    return { ready, pending: unbonded.sub(ready), schedule: [] };
  });
  const withdrawalsAvailable = computed(() => withdrawals.value !== null);
  const withdrawalSchedule = computed(() => withdrawals.value?.schedule ?? []);
  const unlockingFunds = computed(() => withdrawals.value?.pending ?? FPNumber.ZERO);
  const unlockingFundsFiat = computed(() =>
    stakingAsset.value ? getFiatAmountByFPNumber(unlockingFunds.value, stakingAsset.value) : null
  );

  const nextWithdrawalEra = computed(() => withdrawalSchedule.value.find((entry) => !entry.ready)?.era ?? null);

  const unbondPeriodHours = computed(() => (unbondPeriod.value ?? 0) * DAY_HOURS);
  /** Show the chain's actual duration, including fractional days for shorter periods. */
  const unbondPeriodFormatted = computed(() => {
    const days = unbondPeriod.value;
    if (days == null || !Number.isFinite(days) || days < 0) return null;
    return new Intl.NumberFormat(settingsStore.language?.replace('_', '-'), {
      style: 'unit',
      unit: 'day',
      unitDisplay: 'long',
    }).format(days);
  });

  const withdrawableFunds = computed(() => withdrawals.value?.ready ?? FPNumber.ZERO);
  const withdrawableFundsFiat = computed(() =>
    stakingAsset.value ? getFiatAmountByFPNumber(withdrawableFunds.value, stakingAsset.value) : null
  );
  const withdrawableFundsFormatted = computed(() => withdrawableFunds.value.toLocaleString());

  const rewardedFunds = computed(() => {
    if (!pendingRewards.value) return FPNumber.ZERO;

    return pendingRewards.value.reduce((acc, reward) => {
      return acc.add(new FPNumber(reward.sumRewards, rewardAssetData.value?.decimals));
    }, FPNumber.ZERO);
  });
  const rewardedFundsFiat = computed(() =>
    rewardAssetData.value ? getFiatAmountByFPNumber(rewardedFunds.value, rewardAssetData.value) : null
  );
  const rewardedFundsFormatted = computed(() => rewardedFunds.value.toLocaleString());

  const stakingAssetBalance = computed(() =>
    FPNumber.fromCodecValue(getAssetBalance(stakingAsset.value) ?? ZeroStringValue, stakingAsset.value?.decimals)
  );
  const funds = stakingAssetBalance;
  const availableFunds = stakingAssetBalance;

  const isInsufficientXorForFee = computed(
    () => Boolean(stakingAsset.value) && hasInsufficientXorForFee(stakingAsset.value, networkFee.value)
  );

  const minNominatorBondFormatted = computed(() => {
    return minNominatorBond.value === ZeroStringValue
      ? '0'
      : formatCodecNumber(minNominatorBond.value, stakingAsset.value?.decimals);
  });

  const maxApy = computed(
    () => validators.value.reduce((max, validator) => Math.max(max, Number(validator.apy)), 0) || 0
  );

  const setValidatorsFilter = (value: typeof validatorsFilter.value) => {
    stakingStore.setValidatorsFilter(value);
  };
  const setShowValidatorsFilterDialog = (value: boolean) => {
    stakingStore.setShowValidatorsFilterDialog(value);
  };

  const nominate = () => stakingStore.nominate();
  const bondAndNominate = () => stakingStore.bondAndNominate();
  const getBondAndNominateNetworkFee = () => stakingStore.getBondAndNominateNetworkFee();
  const getNominateNetworkFee = () => stakingStore.getNominateNetworkFee();
  const bondExtra = () => stakingStore.bondExtra();
  const unbond = () => stakingStore.unbond();
  const withdraw = (value: NumberLike) => stakingStore.withdraw(value);
  const payout = (args: { payouts: Payouts; payee?: string }) => stakingStore.payout(args);
  const getPayoutNetworkFee = (args: { payouts: Payouts; payee?: string }) => stakingStore.getPayoutNetworkFee(args);
  const getPendingRewards = () => stakingStore.getPendingRewards();
  const getStakingInfo = () => stakingStore.getStakingInfo();
  const getValidatorsInfo = () => stakingStore.getValidatorsInfo();
  const getMinNominatorBond = () => stakingStore.getMinNominatorBond();
  const getUnbondPeriod = () => stakingStore.getUnbondPeriod();
  const getMaxNominations = () => stakingStore.getMaxNominations();
  const getHistoryDepth = () => stakingStore.getHistoryDepth();
  const subscribeOnActiveEra = () => stakingStore.subscribeOnActiveEra();
  const subscribeOnCurrentEra = () => stakingStore.subscribeOnCurrentEra();
  const subscribeOnController = () => stakingStore.subscribeOnController();
  const subscribeOnPayee = () => stakingStore.subscribeOnPayee();
  const subscribeOnNominations = () => stakingStore.subscribeOnNominations();
  const subscribeOnAccountLedger = () => stakingStore.subscribeOnAccountLedger();
  const subscribeOnCurrentEraTotalStake = () => stakingStore.subscribeOnCurrentEraTotalStake();
  const resetActiveEraUpdates = () => stakingStore.resetActiveEraUpdates();
  const resetCurrentEraUpdates = () => stakingStore.resetCurrentEraUpdates();
  const resetCurrentEraTotalStakeUpdates = () => stakingStore.resetCurrentEraTotalStakeUpdates();
  const resetControllerUpdates = () => stakingStore.resetControllerUpdates();
  const resetPayeeUpdates = () => stakingStore.resetPayeeUpdates();
  const resetNominationsUpdates = () => stakingStore.resetNominationsUpdates();
  const resetAccountLedgerUpdates = () => stakingStore.resetAccountLedgerUpdates();
  const setStakingInfo = (info: MyStakingInfo) => stakingStore.setStakingInfo(info);
  const setTotalNominators = (value: number) => stakingStore.setTotalNominators(value);

  return {
    stakingInfo,
    bondSubmitted,
    newStakeValidatorsMode,
    minNominatorBondAvailable,
    minNominatorBond,
    unbondPeriod,
    stakeAmount,
    validators,
    selectedValidators,
    activeEra,
    activeEraStart,
    currentEra,
    currentEraTotalStake,
    maxNominations,
    accountLedger,
    pendingRewards,
    validatorsFilter,
    showValidatorsFilterDialog,
    payee,
    controller,
    totalNominators,
    networkFee,
    networkFeeFormatted,
    isInsufficientXorForFee,
    pricesAvailable,
    stakingAsset,
    stakingAssetPrice,
    rewardAsset: rewardAssetData,
    totalStakedAvailable,
    totalStaked,
    totalStakedFormatted,
    lockedFunds,
    lockedFundsFiat,
    withdrawalsAvailable,
    withdrawalSchedule,
    unlockingFunds,
    unlockingFundsFiat,
    nextWithdrawalEra,
    unbondPeriodHours,
    unbondPeriodFormatted,
    withdrawableFunds,
    withdrawableFundsFiat,
    withdrawableFundsFormatted,
    rewardedFunds,
    rewardedFundsFiat,
    rewardedFundsFormatted,
    positionAvailable,
    stakingInitialized,
    stakingAssetBalance,
    funds,
    availableFunds,
    minNominatorBondFormatted,
    maxApy,
    formatCodecNumber,
    stash,
    xor,
    getAsset,
    setStakeAmount: (value: string) => stakingStore.setStakeAmount(value),
    setValidatorsFilter,
    setShowValidatorsFilterDialog,
    setValidatorsType: (value: ValidatorsListMode.RECOMMENDED | ValidatorsListMode.SELECT) =>
      stakingStore.setValidatorsType(value),
    selectValidators: (value: ValidatorInfoFull[]) => stakingStore.selectValidators(value),
    setStakingInfo,
    setTotalNominators,
    nominate,
    bondAndNominate,
    getBondAndNominateNetworkFee,
    getNominateNetworkFee,
    bondExtra,
    unbond,
    withdraw,
    payout,
    getPayoutNetworkFee,
    getPendingRewards,
    getStakingInfo,
    getValidatorsInfo,
    getMinNominatorBond,
    getUnbondPeriod,
    getMaxNominations,
    getHistoryDepth,
    subscribeOnActiveEra,
    subscribeOnCurrentEra,
    subscribeOnController,
    subscribeOnPayee,
    subscribeOnNominations,
    subscribeOnAccountLedger,
    subscribeOnCurrentEraTotalStake,
    resetAccountData: () => stakingStore.resetAccountData(),
    resetActiveEraUpdates,
    resetCurrentEraUpdates,
    resetCurrentEraTotalStakeUpdates,
    resetControllerUpdates,
    resetPayeeUpdates,
    resetNominationsUpdates,
    resetAccountLedgerUpdates,
  };
}

export type SoraStakingComposable = ReturnType<typeof useSoraStaking>;
