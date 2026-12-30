import { gql } from '@urql/core';

import { fetchSnapshotPage } from '@/indexer/queries/snapshotPage';

import type { OCLH, SnapshotItem } from '@/types/chart';

import type {
  PoolSnapshotEntity,
  ConnectionQueryResponse,
  ConnectionQueryResponseData,
  SnapshotTypes,
} from '@/lib/soraneo-wallet/src/services/indexer/types';

const preparePriceData = (item: PoolSnapshotEntity): OCLH => {
  const { open, close, low, high } = item.priceUSD;

  return [+open, +close, +low, +high];
};

const transformSnapshot = (item: PoolSnapshotEntity): SnapshotItem => {
  const timestamp = +item.timestamp * 1000;
  const price = preparePriceData(item);
  const volume = +item.volumeUSD;
  const baseVolume = BigInt(item.baseAssetVolume);
  const targetVolume = BigInt(item.targetAssetVolume);

  return { timestamp, price, volume, baseVolume, targetVolume };
};

const PolkaswapPoolPriceQuery = gql<ConnectionQueryResponse<PoolSnapshotEntity>>`
  query PolkaswapPoolPriceQuery($after: Cursor = "", $filter: PoolSnapshotFilter, $first: Int = null) {
    data: poolSnapshots(after: $after, first: $first, filter: $filter, orderBy: [TIMESTAMP_DESC]) {
      pageInfo {
        hasNextPage
        endCursor
      }
      edges {
        node {
          timestamp
          priceUSD
          volumeUSD
          baseAssetVolume
          targetAssetVolume
        }
      }
    }
  }
`;

/** Fetch a page of pool prices in descending timestamp order. */
export async function fetchPoolPriceData(
  entityId: string,
  type: SnapshotTypes,
  first?: number,
  after?: string | null
): Promise<Nullable<ConnectionQueryResponseData<SnapshotItem>>> {
  const filter = { poolId: { equalTo: entityId }, type: { equalTo: type } };
  return fetchSnapshotPage(PolkaswapPoolPriceQuery, { filter, first, after }, transformSnapshot);
}
