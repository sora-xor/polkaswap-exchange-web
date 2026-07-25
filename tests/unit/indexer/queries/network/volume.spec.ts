import { print } from 'graphql';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { IndexerType } from '@/indexer/queries/indexerConsts';
import { fetchData } from '@/indexer/queries/network/volume';
import { retryOnEmptyResult } from '@/indexer/queries/retry';
import { SnapshotTypes } from '@/lib/soraneo-wallet/src/services/indexer/types';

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

describe('network volume query', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    indexerMocks.currentIndexer = undefined;
  });

  it('requests authoritative volume for the exact range and preserves decimal values', async () => {
    indexerMocks.request.mockResolvedValue({
      data: {
        from: 2_000,
        to: 1_000,
        bucketSeconds: 3_600,
        points: [
          {
            timestamp: 1_700,
            volumeUSD: '9007199254740993.123456789',
          },
          {
            timestamp: 1_600,
            volumeUSD: '0.000000000000000001',
          },
        ],
      },
    });
    indexerMocks.currentIndexer = createIndexer(IndexerType.POLKASWAP);

    const result = await fetchData(false, 2_000, 1_000, SnapshotTypes.HOUR);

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
      from: 2_000,
      to: 1_000,
      bucketSeconds: 3_600,
    });
    expect(indexerMocks.fetchAllEntities).not.toHaveBeenCalled();
    expect(retryOnEmptyResult).not.toHaveBeenCalled();
    expect(result.map((item) => ({ timestamp: item.timestamp, value: item.value.toString() }))).toEqual([
      {
        timestamp: 1_700_000,
        value: '9007199254740993.123456789',
      },
      {
        timestamp: 1_600_000,
        value: '0.000000000000000001',
      },
    ]);
  });

  it.each([
    [SnapshotTypes.HOUR, 3_600],
    [SnapshotTypes.DAY, 86_400],
    [SnapshotTypes.MONTH, 86_400],
  ])('maps %s volume history to %i-second buckets', async (type, bucketSeconds) => {
    indexerMocks.request.mockImplementation(async (_query, variables) => ({
      data: {
        ...variables,
        points: [],
      },
    }));
    indexerMocks.currentIndexer = createIndexer(IndexerType.POLKASWAP);

    await fetchData(false, 20_000, 10_000, type);

    expect(indexerMocks.request).toHaveBeenCalledWith(expect.any(Object), {
      from: 20_000,
      to: 10_000,
      bucketSeconds,
    });
  });

  it('returns an empty array when authoritative volume history is empty or unavailable', async () => {
    indexerMocks.currentIndexer = createIndexer(IndexerType.POLKASWAP);
    indexerMocks.request
      .mockResolvedValueOnce({
        data: {
          from: 2_000,
          to: 1_000,
          bucketSeconds: 3_600,
          points: [],
        },
      })
      .mockResolvedValueOnce(null);

    await expect(fetchData(false, 2_000, 1_000, SnapshotTypes.HOUR)).resolves.toEqual([]);
    await expect(fetchData(false, 2_000, 1_000, SnapshotTypes.HOUR)).resolves.toEqual([]);
  });

  it('maps invalid, non-finite, and negative volume values to zero', async () => {
    indexerMocks.request.mockResolvedValue({
      data: {
        from: 2_000,
        to: 1_000,
        bucketSeconds: 86_400,
        points: [
          { timestamp: 1_700, volumeUSD: 'not-a-number' },
          { timestamp: 1_600, volumeUSD: 'Infinity' },
          { timestamp: 1_500, volumeUSD: '-0.000000000000000001' },
          { timestamp: 1_400, volumeUSD: undefined },
        ],
      },
    });
    indexerMocks.currentIndexer = createIndexer(IndexerType.POLKASWAP);

    const result = await fetchData(false, 2_000, 1_000, SnapshotTypes.DAY);

    expect(result.map((item) => item.value.toString())).toEqual(['0', '0', '0', '0']);
    expect(result.map((item) => item.timestamp)).toEqual([1_700_000, 1_600_000, 1_500_000, 1_400_000]);
  });

  it('rejects volume points returned for different range metadata', async () => {
    indexerMocks.request.mockResolvedValue({
      data: {
        from: 2_001,
        to: 1_000,
        bucketSeconds: 3_600,
        points: [{ timestamp: 1_700, volumeUSD: '10' }],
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
