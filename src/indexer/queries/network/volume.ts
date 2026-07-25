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
const NETWORK_VOLUME_PATTERN = /^(0|[1-9]\d*)(?:\.\d{1,18})?$/;
const NETWORK_VOLUME_INTEGER_DIGITS_MAX = 80;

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

type NetworkVolumeHistoryArgs = Pick<NetworkVolumeHistory, 'from' | 'to' | 'bucketSeconds'>;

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

/** Narrows an untrusted indexer payload to a plain object. */
const isRecord = (value: unknown): value is Record<string, unknown> => {
  return !!value && typeof value === 'object' && !Array.isArray(value);
};

/**
 * Parses the indexer's canonical natural-decimal volume without floating-point
 * token math. Malformed values reject the whole range so unavailable volume is
 * never presented as a real zero.
 */
const parseNetworkVolumeAmount = (value: unknown): FPNumber => {
  if (typeof value !== 'string' || !NETWORK_VOLUME_PATTERN.test(value)) {
    throw new Error('Indexer returned a malformed network volume amount');
  }

  const [integer] = value.split('.');
  if (integer.length > NETWORK_VOLUME_INTEGER_DIGITS_MAX) {
    throw new Error('Indexer returned a network volume amount with excessive precision');
  }

  const amount = new FPNumber(value);
  if (!amount.isFinity() || amount.isLtZero()) {
    throw new Error('Indexer returned an invalid network volume amount');
  }

  return amount;
};

/**
 * Converts one validated request-anchored volume bucket into chart units.
 */
const parseNetworkVolumePoint = (point: unknown, expectedTimestamp: number): ChartData => {
  if (!isRecord(point) || point.timestamp !== expectedTimestamp) {
    throw new Error('Indexer returned a malformed or misaligned network volume bucket');
  }

  const timestamp = expectedTimestamp * 1000;
  if (!Number.isSafeInteger(timestamp)) {
    throw new Error('Indexer returned an unsafe network volume bucket timestamp');
  }

  return {
    timestamp,
    value: parseNetworkVolumeAmount(point.volumeUSD),
  };
};

/**
 * Validates the complete exact-volume response before exposing any bucket.
 * The authoritative endpoint returns every bucket, including explicit zeroes.
 */
const parseNetworkVolumeHistory = (response: unknown, variables: NetworkVolumeHistoryArgs): ChartData[] => {
  if (!isRecord(response) || !isRecord(response.data)) {
    throw new Error('Indexer returned no authoritative network volume history');
  }

  const data = response.data;
  if (data.from !== variables.from || data.to !== variables.to || data.bucketSeconds !== variables.bucketSeconds) {
    throw new Error('Indexer returned network volume for a different range');
  }
  if (!Array.isArray(data.points)) {
    throw new Error('Indexer returned malformed network volume buckets');
  }

  const expectedBucketCount = Math.ceil((variables.from - variables.to) / variables.bucketSeconds);
  if (data.points.length !== expectedBucketCount) {
    throw new Error('Indexer returned incomplete network volume buckets');
  }

  return data.points.map((point, index) =>
    parseNetworkVolumePoint(point, variables.to + index * variables.bucketSeconds)
  );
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

  return parseNetworkVolumeHistory(response, variables);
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
