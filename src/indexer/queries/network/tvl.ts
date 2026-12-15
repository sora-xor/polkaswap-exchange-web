import type { FPNumber } from '@/lib/substrate/math';
import { readMarketPrice } from '@/lib/soraneo-wallet/src/services/indexer/marketPrice';
import { marketRequestOptions } from '@/indexer/queries/asset/batches';
import { getCurrentIndexer, type PolkaswapIndexer } from '@/lib/soraneo-wallet/src/services/indexer';
import { retryOnEmptyResult } from '@/indexer/queries/retry';
import { resolveNetworkHistorySnapshotType } from '@/indexer/queries/network/snapshotType';
import { gql } from '@urql/core';

import type {
  SnapshotTypes,
  NetworkSnapshotEntity,
  ConnectionQueryResponse,
} from '@/lib/soraneo-wallet/src/services/indexer/types';

export type ChartData = {
  timestamp: number;
  value: FPNumber | null;
};

const PolkaswapNetworkTvlQuery = gql<ConnectionQueryResponse<NetworkSnapshotEntity>>`
  query NetworkTvlQuery($after: Cursor, $type: SnapshotType, $from: Int, $to: Int) {
    data: networkSnapshots(
      after: $after
      orderBy: TIMESTAMP_DESC
      filter: {
        and: [
          { type: { equalTo: $type } }
          { timestamp: { lessThanOrEqualTo: $from } }
          { timestamp: { greaterThanOrEqualTo: $to } }
        ]
      }
    ) {
      pageInfo {
        hasNextPage
        endCursor
      }
      edges {
        node {
          timestamp
          liquidityUSD
        }
      }
    }
  }
`;

/** Keep an explicit gap if the indexer has no valid positive liquidity reading for this time. */
const parse = (node: NetworkSnapshotEntity): ChartData | null => {
  if (
    (typeof node?.timestamp !== 'string' && typeof node?.timestamp !== 'number') ||
    !/^\d+$/.test(String(node.timestamp))
  )
    return null;
  const timestamp = Number(node.timestamp) * 1000;
  if (!Number.isSafeInteger(timestamp)) return null;
  return { timestamp, value: readMarketPrice(undefined, node.liquidityUSD) };
};

/** A missing response is retryable, while a complete empty result has no observations. */
export async function fetchData(from: number, to: number, type: SnapshotTypes): Promise<ChartData[]> {
  const polkaswapIndexer = getCurrentIndexer() as PolkaswapIndexer;
  const requestType = resolveNetworkHistorySnapshotType(type);
  const data = await retryOnEmptyResult(
    async () =>
      polkaswapIndexer.services.explorer.fetchAllEntities(
        PolkaswapNetworkTvlQuery,
        { from, to, type: requestType },
        parse,
        marketRequestOptions
      ),
    (value) => !value?.length
  );

  if (!data) throw new Error('TVL query failed');
  return data.filter((item): item is ChartData => item !== null);
}
