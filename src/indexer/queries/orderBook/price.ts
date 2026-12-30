import { gql } from '@urql/core';

import { fetchSnapshotPage } from '@/indexer/queries/snapshotPage';

import type { OCLH, SnapshotItem } from '@/types/chart';

import type {
  OrderBookSnapshotEntity,
  ConnectionQueryResponse,
  ConnectionQueryResponseData,
  SnapshotTypes,
} from '@/lib/soraneo-wallet/src/services/indexer/types';

const preparePriceData = (item: OrderBookSnapshotEntity): OCLH => {
  const { open, close, low, high } = item.price;

  return [+open, +close, +low, +high];
};

const transformSnapshot = (item: OrderBookSnapshotEntity): SnapshotItem => {
  const timestamp = +item.timestamp * 1000;
  const price = preparePriceData(item);
  const volume = +item.volumeUSD;
  return { timestamp, price, volume };
};

const PolkaswapOrderBookPriceQuery = gql<ConnectionQueryResponse<OrderBookSnapshotEntity>>`
  query PolkaswapOrderBookPriceQuery($after: Cursor, $filter: OrderBookSnapshotFilter, $first: Int = 100) {
    data: orderBookSnapshots(after: $after, first: $first, filter: $filter, orderBy: [TIMESTAMP_DESC]) {
      pageInfo {
        hasNextPage
        endCursor
      }
      edges {
        node {
          price
          timestamp
          volumeUSD
        }
      }
    }
  }
`;

/** Fetch a page of order book prices in descending timestamp order. */
export async function fetchOrderBookPriceData(
  orderBookId: string,
  type: SnapshotTypes,
  first?: number,
  after?: string | null
): Promise<Nullable<ConnectionQueryResponseData<SnapshotItem>>> {
  const filter = { orderBookId: { equalTo: orderBookId }, type: { equalTo: type } };
  return fetchSnapshotPage(PolkaswapOrderBookPriceQuery, { filter, first, after }, transformSnapshot);
}
