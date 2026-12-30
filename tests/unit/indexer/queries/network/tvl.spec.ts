import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SnapshotTypes } from '@/lib/soraneo-wallet/src/services/indexer/types';
import { FPNumber } from '@/lib/substrate/math';
import { IndexerType } from '@/indexer/queries/indexerConsts';
import { fetchData } from '@/indexer/queries/network/tvl';
import { retryOnEmptyResult } from '@/indexer/queries/retry';

const indexerMocks = vi.hoisted(() => ({
  currentIndexer: undefined as ReturnType<typeof createIndexer> | undefined,
  fetchAllEntities: vi.fn(),
}));

vi.mock('@/lib/soraneo-wallet/src/services/indexer', () => ({
  getCurrentIndexer: () => indexerMocks.currentIndexer,
  PolkaswapIndexer: class PolkaswapIndexer {},
}));

vi.mock('@/indexer/queries/retry', () => ({
  retryOnEmptyResult: vi.fn(async (request, isEmpty) => {
    const result = await request();
    return isEmpty(result) ? request() : result;
  }),
}));

describe('network tvl query', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    indexerMocks.currentIndexer = undefined;
  });

  it('fetches Polkaswap tvl snapshots and parses finite liquidity values', async () => {
    indexerMocks.fetchAllEntities.mockImplementation(async (_query, _variables, parse) => [
      parse(createNetworkSnapshotEntity('1700', '123.45')),
    ]);
    indexerMocks.currentIndexer = createIndexer(IndexerType.POLKASWAP);

    const result = await fetchData(2_000, 1_000, SnapshotTypes.DAY);

    expect(retryOnEmptyResult).toHaveBeenCalledTimes(1);
    expect(indexerMocks.fetchAllEntities).toHaveBeenCalledWith(
      expect.any(Object),
      {
        from: 2_000,
        to: 1_000,
        type: 'DAY',
      },
      expect.any(Function),
      { requestPolicy: 'network-only', retryPendingCore: true }
    );
    expect(result).toEqual([
      {
        timestamp: 1_700_000,
        value: new FPNumber('123.45'),
      },
    ]);
  });

  it('requests the whole bounded interval so a missing latest TVL cannot promote an older quote', async () => {
    indexerMocks.currentIndexer = createIndexer(IndexerType.POLKASWAP);
    indexerMocks.fetchAllEntities.mockImplementationOnce(async (query, _variables, parse) => {
      const document = query.loc.source.body;
      expect(document).not.toMatch(/liquidityUSD\s*:/);
      expect(document).toContain('lessThanOrEqualTo');
      expect(document).toContain('greaterThanOrEqualTo');
      return [
        parse({ timestamp: '2000', liquidityUSD: null }),
        parse({ timestamp: '1900', liquidityUSD: '0' }),
        parse(createNetworkSnapshotEntity('1800', '32')),
      ];
    });
    const rows = await fetchData(2000, 1000, SnapshotTypes.DAY);
    expect(rows.map((row) => row.value?.toString() ?? null)).toEqual([null, null, '32']);
  });

  it('retains gaps for malformed TVL between valid observations and skips invalid timestamps', async () => {
    indexerMocks.fetchAllEntities.mockImplementation(async (_query, _variables, parse) => [
      parse(createNetworkSnapshotEntity('2000', '123456789.00000001')),
      parse(createNetworkSnapshotEntity('1900', 'not-a-number')),
      parse(createNetworkSnapshotEntity('1800', '1')),
      parse(createNetworkSnapshotEntity('bad-time', '11')),
      parse(createNetworkSnapshotEntity('1700', '-1')),
    ]);
    indexerMocks.currentIndexer = createIndexer(IndexerType.POLKASWAP);

    await expect(fetchData(3_000, 2_000, SnapshotTypes.DAY)).resolves.toEqual([
      { timestamp: 2_000_000, value: new FPNumber('123456789.00000001') },
      { timestamp: 1_900_000, value: null },
      { timestamp: 1_800_000, value: new FPNumber(1) },
      { timestamp: 1_700_000, value: null },
    ]);
  });

  it('accepts a complete empty connection without requesting it again', async () => {
    indexerMocks.currentIndexer = createIndexer(IndexerType.POLKASWAP);
    indexerMocks.fetchAllEntities.mockResolvedValue([]);

    await expect(fetchData(2_000, 1_000, SnapshotTypes.DAY)).resolves.toEqual([]);
    expect(indexerMocks.fetchAllEntities).toHaveBeenCalledTimes(1);
  });

  it('accepts a complete response after a missing connection', async () => {
    indexerMocks.currentIndexer = createIndexer(IndexerType.POLKASWAP);
    indexerMocks.fetchAllEntities.mockResolvedValueOnce(null).mockResolvedValue([]);

    await expect(fetchData(2_000, 1_000, SnapshotTypes.DAY)).resolves.toEqual([]);
    expect(indexerMocks.fetchAllEntities).toHaveBeenCalledTimes(2);
  });

  it('surfaces a retryable error when the active indexer still returns null data', async () => {
    indexerMocks.fetchAllEntities.mockResolvedValue(null);
    indexerMocks.currentIndexer = createIndexer(IndexerType.POLKASWAP);

    await expect(fetchData(2_000, 1_000, SnapshotTypes.DAY)).rejects.toThrow('TVL query failed');
    expect(indexerMocks.fetchAllEntities).toHaveBeenCalledTimes(2);
  });
});

const createIndexer = (type: unknown) => ({
  type,
  services: {
    explorer: {
      fetchAllEntities: indexerMocks.fetchAllEntities,
    },
  },
});

const createNetworkSnapshotEntity = (timestamp: string, liquidityUSD: string) => ({
  timestamp,
  liquidityUSD,
});
