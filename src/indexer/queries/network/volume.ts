import { FPNumber } from '@sora-substrate/math';
import { getCurrentIndexer, type PolkaswapIndexer } from '@/lib/soraneo-wallet/src/services/indexer';
import { retryOnEmptyResult } from '@/indexer/queries/retry';
import { resolveNetworkHistorySnapshotType } from '@/indexer/queries/network/snapshotType';
import { gql } from '@urql/core';

import {
  SnapshotTypes,
  type ConnectionQueryResponse,
  type NetworkSnapshotEntity,
  type QueryData,
} from '@/lib/soraneo-wallet/src/services/indexer/types';

type ChartData = {
  timestamp: number;
  value: FPNumber;
};

const BLOCK_BACKFILL_TYPES = new Set<SnapshotTypes>([SnapshotTypes.HOUR, SnapshotTypes.DAY]);

type NetworkVolumeHistoryPoint = {
  timestamp: number;
  volumeUSD: string;
};

type NetworkVolumeHistory = {
  from: number;
  to: number;
  bucketSeconds: number;
  points: NetworkVolumeHistoryPoint[];
};

const PolkaswapNetworkFeesQuery = gql<ConnectionQueryResponse<NetworkSnapshotEntity>>`
  query NetworkFeesQuery($after: Cursor, $type: SnapshotType, $from: Int, $to: Int) {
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
          fees
        }
      }
    }
  }
`;

const PolkaswapNetworkBlockFeesQuery = gql<ConnectionQueryResponse<NetworkSnapshotEntity>>`
  query NetworkBlockFeesQuery($after: Cursor, $type: SnapshotType, $from: Int, $to: Int) {
    data: networkSnapshots(
      after: $after
      orderBy: TIMESTAMP_DESC
      filter: {
        and: [
          { type: { equalTo: $type } }
          { timestamp: { lessThanOrEqualTo: $from } }
          { timestamp: { greaterThanOrEqualTo: $to } }
          { fees: { greaterThan: "0" } }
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
          fees
        }
      }
    }
  }
`;

const PolkaswapNetworkVolumeHistoryQuery = gql<QueryData<NetworkVolumeHistory>>`
  query NetworkVolumeHistoryQuery($from: Int!, $to: Int!, $bucketSeconds: Int!) {
    data: networkVolumeHistory(from: $from, to: $to, bucketSeconds: $bucketSeconds) {
      from
      to
      bucketSeconds
      points {
        timestamp
        volumeUSD
      }
    }
  }
`;

const parseFees = (node: NetworkSnapshotEntity): ChartData => {
  const value = FPNumber.fromCodecValue(node.fees);

  return {
    timestamp: +node.timestamp * 1000,
    value: value.isFinity() ? value : FPNumber.ZERO,
  };
};

/** Converts a natural decimal indexer value into a finite, non-negative amount. */
const parseNaturalAmount = (value: unknown): FPNumber => {
  if (typeof value !== 'string' && typeof value !== 'number') return FPNumber.ZERO;

  const amount = new FPNumber(value);

  return amount.isFinity() && !amount.isLtZero() ? amount : FPNumber.ZERO;
};

/** Converts an indexer volume point into chart units without floating-point token math. */
const parseNetworkVolumePoint = (point: NetworkVolumeHistoryPoint): ChartData => {
  return {
    timestamp: point.timestamp * 1000,
    value: parseNaturalAmount(point.volumeUSD),
  };
};

/**
 * Maps an indexer timestamp to the chart bucket used by the selected snapshot type.
 */
const getBucketTimestamp = (timestamp: number, bucketSize: number): number => {
  return Math.floor(timestamp / bucketSize) * bucketSize;
};

/**
 * Detects sparse aggregate snapshots so the query can backfill from block-level data.
 */
const shouldBackfillFromBlocks = (data: ChartData[], from: number, to: number, type: SnapshotTypes): boolean => {
  if (!BLOCK_BACKFILL_TYPES.has(type)) return false;

  const bucketSize = type === SnapshotTypes.HOUR ? 3600 : 86400;
  const expectedBuckets = Math.ceil((from - to) / bucketSize);
  const existingBuckets = new Set(data.map((item) => getBucketTimestamp(item.timestamp / 1000, bucketSize)));

  return existingBuckets.size < expectedBuckets;
};

/**
 * Aggregates non-zero block snapshots into missing aggregate buckets without double-counting buckets already supplied
 * by the indexer.
 */
const aggregateBlockBackfill = (blocks: ChartData[], aggregateData: ChartData[], bucketSize: number): ChartData[] => {
  const occupiedBuckets = new Set(aggregateData.map((item) => getBucketTimestamp(item.timestamp, bucketSize * 1000)));
  const buckets = new Map<number, FPNumber>();

  for (const item of blocks) {
    const timestamp = getBucketTimestamp(item.timestamp, bucketSize * 1000);

    if (occupiedBuckets.has(timestamp)) continue;

    buckets.set(timestamp, (buckets.get(timestamp) ?? FPNumber.ZERO).add(item.value));
  }

  return Array.from(buckets, ([timestamp, value]) => ({ timestamp, value }));
};

const fetchBlockBackfill = async (
  polkaswapIndexer: PolkaswapIndexer,
  from: number,
  to: number
): Promise<ChartData[]> => {
  const data = await retryOnEmptyResult(
    async () =>
      polkaswapIndexer.services.explorer.fetchAllEntities(
        PolkaswapNetworkBlockFeesQuery,
        { from, to, type: SnapshotTypes.BLOCK },
        parseFees
      ),
    (value) => !value?.length
  );

  return data ?? [];
};

/**
 * Fetches authoritative exchange-volume buckets for the exact requested
 * `(to, from]` chart range.
 */
const fetchNetworkVolume = async (
  polkaswapIndexer: PolkaswapIndexer,
  from: number,
  to: number,
  type: SnapshotTypes
): Promise<ChartData[]> => {
  const bucketSeconds = type === SnapshotTypes.HOUR ? 3600 : 86400;
  const variables = {
    from,
    to,
    bucketSeconds,
  };
  const response = await polkaswapIndexer.services.explorer.request(PolkaswapNetworkVolumeHistoryQuery, variables);

  if (!response) return [];
  if (
    response.data.from !== variables.from ||
    response.data.to !== variables.to ||
    response.data.bucketSeconds !== variables.bucketSeconds
  ) {
    throw new Error('Indexer returned network volume for a different range');
  }

  return response.data.points.map(parseNetworkVolumePoint);
};

/** Fetches network fee snapshots and fills sparse aggregate buckets from block-level fee data. */
const fetchFees = async (
  polkaswapIndexer: PolkaswapIndexer,
  from: number,
  to: number,
  type: SnapshotTypes
): Promise<ChartData[]> => {
  const requestType = resolveNetworkHistorySnapshotType(type);
  const data = await retryOnEmptyResult(
    async () =>
      polkaswapIndexer.services.explorer.fetchAllEntities(
        PolkaswapNetworkFeesQuery,
        { from, to, type: requestType },
        parseFees
      ),
    (value) => !value?.length
  );

  const aggregateData = data ?? [];

  if (!shouldBackfillFromBlocks(aggregateData, from, to, type)) {
    return aggregateData;
  }

  const blockBackfill = await fetchBlockBackfill(polkaswapIndexer, from, to);
  const bucketSize = type === SnapshotTypes.HOUR ? 3600 : 86400;
  const aggregatedBackfill = aggregateBlockBackfill(blockBackfill, aggregateData, bucketSize);

  return [...aggregateData, ...aggregatedBackfill].sort((a, b) => b.timestamp - a.timestamp);
};

export async function fetchData(fees: boolean, from: number, to: number, type: SnapshotTypes): Promise<ChartData[]> {
  const polkaswapIndexer = getCurrentIndexer() as PolkaswapIndexer;

  return fees ? fetchFees(polkaswapIndexer, from, to, type) : fetchNetworkVolume(polkaswapIndexer, from, to, type);
}
