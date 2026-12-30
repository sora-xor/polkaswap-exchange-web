import { FPNumber } from '@/lib/substrate/sdk';
import { describe, expect, it, vi } from 'vitest';

const formatDecimalPlacesMock = vi.hoisted(() =>
  vi.fn((value, asPercent?: boolean) => {
    if (value instanceof FPNumber) {
      const num = value.toNumber();
      return asPercent ? `${num * 100}%` : num.toString();
    }
    return typeof value === 'number' ? value.toString() : (value ?? '').toString();
  })
);
const formatAmountWithSuffixMock = vi.hoisted(() =>
  vi.fn((value) => ({
    amount: value instanceof FPNumber ? value.toNumber().toString() : String(value ?? 0),
    suffix: '',
  }))
);
const sortPoolsMock = vi.hoisted(() =>
  vi.fn(
    (
      a: { baseAsset: { symbol: string }; poolAsset: { symbol: string } },
      b: { baseAsset: { symbol: string }; poolAsset: { symbol: string } }
    ) => {
      const nameA = `${a.baseAsset.symbol}-${a.poolAsset.symbol}`;
      const nameB = `${b.baseAsset.symbol}-${b.poolAsset.symbol}`;
      return nameA.localeCompare(nameB);
    }
  )
);

vi.mock('@/utils', () => ({
  formatDecimalPlaces: formatDecimalPlacesMock,
  formatAmountWithSuffix: formatAmountWithSuffixMock,
  sortPools: sortPoolsMock,
}));
import type { PoolData } from '@/indexer/queries/pool/pools';
import type { RegisteredAccountAsset } from '@/lib/substrate/sdk/assets/types';
import type { AccountLiquidity } from '@/lib/substrate/sdk/poolXyk/types';
import {
  buildPoolTableItems,
  filterPoolTableItems,
  formatPoolTableItem,
  type PoolExploreTableItem,
} from '@/features/explore/lib/poolsTable';

const createAsset = (address: string, symbol: string): RegisteredAccountAsset =>
  ({
    address,
    symbol,
    name: symbol,
    decimals: 18,
    balance: { transferable: '0' },
    externalAddress: address,
    externalBalance: '0',
    externalDecimals: 18,
  }) as RegisteredAccountAsset;

const mockAccountLiquidity: AccountLiquidity[] = [
  {
    address: 'lp',
    balance: '0',
    firstAddress: 'base',
    firstBalance: '500000000000000000',
    secondAddress: 'target',
    secondBalance: '900000000000000000',
    poolShare: '1',
    reserveA: '1',
    reserveB: '1',
    totalSupply: '1',
  } as AccountLiquidity,
];

const mockPools: PoolData[] = [
  {
    baseAssetId: 'base',
    targetAssetId: 'target',
    baseAssetReserves: '1000000000000000000',
    targetAssetReserves: '2000000000000000000',
    priceUSD: new FPNumber(2),
    tvlUSD: new FPNumber(7),
    apy: new FPNumber(0.25),
  },
  {
    baseAssetId: 'missing',
    targetAssetId: 'target',
    baseAssetReserves: '0',
    targetAssetReserves: '0',
    priceUSD: new FPNumber(1),
    tvlUSD: null,
    apy: new FPNumber(0),
  },
];

describe('poolsTable helpers', () => {
  it('normalises pools into table rows and marks account liquidity entries', () => {
    const baseAsset = createAsset('base', 'BAS');
    const targetAsset = createAsset('target', 'TAR');
    const getAsset = (address?: string) => {
      if (address === 'base') return baseAsset;
      if (address === 'target') return targetAsset;
      return null;
    };

    const items = buildPoolTableItems({
      pools: mockPools,
      accountLiquidity: mockAccountLiquidity,
      getAsset,
    });

    expect(items).toHaveLength(1);
    const [row] = items;
    expect(row.name).toBe('BAS-TAR');
    expect(row.baseAsset).toBe(baseAsset);
    expect(row.targetAsset).toBe(targetAsset);
    expect(row.priceUSD).toBe(2);
    expect(row.apy).toBeCloseTo(0.25);
    expect(row.tvl).toBe(7);
    expect(row.accountPool).toBe(mockAccountLiquidity[0]);
    const formatted = formatPoolTableItem(row, 11);
    expect(formatted.rank).toBe(11);
    expect(formatted.poolTokens[0]?.asset).toBe(baseAsset);
    expect(formatted.poolTokens[1]?.asset).toBe(targetAsset);
    expect(formatDecimalPlacesMock).toHaveBeenCalledWith(FPNumber.fromCodecValue(mockAccountLiquidity[0].firstBalance));
  });

  it('uses each token’s chain precision for account liquidity as well as pool reserves', () => {
    const base = { ...createAsset('base', 'BAS'), decimals: 6 };
    const target = { ...createAsset('target', 'TAR'), decimals: 0 };
    const [row] = buildPoolTableItems({
      pools: [{ ...mockPools[0], baseAssetReserves: '5000000', targetAssetReserves: '12' }],
      accountLiquidity: [{ ...mockAccountLiquidity[0], firstBalance: '1250000', secondBalance: '3' }],
      getAsset: (address) => (address === 'base' ? base : target),
    });

    const formatted = formatPoolTableItem(row, 1);
    expect(formatted.poolTokens.map(({ balance }) => balance)).toEqual(['5', '12']);
    expect(formatted.accountTokens.map(({ balance }) => balance)).toEqual(['1.25', '3']);
  });

  it('preserves pair order and the first matching position, including when the base is shared', () => {
    const [position] = mockAccountLiquidity;
    const [pool] = mockPools;
    const rows = buildPoolTableItems({
      pools: [pool, { ...pool, targetAssetId: 'other' }, { ...pool, baseAssetId: 'target', targetAssetId: 'base' }],
      accountLiquidity: [position, { ...position, firstBalance: '0' }, { ...position, secondAddress: 'other' }],
      getAsset: (address = '') => createAsset(address, address),
    });

    expect(rows.map((row) => [row.name, row.accountPool?.secondAddress])).toEqual([
      ['base-other', 'other'],
      ['base-target', 'target'],
      ['target-base', undefined],
    ]);
    expect(rows[1].accountPool).toBe(position);
    expect(formatPoolTableItem(rows[2], 3).accountTokens.map((token) => token.balance)).toEqual(['0', '0']);
  });

  it('reads each position and each distinct asset once per snapshot and defers display formatting', () => {
    const size = 100;
    const getAsset = vi.fn((address = '') => createAsset(address, address));
    const readBase = vi.fn(() => 'base');
    const pools = Array.from({ length: size }, (_, index) => ({ ...mockPools[0], targetAssetId: String(index) }));
    const accountLiquidity = pools.map(({ targetAssetId }) => ({
      ...mockAccountLiquidity[0],
      get firstAddress() {
        return readBase();
      },
      secondAddress: targetAssetId,
    }));

    formatDecimalPlacesMock.mockClear();
    formatAmountWithSuffixMock.mockClear();
    const rows = buildPoolTableItems({ pools, accountLiquidity, getAsset });
    expect(rows).toHaveLength(size);
    expect(readBase).toHaveBeenCalledTimes(size);
    expect(getAsset).toHaveBeenCalledTimes(size + 1);
    expect(formatDecimalPlacesMock).not.toHaveBeenCalled();
    expect(formatAmountWithSuffixMock).not.toHaveBeenCalled();

    const [updated] = buildPoolTableItems({ pools: [pools[0]], accountLiquidity: [], getAsset });
    expect(updated.accountPool).toBeUndefined();
    expect(getAsset).toHaveBeenCalledTimes(size + 3);
  });

  it('keeps unavailable quotes distinct from true zero on the displayed page', () => {
    const pools = [
      { ...mockPools[0], priceUSD: null, tvlUSD: null },
      { ...mockPools[0], priceUSD: FPNumber.ZERO, tvlUSD: FPNumber.ZERO },
    ];
    const rows = buildPoolTableItems({
      pools,
      accountLiquidity: [],
      getAsset: (address = '') => createAsset(address, address),
    });
    expect(formatPoolTableItem(rows[0], 1)).toMatchObject({ priceUSDFormatted: null, tvlFormatted: null });
    expect(formatPoolTableItem(rows[1], 2)).toMatchObject({ priceUSDFormatted: '0', tvlFormatted: { amount: '0' } });
  });

  it('filters pool rows by name and token metadata', () => {
    const asset = createAsset('base', 'BAS');
    const otherAsset = createAsset('other', 'OTR');
    const items: PoolExploreTableItem[] = [
      {
        name: 'BAS-AAA',
        baseAsset: asset,
        targetAsset: otherAsset,
        priceUSD: 0,
        apy: 0,
        tvl: 0,
        pool: mockPools[0],
      },
      {
        name: 'XYZ',
        baseAsset: otherAsset,
        targetAsset: asset,
        priceUSD: 0,
        apy: 0,
        tvl: 0,
        pool: mockPools[0],
      },
    ];

    expect(filterPoolTableItems(items, 'bas')).toHaveLength(2);
    expect(filterPoolTableItems(items, 'xyz')).toHaveLength(1);
    expect(filterPoolTableItems(items, 'OTR')).toHaveLength(2);
    expect(filterPoolTableItems(items, 'other')).toHaveLength(2);
    expect(filterPoolTableItems(items, 'zzz')).toHaveLength(0);
  });
});
