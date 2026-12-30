import { defineStore } from 'pinia';

import { ZeroStringValue } from '@/consts';
import { getValidatorsInfoFromIndexer } from '@/indexer/queries/staking/validators';
import { api } from '@/lib/soraneo-wallet/src/api';
import { emptyValidatorsFilter, ValidatorsListMode } from '@/modules/staking/sora/consts';
import type { ValidatorsFilter } from '@/modules/staking/sora/types';
import type { StakingState } from '@/stores/staking/types';
import { useWalletStore } from '@/stores/wallet';

import type { Nullable } from '@/types/common';
import type { NumberLike } from '@/lib/substrate/math';
import type { CodecString } from '@/lib/substrate/sdk';
import type {
  AccountStakingLedger,
  ActiveEra,
  MyStakingInfo,
  NominatorReward,
  Payouts,
  StashNominatorsInfo,
  ValidatorInfo,
  ValidatorInfoFull,
} from '@/lib/substrate/sdk/staking/types';
import type { Subscription } from 'rxjs';

const buildInitialState = (): StakingState => ({
  stakeAmount: ZeroStringValue,
  newStakeValidatorsMode: null,
  validatorsFilter: { ...emptyValidatorsFilter },
  showValidatorsFilterDialog: false,
  wannabeValidators: [],
  validatorsInfo: [],
  selectedValidators: [],
  pendingRewards: null,
  minNominatorBond: null,
  unbondPeriod: null,
  maxNominations: null,
  historyDepth: null,
  totalNominators: null,
  activeEra: null,
  activeEraUpdates: null,
  activeEraStart: null,
  currentEra: null,
  currentEraUpdates: null,
  currentEraTotalStake: null,
  currentEraTotalStakeUpdates: null,
  stakingInfo: null,
  bondSubmitted: false,
  controller: null,
  controllerUpdates: null,
  payee: null,
  payeeUpdates: null,
  nominations: null,
  nominationsUpdates: null,
  accountLedger: null,
  accountLedgerUpdates: null,
});

const unsubscribe = (subscription: Nullable<Pick<Subscription, 'unsubscribe'>>): null => {
  subscription?.unsubscribe();
  return null;
};

type StakingRequestKey =
  | 'stakingInfo'
  | 'minNominatorBond'
  | 'unbondPeriod'
  | 'validatorsInfo'
  | 'pendingRewards'
  | 'activeEra'
  | 'currentEra'
  | 'currentEraTotalStake'
  | 'controller'
  | 'payee'
  | 'nominations'
  | 'accountLedger';
const requestVersions = new WeakMap<object, Partial<Record<StakingRequestKey, number>>>();

/** Invalidates pending reads and callbacks before a stream is replaced or reset. */
function invalidateRequest(store: object, key: StakingRequestKey): number {
  const versions = requestVersions.get(store) ?? {};
  const version = (versions[key] ?? 0) + 1;
  versions[key] = version;
  requestVersions.set(store, versions);
  return version;
}

/** Captures ownership across readiness waits, RPC responses, and live emissions. */
function ownRequest(store: { stash: string }, key: StakingRequestKey, accountBound = true): () => boolean {
  const version = invalidateRequest(store, key);
  const stash = store.stash;
  const chain = getConnectedChainApi();
  return () =>
    requestVersions.get(store)?.[key] === version &&
    chain === getConnectedChainApi() &&
    (!accountBound || (Boolean(stash) && stash === store.stash));
}

const StakingApiNotReadyError = 'Staking API is not ready';
const INITIAL_SUBSCRIPTION_TIMEOUT_MS = 8_000;

const getConnectedChainApi = (): { isReady?: unknown } | null => {
  const connectionApi = (api as { connection?: { api?: { isReady?: unknown } | null } }).connection?.api;

  if (connectionApi?.isReady) return connectionApi;

  const directApi = (api as { api?: { isReady?: unknown } | null }).api;

  if (directApi?.isReady) return directApi;

  return null;
};

const waitForStakingApiReady = async (): Promise<boolean> => {
  const chainApi = getConnectedChainApi();

  if (!chainApi?.isReady) return false;

  if (typeof (chainApi.isReady as PromiseLike<unknown>).then === 'function') {
    await chainApi.isReady;
  }

  return true;
};

const subscribeWithInitialValue = async <T>(
  observable: Nullable<{
    subscribe: (handler: (value: T) => void, error?: (reason: unknown) => void, complete?: () => void) => Subscription;
  }>,
  onValue: (value: T) => void
): Promise<{ subscription: Subscription; firstValue: T } | null> => {
  if (!observable) return null;

  let subscription!: Subscription;
  let timeout: Nullable<ReturnType<typeof setTimeout>> = null;
  let settled = false;

  return await new Promise((resolve) => {
    const finish = (hasValue: boolean, firstValue?: T) => {
      if (settled) return;

      settled = true;
      if (timeout) clearTimeout(timeout);

      if (!hasValue) {
        subscription?.unsubscribe();
        resolve(null);
      } else {
        resolve({ subscription, firstValue: firstValue as T });
      }
    };

    subscription = observable.subscribe(
      (value: T) => {
        onValue(value);
        queueMicrotask(() => finish(true, value));
      },
      () => queueMicrotask(() => finish(false)),
      () => queueMicrotask(() => finish(false))
    );
    timeout = setTimeout(() => finish(false), INITIAL_SUBSCRIPTION_TIMEOUT_MS);
  });
};

/**
 * Native Pinia store for SORA staking state and subscriptions.
 * Replaces the transitional Vuex-backed facade while preserving the public store API.
 */
export const useStakingStore = defineStore('staking-legacy', {
  state: (): StakingState => buildInitialState(),
  getters: {
    stash(): string {
      const walletStore = useWalletStore();
      return walletStore.account?.address ?? walletStore.address ?? '';
    },
  },
  actions: {
    /** Clears account-owned staking values and revokes outstanding reads before an account switch. */
    resetAccountData(): void {
      invalidateRequest(this, 'stakingInfo');
      invalidateRequest(this, 'pendingRewards');
      this.resetControllerUpdates();
      this.resetPayeeUpdates();
      this.resetNominationsUpdates();
      this.resetAccountLedgerUpdates();
      this.stakingInfo = null;
      this.bondSubmitted = false;
      this.pendingRewards = null;
      this.controller = null;
      this.payee = null;
      this.nominations = null;
      this.accountLedger = null;
      this.stakeAmount = ZeroStringValue;
      this.selectedValidators = [];
    },
    setStakeAmount(value: string): void {
      this.stakeAmount = value;
    },
    setValidatorsFilter(value: ValidatorsFilter): void {
      this.validatorsFilter = { ...value };
    },
    setShowValidatorsFilterDialog(value: boolean): void {
      this.showValidatorsFilterDialog = value;
    },
    setValidatorsType(value: ValidatorsListMode.RECOMMENDED | ValidatorsListMode.SELECT): void {
      this.newStakeValidatorsMode = value;
    },
    setWannabeValidators(validators: ValidatorInfo[]): void {
      this.wannabeValidators = Object.freeze([...validators]);
    },
    setValidatorsInfo(validators: ValidatorInfoFull[]): void {
      this.$state.validatorsInfo = Object.freeze([...validators]) as readonly ValidatorInfoFull[];
    },
    selectValidators(validators: ValidatorInfoFull[]): void {
      this.$state.selectedValidators = Object.freeze([...validators]) as readonly ValidatorInfoFull[];
    },
    setPendingRewards(rewards: NominatorReward): void {
      this.pendingRewards = rewards;
    },
    setMinNominatorBond(value: CodecString): void {
      this.minNominatorBond = value;
    },
    setUnbondPeriod(value: number): void {
      this.unbondPeriod = value;
    },
    setTotalNominators(value: number): void {
      this.totalNominators = value;
    },
    setActiveEra(era: ActiveEra): void {
      this.activeEra = era.index;
      this.activeEraStart = era.start;
    },
    resetActiveEraUpdates(): void {
      invalidateRequest(this, 'activeEra');
      this.activeEraUpdates = unsubscribe(this.activeEraUpdates);
      this.activeEra = null;
      this.activeEraStart = null;
    },
    setCurrentEra(value: number): void {
      this.currentEra = value;
    },
    resetCurrentEraUpdates(): void {
      invalidateRequest(this, 'currentEra');
      this.currentEraUpdates = unsubscribe(this.currentEraUpdates);
      this.currentEra = null;
      this.totalNominators = null;
    },
    setCurrentEraTotalStake(value: string): void {
      this.currentEraTotalStake = value;
    },
    resetCurrentEraTotalStakeUpdates(): void {
      invalidateRequest(this, 'currentEraTotalStake');
      this.currentEraTotalStakeUpdates = unsubscribe(this.currentEraTotalStakeUpdates);
      this.currentEraTotalStake = null;
    },
    setMaxNominations(value: Nullable<number>): void {
      this.maxNominations = value;
    },
    setHistoryDepth(value: number): void {
      this.historyDepth = value;
    },
    setStakingInfo(info: MyStakingInfo): void {
      this.stakingInfo = info;
    },
    setController(value: Nullable<string>): void {
      this.controller = value;
    },
    resetControllerUpdates(): void {
      invalidateRequest(this, 'controller');
      this.controllerUpdates = unsubscribe(this.controllerUpdates);
    },
    setPayee(value: Nullable<string>): void {
      this.payee = value;
    },
    resetPayeeUpdates(): void {
      invalidateRequest(this, 'payee');
      this.payeeUpdates = unsubscribe(this.payeeUpdates);
    },
    setNominations(value: Nullable<StashNominatorsInfo>): void {
      this.nominations = value;
    },
    resetNominationsUpdates(): void {
      invalidateRequest(this, 'nominations');
      this.nominationsUpdates = unsubscribe(this.nominationsUpdates);
    },
    setAccountLedger(value: Nullable<AccountStakingLedger>): void {
      const removed = this.accountLedger !== null && value === null;
      this.accountLedger = value;
      if (value) this.bondSubmitted = false;
      // Only a live removal invalidates the snapshot. An initial null may precede the first bond.
      if (removed) {
        this.stakingInfo = null;
        void this.getStakingInfo().catch(() => undefined);
      }
    },
    resetAccountLedgerUpdates(): void {
      invalidateRequest(this, 'accountLedger');
      this.accountLedgerUpdates = unsubscribe(this.accountLedgerUpdates);
    },
    async nominate(): Promise<void> {
      if (!(await waitForStakingApiReady())) {
        throw new Error(StakingApiNotReadyError);
      }
      await api.staking.nominate({
        validators: this.selectedValidators.map((validator) => validator.address),
      });

      await this.getStakingInfo();
    },
    async getNominateNetworkFee(): Promise<Nullable<CodecString>> {
      if (!(await waitForStakingApiReady())) return null;

      return await api.staking.getNominateNetworkFee({
        validators: this.selectedValidators.map((validator) => validator.address),
      });
    },
    async bondAndNominate(): Promise<void> {
      const isCurrent = ownRequest(this, 'stakingInfo');
      if (!(await waitForStakingApiReady())) {
        throw new Error(StakingApiNotReadyError);
      }
      if (!isCurrent()) throw new Error('Staking account changed');

      const controller = this.controller || this.stash;

      if (!this.payee) throw new Error('Payee is not set');

      const selectedValidators = this.selectedValidators.map((validator) => validator.address);
      const amount = this.stakeAmount;
      const payee = this.payee;

      await api.staking.bondAndNominate({
        controller,
        value: amount,
        payee,
        validators: selectedValidators,
      });

      if (!isCurrent()) return;
      this.bondSubmitted = !this.accountLedger;
      this.setStakingInfo({
        myValidators: selectedValidators,
        payee,
        controller,
        redeemAmount: ZeroStringValue,
        activeStake: amount,
        totalStake: amount,
        unbond: {
          unlocking: [],
          sum: ZeroStringValue,
        },
      } as MyStakingInfo);
    },
    async getBondAndNominateNetworkFee(): Promise<Nullable<CodecString>> {
      if (!(await waitForStakingApiReady())) return null;

      const controller = this.controller || this.stash;

      return await api.staking.getBondAndNominateNetworkFee({
        controller,
        value: this.stakeAmount,
        payee: this.payee || this.stash,
        validators: this.selectedValidators.map((validator) => validator.address),
      });
    },
    async bondExtra(): Promise<void> {
      if (!(await waitForStakingApiReady())) {
        throw new Error(StakingApiNotReadyError);
      }
      await api.staking.bondExtra({ value: this.stakeAmount });
    },
    async unbond(): Promise<void> {
      if (!(await waitForStakingApiReady())) {
        throw new Error(StakingApiNotReadyError);
      }
      await api.staking.unbond({ value: this.stakeAmount });
    },
    async withdraw(value: NumberLike): Promise<void> {
      if (!(await waitForStakingApiReady())) {
        throw new Error(StakingApiNotReadyError);
      }
      await api.staking.withdrawUnbonded({ value });
    },
    async payout(args: { payouts: Payouts; payee?: string }): Promise<void> {
      if (!(await waitForStakingApiReady())) {
        throw new Error(StakingApiNotReadyError);
      }
      await api.staking.payout(args);
    },
    async getPayoutNetworkFee(args: { payouts: Payouts; payee?: string }): Promise<Nullable<CodecString>> {
      if (!(await waitForStakingApiReady())) return null;

      return await api.staking.getPayoutNetworkFee(args);
    },
    /** Refreshes the selected account without accepting a previous account's response. */
    async getStakingInfo(): Promise<void> {
      const isCurrent = ownRequest(this, 'stakingInfo');
      const stash = this.stash;
      if (!(await waitForStakingApiReady()) || !isCurrent()) return;

      // The SDK returns an empty position for invalid input. Never offer a new bond for it.
      if (!api.validateAddress(stash)) return;
      const value = await api.staking.getMyStakingInfo(stash);
      if (isCurrent()) this.setStakingInfo(value);
    },
    async getValidatorsInfo(): Promise<void> {
      const isCurrent = ownRequest(this, 'validatorsInfo', false);
      this.setValidatorsInfo([]);
      const indexedValidators = await getValidatorsInfoFromIndexer();
      if (!isCurrent()) return;
      if (indexedValidators?.length) {
        this.setValidatorsInfo(indexedValidators);
        return;
      }

      if (!(await waitForStakingApiReady()) || !isCurrent()) return;
      const validators = await api.staking.getValidatorsInfo();
      if (isCurrent()) this.setValidatorsInfo(validators);
    },
    /** Refreshes the selected account without accepting a previous account's response. */
    async getPendingRewards(): Promise<void> {
      const isCurrent = ownRequest(this, 'pendingRewards');
      const stash = this.stash;
      if (!(await waitForStakingApiReady()) || !isCurrent()) return;

      const value = await api.staking.getNominatorsReward(stash);
      if (isCurrent()) this.setPendingRewards(value);
    },
    async getMinNominatorBond(): Promise<void> {
      const isCurrent = ownRequest(this, 'minNominatorBond', false);
      this.minNominatorBond = null;
      if (!(await waitForStakingApiReady()) || !isCurrent()) return;
      const minimum = await api.staking.getMinNominatorBond();
      if (isCurrent()) this.setMinNominatorBond(minimum);
    },
    async getUnbondPeriod(): Promise<void> {
      const isCurrent = ownRequest(this, 'unbondPeriod', false);
      this.unbondPeriod = null;
      if (!(await waitForStakingApiReady()) || !isCurrent()) return;
      this.setUnbondPeriod(api.staking.getUnbondPeriod());
    },
    async getMaxNominations(): Promise<void> {
      if (!(await waitForStakingApiReady())) return;

      this.setMaxNominations(api.staking.getMaxNominations());
    },
    async getHistoryDepth(): Promise<void> {
      if (!(await waitForStakingApiReady())) return;

      this.setHistoryDepth(api.staking.getHistoryDepth());
    },
    async subscribeOnActiveEra(): Promise<void> {
      this.resetActiveEraUpdates();
      const isCurrent = ownRequest(this, 'activeEra', false);

      if (!(await waitForStakingApiReady()) || !isCurrent()) return;

      const payload = await subscribeWithInitialValue(api.staking.getActiveEraObservable(), (value) => {
        if (isCurrent() && value) this.setActiveEra(value);
      });
      if (!payload) return;
      if (!isCurrent()) {
        payload.subscription.unsubscribe();
        return;
      }
      this.activeEraUpdates = payload.subscription;
    },
    async subscribeOnCurrentEra(): Promise<void> {
      this.resetCurrentEraUpdates();
      const isCurrent = ownRequest(this, 'currentEra', false);

      if (!(await waitForStakingApiReady()) || !isCurrent()) return;

      const payload = await subscribeWithInitialValue(api.staking.getCurrentEraObservable(), (value) => {
        if (isCurrent()) this.setCurrentEra(value);
      });
      if (!payload) return;
      if (!isCurrent()) {
        payload.subscription.unsubscribe();
        return;
      }
      this.currentEraUpdates = payload.subscription;
    },
    async subscribeOnCurrentEraTotalStake(): Promise<void> {
      this.resetCurrentEraTotalStakeUpdates();
      const isCurrent = ownRequest(this, 'currentEraTotalStake', false);

      if (!(await waitForStakingApiReady()) || !isCurrent()) return;

      if (this.currentEra === undefined || this.currentEra === null) {
        throw new Error('Current era is not set');
      }

      const payload = await subscribeWithInitialValue(
        api.staking.getEraTotalStakeObservable(this.currentEra),
        (value) => {
          if (isCurrent()) this.setCurrentEraTotalStake(value);
        }
      );
      if (!payload) return;
      if (!isCurrent()) {
        payload.subscription.unsubscribe();
        return;
      }
      this.currentEraTotalStakeUpdates = payload.subscription;
    },
    async subscribeOnController(): Promise<void> {
      this.resetControllerUpdates();
      const isCurrent = ownRequest(this, 'controller');
      const stash = this.stash;

      if (!(await waitForStakingApiReady()) || !isCurrent()) return;

      const payload = await subscribeWithInitialValue(api.staking.getControllerObservable(stash), (value) => {
        if (isCurrent()) this.setController(value);
      });
      if (!payload) return;
      if (!isCurrent()) {
        payload.subscription.unsubscribe();
        return;
      }
      this.controllerUpdates = payload.subscription;
    },
    async subscribeOnPayee(): Promise<void> {
      this.resetPayeeUpdates();
      const isCurrent = ownRequest(this, 'payee');
      const stash = this.stash;

      if (!(await waitForStakingApiReady()) || !isCurrent()) return;

      const payload = await subscribeWithInitialValue(api.staking.getPayeeObservable(stash), (value) => {
        if (isCurrent()) this.setPayee(value);
      });
      if (!payload) return;
      if (!isCurrent()) {
        payload.subscription.unsubscribe();
        return;
      }
      this.payeeUpdates = payload.subscription;
    },
    async subscribeOnNominations(): Promise<void> {
      this.resetNominationsUpdates();
      const isCurrent = ownRequest(this, 'nominations');
      const stash = this.stash;

      if (!(await waitForStakingApiReady()) || !isCurrent()) return;

      const payload = await subscribeWithInitialValue(api.staking.getNominationsObservable(stash), (value) => {
        if (isCurrent()) this.setNominations(value);
      });
      if (!payload) return;
      if (!isCurrent()) {
        payload.subscription.unsubscribe();
        return;
      }
      this.nominationsUpdates = payload.subscription;
    },
    async subscribeOnAccountLedger(): Promise<void> {
      this.resetAccountLedgerUpdates();
      const isCurrent = ownRequest(this, 'accountLedger');
      const stash = this.stash;

      if (!(await waitForStakingApiReady()) || !isCurrent()) return;

      const payload = await subscribeWithInitialValue(api.staking.getAccountLedgerObservable(stash), (value) => {
        if (!isCurrent()) return;
        // This query is controller-keyed. A different stash's funds never belong in this position.
        if (value && value.stash !== stash && api.formatAddress(value.stash) !== api.formatAddress(stash)) {
          this.setAccountLedger(null);
          return;
        }
        this.setAccountLedger(value);
      });
      if (!payload) return;
      if (!isCurrent()) {
        payload.subscription.unsubscribe();
        return;
      }
      this.accountLedgerUpdates = payload.subscription;
    },
  },
});

export type StakingStore = ReturnType<typeof useStakingStore>;
