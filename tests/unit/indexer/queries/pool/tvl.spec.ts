import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchPoolTvlData } from '@/indexer/queries/pool/tvl';
import { SnapshotTypes } from '@/lib/soraneo-wallet/src/services/indexer/types';

const fetchEntities = vi.hoisted(() => vi.fn());

vi.mock('@/lib/soraneo-wallet/src/services/indexer', () => ({
  getCurrentIndexer: () => ({ services: { explorer: { fetchEntities } } }),
}));

const pageInfo = { hasNextPage: false, endCursor: 'end-cursor' };
const snapshot = {
  timestamp: '1800',
  liquidityUSD: '99.5',
  baseAssetReserves: '1000000000000000000',
  targetAssetReserves: '2500000000000000000',
};

describe('pool tvl query', () => {
  beforeEach(() => {
    fetchEntities.mockReset();
  });

  it('fetches Polkaswap pool TVL snapshots and transforms liquidity/reserve fields', async () => {
    fetchEntities.mockResolvedValueOnce({ pageInfo, edges: [{ cursor: 'edge-cursor-0', node: snapshot }] });

    const result = await fetchPoolTvlData('pool-id', SnapshotTypes.DAY, 5, null);

    expect(fetchEntities).toHaveBeenCalledWith(expect.any(Object), {
      filter: {
        poolId: { equalTo: 'pool-id' },
        type: { equalTo: 'DAY' },
      },
      first: 5,
      after: null,
    });
    expect(result?.pageInfo).toEqual({
      hasNextPage: false,
      endCursor: 'end-cursor',
    });
    expect(result?.edges[0]?.cursor).toBe('edge-cursor-0');
    expect(result?.edges[0]?.node.timestamp).toBe(1_800_000);
    expect(result?.edges[0]?.node.liquidityUSD.toString()).toBe('99.5');
    expect(result?.edges[0]?.node.baseAssetReserves.toString()).toBe('1');
    expect(result?.edges[0]?.node.targetAssetReserves.toString()).toBe('2.5');
  });

  it('passes optional pagination values through when omitted', async () => {
    const emptyPage = { pageInfo, edges: [] };
    fetchEntities.mockResolvedValueOnce(emptyPage);

    await expect(fetchPoolTvlData('pool-id', SnapshotTypes.HOUR)).resolves.toEqual(emptyPage);

    expect(fetchEntities).toHaveBeenCalledWith(expect.any(Object), {
      filter: {
        poolId: { equalTo: 'pool-id' },
        type: { equalTo: 'HOUR' },
      },
      first: undefined,
      after: undefined,
    });
  });

  it('returns null when Polkaswap returns no connection data', async () => {
    fetchEntities.mockResolvedValueOnce(null);

    await expect(fetchPoolTvlData('pool-id', SnapshotTypes.DAY)).resolves.toBeNull();
  });
});
