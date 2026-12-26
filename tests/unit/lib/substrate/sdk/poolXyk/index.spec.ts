import { BehaviorSubject, Subject, firstValueFrom } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/substrate/liquidity-proxy', () => ({
  getChameleonPools: () => ['', []],
}));

vi.mock('@/lib/substrate/sdk/poolXyk/account', () => ({
  poolAccountIdFromAssetPair: (_root: unknown, firstAddress: string, secondAddress: string) => ({
    toString: () => `pool:${firstAddress}:${secondAddress}`,
  }),
}));

import { PoolXykModule } from '@/lib/substrate/sdk/poolXyk';
import {
  checkedDepositQuote,
  depositCounterpart,
  depositMinimum,
  depositQuote,
  depositUnits,
} from '@/lib/substrate/sdk/poolXyk/deposit';
import { withdrawalMinimum, withdrawalOutput } from '@/lib/substrate/sdk/poolXyk/withdrawal';

import type { Asset } from '@/lib/substrate/sdk/assets/types';

const assetId = (code: string) => ({
  code: {
    toString: () => code,
  },
});

const some = (value: string) => ({
  isSome: true,
  value,
});

const none = () => ({
  isSome: false,
  value: null,
});

type OptionalBalance = ReturnType<typeof some> | ReturnType<typeof none>;

const poolAccount = (firstAddress: string, secondAddress: string) => `pool:${firstAddress}:${secondAddress}`;

describe('XYK deposit in reserve units', () => {
  const scale = 10n ** 18n;
  const max = (1n << 128n) - 1n;

  it('keeps representable units without accepting fractional dust, malformed amounts or overflow', () => {
    expect(depositUnits('0.00000100', 6)).toBe(1n);
    expect(depositUnits('0.1' + '0'.repeat(320), 1)).toBe(1n);
    expect(depositUnits('340282366920938463463374607431768.211455', 6)).toBe(max);
    expect(depositUnits('340282366920938463463374607431768.211456', 6)).toBe(0n);
    expect(depositUnits('0.0000011', 6)).toBe(0n);
    expect(depositUnits('0.000001', 1.5)).toBe(0n);
    expect(depositUnits('1e2', 18)).toBe(0n);
    expect(depositMinimum(max, 0.01)).toBe(max - max / 10000n);
  });

  it('truncates the counterpart product before division and rejects invalid balances', () => {
    expect(depositCounterpart(1n, scale / 10n, scale / 5n)).toBe(0n);
    expect(depositCounterpart(5n, scale / 10n, scale / 5n)).toBe(10n);
    expect(depositCounterpart(5n, 0n, scale)).toBe(0n);
    expect(depositCounterpart(max, 1n, scale)).toBe(0n);
    expect(depositCounterpart(max, max, max + 1n)).toBe(0n);
  });

  it('checks each optimal amount against its own exact minimum and rejects zero mint or overflow', () => {
    const supply = 5n * scale - 1000n;
    expect(checkedDepositQuote(scale, 2n * scale, 5n * scale, 9n * scale, supply, '10')).toEqual({
      base: scale,
      target: (18n * scale) / 10n,
      minted: scale,
      minimumBase: (9n * scale) / 10n,
      minimumTarget: (18n * scale) / 10n,
    });
    expect(checkedDepositQuote(scale, 2n * scale, 5n * scale, 9n * scale, supply, '9.99')).toBeNull();
    expect(checkedDepositQuote(2n * scale, scale, 9n * scale, 5n * scale, supply, '9.99')).toBeNull();
    expect(checkedDepositQuote(scale, scale, scale, scale, supply, '0')).toBeNull();
    expect(checkedDepositQuote(1n, 1n, scale, scale, 1n, '0.5')).toBeNull();
    expect(depositQuote(1n, 1n, scale, scale, max)).toBeNull();
    expect(depositQuote(scale, scale, max, max, supply)).toBeNull();
    expect(depositQuote(max, scale, 1n, scale, supply)).toBeNull();
  });
});

describe('XYK withdrawal in reserve units', () => {
  it('excludes locked liquidity only on the final burn and rejects out-of-range balances', () => {
    const max = (1n << 128n) - 1n;
    expect(withdrawalOutput(max, max, max)).toBe(max);
    expect(withdrawalOutput(10n ** 18n, 100n, 2n * 10n ** 18n)).toBe(49n);
    expect(withdrawalOutput(1n, 1n, 0n)).toBe(0n);
    expect(withdrawalOutput(0n, 1n, 1n)).toBe(0n);
    expect(withdrawalOutput(1n, max + 1n, 1n)).toBe(0n);
    expect(withdrawalOutput(max, max, max + 1n)).toBe(0n);
  });

  it('does not round a fractional loss up or accept slippage outside the configured range', () => {
    expect(withdrawalMinimum(101n, 0.5)).toBe(101n);
    expect(withdrawalMinimum(10n ** 20n, '0.010000000000000001')).toBe(99_989_999_999_999_999_999n);
    expect(withdrawalMinimum(1n << 128n, '0.5')).toBe(0n);
    expect(withdrawalMinimum(100n, '10.0000000000000000001')).toBe(0n);
  });
});

describe('substrate sdk poolXyk account liquidity subscriptions', () => {
  let accountPools$: Subject<Array<Array<ReturnType<typeof assetId>>>>;
  let poolProviders: Map<string, BehaviorSubject<OptionalBalance>>;
  let totalIssuances: Map<string, BehaviorSubject<OptionalBalance>>;
  let reserves: Map<string, BehaviorSubject<[string, string]>>;

  beforeEach(() => {
    accountPools$ = new Subject();
    poolProviders = new Map();
    totalIssuances = new Map();
    reserves = new Map();
  });

  const getProviderSubject = (account: string) => {
    if (!poolProviders.has(account)) {
      poolProviders.set(account, new BehaviorSubject<OptionalBalance>(some('10')));
    }
    return poolProviders.get(account)!;
  };

  const getTotalSupplySubject = (account: string) => {
    if (!totalIssuances.has(account)) {
      totalIssuances.set(account, new BehaviorSubject<OptionalBalance>(some('100')));
    }
    return totalIssuances.get(account)!;
  };

  const getReservesSubject = (firstAddress: string, secondAddress: string) => {
    const key = `${firstAddress}:${secondAddress}`;
    if (!reserves.has(key)) {
      reserves.set(key, new BehaviorSubject<[string, string]>(['100', '200']));
    }
    return reserves.get(key)!;
  };

  const createPoolXykModule = (accountPair = { address: 'account-address' }) =>
    new PoolXykModule({
      account: {
        pair: accountPair,
      },
      accountPair,
      apiRx: {
        query: {
          poolXYK: {
            accountPools: {
              multi: vi.fn(() => accountPools$),
            },
            poolProviders: vi.fn((account: string) => getProviderSubject(account)),
            totalIssuances: vi.fn((account: string) => getTotalSupplySubject(account)),
            reserves: vi.fn((firstAddress: string, secondAddress: string) =>
              getReservesSubject(firstAddress, secondAddress)
            ),
          },
        },
      },
      dex: {
        baseAssetsIds: ['base'],
      },
    } as any);

  const emitAccountPools = (targets: string[]) => {
    accountPools$.next([targets.map(assetId)]);
  };

  it('preserves reserve units and never reports failed reads as an empty pool', async () => {
    const poolXyk = createPoolXykModule();
    const reserves = getReservesSubject('base', 'quote');
    const read = () => firstValueFrom(poolXyk.getReservesObservable('base', 'quote'));
    await expect(read()).resolves.toEqual(['100', '200']);
    for (const invalid of [[], ['1'], ['1', '-2'], ['0', ''], ['0', '0.1'], ['1', (1n << 128n).toString()]]) {
      reserves.next(invalid as [string, string]);
      await expect(read()).rejects.toThrow();
    }
    const supply = getTotalSupplySubject(poolAccount('base', 'quote'));
    supply.next(none());
    await expect(firstValueFrom(poolXyk.getTotalSupplyObservable('base', 'quote'))).resolves.toBeNull();
    supply.next({} as OptionalBalance);
    await expect(firstValueFrom(poolXyk.getTotalSupplyObservable('base', 'quote'))).rejects.toThrow();
  });

  it('keeps nominal account holdings in whole reserve units even for tiny LP balances', async () => {
    const poolXyk = createPoolXykModule();
    vi.spyOn(poolXyk, 'getReservesObservable').mockReturnValue(new BehaviorSubject<[string, string]>(['10', '20']));
    vi.spyOn(poolXyk, 'getAccountPoolBalanceObservable').mockReturnValue(new BehaviorSubject('1'));
    vi.spyOn(poolXyk, 'getTotalSupplyObservable').mockReturnValue(new BehaviorSubject('3'));
    const discovery = poolXyk.getUserPoolsSubscription();
    try {
      const loaded = firstValueFrom(poolXyk.accountLiquidityLoaded!);
      emitAccountPools(['quote']);
      await loaded;
      expect(poolXyk.accountLiquidity[0]).toMatchObject({ firstBalance: '3', secondBalance: '6' });
      expect(poolXyk.estimateTokensRetrieved('1', '1000001', '101', '3', 6, 0)).toEqual(['333333', '33', '3']);
    } finally {
      discovery.unsubscribe();
      poolXyk.clearAccountLiquidity();
    }
  });

  it('keeps the LP subscription when a deposit balance arrives before the updated supply', async () => {
    const poolXyk = createPoolXykModule();
    const account = poolAccount('base', 'quote');
    const discovery = poolXyk.getUserPoolsSubscription();
    try {
      const loaded = firstValueFrom(poolXyk.accountLiquidityLoaded!);
      emitAccountPools(['quote']);
      await loaded;
      getProviderSubject(account).next(some('150'));
      getTotalSupplySubject(account).next(some('300'));
      expect(poolXyk.accountLiquidity[0]).toMatchObject({ poolShare: '50' });
    } finally {
      discovery.unsubscribe();
      poolXyk.clearAccountLiquidity();
    }
  });

  it('preserves existing liquidity rows when discovery emits a partial pool list', async () => {
    const poolXyk = createPoolXykModule();

    poolXyk.getUserPoolsSubscription();

    const initialLoad = firstValueFrom(poolXyk.accountLiquidityLoaded!);
    emitAccountPools(['quote-a', 'quote-b']);
    await initialLoad;

    expect(poolXyk.accountLiquidity.map(({ firstAddress, secondAddress }) => [firstAddress, secondAddress])).toEqual([
      ['base', 'quote-a'],
      ['base', 'quote-b'],
    ]);

    const partialDiscoveryUpdate = firstValueFrom(poolXyk.updated);
    emitAccountPools(['quote-b']);
    await partialDiscoveryUpdate;

    expect(poolXyk.accountLiquidity.map(({ firstAddress, secondAddress }) => [firstAddress, secondAddress])).toEqual([
      ['base', 'quote-a'],
      ['base', 'quote-b'],
    ]);

    const providerBalanceUpdate = firstValueFrom(poolXyk.updated);
    getProviderSubject(poolAccount('base', 'quote-a')).next(none());
    await providerBalanceUpdate;

    expect(poolXyk.accountLiquidity.map(({ firstAddress, secondAddress }) => [firstAddress, secondAddress])).toEqual([
      ['base', 'quote-b'],
    ]);
  });

  it('cancels pending LP balances before the first emission when the account changes', async () => {
    const pair = { address: 'account-a' };
    const poolXyk = createPoolXykModule(pair);
    const oldBalance = new Subject<string>();
    vi.spyOn(poolXyk, 'getAccountPoolBalanceObservable').mockReturnValueOnce(oldBalance);
    const discoveryA = poolXyk.getUserPoolsSubscription();
    emitAccountPools(['quote-a']);
    expect(oldBalance.observed).toBe(true);

    poolXyk.clearAccountLiquidity();
    pair.address = 'account-b';
    expect(oldBalance.observed).toBe(false);
    const discoveryB = poolXyk.getUserPoolsSubscription();
    const readyB = vi.fn();
    poolXyk.accountLiquidityLoaded!.subscribe(readyB);
    await Promise.resolve();
    await Promise.resolve();
    expect(readyB).not.toHaveBeenCalled();
    expect(poolXyk.accountLiquidity).toEqual([]);

    const loadedB = firstValueFrom(poolXyk.accountLiquidityLoaded!);
    emitAccountPools(['quote-b']);
    await loadedB;
    expect(poolXyk.accountLiquidity.map(({ secondAddress }) => secondAddress)).toEqual(['quote-b']);
    pair.address = 'account-a';
    const discoveryA2 = poolXyk.getUserPoolsSubscription();
    const loadedA2 = firstValueFrom(poolXyk.accountLiquidityLoaded!);
    emitAccountPools(['quote-c']);
    await loadedA2;
    oldBalance.next('999');
    expect(poolXyk.accountLiquidity.map(({ secondAddress }) => secondAddress)).toEqual(['quote-c']);
    discoveryA.unsubscribe();
    discoveryB.unsubscribe();
    discoveryA2.unsubscribe();
    poolXyk.clearAccountLiquidity();
  });

  it('keeps discovery loading until shared pending pool balance subscriptions emit', async () => {
    const poolXyk = createPoolXykModule();
    const balance = new Subject<string>();
    vi.spyOn(poolXyk, 'getAccountPoolBalanceObservable').mockReturnValueOnce(balance);
    const discovery = poolXyk.getUserPoolsSubscription();
    const ready = vi.fn();
    poolXyk.accountLiquidityLoaded!.subscribe(ready);
    emitAccountPools(['quote-a']);
    emitAccountPools(['quote-a']);
    await Promise.resolve();
    await Promise.resolve();
    expect(ready).not.toHaveBeenCalled();

    const loaded = firstValueFrom(poolXyk.accountLiquidityLoaded!);
    balance.next('10');
    await loaded;
    expect(poolXyk.accountLiquidity).toHaveLength(1);
    discovery.unsubscribe();
    poolXyk.clearAccountLiquidity();
  });

  it.each(['error', 'complete'] as const)(
    'rejects readiness when a pool balance stream ends with %s before loading',
    async (ending) => {
      const poolXyk = createPoolXykModule();
      const balance = new Subject<string>();
      vi.spyOn(poolXyk, 'getAccountPoolBalanceObservable').mockReturnValueOnce(balance);
      const discovery = poolXyk.getUserPoolsSubscription();
      const loaded = firstValueFrom(poolXyk.accountLiquidityLoaded!);
      const failedLoad = expect(loaded).rejects.toThrow(ending === 'error' ? 'RPC failed' : 'before its first balance');
      emitAccountPools(['quote-a']);
      if (ending === 'error') balance.error(new Error('RPC failed'));
      else balance.complete();
      await failedLoad;
      expect(balance.observed).toBe(false);
      expect(poolXyk.accountLiquidity).toEqual([]);
      discovery.unsubscribe();
    }
  );

  it('clears cached LP rows when subscribing for a different account without a prior logout', async () => {
    const pair = { address: 'account-a' };
    const poolXyk = createPoolXykModule(pair);
    const discoveryA = poolXyk.getUserPoolsSubscription();
    const loadedA = firstValueFrom(poolXyk.accountLiquidityLoaded!);
    emitAccountPools(['quote-a']);
    await loadedA;
    expect(poolXyk.accountLiquidity).toHaveLength(1);

    pair.address = 'account-b';
    const discoveryB = poolXyk.getUserPoolsSubscription();
    expect(poolXyk.accountLiquidity).toEqual([]);
    const loadedB = firstValueFrom(poolXyk.accountLiquidityLoaded!);
    emitAccountPools([]);
    await loadedB;
    expect(poolXyk.accountLiquidity).toEqual([]);
    discoveryA.unsubscribe();
    discoveryB.unsubscribe();
  });

  it('estimates minted pool tokens using each reserve asset precision', () => {
    const poolXyk = createPoolXykModule();
    const firstAsset: Asset = {
      address: 'base',
      symbol: 'BASE',
      name: 'Base',
      decimals: 12,
      isMintable: false,
    };
    const secondAsset: Asset = {
      address: 'quote',
      symbol: 'QUOTE',
      name: 'Quote',
      decimals: 18,
      isMintable: false,
    };

    const [minted, totalSupply] = poolXyk.estimatePoolTokensMinted(
      firstAsset,
      secondAsset,
      '0.5',
      '1',
      '1000000000000',
      '1000000000000000000',
      '100000000000000000000'
    );

    expect(minted).toBe('50000000000000000000');
    expect(totalSupply).toBe('100000000000000000000');
  });
});

describe('PoolXykModule execution history', () => {
  const firstAsset = { address: 'base', symbol: 'BASE', decimals: 18 } as Asset;
  const secondAsset = { address: 'quote', symbol: 'QUOTE', decimals: 18 } as Asset;
  const sixDecimals = { ...secondAsset, decimals: 6 };

  const createExecutionModule = () => {
    const pair = { address: 'signer-address' };
    const submitExtrinsic = vi.fn().mockResolvedValue(undefined);
    const depositExtrinsic = { kind: 'deposit' };
    const withdrawExtrinsic = { kind: 'withdraw' };
    const withdrawLiquidity = vi.fn(() => withdrawExtrinsic);
    const depositLiquidity = vi.fn(() => depositExtrinsic);
    const root = {
      account: { pair },
      defaultSlippageTolerancePercent: 0.5,
      dex: { baseAssetsIds: ['base'], poolBaseAssetsIds: ['base'], getDexId: () => 0 },
      api: {
        query: { poolXYK: { properties: vi.fn(async () => none()) } },
        rpc: { tradingPair: { isPairEnabled: vi.fn(async () => ({ isTrue: false })) } },
        tx: {
          tradingPair: { register: vi.fn(() => 'register') },
          utility: { batchAll: vi.fn((calls: unknown[]) => calls) },
          poolXYK: {
            initializePool: vi.fn(() => 'initialize'),
            depositLiquidity,
            withdrawLiquidity,
          },
        },
      },
      assets: { addAccountAsset: vi.fn() },
      submitExtrinsic,
    };
    const poolXyk = new PoolXykModule(root as never);

    return {
      poolXyk,
      root,
      pair,
      submitExtrinsic,
      depositExtrinsic,
      depositLiquidity,
      withdrawExtrinsic,
      withdrawLiquidity,
    };
  };

  it('computes initial issuance from each codec square root before subtracting the locked units', () => {
    const { poolXyk } = createExecutionModule();
    expect(poolXyk.estimatePoolTokensMinted(sixDecimals, firstAsset, '7.000001', '2', '0', '0', '0')).toEqual([
      '3741657653034',
    ]);
  });

  it('quotes existing pools with locked liquidity and truncated fixed-point products', () => {
    const { poolXyk } = createExecutionModule();
    expect(
      poolXyk.estimatePoolTokensMinted(
        firstAsset,
        sixDecimals,
        '2',
        '4',
        '5000000000000000000',
        '9000000',
        '99999999999000'
      )
    ).toEqual(['40000000000000', '99999999999000']);
    expect(
      poolXyk.estimatePoolTokensMinted(
        firstAsset,
        sixDecimals,
        '2',
        '4',
        '5000000000000000000',
        '9000000',
        '99999999990'
      )
    ).toEqual(['0', '99999999990']);
  });

  it('returns no mint for malformed reserves, impossible supply or incomplete amounts without throwing', () => {
    const { poolXyk } = createExecutionModule();
    for (const [amount, a, b, supply] of [
      ['1', 'unknown', '0', '0'],
      ['1', '0', '3', '7'],
      ['1', '0', '0', '5'],
      ['', '0', '0', '0'],
      ['0.000699999999999999', '0', '0', '0'],
    ]) {
      expect(poolXyk.estimatePoolTokensMinted(firstAsset, sixDecimals, amount, '1', a, b, supply)[0]).toBe('0');
    }
  });

  it.each(['add', 'create'] as const)(
    'keeps reversed %s arguments, minima and history tied to the right asset',
    async (method) => {
      const { poolXyk, root, depositLiquidity, submitExtrinsic, pair, depositExtrinsic } = createExecutionModule();
      await poolXyk[method](sixDecimals, firstAsset, '0.000101', '1000', '0.57', 'intent');
      expect(depositLiquidity).toHaveBeenCalledWith(
        0,
        'base',
        'quote',
        '1000000000000000000000',
        '101',
        '994300000000000000000',
        '101'
      );
      expect(root.assets.addAccountAsset).toHaveBeenCalledWith('quote');
      expect(submitExtrinsic).toHaveBeenCalledWith(
        method === 'add' ? depositExtrinsic : ['register', 'initialize', depositExtrinsic],
        pair,
        expect.objectContaining({
          id: 'intent',
          assetAddress: 'quote',
          amount: '0.000101',
          decimals: 6,
          asset2Address: 'base',
          amount2: '1000',
          decimals2: 18,
        })
      );
    }
  );

  it.each([
    { amount: '0' },
    { amount: '-1' },
    { amount: '1,000' },
    { amount: '1e-3' },
    { amount: '1.0000001' },
    { amount: '340282366920938463463374607431768.211456' },
    { decimals: 0 },
    { decimals: 19 },
    { address: 'base' },
    { tolerance: '0' },
    { tolerance: '10.01' },
    { tolerance: 'NaN' },
  ])('rejects invalid deposit parameters before adding assets or signing %j', async (overrides) => {
    const { poolXyk, root, depositLiquidity, submitExtrinsic } = createExecutionModule();
    const { amount, decimals, tolerance, address } = {
      amount: '1',
      decimals: 6,
      tolerance: '0.5',
      address: 'quote',
      ...overrides,
    };
    const target = { ...secondAsset, decimals, address };
    expect(() => poolXyk.add(firstAsset, target, '1', amount, tolerance)).toThrow();
    await expect(poolXyk.create(firstAsset, target, '1', amount, tolerance)).rejects.toThrow();
    expect(root.assets.addAccountAsset).not.toHaveBeenCalled();
    expect(depositLiquidity).not.toHaveBeenCalled();
    expect(submitExtrinsic).not.toHaveBeenCalled();
  });

  it('enforces the first funding minimum on creation without blocking small top-ups', async () => {
    const { poolXyk, submitExtrinsic } = createExecutionModule();
    await expect(poolXyk.create(firstAsset, sixDecimals, '0.00069', '1')).rejects.toThrow();
    await poolXyk.add(firstAsset, sixDecimals, '0.00069', '1');
    await poolXyk.create(firstAsset, sixDecimals, '0.0007', '1');
    expect(submitExtrinsic).toHaveBeenCalledTimes(2);
  });

  it.each(['properties', 'enabled'])('rejects an indeterminate %s response before creating a pool', async (missing) => {
    const { poolXyk, root, submitExtrinsic, depositLiquidity } = createExecutionModule();
    if (missing === 'properties') root.api.query.poolXYK.properties.mockResolvedValue({} as ReturnType<typeof none>);
    else root.api.rpc.tradingPair.isPairEnabled.mockResolvedValue({} as { isTrue: boolean });
    await expect(poolXyk.create(firstAsset, sixDecimals, '1', '2')).rejects.toThrow();
    expect(root.assets.addAccountAsset).not.toHaveBeenCalled();
    expect(depositLiquidity).not.toHaveBeenCalled();
    expect(submitExtrinsic).not.toHaveBeenCalled();
  });

  it.each(['account', 'network'])('cancels creation when the %s changes during pair checks', async (change) => {
    const { poolXyk, root, depositLiquidity, submitExtrinsic } = createExecutionModule();
    if (change === 'account') {
      root.api.rpc.tradingPair.isPairEnabled.mockImplementation(async () => {
        root.account.pair = { address: 'another-signer' };
        return { isTrue: true };
      });
    } else {
      root.api.query.poolXYK.properties.mockImplementation(async () => {
        root.api = { ...root.api };
        return none();
      });
    }
    await expect(poolXyk.create(firstAsset, sixDecimals, '1', '2')).rejects.toThrow();
    expect(root.assets.addAccountAsset).not.toHaveBeenCalled();
    expect(depositLiquidity).not.toHaveBeenCalled();
    expect(submitExtrinsic).not.toHaveBeenCalled();
  });

  it('uses a caller-provided history id when adding liquidity', async () => {
    const { poolXyk, pair, submitExtrinsic, depositExtrinsic } = createExecutionModule();

    await poolXyk.add(firstAsset, secondAsset, '1', '2', '0.5', 'intent-add');

    expect(submitExtrinsic).toHaveBeenCalledWith(
      depositExtrinsic,
      pair,
      expect.objectContaining({ id: 'intent-add', type: expect.anything() })
    );
  });

  it('uses a caller-provided history id when removing liquidity', async () => {
    const { poolXyk, pair, submitExtrinsic, withdrawExtrinsic } = createExecutionModule();

    await poolXyk.remove(firstAsset, secondAsset, '0.00000000000000003', '10', '20', '30', '0.5', 'intent-remove');

    expect(submitExtrinsic).toHaveBeenCalledWith(
      withdrawExtrinsic,
      pair,
      expect.objectContaining({ id: 'intent-remove', type: expect.anything() })
    );
  });

  it('uses each reserve precision for partial withdrawal minima and history, including locked liquidity', async () => {
    const { poolXyk, submitExtrinsic, withdrawLiquidity } = createExecutionModule();
    await poolXyk.remove(
      { ...firstAsset, decimals: 6 },
      { ...secondAsset, decimals: 8 },
      '1',
      '246913578',
      '15308642',
      '2000000000000000000'
    );
    expect(withdrawLiquidity).toHaveBeenCalledWith(0, 'base', 'quote', '1000000000000000000', '122839505', '7616049');
    expect(submitExtrinsic).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ amount: '123.456788', amount2: '0.0765432' })
    );
  });

  it('rounds the partial fixed-point product down before dividing and keeps a minimum of one unit', async () => {
    const { poolXyk, withdrawLiquidity } = createExecutionModule();
    await poolXyk.remove(firstAsset, secondAsset, '0.1', '101', '21', '1000000000000000000', '10');
    expect(withdrawLiquidity).toHaveBeenCalledWith(0, 'base', 'quote', '100000000000000000', '9', '1');
  });

  it('returns the full reserves on the last burn and computes the exact permitted loss', async () => {
    const { poolXyk, withdrawLiquidity, submitExtrinsic } = createExecutionModule();
    await poolXyk.remove(firstAsset, secondAsset, '1', '1000000000000000000000', '1', '1000000000000000000', '0.57');
    expect(withdrawLiquidity).toHaveBeenCalledWith(
      0,
      'base',
      'quote',
      '1000000000000000000',
      '994300000000000000000',
      '1'
    );
    expect(submitExtrinsic).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ amount: '1000', amount2: '0.000000000000000001' })
    );
  });

  it('supports the minimum slippage percentage at the u128 reserve limit', async () => {
    const { poolXyk, withdrawLiquidity } = createExecutionModule();
    await poolXyk.remove(
      firstAsset,
      secondAsset,
      '1',
      ((1n << 128n) - 1n).toString(),
      '10000',
      '1000000000000000000',
      '0.01'
    );
    expect(withdrawLiquidity).toHaveBeenCalledWith(
      0,
      'base',
      'quote',
      '1000000000000000000',
      '340248338684246369617028269971025034634',
      '9999'
    );
  });

  it.each([
    { marker: '0' },
    { marker: '-1' },
    { marker: '1,2' },
    { marker: '1e-2' },
    { marker: '1.0000000000000000001' },
    { marker: '1.000000000000000001' },
    { marker: '0.000000000000000001' },
    { supply: '0' },
    { supply: 'unknown' },
    { reserve: '1000.5' },
    { reserve: '0' },
    { reserve: (1n << 128n).toString() },
    { decimals: 0 },
    { decimals: 19 },
    { tolerance: '0.009' },
    { tolerance: '10.01' },
    { tolerance: 'NaN' },
    { tolerance: '1e-1' },
  ])('rejects an invalid withdrawal before building a transaction %j', (overrides) => {
    const { poolXyk, withdrawLiquidity, submitExtrinsic } = createExecutionModule();
    const { marker, reserve, supply, tolerance, decimals } = {
      marker: '1',
      reserve: '1000000',
      supply: '1000000000000000000',
      tolerance: '0.01',
      decimals: 6,
      ...overrides,
    };
    expect(() =>
      poolXyk.remove(firstAsset, { ...secondAsset, decimals }, marker, '100', reserve, supply, tolerance)
    ).toThrow();
    expect(withdrawLiquidity).not.toHaveBeenCalled();
    expect(submitExtrinsic).not.toHaveBeenCalled();
  });
});
