import { FPNumber } from '@/lib/substrate/math';
import { gql } from '@urql/core';

import { fetchSnapshotPage } from '@/indexer/queries/snapshotPage';

import type {
  PoolSnapshotEntity,
  ConnectionQueryResponse,
  ConnectionQueryResponseData,
  SnapshotTypes,
} from '@/lib/soraneo-wallet/src/services/indexer/types';

export type PoolTvlData = {
  timestamp: number;
  liquidityUSD: FPNumber;
  baseAssetReserves: FPNumber;
  targetAssetReserves: FPNumber;
};

const transformSnapshot = (item: PoolSnapshotEntity): PoolTvlData => {
  const timestamp = +item.timestamp * 1000;
  const liquidityUSD = new FPNumber(item.liquidityUSD);
  const baseAssetReserves = FPNumber.fromCodecValue(item.baseAssetReserves);
  const targetAssetReserves = FPNumber.fromCodecValue(item.targetAssetReserves);

  return {
    timestamp,
    liquidityUSD,
    baseAssetReserves,
    targetAssetReserves,
  };
};

const PolkaswapPoolTvlQuery = gql<ConnectionQueryResponse<PoolSnapshotEntity>>`
  query PolkaswapPoolPriceQuery($after: Cursor = "", $filter: PoolSnapshotFilter, $first: Int = null) {
    data: poolSnapshots(after: $after, first: $first, filter: $filter, orderBy: [TIMESTAMP_DESC]) {
      pageInfo {
        hasNextPage
        endCursor
      }
      edges {
        node {
          timestamp
          liquidityUSD
          baseAssetReserves
          targetAssetReserves
        }
      }
    }
  }
`;

/** Fetch a page of pool liquidity and reserves in descending timestamp order. */
export async function fetchPoolTvlData(
  entityId: string,
  type: SnapshotTypes,
  first?: number,
  after?: string | null
): Promise<Nullable<ConnectionQueryResponseData<PoolTvlData>>> {
  const filter = { poolId: { equalTo: entityId }, type: { equalTo: type } };
  return fetchSnapshotPage(PolkaswapPoolTvlQuery, { filter, first, after }, transformSnapshot);
}
