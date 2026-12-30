import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchPoolPriceData } from '@/indexer/queries/pool/price';
import { SnapshotTypes } from '@/lib/soraneo-wallet/src/services/indexer/types';

const fetchEntities = vi.hoisted(() => vi.fn());

vi.mock('@/lib/soraneo-wallet/src/services/indexer', () => ({
  getCurrentIndexer: () => ({ services: { explorer: { fetchEntities } } }),
}));

const pageInfo = { hasNextPage: false, endCursor: 'end-cursor' };
const snapshot = {
  timestamp: '1700',
  priceUSD: {
    open: '1.1',
    close: '1.2',
    low: '1.0',
    high: '1.4',
  },
  volumeUSD: '42.5',
  baseAssetVolume: '1000',
  targetAssetVolume: '2000',
};

describe('pool price query', () => {
  beforeEach(() => {
    fetchEntities.mockReset();
  });

  it('fetches Polkaswap pool price snapshots and transforms price/volume fields', async () => {
    fetchEntities.mockResolvedValueOnce({ pageInfo, edges: [{ cursor: 'edge-cursor-0', node: snapshot }] });

    const result = await fetchPoolPriceData('pool-id', SnapshotTypes.DAY, 20, 'cursor-1');

    expect(fetchEntities).toHaveBeenCalledWith(expect.any(Object), {
      filter: {
        poolId: { equalTo: 'pool-id' },
        type: { equalTo: 'DAY' },
      },
      first: 20,
      after: 'cursor-1',
    });
    expect(result).toEqual({
      pageInfo: {
        hasNextPage: false,
        endCursor: 'end-cursor',
      },
      edges: [
        {
          cursor: 'edge-cursor-0',
          node: {
            timestamp: 1_700_000,
            price: [1.1, 1.2, 1, 1.4],
            volume: 42.5,
            baseVolume: 1_000n,
            targetVolume: 2_000n,
          },
        },
      ],
    });
  });

  it('passes optional pagination values through when omitted', async () => {
    const emptyPage = { pageInfo, edges: [] };
    fetchEntities.mockResolvedValueOnce(emptyPage);

    await expect(fetchPoolPriceData('pool-id', SnapshotTypes.HOUR)).resolves.toEqual(emptyPage);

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

    await expect(fetchPoolPriceData('pool-id', SnapshotTypes.DAY)).resolves.toBeNull();
  });
});
