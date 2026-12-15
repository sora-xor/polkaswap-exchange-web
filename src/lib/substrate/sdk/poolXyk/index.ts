import { assert } from '@polkadot/util';
import { ReplaySubject, Subject, Subscription, combineLatest, map, throwIfEmpty } from 'rxjs';
import { FPNumber, NumberLike, CodecString } from '@/lib/substrate/math';
import { getChameleonPools } from '@/lib/substrate/liquidity-proxy';
import type { Observable } from '@polkadot/types/types';
import type { ITuple } from '@polkadot/types-codec/types';
import type { u128 } from '@polkadot/types-codec';

import { poolAccountIdFromAssetPair } from './account';
import { MIN_BASE_DEPOSIT, depositMinimum, depositQuote, depositUnits } from './deposit';
import { MAX_POOL_BALANCE, withdrawalMinimum, withdrawalOutput } from './withdrawal';
import { DexId } from '../dex/consts';
import { Messages } from '../logger';
import { assertTransactionSigningContext } from '../transactionSigningContext';
import { Operation } from '../types';
import { toAssetId } from '../assets';
import { XOR } from '../assets/consts';
import type { Api } from '../api';
import type { AccountLiquidity } from './types';
import type { Asset, AccountAsset } from '../assets/types';

const isChameleon = (first: string, second: string, isCreateOperation = false) => {
  if (isCreateOperation) return false;
  // chameleons exists only in XOR dex
  const [baseChameleonAssetId, chameleonTargets] = getChameleonPools(XOR.address);

  return first === baseChameleonAssetId && chameleonTargets.includes(second);
};

/** Estimate and submit in the same DEX order, even when the caller selected the target first. */
function isDepositBase<T>(root: Api<T>, first: string, second: string, creating = false): boolean {
  return root.dex.baseAssetsIds.includes(first) || isChameleon(first, second, creating);
}

function serializeLPKey(liquidity: Partial<AccountLiquidity>): string {
  if (!(liquidity.firstAddress && liquidity.secondAddress)) {
    return '';
  }
  return `${liquidity.firstAddress},${liquidity.secondAddress}`;
}

function deserializeLPKey(key: string): Partial<AccountLiquidity> | null {
  const [firstAddress, secondAddress] = key.split(',');
  if (!(firstAddress && secondAddress)) {
    return null;
  }
  return { firstAddress, secondAddress };
}

/** The chain's u128 already represents codec units. Reject missing or malformed values. */
function toReserve(value: u128): CodecString {
  const units = value?.toString();
  assert(isPoolBalance(units), 'Invalid pool balance.');
  return units;
}

/** Require unsigned codec units before converting a reserve or issuance to an integer. */
function isPoolBalance(value: unknown): value is CodecString {
  return typeof value === 'string' && /^\d{1,39}$/.test(value) && BigInt(value) <= MAX_POOL_BALANCE;
}

/** Parse a decimal without accepting exponent notation or truncating nonzero fractional units. */
function withdrawalUnits(value: NumberLike, decimals: number): bigint {
  const text = String(value);
  const match = /^\d{1,39}(?:\.(\d*))?$/.exec(text);
  assert(match && !/[1-9]/.test((match[1] ?? '').slice(decimals)), 'Invalid withdrawal amount or precision.');
  return BigInt(FPNumber.fromNatural(text, decimals).toCodecString());
}

function parseReserves(reserves: ITuple<[u128, u128]>): [CodecString, CodecString] {
  assert(reserves?.length === 2, 'Invalid pool reserves.');
  return [toReserve(reserves[0]), toReserve(reserves[1])];
}

export class PoolXykModule<T> {
  constructor(private readonly root: Api<T>) {}
  /** key = `baseAssetId,targetAssetId` */
  private subscriptions: Map<string, Subscription> = new Map();
  private initialLiquidityRequests = new Map<string, Promise<void>>();
  private accountSubscriptionGeneration = 0;
  private accountLiquidityAddress: string | null = null;
  private subject = new Subject<void>();
  public updated = this.subject.asObservable();
  public accountLiquidity: Array<AccountLiquidity> = [];
  public accountLiquidityLoaded: ReplaySubject<void> | null = null;

  private addToLiquidityList(asset: AccountLiquidity): void {
    const liquidityCopy = [...this.accountLiquidity];
    const index = liquidityCopy.findIndex((item) => item.address === asset.address);

    if (~index) {
      liquidityCopy[index] = asset;
    } else {
      liquidityCopy.push(asset);
    }

    this.accountLiquidity = liquidityCopy;
  }

  /**
   * Get liquidity
   * @param firstAssetAddress
   * @param secondAssetAddress
   */
  public getInfoByPoolAccount(poolTokenAccount: string): Asset {
    return {
      address: poolTokenAccount,
      decimals: FPNumber.DEFAULT_PRECISION, // [DECIMALS]
      name: 'Pool XYK Token',
      symbol: 'POOLXYK',
      isMintable: true,
    };
  }

  /**
   * Get liquidity
   * @param firstAssetAddress
   * @param secondAssetAddress
   */
  public getInfo(firstAssetAddress: string, secondAssetAddress: string): Asset | null {
    const poolTokenAccount = poolAccountIdFromAssetPair(this.root, firstAssetAddress, secondAssetAddress).toString();
    if (!poolTokenAccount) {
      return null;
    }
    return this.getInfoByPoolAccount(poolTokenAccount);
  }

  /**
   * Check liquidity create/add operation
   * @param firstAssetAddress
   * @param secondAssetAddress
   */
  public async check(firstAssetAddress: string, secondAssetAddress: string): Promise<boolean> {
    const props = await this.root.api.query.poolXYK.properties(firstAssetAddress, secondAssetAddress);
    assert(typeof props?.isSome === 'boolean', 'Pool properties unavailable.');
    return props.isSome;
  }

  public getAccountPoolBalanceObservable(firstAddress: string, secondAddress: string): Observable<string | null> {
    assert(this.root.account, Messages.connectWallet);

    const poolAccount = poolAccountIdFromAssetPair(this.root, firstAddress, secondAddress).toString();

    return this.root.apiRx.query.poolXYK.poolProviders(poolAccount, this.root.account.pair.address).pipe(
      map((result) => {
        assert(typeof result?.isSome === 'boolean', 'Pool data unavailable.');
        if (!result.isSome) return null;

        return toReserve(result.value);
      })
    );
  }

  public getTotalSupplyObservable(firstAddress: string, secondAddress: string): Observable<string | null> {
    const poolAccount = poolAccountIdFromAssetPair(this.root, firstAddress, secondAddress).toString();

    return this.root.apiRx.query.poolXYK.totalIssuances(poolAccount).pipe(
      map((result) => {
        assert(typeof result?.isSome === 'boolean', 'Pool data unavailable.');
        if (!result.isSome) return null;

        return toReserve(result.value);
      })
    );
  }

  public async getTotalSupply(firstAddress: string, secondAddress: string): Promise<CodecString | null> {
    const poolAccount = poolAccountIdFromAssetPair(this.root, firstAddress, secondAddress).toString();

    const result = await this.root.api.query.poolXYK.totalIssuances(poolAccount);

    assert(typeof result?.isSome === 'boolean', 'Pool data unavailable.');
    if (!result.isSome) return null;

    return toReserve(result.value);
  }

  /**
   * Get pool properties observable
   * @param firstAssetAddress
   * @param secondAssetAddress
   */
  public getPoolPropertiesObservable(
    firstAssetAddress: string,
    secondAssetAddress: string
  ): Observable<string[] | null> {
    return this.root.apiRx.query.poolXYK.properties(firstAssetAddress, secondAssetAddress).pipe(
      map((result) => {
        assert(typeof result?.isSome === 'boolean', 'Pool data unavailable.');
        if (!result.isSome) return null;

        return result.value.map((accountId) => accountId.toString());
      })
    );
  }

  /**
   * Get pool reserves observable
   * @param firstAssetAddress
   * @param secondAssetAddress
   */
  public getReservesObservable(
    firstAssetAddress: string,
    secondAssetAddress: string
  ): Observable<[CodecString, CodecString]> {
    return this.root.apiRx.query.poolXYK
      .reserves(firstAssetAddress, secondAssetAddress)
      .pipe(map((reserves) => parseReserves(reserves)));
  }

  /**
   * Get liquidity reserves.
   * If the output will be `['0', '0']` then the client is the first liquidity provider
   * @param firstAssetAddress
   * @param secondAssetAddress
   */
  public async getReserves(firstAssetAddress: string, secondAssetAddress: string): Promise<Array<CodecString>> {
    const reserves = await this.root.api.query.poolXYK.reserves(firstAssetAddress, secondAssetAddress);

    return parseReserves(reserves);
  }

  public async getAllReserves(): Promise<Record<string, Array<CodecString>>> {
    const reserves = {} as Record<string, Array<CodecString>>;
    const baseAssetIds = this.root.dex.baseAssetsIds;
    const allReserves = (
      await Promise.all(baseAssetIds.map((baseAssetId) => this.root.api.query.poolXYK.reserves.entries(baseAssetId)))
    ).flat(1);

    for (const item of allReserves) {
      // [DECIMALS] Decimals = 18 here
      const [key1, key2] = item[0].args;
      if (item[1]?.length == 2) {
        const [value1, value2] = item[1];
        reserves[toAssetId(key1) + toAssetId(key2)] = [toReserve(value1), toReserve(value2)];
      }
    }

    return reserves;
  }

  /**
   * Estimate nominal holdings in each reserve's own codec units. Multiplying
   * first avoids rounding away small positions. The LP units cancel out.
   * @param amount Pool token balance in codec units
   * @param firstTotal Reserve A from `getReserves()[0]`
   * @param secondTotal Reserve B from `getReserves()[1]`
   * @param totalSupply Total issuance of pool
   * @param _firstAssetDecimals Retained for compatibility with existing SDK callers.
   * @param _secondAssetDecimals Retained for compatibility with existing SDK callers.
   */
  public estimateTokensRetrieved(
    amount: CodecString,
    firstTotal: CodecString,
    secondTotal: CodecString,
    totalSupply: CodecString,
    _firstAssetDecimals?: number,
    _secondAssetDecimals?: number
  ): Array<CodecString> {
    if (![amount, firstTotal, secondTotal, totalSupply].every(isPoolBalance)) return ['0', '0'];
    const shares = BigInt(amount);
    const supply = BigInt(totalSupply);
    const a = BigInt(firstTotal);
    const b = BigInt(secondTotal);
    if (!supply || shares > supply || (!a && !b)) return ['0', '0'];
    return [((shares * a) / supply).toString(), ((shares * b) / supply).toString(), supply.toString()];
  }

  /**
   * Estimate pool tokens minted.
   * @param firstAsset First asset
   * @param secondAsset Second asset
   * @param firstAmount First asset amount
   * @param secondAmount Second asset amount
   * @param firstTotal getReserves()[0]
   * @param secondTotal getReserves()[1]
   * @param totalSupply Pool total issuance
   */
  public estimatePoolTokensMinted(
    firstAsset: Asset,
    secondAsset: Asset,
    firstAmount: NumberLike,
    secondAmount: NumberLike,
    firstTotal: CodecString,
    secondTotal: CodecString,
    totalSupply: CodecString
  ): Array<CodecString> {
    if (![firstTotal, secondTotal, totalSupply].every(isPoolBalance)) return ['0'];
    if (!firstAsset.address || !secondAsset.address || firstAsset.address === secondAsset.address) return ['0'];
    const baseFirst = isDepositBase(this.root, firstAsset.address, secondAsset.address);
    if (!baseFirst && !isDepositBase(this.root, secondAsset.address, firstAsset.address)) return ['0'];
    const a = depositUnits(firstAmount, firstAsset.decimals);
    const b = depositUnits(secondAmount, secondAsset.decimals);
    const reserveA = BigInt(firstTotal);
    const reserveB = BigInt(secondTotal);
    const supply = BigInt(totalSupply);
    const quote = baseFirst
      ? depositQuote(a, b, reserveA, reserveB, supply)
      : depositQuote(b, a, reserveB, reserveA, supply);
    const minted = quote?.minted.toString() ?? '0';
    return reserveA || reserveB ? [minted, supply.toString()] : [minted];
  }

  /** Registers teardown before the first emission so an account switch can cancel pending LP queries. */
  private async subscribeOnAccountLiquidity(liquidity: Partial<AccountLiquidity>): Promise<void> {
    const key = serializeLPKey(liquidity);
    if (this.subscriptions.has(key)) return this.initialLiquidityRequests.get(key);

    const { firstAddress, secondAddress } = liquidity;
    if (!(firstAddress && secondAddress)) return;

    const generation = this.accountSubscriptionGeneration;
    const account = this.root.accountPair?.address;
    const isCurrent = () =>
      generation === this.accountSubscriptionGeneration && account === this.root.accountPair?.address;
    const poolAccount = poolAccountIdFromAssetPair(this.root, firstAddress, secondAddress).toString();
    const subscription = new Subscription();
    this.subscriptions.set(key, subscription);

    const initialRequest = new Promise<void>((resolve, reject) => {
      let receivedBalance = false;
      subscription.add(resolve);
      subscription.add(
        combineLatest([
          this.getReservesObservable(firstAddress, secondAddress).pipe(
            throwIfEmpty(() => new Error('Pool liquidity stream completed before its first balance'))
          ),
          this.getAccountPoolBalanceObservable(firstAddress, secondAddress).pipe(
            throwIfEmpty(() => new Error('Pool liquidity stream completed before its first balance'))
          ),
          this.getTotalSupplyObservable(firstAddress, secondAddress).pipe(
            throwIfEmpty(() => new Error('Pool liquidity stream completed before its first balance'))
          ),
        ]).subscribe({
          next: ([reserves, balance, supply]) => {
            if (!isCurrent() || subscription.closed) return;
            receivedBalance = true;
            const updatedLiquidity = this.getAccountLiquidityItem(
              poolAccount,
              firstAddress,
              secondAddress,
              reserves,
              balance,
              supply
            );
            if (updatedLiquidity) {
              this.addToLiquidityList(updatedLiquidity);
            } else {
              this.removeAccountLiquidity(liquidity);
            }
            this.subject.next();
            resolve();
          },
          error: (error) => {
            reject(error);
            if (this.subscriptions.get(key) === subscription) this.unsubscribeFromAccountLiquidity(liquidity);
          },
          complete: () => {
            if (!receivedBalance) reject(new Error('Pool liquidity stream completed before its first balance'));
            if (this.subscriptions.get(key) === subscription) this.unsubscribeFromAccountLiquidity(liquidity);
          },
        })
      );
    });
    if (!subscription.closed) this.initialLiquidityRequests.set(key, initialRequest);
    try {
      await initialRequest;
    } catch (error) {
      if (this.subscriptions.get(key) === subscription) this.unsubscribeFromAccountLiquidity(liquidity);
      throw error;
    } finally {
      if (this.initialLiquidityRequests.get(key) === initialRequest) this.initialLiquidityRequests.delete(key);
    }
  }

  private arrangeAssetsForParams(
    firstAsset: Asset | AccountAsset,
    secondAsset: Asset | AccountAsset,
    firstAmount: NumberLike,
    secondAmount: NumberLike,
    isCreateOperation = false
  ): Array<any> {
    const isFirstAssetSuitable = isDepositBase(this.root, firstAsset.address, secondAsset.address, isCreateOperation);
    const isSecondAssetSuitable = isDepositBase(this.root, secondAsset.address, firstAsset.address, isCreateOperation);

    assert(isFirstAssetSuitable || isSecondAssetSuitable, Messages.xorOrXstIsRequired);

    let baseAsset!: Asset | AccountAsset,
      targetAsset!: Asset | AccountAsset,
      baseAssetAmount!: NumberLike,
      targetAssetAmount!: NumberLike,
      DEXId!: number;

    if (isFirstAssetSuitable) {
      DEXId = this.root.dex.getDexId(firstAsset.address);
      baseAsset = firstAsset;
      targetAsset = secondAsset;
      baseAssetAmount = firstAmount;
      targetAssetAmount = secondAmount;
    } else if (isSecondAssetSuitable) {
      DEXId = this.root.dex.getDexId(secondAsset.address);
      baseAsset = secondAsset;
      targetAsset = firstAsset;
      baseAssetAmount = secondAmount;
      targetAssetAmount = firstAmount;
    }

    return [baseAsset, targetAsset, baseAssetAmount, targetAssetAmount, DEXId];
  }

  private getAccountLiquidityItem(
    poolAccount: string,
    firstAddress: string,
    secondAddress: string,
    reserves: [CodecString, CodecString],
    balance: CodecString | null,
    totalSupply: CodecString | null
  ): AccountLiquidity | null {
    // A newer deposit balance can temporarily exceed the previous issuance.
    // Returning null here would unsubscribe before the supply catches up.
    if (!isPoolBalance(balance) || !BigInt(balance) || !isPoolBalance(totalSupply)) return null;

    const { decimals, symbol, name } = this.getInfoByPoolAccount(poolAccount);
    const [reserveA, reserveB] = reserves;
    const [balanceA, balanceB] = this.estimateTokensRetrieved(balance, reserveA, reserveB, totalSupply);

    const fpBalance = FPNumber.fromCodecValue(balance, decimals);
    const pts = FPNumber.fromCodecValue(totalSupply, decimals);
    const poolShare = fpBalance.gt(pts) ? '0' : fpBalance.div(pts).mul(FPNumber.HUNDRED).toString();

    return {
      address: poolAccount,
      firstAddress,
      secondAddress,
      firstBalance: balanceA,
      secondBalance: balanceB,
      symbol,
      decimals,
      decimals2: decimals,
      balance,
      name,
      poolShare,
      reserveA,
      reserveB,
      totalSupply,
    } as AccountLiquidity;
  }

  public unsubscribeFromAccountLiquidity(liquidity: Partial<AccountLiquidity>): void {
    const key = serializeLPKey(liquidity);
    this.subscriptions.get(key)?.unsubscribe();
    this.subscriptions.delete(key);
    this.initialLiquidityRequests.delete(key);
  }

  public unsubscribeFromAllUpdates(): void {
    this.accountSubscriptionGeneration += 1;
    for (const key of this.subscriptions.keys()) {
      const liquidity = deserializeLPKey(key);
      if (liquidity) {
        this.unsubscribeFromAccountLiquidity(liquidity);
      }
    }
  }

  private removeAccountLiquidity(liquidity: Partial<AccountLiquidity>): void {
    this.unsubscribeFromAccountLiquidity(liquidity);
    this.accountLiquidity = this.accountLiquidity.filter(({ firstAddress, secondAddress }) => {
      return !(liquidity.firstAddress === firstAddress && liquidity.secondAddress === secondAddress);
    });
  }

  public clearAccountLiquidity(): void {
    this.unsubscribeFromAllUpdates();
    this.accountLiquidity = [];
    this.accountLiquidityAddress = null;
  }

  /**
   * Set subscriptions for balance updates of the account asset list
   * @param assetIdPairs
   */
  private async updateAccountLiquiditySubscriptions(
    assetIdPairs: Array<Array<string>>,
    isCurrent: () => boolean
  ): Promise<void> {
    assert(this.root.account, Messages.connectWallet);

    // The aggregate account-pools storage is a discovery source. Existing
    // per-pool provider subscriptions remove positions when their balance
    // becomes empty, which avoids dropping valid pools during partial updates.
    const includedLiquidityList = assetIdPairs.map(([first, second]) => ({
      firstAddress: first,
      secondAddress: second,
    }));

    const subscribeOnAccountLiquidityPromises = includedLiquidityList.map((liquidity) => {
      return this.subscribeOnAccountLiquidity(liquidity);
    });
    await Promise.all(subscribeOnAccountLiquidityPromises);

    if (isCurrent()) this.subject.next();
  }

  /**
   * Subscription which should be used when user is on the pool page.
   * Also, it can be used in a background - it depends on the performance.
   *
   * Do not forget to call `unsubscribe`
   */
  public getUserPoolsSubscription(): Subscription {
    assert(this.root.accountPair, Messages.connectWallet);

    const account = this.root.accountPair.address;
    if (this.accountLiquidityAddress !== account) {
      this.clearAccountLiquidity();
      this.accountLiquidityAddress = account;
    }
    const generation = this.accountSubscriptionGeneration;
    const loaded = new ReplaySubject<void>(1);
    this.accountLiquidityLoaded = loaded;
    const subscription = new Subscription();
    const isCurrent = () =>
      !subscription.closed &&
      generation === this.accountSubscriptionGeneration &&
      account === this.root.accountPair?.address;
    const baseAssetIds = this.root.dex.baseAssetsIds;
    const multiEntries = baseAssetIds.map((baseAssetId) => [account, baseAssetId]);

    // Resolve waiters when discovery is cancelled without touching another account's readiness signal.
    subscription.add(() => {
      loaded.next();
      loaded.complete();
    });
    subscription.add(
      this.root.apiRx.query.poolXYK.accountPools.multi(multiEntries).subscribe(async (lists) => {
        if (!isCurrent()) return;
        const assetIdPairs: Array<string[]> = [];

        lists.forEach((list, index) => {
          const baseAssetId = baseAssetIds[index];
          for (const targetAssetId of list) {
            assetIdPairs.push([baseAssetId, toAssetId(targetAssetId)]);
          }
        });

        try {
          await this.updateAccountLiquiditySubscriptions(assetIdPairs, isCurrent);
          if (!isCurrent()) return;
          loaded.next();
          loaded.complete();
        } catch (error) {
          if (isCurrent()) loaded.error(error);
        }
      })
    );
    return subscription;
  }

  private calcAddTxParams(
    firstAsset: Asset | AccountAsset,
    secondAsset: Asset | AccountAsset,
    firstAmount: NumberLike,
    secondAmount: NumberLike,
    slippageTolerance: NumberLike = this.root.defaultSlippageTolerancePercent,
    DEXId = DexId.XOR
  ) {
    assert(this.root.account, Messages.connectWallet);
    assert(
      firstAsset.address && secondAsset.address && firstAsset.address !== secondAsset.address,
      'Invalid deposit pair.'
    );
    const base = depositUnits(firstAmount, firstAsset.decimals);
    const target = depositUnits(secondAmount, secondAsset.decimals);
    assert(base && target, 'Invalid deposit amount or precision.');
    const minimumBase = depositMinimum(base, slippageTolerance);
    const minimumTarget = depositMinimum(target, slippageTolerance);
    assert(minimumBase && minimumTarget, 'Slippage must be between 0.01 and 10 percent.');
    return {
      base,
      args: [
        DEXId,
        firstAsset.address,
        secondAsset.address,
        base.toString(),
        target.toString(),
        minimumBase.toString(),
        minimumTarget.toString(),
      ],
    };
  }

  /**
   * Add liquidity
   * @param firstAsset
   * @param secondAsset
   * @param firstAmount
   * @param secondAmount // TODO: add a case when 'B' should be calculated automatically
   * @param slippageTolerance Slippage tolerance coefficient (in %)
   * @param historyId optional deterministic local history id for direct hash tracking
   */
  public add(
    firstAsset: Asset | AccountAsset,
    secondAsset: Asset | AccountAsset,
    firstAmount: NumberLike,
    secondAmount: NumberLike,
    slippageTolerance: NumberLike = this.root.defaultSlippageTolerancePercent,
    historyId?: string
  ): Promise<T> {
    assert(this.root.account, Messages.connectWallet);

    const [baseAsset, targetAsset, baseAssetAmount, targetAssetAmount, DEXId] = this.arrangeAssetsForParams(
      firstAsset,
      secondAsset,
      firstAmount,
      secondAmount
    );

    const params = this.calcAddTxParams(
      baseAsset,
      targetAsset,
      baseAssetAmount,
      targetAssetAmount,
      slippageTolerance,
      DEXId
    );

    this.root.assets.addAccountAsset(targetAsset.address);

    return this.root.submitExtrinsic(
      (this.root.api.tx.poolXYK as any).depositLiquidity(...params.args),
      this.root.account.pair,
      {
        ...(historyId ? { id: historyId } : {}),
        type: Operation.AddLiquidity,
        symbol: firstAsset.symbol,
        assetAddress: firstAsset.address,
        symbol2: secondAsset.symbol,
        asset2Address: secondAsset.address,
        amount: `${firstAmount}`,
        amount2: `${secondAmount}`,
        decimals: firstAsset.decimals,
        decimals2: secondAsset.decimals,
      }
    );
  }

  private async calcCreateTxParams(
    firstAsset: Asset | AccountAsset,
    secondAsset: Asset | AccountAsset,
    firstAmount: NumberLike,
    secondAmount: NumberLike,
    slippageTolerance: NumberLike = this.root.defaultSlippageTolerancePercent
  ) {
    const [baseAsset, targetAsset, baseAssetAmount, targetAssetAmount, DEXId] = this.arrangeAssetsForParams(
      firstAsset,
      secondAsset,
      firstAmount,
      secondAmount,
      true
    );

    const baseAssetAllowed = this.root.dex.poolBaseAssetsIds.includes(baseAsset.address);
    assert(baseAssetAllowed, Messages.pairBaseAssetNotAllowed);
    const params = this.calcAddTxParams(
      baseAsset,
      targetAsset,
      baseAssetAmount,
      targetAssetAmount,
      slippageTolerance,
      DEXId
    );
    assert(params.base >= MIN_BASE_DEPOSIT, 'Initial base deposit is below the pool minimum.');
    const pairCreationArgs = [DEXId, baseAsset.address, targetAsset.address];
    const exists = await this.check(baseAsset.address, targetAsset.address);
    assert(!exists, Messages.pairAlreadyCreated);
    return { pairCreationArgs, addLiquidityArgs: params.args };
  }

  /**
   * Create token pair if user is the first liquidity provider and pair is not created.
   * Recheck the approved signer and network after each asynchronous preparation step.
   * Direct SDK callers without an active review must still keep the same pair and API.
   * Before it you should check liquidity
   * (`checkLiquidity()` -> `false`).
   *
   * Condition: Account **must** have CAN_MANAGE_DEX( DEXId ) permission,
   * XOR asset **should** be required for any pair
   * @param firstAsset
   * @param secondAsset
   * @param firstAmount
   * @param secondAmount
   * @param slippageTolerance Slippage tolerance coefficient (in %)
   * @param historyId optional deterministic local history id for direct hash tracking
   */
  public async create(
    firstAsset: Asset | AccountAsset,
    secondAsset: Asset | AccountAsset,
    firstAmount: NumberLike,
    secondAmount: NumberLike,
    slippageTolerance: NumberLike = this.root.defaultSlippageTolerancePercent,
    historyId?: string
  ): Promise<T> {
    assert(this.root.account, Messages.connectWallet);

    const pair = this.root.account.pair;
    const api = this.root.api;
    const history = {
      ...(historyId ? { id: historyId } : {}),
      type: Operation.CreatePair,
      symbol: firstAsset.symbol,
      assetAddress: firstAsset.address,
      symbol2: secondAsset.symbol,
      asset2Address: secondAsset.address,
      amount: `${firstAmount}`,
      amount2: `${secondAmount}`,
      decimals: firstAsset.decimals,
      decimals2: secondAsset.decimals,
    };
    const params = await this.calcCreateTxParams(firstAsset, secondAsset, firstAmount, secondAmount, slippageTolerance);
    assertTransactionSigningContext(this.root);
    assert(this.root.account?.pair === pair && this.root.api === api, Messages.provideAccountPair);
    const [dexId, baseAddress, targetAddress] = params.pairCreationArgs;
    const isPairAlreadyCreated = await api.rpc.tradingPair.isPairEnabled(dexId, baseAddress, targetAddress);
    assertTransactionSigningContext(this.root);
    assert(this.root.account?.pair === pair && this.root.api === api, Messages.provideAccountPair);

    const transactions: Array<any> = [];
    assert(typeof isPairAlreadyCreated?.isTrue === 'boolean', 'Trading pair status unavailable.');
    if (!isPairAlreadyCreated.isTrue) {
      transactions.push((this.root.api.tx.tradingPair as any).register(...params.pairCreationArgs));
    }
    transactions.push(
      ...[
        (this.root.api.tx.poolXYK as any).initializePool(...params.pairCreationArgs),
        (this.root.api.tx.poolXYK as any).depositLiquidity(...params.addLiquidityArgs),
      ]
    );

    this.root.assets.addAccountAsset(targetAddress);
    return this.root.submitExtrinsic(api.tx.utility.batchAll(transactions), pair, history);
  }

  /** Calculate withdrawal bounds from the pallet output, rounding the allowed loss down to whole units. */
  private calcRemoveTxParams(
    firstAsset: Asset | AccountAsset,
    secondAsset: Asset | AccountAsset,
    desiredMarker: string,
    firstTotal: CodecString,
    secondTotal: CodecString,
    totalSupply: CodecString,
    slippageTolerance: NumberLike = this.root.defaultSlippageTolerancePercent
  ) {
    assert(this.root.account, Messages.connectWallet);

    const isChameleonPair = isChameleon(firstAsset.address, secondAsset.address);

    const poolToken = this.getInfo(isChameleonPair ? XOR.address : firstAsset.address, secondAsset.address);
    assert(poolToken && firstAsset.address !== secondAsset.address, 'Invalid withdrawal pair.');
    assert(
      [firstAsset, secondAsset, poolToken].every(
        ({ decimals }) => Number.isInteger(decimals) && decimals > 0 && decimals <= 18
      ),
      'Withdrawal requires divisible assets.'
    );
    assert([firstTotal, secondTotal, totalSupply].every(isPoolBalance), 'Invalid pool balances.');
    const desired = withdrawalUnits(desiredMarker, poolToken.decimals);
    const supply = BigInt(totalSupply);
    const desiredA = withdrawalOutput(desired, BigInt(firstTotal), supply);
    const desiredB = withdrawalOutput(desired, BigInt(secondTotal), supply);
    assert(desiredA > 0n && desiredB > 0n, 'Withdrawal must return both assets.');
    const minimumA = withdrawalMinimum(desiredA, slippageTolerance);
    const minimumB = withdrawalMinimum(desiredB, slippageTolerance);
    assert(minimumA > 0n && minimumB > 0n, 'Slippage must be between 0.01 and 10 percent.');
    const dexId = this.root.dex.getDexId(firstAsset.address);
    // The order of args is important
    return {
      args: [
        dexId,
        firstAsset.address,
        secondAsset.address,
        desired.toString(),
        minimumA.toString(),
        minimumB.toString(),
      ],
      // amountA, amountB - without slippage (for initial history)
      amountA: FPNumber.fromCodecValue(desiredA, firstAsset.decimals).toString(),
      amountB: FPNumber.fromCodecValue(desiredB, secondAsset.decimals).toString(),
    };
  }

  /**
   * Remove liquidity
   * @param firstAsset
   * @param secondAsset
   * @param desiredMarker
   * @param firstTotal getReserves()[0]
   * @param secondTotal getReserves()[1]
   * @param totalSupply Total supply coefficient, estimateTokensRetrieved()[2]
   * @param slippageTolerance Slippage tolerance coefficient (in %)
   * @param historyId optional deterministic local history id for direct hash tracking
   */
  public remove(
    firstAsset: Asset | AccountAsset,
    secondAsset: Asset | AccountAsset,
    desiredMarker: string,
    firstTotal: CodecString,
    secondTotal: CodecString,
    totalSupply: CodecString,
    slippageTolerance: NumberLike = this.root.defaultSlippageTolerancePercent,
    historyId?: string
  ): Promise<T> {
    assert(this.root.account, Messages.connectWallet);

    const params = this.calcRemoveTxParams(
      firstAsset,
      secondAsset,
      desiredMarker,
      firstTotal,
      secondTotal,
      totalSupply,
      slippageTolerance
    );
    return this.root.submitExtrinsic(
      (this.root.api.tx.poolXYK as any).withdrawLiquidity(...params.args),
      this.root.account.pair,
      {
        ...(historyId ? { id: historyId } : {}),
        type: Operation.RemoveLiquidity,
        symbol: firstAsset.symbol,
        assetAddress: firstAsset.address,
        symbol2: secondAsset.symbol,
        asset2Address: secondAsset.address,
        amount: params.amountA,
        amount2: params.amountB,
      }
    );
  }
}
