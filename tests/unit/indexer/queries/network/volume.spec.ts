import { print } from 'graphql';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { NETWORK_STATS_FILTERS } from '@/consts/snapshots';
import { createStatsRange } from '@/features/misc/components/stats/range';
import { IndexerType } from '@/indexer/queries/indexerConsts';
import { fetchData } from '@/indexer/queries/network/volume';
import { retryOnEmptyResult } from '@/indexer/queries/retry';
import { SnapshotTypes } from '@/lib/soraneo-wallet/src/services/indexer/types';
import { Timeframes } from '@/types/filters';

const indexerMocks = vi.hoisted(() => ({
  currentIndexer: undefined as any,
  fetchAllEntities: vi.fn(),
  request: vi.fn(),
}));

vi.mock('@/lib/soraneo-wallet/src/services/indexer', () => ({
  getCurrentIndexer: () => indexerMocks.currentIndexer,
  PolkaswapIndexer: class PolkaswapIndexer {},
}));

vi.mock('@/indexer/queries/retry', () => ({
  retryOnEmptyResult: vi.fn(async (request, isEmpty) => {
    const result = await request();
    isEmpty(result);
    return result;
  }),
}));

const FIXED_NOW_MS = Date.UTC(2026, 6, 25, 12, 34, 56);
const FIXED_NOW_SECONDS = FIXED_NOW_MS / 1000;
const STATS_FILTER_CASES = [
  { period: '24h', name: Timeframes.DAY, type: SnapshotTypes.HOUR, count: 24, bucketSeconds: 3_600 },
  { period: '7d', name: Timeframes.WEEK, type: SnapshotTypes.HOUR, count: 24 * 7, bucketSeconds: 3_600 },
  { period: '30d', name: Timeframes.MONTH, type: SnapshotTypes.DAY, count: 30, bucketSeconds: 86_400 },
  { period: '3m', name: Timeframes.QUARTER, type: SnapshotTypes.DAY, count: 90, bucketSeconds: 86_400 },
  { period: '6m', name: Timeframes.HALF_YEAR, type: SnapshotTypes.DAY, count: 180, bucketSeconds: 86_400 },
  { period: '1y', name: Timeframes.YEAR, type: SnapshotTypes.DAY, count: 365, bucketSeconds: 86_400 },
] as const;

describe('network volume query', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    indexerMocks.currentIndexer = undefined;
  });

  it('requests authoritative volume for the exact range and preserves decimal values', async () => {
    indexerMocks.request.mockResolvedValue({
      data: {
        from: 7_300,
        to: 100,
        bucketSeconds: 3_600,
        points: [
          {
            timestamp: 100,
            volumeUSD: '9007199254740993.123456789',
          },
          {
            timestamp: 3_700,
            volumeUSD: '0.000000000000000001',
          },
        ],
      },
    });
    indexerMocks.currentIndexer = createIndexer(IndexerType.POLKASWAP);

    const result = await fetchData(false, 7_300, 100, SnapshotTypes.HOUR);

    expect(indexerMocks.request).toHaveBeenCalledTimes(1);
    const [query, variables] = indexerMocks.request.mock.calls[0]!;
    const queryText = print(query);

    expect(queryText).toContain('data: networkVolumeHistory(from: $from, to: $to, bucketSeconds: $bucketSeconds)');
    expect(queryText).toContain('from');
    expect(queryText).toContain('to');
    expect(queryText).toContain('bucketSeconds');
    expect(queryText).toContain('points');
    expect(queryText).toContain('timestamp');
    expect(queryText).toContain('volumeUSD');
    expect(variables).toEqual({
      from: 7_300,
      to: 100,
      bucketSeconds: 3_600,
    });
    expect(indexerMocks.fetchAllEntities).not.toHaveBeenCalled();
    expect(retryOnEmptyResult).not.toHaveBeenCalled();
    expect(result.map((item) => ({ timestamp: item.timestamp, value: item.value.toString() }))).toEqual([
      {
        timestamp: 100_000,
        value: '9007199254740993.123456789',
      },
      {
        timestamp: 3_700_000,
        value: '0.000000000000000001',
      },
    ]);
  });

  it.each(STATS_FILTER_CASES)(
    'requests complete current and previous $period stats periods against a fixed clock',
    async ({ name, type, count, bucketSeconds }) => {
      vi.useFakeTimers();
      vi.setSystemTime(FIXED_NOW_MS);
      indexerMocks.request.mockImplementation(async (_query, variables) =>
        createCompleteVolumeResponse(variables, '0')
      );
      indexerMocks.currentIndexer = createIndexer(IndexerType.POLKASWAP);

      try {
        const filter = NETWORK_STATS_FILTERS.find((item) => item.name === name);
        expect(filter).toMatchObject({ type, count });
        if (!filter) throw new Error(`Missing network stats filter ${name}`);

        const range = createStatsRange(Date.now(), bucketSeconds, count);
        const periodSeconds = bucketSeconds * count;

        expect(range).toEqual({
          from: FIXED_NOW_SECONDS,
          to: FIXED_NOW_SECONDS - periodSeconds,
          previousFrom: FIXED_NOW_SECONDS - periodSeconds,
          previousTo: FIXED_NOW_SECONDS - periodSeconds * 2,
        });

        const current = await fetchData(false, range.from, range.to, filter.type);
        const previous = await fetchData(false, range.previousFrom, range.previousTo, filter.type);

        expect(indexerMocks.request).toHaveBeenNthCalledWith(1, expect.any(Object), {
          from: FIXED_NOW_SECONDS,
          to: FIXED_NOW_SECONDS - periodSeconds,
          bucketSeconds,
        });
        expect(indexerMocks.request).toHaveBeenNthCalledWith(2, expect.any(Object), {
          from: FIXED_NOW_SECONDS - periodSeconds,
          to: FIXED_NOW_SECONDS - periodSeconds * 2,
          bucketSeconds,
        });
        expect(current).toHaveLength(count);
        expect(previous).toHaveLength(count);
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it.each([
    [SnapshotTypes.HOUR, 3_600],
    [SnapshotTypes.DAY, 86_400],
    [SnapshotTypes.MONTH, 86_400],
  ])('maps %s volume history to %i-second buckets', async (type, bucketSeconds) => {
    indexerMocks.request.mockImplementation(async (_query, variables) => createCompleteVolumeResponse(variables, '0'));
    indexerMocks.currentIndexer = createIndexer(IndexerType.POLKASWAP);

    await fetchData(false, 20_000, 10_000, type);

    expect(indexerMocks.request).toHaveBeenCalledWith(expect.any(Object), {
      from: 20_000,
      to: 10_000,
      bucketSeconds,
    });
  });

  it('accepts explicit zero buckets as complete authoritative volume history', async () => {
    indexerMocks.currentIndexer = createIndexer(IndexerType.POLKASWAP);
    indexerMocks.request.mockResolvedValue(
      createCompleteVolumeResponse({ from: 7_300, to: 100, bucketSeconds: 3_600 }, '0')
    );

    const result = await fetchData(false, 7_300, 100, SnapshotTypes.HOUR);

    expect(result.map((item) => item.value.toString())).toEqual(['0', '0']);
  });

  it.each([null, undefined, {}, { data: null }, { errors: [{ message: 'coverage unavailable' }] }])(
    'rejects unavailable or malformed top-level volume response %#',
    async (response) => {
      indexerMocks.request.mockResolvedValue(response);
      indexerMocks.currentIndexer = createIndexer(IndexerType.POLKASWAP);

      await expect(fetchData(false, 3_700, 100, SnapshotTypes.HOUR)).rejects.toThrow(
        'Indexer returned no authoritative network volume history'
      );
    }
  );

  it('propagates an indexer request error instead of synthesizing zero volume', async () => {
    indexerMocks.request.mockRejectedValue(new Error('network volume coverage unavailable'));
    indexerMocks.currentIndexer = createIndexer(IndexerType.POLKASWAP);

    await expect(fetchData(false, 3_700, 100, SnapshotTypes.HOUR)).rejects.toThrow(
      'network volume coverage unavailable'
    );
  });

  it.each([
    'not-a-number',
    'Infinity',
    '-0.000000000000000001',
    '1e2',
    '01',
    '1.1234567890123456789',
    1,
    null,
    undefined,
  ])('rejects malformed or negative network volume amount %j', async (volumeUSD) => {
    indexerMocks.request.mockResolvedValue(
      createCompleteVolumeResponse({ from: 3_700, to: 100, bucketSeconds: 3_600 }, volumeUSD)
    );
    indexerMocks.currentIndexer = createIndexer(IndexerType.POLKASWAP);

    await expect(fetchData(false, 3_700, 100, SnapshotTypes.HOUR)).rejects.toThrow(/network volume amount/);
  });

  it.each([
    {
      label: 'missing',
      points: [{ timestamp: 100, volumeUSD: '1' }],
      error: 'incomplete network volume buckets',
    },
    {
      label: 'extra',
      points: [
        { timestamp: 100, volumeUSD: '1' },
        { timestamp: 3_700, volumeUSD: '2' },
        { timestamp: 7_300, volumeUSD: '3' },
      ],
      error: 'incomplete network volume buckets',
    },
    {
      label: 'misaligned',
      points: [
        { timestamp: 100, volumeUSD: '1' },
        { timestamp: 3_701, volumeUSD: '2' },
      ],
      error: 'malformed or misaligned network volume bucket',
    },
    {
      label: 'duplicate',
      points: [
        { timestamp: 100, volumeUSD: '1' },
        { timestamp: 100, volumeUSD: '2' },
      ],
      error: 'malformed or misaligned network volume bucket',
    },
  ])('rejects $label bucket coverage instead of filling synthetic zeroes', async ({ points, error }) => {
    indexerMocks.request.mockResolvedValue({
      data: {
        from: 7_300,
        to: 100,
        bucketSeconds: 3_600,
        points,
      },
    });
    indexerMocks.currentIndexer = createIndexer(IndexerType.POLKASWAP);

    await expect(fetchData(false, 7_300, 100, SnapshotTypes.HOUR)).rejects.toThrow(error);
  });

  it('rejects volume points returned for different range metadata', async () => {
    indexerMocks.request.mockResolvedValue({
      data: {
        from: 2_001,
        to: 1_000,
        bucketSeconds: 3_600,
        points: [{ timestamp: 1_000, volumeUSD: '10' }],
      },
    });
    indexerMocks.currentIndexer = createIndexer(IndexerType.POLKASWAP);

    await expect(fetchData(false, 2_000, 1_000, SnapshotTypes.HOUR)).rejects.toThrow(
      'Indexer returned network volume for a different range'
    );
  });

  it('preserves the fee snapshot request and codec parsing path', async () => {
    indexerMocks.fetchAllEntities.mockImplementation(async (_query, _variables, parse) => [
      parse(createNetworkSnapshotEntity('1700', '1000000000000000000')),
    ]);
    indexerMocks.currentIndexer = createIndexer(IndexerType.POLKASWAP);

    const result = await fetchData(true, 2_000, 1_000, SnapshotTypes.DAY);

    expect(retryOnEmptyResult).toHaveBeenCalledTimes(1);
    expect(indexerMocks.fetchAllEntities).toHaveBeenCalledWith(
      expect.any(Object),
      {
        from: 2_000,
        to: 1_000,
        type: SnapshotTypes.DAY,
      },
      expect.any(Function)
    );
    expect(indexerMocks.request).not.toHaveBeenCalled();
    expect(result).toHaveLength(1);
    expect(result[0]?.timestamp).toBe(1_700_000);
    expect(result[0]?.value.toString()).toBe('1');
  });

  it('requests daily fee snapshots when monthly network fee history is requested', async () => {
    indexerMocks.fetchAllEntities.mockResolvedValue([]);
    indexerMocks.currentIndexer = createIndexer(IndexerType.POLKASWAP);

    await fetchData(true, 2_000, 1_000, SnapshotTypes.MONTH);

    expect(indexerMocks.fetchAllEntities).toHaveBeenCalledWith(
      expect.any(Object),
      {
        from: 2_000,
        to: 1_000,
        type: SnapshotTypes.DAY,
      },
      expect.any(Function)
    );
  });

  it('backfills missing daily fee buckets from non-zero block snapshots', async () => {
    const day = 24 * 60 * 60;
    const from = day * 3;
    const to = 0;

    indexerMocks.fetchAllEntities.mockImplementation(async (_query, variables, parse) => {
      if (variables.type === SnapshotTypes.DAY) {
        return [parse(createNetworkSnapshotEntity(String(from - 100), '5000000000000000000'))];
      }

      if (variables.type === SnapshotTypes.BLOCK) {
        return [
          parse(createNetworkSnapshotEntity(String(day + 10), '1000000000000000000')),
          parse(createNetworkSnapshotEntity(String(day + 20), '2000000000000000000')),
          parse(createNetworkSnapshotEntity(String(from - 50), '7000000000000000000')),
        ];
      }

      return [];
    });
    indexerMocks.currentIndexer = createIndexer(IndexerType.POLKASWAP);

    const result = await fetchData(true, from, to, SnapshotTypes.DAY);

    expect(indexerMocks.fetchAllEntities).toHaveBeenCalledTimes(2);
    expect(indexerMocks.fetchAllEntities).toHaveBeenNthCalledWith(
      2,
      expect.any(Object),
      {
        from,
        to,
        type: SnapshotTypes.BLOCK,
      },
      expect.any(Function)
    );
    expect(result.find((item) => item.timestamp === day * 1000)?.value.toString()).toBe('3');
    expect(result.find((item) => item.timestamp === (from - 100) * 1000)?.value.toString()).toBe('5');
    expect(result.find((item) => item.value.toString() === '7')).toBeUndefined();
  });

  it('does not fetch block fee backfill when daily snapshots cover the range', async () => {
    const day = 24 * 60 * 60;
    const from = day * 2;
    const to = 0;

    indexerMocks.fetchAllEntities.mockImplementation(async (_query, _variables, parse) => [
      parse(createNetworkSnapshotEntity(String(from - 100), '11000000000000000000')),
      parse(createNetworkSnapshotEntity(String(from - day - 100), '22000000000000000000')),
    ]);
    indexerMocks.currentIndexer = createIndexer(IndexerType.POLKASWAP);

    const result = await fetchData(true, from, to, SnapshotTypes.DAY);

    expect(indexerMocks.fetchAllEntities).toHaveBeenCalledTimes(1);
    expect(result.map((item) => item.value.toString())).toEqual(['11', '22']);
  });
});

type NetworkVolumeVariables = {
  from: number;
  to: number;
  bucketSeconds: number;
};

const createCompleteVolumeResponse = (variables: NetworkVolumeVariables, volumeUSD: unknown) => ({
  data: {
    ...variables,
    points: Array.from(
      { length: Math.ceil((variables.from - variables.to) / variables.bucketSeconds) },
      (_item, index) => ({
        timestamp: variables.to + index * variables.bucketSeconds,
        volumeUSD,
      })
    ),
  },
});

const createIndexer = (type: unknown) => ({
  type,
  services: {
    explorer: {
      fetchAllEntities: indexerMocks.fetchAllEntities,
      request: indexerMocks.request,
    },
  },
});

const createNetworkSnapshotEntity = (timestamp: string, fees: string) => ({
  timestamp,
  fees,
});
