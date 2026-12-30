import { FPNumber } from '@/lib/substrate/math';
import { defineStore } from 'pinia';

import { api } from '@/lib/soraneo-wallet/src/api';
import type { DemeterFarmingState, DemeterLiquidityParams } from '@/stores/demeterFarming/types';
import { useWalletStore } from '@/stores/wallet';
import { waitForAccountPair } from '@/utils';
import { subscribeAndWaitForFirst } from '@/utils/subscriptions';

import type { DemeterAccountPool, DemeterPool } from '@/lib/substrate/sdk/demeterFarming/types';
import type { Observable, Unsubscribable } from 'rxjs';
import type { UnwrapRef } from 'vue';

const INITIAL_EMISSION_TIMEOUT_MS = 8_000;
const EMPTY_ROWS: readonly never[] = Object.freeze([]);

const subscriptions = {
  pools: { action: 'subscribeOnPools', owners: new WeakMap<object, symbol>() },
  tokens: { action: 'subscribeOnTokens', owners: new WeakMap<object, symbol>() },
  accountPools: { action: 'subscribeOnAccountPools', owners: new WeakMap<object, symbol>() },
};

const initialState = (): DemeterFarmingState => ({
  pools: [],
  poolsUpdates: null,
  tokens: [],
  tokensUpdates: null,
  accountPools: [],
  accountPoolsUpdates: null,
});

const resetSubscription = (subscription: Nullable<Unsubscribable>): null => {
  subscription?.unsubscribe();
  return null;
};

/**
 * Replace one list without affecting the others. A first emission can arrive
 * after a replacement or reset, before the subscription handle is available.
 */
async function subscribeList<T>(
  store: UnwrapRef<DemeterFarmingState>,
  kind: keyof typeof subscriptions,
  load: (isCurrent: () => boolean) => Promise<Observable<T[]> | null> | null,
  publish: (rows: readonly T[]) => void
): Promise<void> {
  const { owners, action } = subscriptions[kind];
  const owner = Symbol(kind);
  owners.set(store, owner);
  const isCurrent = () => owners.get(store) === owner;
  const handle = `${kind}Updates` as const;
  store[handle] = resetSubscription(store[handle]);

  try {
    const pending = load(isCurrent);
    const source = pending && (await pending);
    if (!isCurrent()) return;
    if (!source) {
      publish(EMPTY_ROWS);
      return;
    }

    const subscription = await subscribeAndWaitForFirst(
      source,
      (rows) => {
        if (isCurrent()) publish(Object.freeze([...rows]));
      },
      INITIAL_EMISSION_TIMEOUT_MS
    );

    if (isCurrent()) store[handle] = subscription;
    else subscription.unsubscribe();
  } catch (error) {
    if (!isCurrent()) return;
    console.warn(`[demeterFarming] ${action} skipped`, error);
    publish(EMPTY_ROWS);
  }
}

/** Look up all three pool assets from the active wallet at transaction time. */
function resolvePoolAssets(pool: DemeterPool | DemeterAccountPool) {
  const table = useWalletStore().assetsDataTable;
  return {
    baseAsset: table[pool.baseAsset],
    poolAsset: table[pool.poolAsset],
    rewardAsset: table[pool.rewardAsset],
  };
}

export const useDemeterFarmingStore = defineStore('demeter-farming', {
  state: initialState,
  getters: {
    getLockedAmount(state): (baseAsset: string, poolAsset: string, isFarm: boolean) => FPNumber {
      return (baseAsset: string, poolAsset: string, isFarm = true) => {
        return state.accountPools.reduce((value, accountPool) => {
          if (
            accountPool.baseAsset === baseAsset &&
            accountPool.poolAsset === poolAsset &&
            accountPool.isFarm === isFarm
          ) {
            return FPNumber.max(value, accountPool.pooledTokens as FPNumber);
          }

          return value;
        }, FPNumber.ZERO);
      };
    },
  },
  actions: {
    subscribeOnPools(): Promise<void> {
      return subscribeList(
        this,
        'pools',
        () => api.demeterFarming.getPoolsObservable(),
        (rows) => {
          this.pools = rows;
        }
      );
    },
    subscribeOnTokens(): Promise<void> {
      return subscribeList(
        this,
        'tokens',
        () => api.demeterFarming.getTokenInfosObservable(),
        (rows) => {
          this.tokens = rows;
        }
      );
    },
    subscribeOnAccountPools(): Promise<void> {
      const walletStore = useWalletStore();
      return subscribeList<DemeterAccountPool>(
        this,
        'accountPools',
        (isCurrent) => {
          if (!walletStore.isLoggedIn) return null;
          return waitForAccountPair().then(() => (isCurrent() ? api.demeterFarming.getAccountPoolsObservable() : null));
        },
        (rows) => {
          this.accountPools = rows;
        }
      );
    },
    async unsubscribeUpdates(): Promise<void> {
      for (const { owners } of Object.values(subscriptions)) owners.delete(this);
      this.poolsUpdates = resetSubscription(this.poolsUpdates);
      this.tokensUpdates = resetSubscription(this.tokensUpdates);
      this.accountPoolsUpdates = resetSubscription(this.accountPoolsUpdates);
      this.pools = EMPTY_ROWS;
      this.tokens = EMPTY_ROWS;
      this.accountPools = EMPTY_ROWS;
    },
    async deposit({ pool, value }: DemeterLiquidityParams): Promise<void> {
      const { baseAsset, poolAsset, rewardAsset } = resolvePoolAssets(pool);
      if (pool.isFarm) {
        await api.demeterFarming.depositLiquidity(value.toString(), poolAsset, rewardAsset, baseAsset);
      } else {
        await api.demeterFarming.stake(poolAsset, rewardAsset, value.toString());
      }
    },
    async withdraw({ pool, value }: DemeterLiquidityParams): Promise<void> {
      const { baseAsset, poolAsset, rewardAsset } = resolvePoolAssets(pool);
      if (pool.isFarm) {
        await api.demeterFarming.withdrawLiquidity(value.toString(), poolAsset, rewardAsset, baseAsset);
      } else {
        await api.demeterFarming.unstake(poolAsset, rewardAsset, value.toString());
      }
    },
    async claimRewards(pool: DemeterAccountPool): Promise<void> {
      const { baseAsset, poolAsset, rewardAsset } = resolvePoolAssets(pool);
      await api.demeterFarming.getRewards(pool.isFarm, poolAsset, rewardAsset, baseAsset, pool.rewards.toString());
    },
  },
});

export type DemeterFarmingStore = ReturnType<typeof useDemeterFarmingStore>;
