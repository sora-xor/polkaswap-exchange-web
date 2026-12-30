import { FPNumber } from '@/lib/substrate/sdk';

import { formatAmountWithSuffix, formatDecimalPlaces, sortPools } from '@/utils';

import type { PoolData } from '@/indexer/queries/pool/pools';
import type { RegisteredAccountAsset } from '@/lib/substrate/sdk/assets/types';
import type { AccountLiquidity } from '@/lib/substrate/sdk/poolXyk/types';

export type PoolTokenRow = {
  asset: RegisteredAccountAsset;
  balance: string;
};

/** Keep sort keys and source values together until the visible page is known. */
export type PoolExploreTableItem = {
  name: string;
  baseAsset: RegisteredAccountAsset;
  targetAsset: RegisteredAccountAsset;
  priceUSD: number | null;
  apy: number;
  tvl: number | null;
  pool: PoolData;
  accountPool?: AccountLiquidity;
};

type BuildPoolTableItemsOptions = {
  pools: readonly PoolData[];
  accountLiquidity: readonly AccountLiquidity[];
  getAsset: (address?: string) => Nullable<RegisteredAccountAsset>;
};

/** Pool reserves and account balances both use the underlying token's precision. */
const formatToken = (asset: RegisteredAccountAsset, value?: string): PoolTokenRow => ({
  asset,
  balance: formatDecimalPlaces(FPNumber.fromCodecValue(value ?? 0, asset.decimals)),
});

/** Format only paginated rows. Use the original fixed-point values for display. */
export function formatPoolTableItem(item: PoolExploreTableItem, rank: number) {
  const { baseAsset, targetAsset, pool, accountPool } = item;

  return {
    rank,
    baseAsset,
    targetAsset,
    priceUSDFormatted: pool.priceUSD?.toLocaleString(FPNumber.DEFAULT_PRECISION) ?? null,
    apyFormatted: formatDecimalPlaces(pool.apy, true),
    tvlFormatted: pool.tvlUSD ? formatAmountWithSuffix(pool.tvlUSD) : null,
    poolTokens: [formatToken(baseAsset, pool.baseAssetReserves), formatToken(targetAsset, pool.targetAssetReserves)],
    accountTokens: [
      formatToken(baseAsset, accountPool?.firstBalance),
      formatToken(targetAsset, accountPool?.secondBalance),
    ],
  };
}

/** Index ordered pairs once per snapshot, keeping the first match as Array.find did. */
function indexLiquidity(accountLiquidity: readonly AccountLiquidity[]) {
  const index = new Map<string, Map<string, AccountLiquidity>>();
  for (const liquidity of accountLiquidity) {
    const { firstAddress, secondAddress } = liquidity;
    let targets = index.get(firstAddress);
    if (!targets) {
      targets = new Map();
      index.set(firstAddress, targets);
    }
    if (!targets.has(secondAddress)) targets.set(secondAddress, liquidity);
  }
  return index;
}

/** Join account positions to the current pool list before filtering and sorting. */
export function buildPoolTableItems({
  pools,
  accountLiquidity,
  getAsset,
}: BuildPoolTableItemsOptions): PoolExploreTableItem[] {
  if (!pools.length) return [];

  const positions = indexLiquidity(accountLiquidity);
  const assets = new Map<string, Nullable<RegisteredAccountAsset>>();

  /** Resolve common base assets only once per build, including absent metadata. */
  const resolveAsset = (address: string) => {
    if (!assets.has(address)) assets.set(address, getAsset(address));
    return assets.get(address);
  };

  const items: PoolExploreTableItem[] = [];
  for (const pool of pools) {
    const baseAsset = resolveAsset(pool.baseAssetId);
    const targetAsset = resolveAsset(pool.targetAssetId);
    if (!baseAsset || !targetAsset) continue;

    items.push({
      name: `${baseAsset.symbol}-${targetAsset.symbol}`,
      baseAsset,
      targetAsset,
      priceUSD: pool.priceUSD?.toNumber(FPNumber.DEFAULT_PRECISION) ?? null,
      apy: pool.apy.toNumber(),
      tvl: pool.tvlUSD?.toNumber(pool.tvlUSD.precision) ?? null,
      pool,
      accountPool: positions.get(baseAsset.address)?.get(targetAsset.address),
    });
  }

  return items.sort((a, b) =>
    sortPools(
      { baseAsset: a.baseAsset, poolAsset: a.targetAsset },
      { baseAsset: b.baseAsset, poolAsset: b.targetAsset }
    )
  );
}

/**
 * Applies the legacy Explore search semantics to pool table rows.
 */
export function filterPoolTableItems(
  items: readonly PoolExploreTableItem[],
  search: string
): readonly PoolExploreTableItem[] {
  const normalized = search.toLowerCase().trim();

  if (!normalized) return items;

  const matchesAsset = (asset?: RegisteredAccountAsset | null): boolean => {
    if (!asset) return false;
    return (
      asset.name?.toLowerCase?.().includes(normalized) ||
      asset.symbol?.toLowerCase?.().includes(normalized) ||
      asset.address?.toLowerCase?.() === normalized
    );
  };

  return items.filter((item) => {
    return (
      item.name.toLowerCase().includes(normalized) || matchesAsset(item.baseAsset) || matchesAsset(item.targetAsset)
    );
  });
}
