import { FPNumber } from '@/lib/substrate/math';
import { gql } from '@urql/core';

import { fetchSnapshotPage } from '@/indexer/queries/snapshotPage';

import type {
  AccountLiquiditySnapshotEntity,
  ConnectionQueryResponse,
  ConnectionQueryResponseData,
} from '@/lib/soraneo-wallet/src/services/indexer/types';

type LiquidityItem = {
  timestamp: number;
  poolTokens: FPNumber;
  liquidityUSD: FPNumber;
};

const transformSnapshot = (item: AccountLiquiditySnapshotEntity): LiquidityItem => {
  const timestamp = +item.timestamp * 1000;
  const poolTokens = FPNumber.fromCodecValue(item.poolTokens);
  const liquidityUSD = new FPNumber(item.liquidityUSD);

  return { timestamp, poolTokens, liquidityUSD };
};

const PolkaswapAccountLiquiditySnapshotsQuery = gql<ConnectionQueryResponse<AccountLiquiditySnapshotEntity>>`
  query PolkaswapAccountLiquiditySnapshotsQuery(
    $after: Cursor = ""
    $first: Int = null
    $filter: AccountLiquiditySnapshotFilter
  ) {
    data: accountLiquiditySnapshots(after: $after, first: $first, filter: $filter, orderBy: [TIMESTAMP_DESC]) {
      pageInfo {
        hasNextPage
        endCursor
      }
      edges {
        node {
          timestamp
          poolTokens
          liquidityUSD
        }
      }
    }
  }
`;

/** Fetch a page of account liquidity in descending timestamp order. */
export async function fetchAccountLiquidityData(
  accountId: string,
  poolId: string,
  first?: number,
  after?: string | null
): Promise<Nullable<ConnectionQueryResponseData<LiquidityItem>>> {
  const filter = { accountLiquidityId: { equalTo: [accountId, poolId].join('-') } };
  return fetchSnapshotPage(PolkaswapAccountLiquiditySnapshotsQuery, { filter, first, after }, transformSnapshot);
}
