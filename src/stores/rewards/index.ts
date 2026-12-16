import { defineStore } from 'pinia';

import { KnownAssets, KnownSymbols } from '@/lib/substrate/sdk/assets/consts';
import { ethers } from 'ethers';

import type { RewardsAmountHeaderItem, SelectedRewards } from '@/types/rewards';
import { api } from '@/lib/soraneo-wallet/src/api';
import { AppError, groupRewardsByAssetsList } from '@/lib/soraneo-wallet/src/util';
import { asZeroValue, waitForAccountPair } from '@/utils';
import { useWalletStore } from '@/stores/wallet';
import { useWeb3Store } from '@/stores/web3';
import { initialState } from '@/stores/rewards/state';
import type { ClaimRewardsParams, RewardsState } from '@/stores/rewards/types';
import ethersUtil from '@/utils/ethers-util';
import { subscribeAndWaitForFirst } from '@/utils/subscriptions';

import type { CodecString } from '@/lib/substrate/sdk';
import type { RewardInfo, RewardsInfo } from '@/lib/substrate/sdk/rewards/types';
import type { Subscription } from 'rxjs';

type RewardsStoreLike = RewardsState & {
  crowdloanRewardsAvailable: string[];
  internalRewardsAvailable: boolean;
  vestedRewardsAvailable: boolean;
  setSelectedRewards: (value: SelectedRewards) => Promise<void>;
};

const rewardsSubscriptionGeneration = new WeakMap<object, number>();
const feeRequests = new WeakMap<object, symbol>();
const externalRequests = new WeakMap<object, symbol>();
const claimRequests = new WeakMap<object, symbol>();

const invalidateRewardsSubscription = (store: object): number => {
  const generation = (rewardsSubscriptionGeneration.get(store) ?? 0) + 1;
  rewardsSubscriptionGeneration.set(store, generation);
  return generation;
};

const isCurrentRewardsSubscription = (store: object, generation: number): boolean => {
  return rewardsSubscriptionGeneration.get(store) === generation;
};

const createRewardsStoreShape = () => ({
  ...initialState(),
});

const getInitialSelection = (store: RewardsStoreLike): Record<string, RewardInfo[]> => {
  return store.crowdloanRewardsAvailable.reduce<Record<string, RewardInfo[]>>((buffer, tag) => {
    buffer[tag] = store.crowdloanRewards[tag];
    return buffer;
  }, {});
};

/** Keep the user's tags, but always take their amounts from the latest emission. */
const pruneSelectedCrowdloanRewards = (store: RewardsStoreLike): Record<string, RewardInfo[]> => {
  return Object.keys(store.selectedCrowdloan).reduce<Record<string, RewardInfo[]>>((buffer, tag) => {
    if (store.crowdloanRewardsAvailable.includes(tag)) {
      buffer[tag] = store.crowdloanRewards[tag];
    }

    return buffer;
  }, {});
};

const resolveLiquidityProvisionRewardsSubscription = (
  store: RewardsStoreLike,
  isCurrent: () => boolean
): Promise<Subscription> => {
  return subscribeAndWaitForFirst(api.rewards.getLiquidityProvisionRewardsSubscription(), (internalRewards) => {
    if (!isCurrent()) return;

    store.internalRewards = internalRewards;

    if (store.selectedInternal && store.internalRewardsAvailable) {
      store.selectedInternal = internalRewards;
    } else if (!store.liquidityProvisionRewardsSubscription && store.internalRewardsAvailable) {
      void store.setSelectedRewards({ selectedInternal: internalRewards });
    } else if (store.selectedInternal) {
      void store.setSelectedRewards({ selectedInternal: null });
    }
  });
};

const resolveVestedRewardsSubscription = (store: RewardsStoreLike, isCurrent: () => boolean): Promise<Subscription> => {
  return subscribeAndWaitForFirst(api.rewards.getVestedRewardsSubscription(), (vestedRewards) => {
    if (!isCurrent()) return;

    store.vestedRewards = vestedRewards;

    if (store.selectedVested && store.vestedRewardsAvailable) {
      store.selectedVested = vestedRewards;
    } else if (!store.vestedRewardsSubscription && store.vestedRewardsAvailable) {
      void store.setSelectedRewards({ selectedVested: vestedRewards });
    } else if (store.selectedVested) {
      void store.setSelectedRewards({ selectedVested: null });
    }
  });
};

const resolveCrowdloanRewardsSubscription = async (
  store: RewardsStoreLike,
  isCurrent: () => boolean
): Promise<Subscription> => {
  const observable = await api.rewards.getCrowdloanRewardsSubscription();

  return subscribeAndWaitForFirst(observable, (crowdloanRewards) => {
    if (!isCurrent()) return;

    store.crowdloanRewards = crowdloanRewards;

    if (!store.crowdloanRewardsSubscription && store.crowdloanRewardsAvailable.length) {
      void store.setSelectedRewards({ selectedCrowdloan: getInitialSelection(store) });
    } else if (Object.keys(store.selectedCrowdloan).length) {
      const selectedCrowdloan = pruneSelectedCrowdloanRewards(store);
      // The transaction and its fee only change when a selected tag disappears.
      if (Object.keys(selectedCrowdloan).length === Object.keys(store.selectedCrowdloan).length) {
        store.selectedCrowdloan = selectedCrowdloan;
      } else {
        void store.setSelectedRewards({ selectedCrowdloan });
      }
    }
  });
};

export const useRewardsStore = defineStore('rewards', {
  state: (): RewardsState => createRewardsStoreShape(),
  getters: {
    claimableRewards(state): Array<RewardInfo | RewardsInfo> {
      const selectedCrowdloan = state.selectedCrowdloan ? Object.values(state.selectedCrowdloan).flat(1) : [];
      const buffer: Array<RewardInfo | RewardsInfo> = [...state.selectedExternal, ...selectedCrowdloan];

      if (state.selectedInternal) {
        buffer.push(state.selectedInternal);
      }

      if (state.selectedVested) {
        buffer.push(state.selectedVested);
      }

      return buffer;
    },
    rewardsAvailable(): boolean {
      return this.claimableRewards.length !== 0;
    },
    internalRewardsAvailable(state): boolean {
      return !asZeroValue(state.internalRewards?.amount);
    },
    vestedRewardsAvailable(state): boolean {
      return !asZeroValue(state.vestedRewards?.limit);
    },
    externalRewardsAvailable(state): boolean {
      return Array.isArray(state.externalRewards) && state.externalRewards.length !== 0;
    },
    crowdloanRewardsAvailable(state): string[] {
      return Object.entries(state.crowdloanRewards ?? {}).reduce<string[]>((buffer, [tag, rewards]) => {
        if (rewards.some((reward) => !asZeroValue(reward.amount))) {
          buffer.push(tag);
        }

        return buffer;
      }, []);
    },
    externalRewardsSelected(state): boolean {
      return Array.isArray(state.selectedExternal) && state.selectedExternal.length !== 0;
    },
    rewardsByAssetsList(): RewardsAmountHeaderItem[] {
      if (!this.rewardsAvailable) {
        return [
          {
            asset: KnownAssets.get(KnownSymbols.PSWAP),
            symbol: KnownSymbols.PSWAP,
            amount: '',
          } as RewardsAmountHeaderItem,
        ];
      }

      return groupRewardsByAssetsList([...this.claimableRewards]);
    },
  },
  actions: {
    /** Discard account data and invalidate pending lookups, estimates and signatures. */
    reset(): void {
      invalidateRewardsSubscription(this);
      feeRequests.delete(this);
      externalRequests.delete(this);
      claimRequests.delete(this);
      this.liquidityProvisionRewardsSubscription?.unsubscribe();
      this.vestedRewardsSubscription?.unsubscribe();
      this.crowdloanRewardsSubscription?.unsubscribe();
      this.$reset();
    },
    async subscribeOnRewards(): Promise<void> {
      const walletStore = useWalletStore();

      this.unsubscribeFromRewards();
      const generation = rewardsSubscriptionGeneration.get(this) ?? 0;
      const isCurrent = (): boolean => isCurrentRewardsSubscription(this, generation);

      if (!walletStore.isLoggedIn) return;

      await waitForAccountPair(async () => {
        if (!isCurrent()) return;

        const results = await Promise.allSettled([
          resolveLiquidityProvisionRewardsSubscription(this, isCurrent),
          resolveVestedRewardsSubscription(this, isCurrent),
          resolveCrowdloanRewardsSubscription(this, isCurrent),
        ]);
        const subscriptions = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));

        if (!isCurrent()) {
          subscriptions.forEach((subscription) => subscription.unsubscribe());
          return;
        }

        const failed = results.find((result) => result.status === 'rejected');

        if (failed?.status === 'rejected') {
          subscriptions.forEach((subscription) => subscription.unsubscribe());
          this.unsubscribeFromRewards();
          console.error('[rewards] Failed to initialize rewards subscriptions', failed.reason);
          return;
        }

        const [liquidityResult, vestedResult, crowdloanResult] = results;

        if (
          liquidityResult.status !== 'fulfilled' ||
          vestedResult.status !== 'fulfilled' ||
          crowdloanResult.status !== 'fulfilled'
        ) {
          return;
        }

        this.liquidityProvisionRewardsSubscription = liquidityResult.value;
        this.vestedRewardsSubscription = vestedResult.value;
        this.crowdloanRewardsSubscription = crowdloanResult.value;
      });
    },
    unsubscribeFromRewards(): void {
      this.reset();
    },
    /** A quote belongs only to the selection that requested it. */
    async getNetworkFee(): Promise<void> {
      const request = Symbol();
      feeRequests.set(this, request);
      this.fee = '';
      this.feeFetching = this.rewardsAvailable;
      if (!this.feeFetching) return;

      try {
        const fee = await api.rewards.getNetworkFee(this.claimableRewards);
        if (feeRequests.get(this) === request) this.fee = fee;
      } catch (error) {
        if (feeRequests.get(this) === request) console.error(error);
      } finally {
        if (feeRequests.get(this) === request) this.feeFetching = false;
      }
    },
    async setSelectedRewards(value: SelectedRewards): Promise<void> {
      // Assign rather than `$patch(value)`: a patch deep-merges objects, so a smaller crowdloan selection could never
      // drop a tag the user just unticked.
      this.$patch((state) => {
        Object.assign(state, value);
      });
      await this.getNetworkFee();
    },
    /** Withdraw the previous account's rewards before looking up its replacement. */
    async getExternalRewards(address: string): Promise<void> {
      const request = Symbol();
      externalRequests.set(this, request);
      this.rewardsFetching = Boolean(address);
      this.externalRewards = [];
      if (this.externalRewardsSelected) {
        claimRequests.delete(this);
        this.rewardsClaiming = false;
        this.receivedRewards = [];
        this.transactionError = false;
        this.transactionStep = 1;
        this.signature = '';
        void this.setSelectedRewards({ selectedExternal: [] });
      }
      if (!address) return;

      try {
        const rewards = await api.rewards.checkForExternalAccount(address);
        if (externalRequests.get(this) !== request) return;
        this.externalRewards = rewards;
        if (rewards.length) await this.setSelectedRewards({ selectedExternal: rewards });
      } catch (error) {
        if (externalRequests.get(this) === request) console.error(error);
      } finally {
        if (externalRequests.get(this) === request) this.rewardsFetching = false;
      }
    },
    /** A wallet prompt can outlive its originating account, selection or page. */
    async claimRewards({ internalAddress = '', externalAddress = '' }: ClaimRewardsParams = {}): Promise<void> {
      const walletStore = useWalletStore();
      const web3Store = useWeb3Store();
      const external = this.externalRewardsSelected;
      const accountsMatch = (): boolean =>
        walletStore.isLoggedIn &&
        walletStore.address === internalAddress &&
        (!external || (!!externalAddress && web3Store.evmAddress === externalAddress));

      // The transaction helper treats a resolved callback as a submitted transaction.
      if (
        !internalAddress ||
        !accountsMatch() ||
        web3Store.evmAddress !== externalAddress ||
        this.rewardsClaiming ||
        this.rewardsFetching ||
        !this.rewardsAvailable ||
        !this.fee
      ) {
        throw new AppError({ key: 'ux.swap.status.reviewChanged' });
      }

      const request = Symbol();
      claimRequests.set(this, request);
      const isCurrent = (): boolean => claimRequests.get(this) === request && accountsMatch();
      const quote = feeRequests.get(this);
      const reviewMatches = (): boolean => isCurrent() && feeRequests.get(this) === quote;

      try {
        this.rewardsClaiming = true;
        this.transactionError = false;

        if (external && this.transactionStep === 1) {
          const internalAddressHex = ethersUtil.accountAddressToHex(internalAddress);
          const keccakHex = ethers.keccak256(internalAddressHex);
          const message = ethers.getBytes(keccakHex);
          const signer = await ethersUtil.getSigner();
          if (!reviewMatches()) throw new AppError({ key: 'ux.swap.status.reviewChanged' });
          const signature = await signer.signMessage(message);
          if (!reviewMatches()) throw new AppError({ key: 'ux.swap.status.reviewChanged' });

          this.signature = signature;
          this.transactionStep = 2;
        }

        if (!external || (this.transactionStep === 2 && this.signature)) {
          const rewardsListToReceive = [...this.rewardsByAssetsList];
          await api.rewards.claim(
            this.claimableRewards as Array<RewardInfo | RewardsInfo>,
            this.signature,
            this.fee,
            externalAddress
          );

          if (isCurrent()) {
            this.transactionStep = 1;
            this.receivedRewards = rewardsListToReceive;
          }
        }
      } catch (error) {
        if (reviewMatches()) this.transactionError = true;
        throw error;
      } finally {
        if (claimRequests.get(this) === request) this.rewardsClaiming = false;
      }
    },
  },
});

export type RewardsStore = ReturnType<typeof useRewardsStore>;
