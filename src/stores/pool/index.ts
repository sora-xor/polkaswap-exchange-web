import { FPNumber as MathFPNumber } from '@/lib/substrate/math';
import { FPNumber as SDKFPNumber } from '@/lib/substrate/sdk';
import { defineStore } from 'pinia';
import { firstValueFrom } from 'rxjs';

import { ZeroStringValue } from '@/consts';
import { api } from '@/lib/soraneo-wallet/src/api';
import { getPoolsApyObject, createPoolsApySubscription } from '@/indexer/queries/pool/apy';
import {
  isSupportedPoolBaseAsset,
  isSupportedPoolBasePair,
  normalizeSupportedPoolBasePair,
} from '@/modules/pool/utils/basePairs';
import { useAssetsStore } from '@/stores/assets';
import { useDemeterFarmingStore } from '@/stores/demeterFarming';
import type { AddLiquidityState, LiquidityParams, PoolState, RemoveLiquidityState } from '@/stores/pool/types';
import { AddLiquidityFocusedField, RemoveLiquidityFocusedField } from '@/stores/pool/types';
import { useSettingsStore } from '@/stores/settings';
import { isBalanceCodec, parseAssetAmount } from '@/lib/soraneo-wallet/src/util/assetAmount';
import {
  checkedDepositQuote,
  depositCounterpart,
  depositUnits,
  MIN_BASE_DEPOSIT,
} from '@/lib/substrate/sdk/poolXyk/deposit';
import { withdrawalOutput } from '@/lib/substrate/sdk/poolXyk/withdrawal';
import { useWalletStore } from '@/stores/wallet';
import type { Nullable } from '@/types/common';
import { TokenBalanceSubscriptions } from '@/utils/subscriptions';
import { waitForAccountPair, waitUntil } from '@/utils';

import type { PoolApyObject } from '@/lib/soraneo-wallet/src/services/indexer/types';
import type { AccountBalance, Asset, RegisteredAccountAsset } from '@/lib/substrate/sdk/assets/types';
import type { AccountLockedPool } from '@/lib/substrate/sdk/ceresLiquidityLocker/types';
import type { AccountLiquidity } from '@/lib/substrate/sdk/poolXyk/types';
import type { CodecString } from '@/lib/substrate/sdk';
import type { Subscription } from 'rxjs';

type PoolStoreState = PoolState & {
  addLiquidity: AddLiquidityState;
  removeLiquidity: RemoveLiquidityState;
};

const EMPTY_ACCOUNT_LIQUIDITY = Object.freeze([]) as readonly AccountLiquidity[];
const EMPTY_ACCOUNT_LOCKED_LIQUIDITY = Object.freeze([]) as readonly AccountLockedPool[];
const EMPTY_POOL_APY_OBJECT = Object.freeze({}) as PoolApyObject;

type AccountSubscriptionKind = 'list' | 'updates' | 'locked' | 'apy' | 'pair' | 'route' | `${AddLiquidityFocusedField}`;
const accountSubscriptionGenerations = new WeakMap<object, Map<AccountSubscriptionKind, number>>();

/** Invalidates pending pool work before replacing an account-specific subscription. */
const invalidateAccountSubscription = (store: object, kind: AccountSubscriptionKind): number => {
  const generations = accountSubscriptionGenerations.get(store) ?? new Map<AccountSubscriptionKind, number>();
  const generation = (generations.get(kind) ?? 0) + 1;
  generations.set(kind, generation);
  accountSubscriptionGenerations.set(store, generations);
  return generation;
};

/** Rejects delayed data from a prior subscription or wallet identity, including A → B → A switches. */
const accountSubscriptionGuard = (store: object, kind: AccountSubscriptionKind): (() => boolean) => {
  const generation = invalidateAccountSubscription(store, kind);
  const wallet = useWalletStore();
  const address = wallet.address;
  const source = wallet.accountSource;
  return () =>
    accountSubscriptionGenerations.get(store)?.get(kind) === generation &&
    wallet.isLoggedIn &&
    wallet.address === address &&
    wallet.accountSource === source;
};

const balanceSubscriptions = new TokenBalanceSubscriptions();

const buildAddLiquidityState = (): AddLiquidityState => ({
  firstTokenAddress: '',
  secondTokenAddress: '',
  firstTokenValue: '',
  secondTokenValue: '',
  firstTokenBalance: null,
  secondTokenBalance: null,
  reserve: null,
  reserveSubscription: null,
  minted: ZeroStringValue,
  totalSupply: null,
  totalSupplySubscription: null,
  focusedField: null,
  isAvailable: null,
  availabilitySubscription: null,
});

const buildRemoveLiquidityState = (): RemoveLiquidityState => ({
  firstTokenAddress: '',
  secondTokenAddress: '',
  removePart: '',
  liquidityAmount: '',
  firstTokenAmount: '',
  secondTokenAmount: '',
  focusedField: null,
});

const buildInitialState = (): PoolStoreState => ({
  accountLiquidity: EMPTY_ACCOUNT_LIQUIDITY,
  accountLiquidityList: null,
  accountLiquidityUpdates: null,
  poolApyObject: EMPTY_POOL_APY_OBJECT,
  poolApySubscription: null,
  accountLockedLiquidity: EMPTY_ACCOUNT_LOCKED_LIQUIDITY,
  accountLockedLiquiditySubscription: null,
  addLiquidity: buildAddLiquidityState(),
  removeLiquidity: buildRemoveLiquidityState(),
});

const resetSubscription = <T extends { unsubscribe?: () => void }>(subscription: Nullable<T>): null => {
  subscription?.unsubscribe?.();
  return null;
};

const resetCallbackSubscription = (subscription: Nullable<VoidFunction>): null => {
  subscription?.();
  return null;
};

const freezeArray = <T>(items: readonly T[] = []): readonly T[] => Object.freeze([...items]);

const withTokenBalance = (
  token: Nullable<RegisteredAccountAsset>,
  balance: Nullable<AccountBalance>
): Nullable<RegisteredAccountAsset> => {
  if (!token) return null;
  return balance ? ({ ...token, balance } as RegisteredAccountAsset) : token;
};

const findLiquidity = (
  accountLiquidity: readonly AccountLiquidity[],
  firstTokenAddress: string,
  secondTokenAddress: string
): Nullable<AccountLiquidity> => {
  if (!(firstTokenAddress && secondTokenAddress)) return null;

  return (
    accountLiquidity.find(
      (liquidity) => liquidity.firstAddress === firstTokenAddress && liquidity.secondAddress === secondTokenAddress
    ) ?? null
  );
};

const getAccountLiquidityKey = (liquidity: Pick<AccountLiquidity, 'firstAddress' | 'secondAddress'>): string =>
  `${liquidity.firstAddress}:${liquidity.secondAddress}`;

/**
 * Account-pool discovery can emit only the freshly-added LP row after a deposit.
 * Treat updates containing new pairs as additive snapshots so existing LP rows
 * stay visible while still allowing pure removal snapshots to replace state.
 */
const mergeAccountLiquiditySnapshot = (
  current: readonly AccountLiquidity[],
  incoming: readonly AccountLiquidity[]
): readonly AccountLiquidity[] => {
  if (!(current.length && incoming.length)) {
    return freezeArray(incoming) as readonly AccountLiquidity[];
  }

  const currentKeys = new Set(current.map(getAccountLiquidityKey));
  const incomingKeys = new Set(incoming.map(getAccountLiquidityKey));
  const hasNewLiquidity = incoming.some((liquidity) => !currentKeys.has(getAccountLiquidityKey(liquidity)));

  if (!hasNewLiquidity) {
    return freezeArray(incoming) as readonly AccountLiquidity[];
  }

  const retainedCurrent = current.filter((liquidity) => !incomingKeys.has(getAccountLiquidityKey(liquidity)));

  return freezeArray([...retainedCurrent, ...incoming]) as readonly AccountLiquidity[];
};

const normalizePoolApy = (value: Nullable<PoolApyObject>): PoolApyObject =>
  value ? Object.freeze({ ...value }) : EMPTY_POOL_APY_OBJECT;

const toSdkFPNumber = (value: MathFPNumber | SDKFPNumber): SDKFPNumber => new SDKFPNumber(value.toString());

/** Apply SORA v2 fixed-point product rounding before decoding the other token in its own units. */
const getCounterDeposit = (
  value: string,
  input: Asset,
  output: Asset,
  inputReserve: CodecString,
  outputReserve: CodecString
): string => {
  if (!isBalanceCodec(inputReserve) || !isBalanceCodec(outputReserve)) return '';
  const counter = depositCounterpart(depositUnits(value, input.decimals), BigInt(inputReserve), BigInt(outputReserve));
  return counter > 0n ? SDKFPNumber.fromCodecValue(counter, output.decimals).toString() : '';
};

/** Apply the same SORA v2 withdrawal rounding as the SDK, then decode each asset in its own units. */
function removalOutputs(
  position: Nullable<AccountLiquidity>,
  first: Nullable<Asset>,
  second: Nullable<Asset>,
  burn: SDKFPNumber
): [SDKFPNumber, SDKFPNumber] {
  if (
    !position ||
    !first?.decimals ||
    !second?.decimals ||
    !burn.isFinity() ||
    !burn.isGtZero() ||
    !isBalanceCodec(position.totalSupply) ||
    !isBalanceCodec(position.reserveA) ||
    !isBalanceCodec(position.reserveB)
  )
    return [SDKFPNumber.ZERO, SDKFPNumber.ZERO];
  const supply = BigInt(position.totalSupply);
  const amount = BigInt(burn.toCodecString());
  return [
    SDKFPNumber.fromCodecValue(withdrawalOutput(amount, BigInt(position.reserveA), supply), first.decimals),
    SDKFPNumber.fromCodecValue(withdrawalOutput(amount, BigInt(position.reserveB), supply), second.decimals),
  ];
}

/** Use the nominal reserve ratio for a typed amount. Only exact Max can consume the full unlocked balance. */
function removalByAmount(
  value: string,
  max: SDKFPNumber,
  available: SDKFPNumber,
  reserve: string,
  supply: string
): bigint {
  const amount = parseAssetAmount(value, max.precision);
  if (
    !amount ||
    !max.isGtZero() ||
    !available.isGtZero() ||
    SDKFPNumber.gt(amount, max) ||
    !isBalanceCodec(reserve) ||
    !isBalanceCodec(supply) ||
    !BigInt(reserve)
  )
    return 0n;
  const unlocked = BigInt(available.toCodecString());
  if (SDKFPNumber.eq(amount, max)) return unlocked;
  const share = (BigInt(amount.toCodecString()) * BigInt(supply)) / BigInt(reserve);
  return share < unlocked ? share : 0n;
}

/** The SDK divides natural amounts, while account liquidity holds each token's codec balance. */
const getRemovalPrice = (
  liquidity: Nullable<AccountLiquidity>,
  first: Nullable<Asset>,
  second: Nullable<Asset>,
  reversed: boolean
): string => {
  if (!(liquidity && first && second)) return ZeroStringValue;

  return api.divideAssets(
    first,
    second,
    SDKFPNumber.fromCodecValue(liquidity.firstBalance, first.decimals).toString(),
    SDKFPNumber.fromCodecValue(liquidity.secondBalance, second.decimals).toString(),
    reversed
  );
};

/**
 * Pool discovery depends on DEX metadata because the SDK builds account-pool queries
 * from the known base-asset ids. On cold loads the account can restore before that
 * metadata arrives, so wait for it before opening LP subscriptions.
 */
const ensurePoolDiscoveryReady = async (): Promise<void> => {
  if (api.dex.baseAssetsIds.length) return;

  await api.dex.update?.().catch(() => undefined);
  await waitUntil(() => api.dex.baseAssetsIds.length > 0);
};

/**
 * Native Pinia store for pool, add-liquidity, and remove-liquidity state.
 * Replaces the legacy pool facade and keeps the feature slice off the app-store bridge.
 */
export const usePoolStore = defineStore('pool-legacy', {
  state: (): PoolStoreState => buildInitialState(),
  getters: {
    getLockedAmount(state): (baseAsset: string, poolAsset: string) => MathFPNumber {
      return (baseAsset: string, poolAsset: string) => {
        return state.accountLockedLiquidity.reduce((value, accountLockedPool) => {
          if (accountLockedPool.assetA === baseAsset && accountLockedPool.assetB === poolAsset) {
            return value.add(accountLockedPool.poolTokens.toString());
          }
          return value;
        }, MathFPNumber.ZERO);
      };
    },
    addLiquidityFirstTokenValue(state): string {
      return state.addLiquidity.firstTokenValue;
    },
    addLiquiditySecondTokenValue(state): string {
      return state.addLiquidity.secondTokenValue;
    },
    addLiquidityFirstToken(state): Nullable<RegisteredAccountAsset> {
      const assetsStore = useAssetsStore();
      return withTokenBalance(
        assetsStore.assetDataByAddress(state.addLiquidity.firstTokenAddress),
        state.addLiquidity.firstTokenBalance
      );
    },
    addLiquiditySecondToken(state): Nullable<RegisteredAccountAsset> {
      const assetsStore = useAssetsStore();
      return withTokenBalance(
        assetsStore.assetDataByAddress(state.addLiquidity.secondTokenAddress),
        state.addLiquidity.secondTokenBalance
      );
    },
    addLiquidityReserveA(state): CodecString {
      return state.addLiquidity.reserve?.[0] ?? ZeroStringValue;
    },
    addLiquidityReserveB(state): CodecString {
      return state.addLiquidity.reserve?.[1] ?? ZeroStringValue;
    },
    addLiquidityTotalSupply(state): CodecString {
      return state.addLiquidity.totalSupply || ZeroStringValue;
    },
    addLiquidityLiquidityInfo(): Nullable<AccountLiquidity> {
      return findLiquidity(
        this.accountLiquidity,
        this.addLiquidity.firstTokenAddress,
        this.addLiquidity.secondTokenAddress
      );
    },
    /** A pending read, stream failure or partial pool update cannot authorize pair creation. */
    addLiquidityReady(state): boolean {
      const { isAvailable, reserve, totalSupply } = state.addLiquidity;
      if (
        typeof isAvailable !== 'boolean' ||
        reserve?.length !== 2 ||
        !isBalanceCodec(totalSupply) ||
        !reserve.every(isBalanceCodec)
      )
        return false;
      const first = this.addLiquidityFirstToken;
      const second = this.addLiquiditySecondToken;
      if (
        !first ||
        !second ||
        !isSupportedPoolBaseAsset(first.address) ||
        !isSupportedPoolBasePair(first.address, second.address)
      )
        return false;
      if (!BigInt(totalSupply)) return reserve.every((value) => BigInt(value) === 0n);
      return isAvailable && this.addLiquidityIsNotFirstLiquidityProvider;
    },
    addLiquidityIsAvailable(state): boolean {
      return state.addLiquidity.isAvailable === true && this.addLiquidityReady;
    },
    addLiquidityIsNotFirstLiquidityProvider(): boolean {
      return [this.addLiquidityReserveA, this.addLiquidityReserveB].every(
        (value) => isBalanceCodec(value) && BigInt(value) > 0n
      );
    },
    /** Quote the exact deposit that could be signed with the current bounds. */
    addLiquidityMinted(): CodecString {
      const first = this.addLiquidityFirstToken;
      const second = this.addLiquiditySecondToken;
      if (!this.addLiquidityReady || !first || !second) return ZeroStringValue;
      const base = depositUnits(this.addLiquidityFirstTokenValue, first.decimals);
      const target = depositUnits(this.addLiquiditySecondTokenValue, second.decimals);
      const quote = checkedDepositQuote(
        base,
        target,
        BigInt(this.addLiquidityReserveA),
        BigInt(this.addLiquidityReserveB),
        BigInt(this.addLiquidityTotalSupply),
        useSettingsStore().slippageTolerance
      );
      if (!quote) return ZeroStringValue;
      const position = this.addLiquidityLiquidityInfo?.balance;
      if (quote.base < MIN_BASE_DEPOSIT && (!isBalanceCodec(position) || !BigInt(position))) return ZeroStringValue;
      return quote.minted.toString();
    },
    addLiquidityShareOfPool(): string {
      const full = SDKFPNumber.HUNDRED;
      const minted = SDKFPNumber.fromCodecValue(this.addLiquidityMinted);
      const total = SDKFPNumber.fromCodecValue(this.addLiquidityTotalSupply);
      const existed = SDKFPNumber.fromCodecValue(this.addLiquidityLiquidityInfo?.balance ?? 0);

      if (!this.addLiquidityReady) return ZeroStringValue;
      if (total.isZero()) return minted.isZero() ? ZeroStringValue : full.toLocaleString();

      return minted.add(existed).div(total.add(minted)).mul(full).toLocaleString() || ZeroStringValue;
    },
    addLiquidityPrice(): string {
      const firstToken = this.addLiquidityFirstToken;
      const secondToken = this.addLiquiditySecondToken;

      if (!(firstToken && secondToken)) return ZeroStringValue;

      return api.divideAssets(
        firstToken,
        secondToken,
        this.addLiquidity.firstTokenValue,
        this.addLiquidity.secondTokenValue,
        false
      );
    },
    addLiquidityPriceReversed(): string {
      const firstToken = this.addLiquidityFirstToken;
      const secondToken = this.addLiquiditySecondToken;

      if (!(firstToken && secondToken)) return ZeroStringValue;

      return api.divideAssets(
        firstToken,
        secondToken,
        this.addLiquidity.firstTokenValue,
        this.addLiquidity.secondTokenValue,
        true
      );
    },
    removeLiquidityRemovePart(state): string {
      return state.removeLiquidity.removePart;
    },
    removeLiquidityLiquidityAmount(state): string {
      return state.removeLiquidity.liquidityAmount;
    },
    removeLiquidityFirstTokenAmount(state): string {
      return state.removeLiquidity.firstTokenAmount;
    },
    removeLiquiditySecondTokenAmount(state): string {
      return state.removeLiquidity.secondTokenAmount;
    },
    removeLiquidityFocusedField(state): Nullable<RemoveLiquidityFocusedField> {
      return state.removeLiquidity.focusedField;
    },
    removeLiquidityLiquidity(): Nullable<AccountLiquidity> {
      return findLiquidity(
        this.accountLiquidity,
        this.removeLiquidity.firstTokenAddress,
        this.removeLiquidity.secondTokenAddress
      );
    },
    removeLiquidityTotalSupply(): string {
      return this.removeLiquidityLiquidity?.totalSupply ?? ZeroStringValue;
    },
    removeLiquidityReserveA(): string {
      return this.removeLiquidityLiquidity?.reserveA ?? ZeroStringValue;
    },
    removeLiquidityReserveB(): string {
      return this.removeLiquidityLiquidity?.reserveB ?? ZeroStringValue;
    },
    removeLiquidityLiquidityBalanceFull(): SDKFPNumber {
      if (!isBalanceCodec(this.removeLiquidityLiquidity?.balance)) return SDKFPNumber.ZERO;
      return SDKFPNumber.fromCodecValue(this.removeLiquidityLiquidity.balance);
    },
    removeLiquidityDemeterLockedBalance(): SDKFPNumber {
      const liquidity = this.removeLiquidityLiquidity;

      if (!liquidity) return SDKFPNumber.ZERO;

      const demeterFarmingStore = useDemeterFarmingStore();
      const lockedBalance = demeterFarmingStore.getLockedAmount(liquidity.firstAddress, liquidity.secondAddress, true);

      return SDKFPNumber.min(this.removeLiquidityLiquidityBalanceFull, toSdkFPNumber(lockedBalance)) as SDKFPNumber;
    },
    removeLiquidityCeresLockedBalance(): SDKFPNumber {
      const liquidity = this.removeLiquidityLiquidity;

      if (!liquidity) return SDKFPNumber.ZERO;

      const lockedBalance = this.getLockedAmount(liquidity.firstAddress, liquidity.secondAddress);

      return SDKFPNumber.min(this.removeLiquidityLiquidityBalanceFull, toSdkFPNumber(lockedBalance)) as SDKFPNumber;
    },
    removeLiquidityLiquidityBalance(): SDKFPNumber {
      const maxLocked = SDKFPNumber.max(
        this.removeLiquidityDemeterLockedBalance,
        this.removeLiquidityCeresLockedBalance
      );
      return this.removeLiquidityLiquidityBalanceFull.sub(maxLocked);
    },
    removeLiquidityFirstToken(): Nullable<RegisteredAccountAsset> {
      const firstAddress = this.removeLiquidityLiquidity?.firstAddress;

      if (!firstAddress) return null;

      const assetsStore = useAssetsStore();
      return assetsStore.assetDataByAddress(firstAddress) ?? null;
    },
    removeLiquiditySecondToken(): Nullable<RegisteredAccountAsset> {
      const secondAddress = this.removeLiquidityLiquidity?.secondAddress;

      if (!secondAddress) return null;

      const assetsStore = useAssetsStore();
      return assetsStore.assetDataByAddress(secondAddress) ?? null;
    },
    removeLiquidityMaxOutputs(): [SDKFPNumber, SDKFPNumber] {
      return removalOutputs(
        this.removeLiquidityLiquidity,
        this.removeLiquidityFirstToken,
        this.removeLiquiditySecondToken,
        this.removeLiquidityLiquidityBalance
      );
    },
    removeLiquidityFirstTokenBalance(): SDKFPNumber {
      return this.removeLiquidityMaxOutputs[0];
    },
    removeLiquiditySecondTokenBalance(): SDKFPNumber {
      return this.removeLiquidityMaxOutputs[1];
    },
    /** The confirmation must show the output of the actual LP amount, even when an edited amount rounds down. */
    removeLiquidityOutputs(): [SDKFPNumber, SDKFPNumber] {
      const amount = parseAssetAmount(this.removeLiquidityLiquidityAmount, SDKFPNumber.DEFAULT_PRECISION);
      if (!amount || SDKFPNumber.gt(amount, this.removeLiquidityLiquidityBalance))
        return [SDKFPNumber.ZERO, SDKFPNumber.ZERO];
      return removalOutputs(
        this.removeLiquidityLiquidity,
        this.removeLiquidityFirstToken,
        this.removeLiquiditySecondToken,
        amount
      );
    },
    removeLiquidityShareOfPool(): string {
      const balance = this.removeLiquidityLiquidityBalanceFull;
      const removed = new SDKFPNumber(this.removeLiquidity.liquidityAmount ?? 0);
      const totalSupply = SDKFPNumber.fromCodecValue(this.removeLiquidityTotalSupply);
      const totalSupplyAfter = totalSupply.sub(removed);

      if (balance.isZero() || totalSupply.isZero() || totalSupplyAfter.isZero()) return ZeroStringValue;

      return balance.sub(removed).div(totalSupplyAfter).mul(SDKFPNumber.HUNDRED).toLocaleString() || ZeroStringValue;
    },
    removeLiquidityPrice(): string {
      return getRemovalPrice(
        this.removeLiquidityLiquidity,
        this.removeLiquidityFirstToken,
        this.removeLiquiditySecondToken,
        false
      );
    },
    removeLiquidityPriceReversed(): string {
      return getRemovalPrice(
        this.removeLiquidityLiquidity,
        this.removeLiquidityFirstToken,
        this.removeLiquiditySecondToken,
        true
      );
    },
  },
  actions: {
    resetAccountLiquidity(): void {
      this.accountLiquidity = EMPTY_ACCOUNT_LIQUIDITY;
    },
    syncAccountLiquidity(liquidity: readonly AccountLiquidity[]): void {
      this.accountLiquidity = mergeAccountLiquiditySnapshot(this.accountLiquidity, liquidity);
    },
    resetPoolApyObject(): void {
      this.poolApyObject = EMPTY_POOL_APY_OBJECT;
    },
    updatePoolApyObject(value: PoolApyObject): void {
      this.poolApyObject = normalizePoolApy({ ...this.poolApyObject, ...value });
    },
    updateAddLiquidityTokenSubscription(field: AddLiquidityFocusedField): void {
      const walletStore = useWalletStore();
      const isFirst = field === 'firstTokenValue';
      const token = isFirst ? this.addLiquidityFirstToken : this.addLiquiditySecondToken;

      const isCurrent = accountSubscriptionGuard(this, field);
      balanceSubscriptions.remove(field);
      if (isFirst) this.addLiquidity.firstTokenBalance = null;
      else this.addLiquidity.secondTokenBalance = null;

      if (walletStore.isLoggedIn && token?.address && !(token.address in walletStore.accountAssetsAddressTable)) {
        balanceSubscriptions.add(field, {
          token,
          updateBalance: (balance) => {
            if (!isCurrent()) return;
            if (isFirst) {
              this.addLiquidity.firstTokenBalance = balance ?? null;
            } else {
              this.addLiquidity.secondTokenBalance = balance ?? null;
            }
          },
        });
      }
    },
    updateAddLiquidityFirstTokenValue(): void {
      const value = this.addLiquidity.secondTokenValue;

      if (!this.addLiquidityIsNotFirstLiquidityProvider) return;

      if (!value) {
        this.addLiquidity.firstTokenValue = '';
        return;
      }

      const firstToken = this.addLiquidityFirstToken;
      const secondToken = this.addLiquiditySecondToken;

      if (!(firstToken && secondToken)) return;

      this.addLiquidity.firstTokenValue = getCounterDeposit(
        value,
        secondToken,
        firstToken,
        this.addLiquidityReserveB,
        this.addLiquidityReserveA
      );
    },
    updateAddLiquiditySecondTokenValue(): void {
      const value = this.addLiquidity.firstTokenValue;

      if (!this.addLiquidityIsNotFirstLiquidityProvider) return;

      if (!value) {
        this.addLiquidity.secondTokenValue = '';
        return;
      }

      const firstToken = this.addLiquidityFirstToken;
      const secondToken = this.addLiquiditySecondToken;

      if (!(firstToken && secondToken)) return;

      this.addLiquidity.secondTokenValue = getCounterDeposit(
        value,
        firstToken,
        secondToken,
        this.addLiquidityReserveA,
        this.addLiquidityReserveB
      );
    },
    updateAddLiquidityValues(): void {
      if (this.addLiquidity.focusedField === 'secondTokenValue') {
        this.updateAddLiquidityFirstTokenValue();
      } else {
        this.updateAddLiquiditySecondTokenValue();
      }
    },
    async subscribeOnAccountLiquidityList(): Promise<void> {
      const isCurrent = accountSubscriptionGuard(this, 'list');
      this.resetAccountLiquidity();
      this.accountLiquidityList = resetSubscription(this.accountLiquidityList);

      const walletStore = useWalletStore();
      if (!walletStore.isLoggedIn) return;

      await waitForAccountPair(async () => {
        if (!isCurrent()) return;
        await ensurePoolDiscoveryReady();
        if (!isCurrent()) return;
        this.accountLiquidityList = api.poolXyk.getUserPoolsSubscription();

        if (api.poolXyk.accountLiquidityLoaded) {
          await firstValueFrom(api.poolXyk.accountLiquidityLoaded);
        }

        if (isCurrent()) this.syncAccountLiquidity(api.poolXyk.accountLiquidity ?? []);
      });
    },
    async subscribeOnAccountLiquidityUpdates(): Promise<void> {
      const isCurrent = accountSubscriptionGuard(this, 'updates');
      this.accountLiquidityUpdates = resetSubscription(this.accountLiquidityUpdates);

      const walletStore = useWalletStore();
      if (!walletStore.isLoggedIn) return;

      await waitForAccountPair(async () => {
        if (!isCurrent()) return;
        await ensurePoolDiscoveryReady();
        if (!isCurrent()) return;
        this.accountLiquidityUpdates = api.poolXyk.updated.subscribe(() => {
          if (!isCurrent()) return;
          this.syncAccountLiquidity(api.poolXyk.accountLiquidity ?? []);
        });

        this.syncAccountLiquidity(api.poolXyk.accountLiquidity ?? []);
      });
    },
    async subscribeOnAccountLockedLiquidity(): Promise<void> {
      const isCurrent = accountSubscriptionGuard(this, 'locked');
      this.accountLockedLiquidity = EMPTY_ACCOUNT_LOCKED_LIQUIDITY;
      this.accountLockedLiquiditySubscription = resetSubscription(this.accountLockedLiquiditySubscription);

      const walletStore = useWalletStore();
      if (!walletStore.isLoggedIn) return;

      await waitForAccountPair(() => {
        if (!isCurrent()) return;
        this.accountLockedLiquiditySubscription = api.ceresLiquidityLocker
          .getLockerDataObservable()
          .subscribe((data) => {
            if (!isCurrent()) return;
            this.accountLockedLiquidity = freezeArray(data) as readonly AccountLockedPool[];
          });
      });
    },
    async getPoolApyObject(isCurrent: () => boolean = () => true): Promise<void> {
      const data = await getPoolsApyObject();

      if (data && isCurrent()) {
        this.poolApyObject = normalizePoolApy(data);
      }
    },
    async subscribeOnPoolsApy(): Promise<void> {
      const generation = invalidateAccountSubscription(this, 'apy');
      const isCurrent = () => accountSubscriptionGenerations.get(this)?.get('apy') === generation;
      this.poolApySubscription = resetCallbackSubscription(this.poolApySubscription);

      await this.getPoolApyObject(isCurrent);
      if (!isCurrent()) return;

      const subscription = createPoolsApySubscription(
        (entity) => {
          if (isCurrent()) this.updatePoolApyObject(entity);
        },
        () => {
          if (isCurrent()) this.resetPoolApyObject();
        }
      );

      if (subscription) {
        this.poolApySubscription = subscription;
      }
    },
    async unsubscribeAccountLiquidityListAndUpdates(): Promise<void> {
      invalidateAccountSubscription(this, 'list');
      invalidateAccountSubscription(this, 'updates');
      invalidateAccountSubscription(this, 'locked');
      invalidateAccountSubscription(this, 'apy');
      this.accountLiquidityList = resetSubscription(this.accountLiquidityList);
      this.accountLiquidityUpdates = resetSubscription(this.accountLiquidityUpdates);
      this.accountLockedLiquiditySubscription = resetSubscription(this.accountLockedLiquiditySubscription);
      this.poolApySubscription = resetCallbackSubscription(this.poolApySubscription);
      this.resetAccountLiquidity();
      this.resetPoolApyObject();
      this.accountLockedLiquidity = EMPTY_ACCOUNT_LOCKED_LIQUIDITY;
      api.poolXyk.unsubscribeFromAllUpdates();
    },
    setAddLiquidityFocusedField(value: AddLiquidityFocusedField): void {
      this.addLiquidity.focusedField = value;
    },
    async setAddLiquidityFirstTokenAddress(address: string): Promise<void> {
      this.selectAddLiquidityPair(address, this.addLiquidity.secondTokenAddress);
    },
    async setAddLiquiditySecondTokenAddress(address: string): Promise<void> {
      this.selectAddLiquidityPair(this.addLiquidity.firstTokenAddress, address);
    },
    /** Replace both sides together so a route change never subscribes to a half-updated pair. */
    selectAddLiquidityPair(first: string, second: string): void {
      invalidateAccountSubscription(this, 'route');
      this.resetAddLiquiditySubscriptions();
      this.addLiquidity.firstTokenAddress = first;
      this.addLiquidity.secondTokenAddress = second;
      this.addLiquidity.firstTokenValue = '';
      this.addLiquidity.secondTokenValue = '';
      this.addLiquidity.focusedField = null;
      this.updateAddLiquiditySubscriptions();
    },
    async setAddLiquidityFirstTokenValue(value: string): Promise<void> {
      this.addLiquidity.focusedField = AddLiquidityFocusedField.First;
      this.addLiquidity.firstTokenValue = value;
      this.updateAddLiquidityValues();
    },
    async setAddLiquiditySecondTokenValue(value: string): Promise<void> {
      this.addLiquidity.focusedField = AddLiquidityFocusedField.Second;
      this.addLiquidity.secondTokenValue = value;
      this.updateAddLiquidityValues();
    },
    async submitAddLiquidity(): Promise<void> {
      const firstToken = this.addLiquidityFirstToken;
      const secondToken = this.addLiquiditySecondToken;

      const wallet = useWalletStore();
      if (
        !wallet.isLoggedIn ||
        !wallet.address ||
        !firstToken ||
        !secondToken ||
        this.addLiquidityMinted === ZeroStringValue
      )
        throw new Error('Invalid liquidity deposit');

      const settingsStore = useSettingsStore();

      if (this.addLiquidityIsAvailable) {
        await api.poolXyk.add(
          firstToken,
          secondToken,
          this.addLiquidity.firstTokenValue,
          this.addLiquidity.secondTokenValue,
          settingsStore.slippageTolerance
        );
      } else {
        await api.poolXyk.create(
          firstToken,
          secondToken,
          this.addLiquidity.firstTokenValue,
          this.addLiquidity.secondTokenValue,
          settingsStore.slippageTolerance
        );
      }
    },
    async setAddLiquidityDataFromLiquidity({ firstAddress, secondAddress }: LiquidityParams): Promise<void> {
      const generation = invalidateAccountSubscription(this, 'route');
      this.resetAddLiquiditySubscriptions();
      const findAssetAddress = async (address?: string): Promise<string> => {
        if (!address) return '';

        try {
          const asset = await api.assets.getAssetInfo(address);
          return asset?.address ?? '';
        } catch {
          return '';
        }
      };

      const [resolvedFirst, resolvedSecond] = await Promise.all([
        findAssetAddress(firstAddress),
        findAssetAddress(secondAddress),
      ]);
      if (accountSubscriptionGenerations.get(this)?.get('route') !== generation) return;
      const { firstAddress: first, secondAddress: second } = normalizeSupportedPoolBasePair({
        firstAddress: resolvedFirst,
        secondAddress: resolvedSecond,
      });

      this.selectAddLiquidityPair(first, second);
    },
    updateAddLiquiditySubscriptions(): void {
      this.resetAddLiquiditySubscriptions();
      this.updateAddLiquidityTokenSubscription(AddLiquidityFocusedField.First);
      this.updateAddLiquidityTokenSubscription(AddLiquidityFocusedField.Second);
      const first = this.addLiquidityFirstToken;
      const second = this.addLiquiditySecondToken;
      if (
        !first ||
        !second ||
        !isSupportedPoolBaseAsset(first.address) ||
        !isSupportedPoolBasePair(first.address, second.address)
      )
        return;

      const generation = invalidateAccountSubscription(this, 'pair');
      const current = () => accountSubscriptionGenerations.get(this)?.get('pair') === generation;
      const clear = () => {
        if (current()) this.resetAddLiquiditySubscriptions();
      };
      const pair = [first.address, second.address] as const;
      try {
        this.addLiquidity.availabilitySubscription = api.poolXyk
          .getPoolPropertiesObservable(...pair)
          .subscribe((result) => {
            if (!current()) return;
            this.addLiquidity.isAvailable =
              result === null
                ? false
                : Array.isArray(result) && result.length === 2 && result.every(Boolean)
                  ? true
                  : null;
          }, clear);
        if (!current()) return;
        this.addLiquidity.reserveSubscription = api.poolXyk.getReservesObservable(...pair).subscribe((reserves) => {
          if (!current()) return;
          this.addLiquidity.reserve = reserves;
          this.updateAddLiquidityValues();
        }, clear);
        if (!current()) return;
        this.addLiquidity.totalSupplySubscription = api.poolXyk
          .getTotalSupplyObservable(...pair)
          .subscribe((supply) => {
            if (current()) this.addLiquidity.totalSupply = supply === null ? ZeroStringValue : supply;
          }, clear);
      } catch {
        clear();
      }
    },
    resetAddLiquiditySubscriptions(): void {
      invalidateAccountSubscription(this, 'pair');
      this.addLiquidity.isAvailable = null;
      this.addLiquidity.reserve = null;
      this.addLiquidity.totalSupply = null;
      invalidateAccountSubscription(this, 'firstTokenValue');
      invalidateAccountSubscription(this, 'secondTokenValue');
      this.addLiquidity.firstTokenBalance = null;
      this.addLiquidity.secondTokenBalance = null;
      balanceSubscriptions.remove('firstTokenValue');
      balanceSubscriptions.remove('secondTokenValue');
      this.addLiquidity.availabilitySubscription = resetSubscription(this.addLiquidity.availabilitySubscription);
      this.addLiquidity.reserveSubscription = resetSubscription(this.addLiquidity.reserveSubscription);
      this.addLiquidity.totalSupplySubscription = resetSubscription(this.addLiquidity.totalSupplySubscription);
    },
    async resetAddLiquidityData(): Promise<void> {
      invalidateAccountSubscription(this, 'route');
      this.resetAddLiquiditySubscriptions();
      this.addLiquidity = buildAddLiquidityState();
    },
    setRemoveLiquidityAddresses(value: LiquidityParams): void {
      this.removeLiquidity.firstTokenAddress = value.firstAddress;
      this.removeLiquidity.secondTokenAddress = value.secondAddress;
    },
    setRemoveLiquidityFocusedField(value: RemoveLiquidityFocusedField): void {
      this.removeLiquidity.focusedField = value;
    },
    resetRemoveLiquidityFocusedField(): void {
      this.removeLiquidity.focusedField = null;
    },
    /** Recalculate from the edited control. A rounded slider percentage never feeds back into a token quote. */
    updateRemoval(burn: bigint, input: 'firstTokenAmount' | 'secondTokenAmount' | 'removePart'): void {
      const available = BigInt(this.removeLiquidityLiquidityBalance.toCodecString());
      const valid = burn > 0n && burn <= available;
      this.removeLiquidity.liquidityAmount = valid ? SDKFPNumber.fromCodecValue(burn).toString() : '';
      const [first, second] = this.removeLiquidityOutputs;
      if (input !== 'removePart') this.removeLiquidity.removePart = valid ? ((100n * burn) / available).toString() : '';
      if (input !== 'firstTokenAmount') this.removeLiquidity.firstTokenAmount = valid ? first.toString() : '';
      if (input !== 'secondTokenAmount') this.removeLiquidity.secondTokenAmount = valid ? second.toString() : '';
    },
    async setRemoveLiquidityPart(value: string): Promise<void> {
      this.removeLiquidity.focusedField = RemoveLiquidityFocusedField.Percent;
      this.removeLiquidity.removePart = value;
      const percent = /^(?:[1-9]\d?|100)$/.test(value) ? BigInt(value) : 0n;
      this.updateRemoval((BigInt(this.removeLiquidityLiquidityBalance.toCodecString()) * percent) / 100n, 'removePart');
    },
    async setRemoveLiquidityFirstTokenAmount(value: string): Promise<void> {
      this.removeLiquidity.focusedField = RemoveLiquidityFocusedField.First;
      this.removeLiquidity.firstTokenAmount = value;
      this.updateRemoval(
        removalByAmount(
          value,
          this.removeLiquidityFirstTokenBalance,
          this.removeLiquidityLiquidityBalance,
          this.removeLiquidityReserveA,
          this.removeLiquidityTotalSupply
        ),
        'firstTokenAmount'
      );
    },
    async setRemoveLiquiditySecondTokenAmount(value: string): Promise<void> {
      this.removeLiquidity.focusedField = RemoveLiquidityFocusedField.Second;
      this.removeLiquidity.secondTokenAmount = value;
      this.updateRemoval(
        removalByAmount(
          value,
          this.removeLiquiditySecondTokenBalance,
          this.removeLiquidityLiquidityBalance,
          this.removeLiquidityReserveB,
          this.removeLiquidityTotalSupply
        ),
        'secondTokenAmount'
      );
    },
    async submitRemoveLiquidity(): Promise<void> {
      const firstToken = this.removeLiquidityFirstToken;
      const secondToken = this.removeLiquiditySecondToken;

      if (
        !firstToken?.decimals ||
        !secondToken?.decimals ||
        this.removeLiquidityOutputs.some((output) => !output.isGtZero())
      ) {
        throw new Error('Invalid liquidity withdrawal');
      }

      const settingsStore = useSettingsStore();

      await api.poolXyk.remove(
        firstToken,
        secondToken,
        this.removeLiquidity.liquidityAmount,
        this.removeLiquidityReserveA,
        this.removeLiquidityReserveB,
        this.removeLiquidityTotalSupply,
        settingsStore.slippageTolerance
      );
    },
    async resetRemoveLiquidityData(): Promise<void> {
      this.removeLiquidity.removePart = '';
      this.removeLiquidity.liquidityAmount = '';
      this.removeLiquidity.firstTokenAmount = '';
      this.removeLiquidity.secondTokenAmount = '';
      this.removeLiquidity.focusedField = null;
    },
  },
});

export type PoolStore = ReturnType<typeof usePoolStore>;
