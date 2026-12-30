import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchOrderBookPriceData } from '@/indexer/queries/orderBook/price';
import { SnapshotTypes } from '@/lib/soraneo-wallet/src/services/indexer/types';

const fetchEntities = vi.hoisted(() => vi.fn());

vi.mock('@/lib/soraneo-wallet/src/services/indexer', () => ({
  getCurrentIndexer: () => ({ services: { explorer: { fetchEntities } } }),
}));

const pageInfo = { hasNextPage: true, endCursor: 'end-cursor' };
const snapshot = {
  timestamp: '1700',
  price: {
    open: '1.1',
    close: '1.2',
    low: '1.0',
    high: '1.4',
  },
  volumeUSD: '88.5',
};

describe('order book price query', () => {
  beforeEach(() => {
    fetchEntities.mockReset();
  });

  it('fetches Polkaswap snapshots with filter variables and transforms chart values', async () => {
    fetchEntities.mockResolvedValueOnce({ pageInfo, edges: [{ cursor: 'edge-cursor-0', node: snapshot }] });

    const result = await fetchOrderBookPriceData('0-base-quote', SnapshotTypes.DAY, 50, 'cursor-1');

    expect(fetchEntities).toHaveBeenCalledWith(expect.any(Object), {
      filter: {
        orderBookId: { equalTo: '0-base-quote' },
        type: { equalTo: 'DAY' },
      },
      first: 50,
      after: 'cursor-1',
    });
    expect(result).toEqual({
      pageInfo: {
        hasNextPage: true,
        endCursor: 'end-cursor',
      },
      edges: [
        {
          cursor: 'edge-cursor-0',
          node: {
            timestamp: 1_700_000,
            price: [1.1, 1.2, 1, 1.4],
            volume: 88.5,
          },
        },
      ],
    });
  });

  it('passes omitted pagination values through to Polkaswap', async () => {
    const emptyPage = { pageInfo, edges: [] };
    fetchEntities.mockResolvedValueOnce(emptyPage);

    await expect(fetchOrderBookPriceData('0-base-quote', SnapshotTypes.DAY)).resolves.toEqual(emptyPage);

    expect(fetchEntities).toHaveBeenCalledWith(expect.any(Object), {
      filter: {
        orderBookId: { equalTo: '0-base-quote' },
        type: { equalTo: 'DAY' },
      },
      first: undefined,
      after: undefined,
    });
  });

  it('preserves all cursors and connection metadata without mutating the indexer page', async () => {
    const page = {
      totalCount: 12,
      pageInfo,
      edges: [
        { cursor: 'newer', node: snapshot },
        { cursor: 'older', node: { ...snapshot, timestamp: '1600' } },
      ],
    };
    fetchEntities.mockResolvedValueOnce(page);

    const result = await fetchOrderBookPriceData('0-base-quote', SnapshotTypes.DAY, 2);

    expect(result).toMatchObject({
      totalCount: 12,
      pageInfo,
      edges: [
        { cursor: 'newer', node: { timestamp: 1_700_000 } },
        { cursor: 'older', node: { timestamp: 1_600_000 } },
      ],
    });
    expect(page.edges.map(({ node }) => node.timestamp)).toEqual(['1700', '1600']);
  });

  it('returns null for an unavailable page', async () => {
    fetchEntities.mockResolvedValueOnce(null);

    await expect(fetchOrderBookPriceData('0-base-quote', SnapshotTypes.DAY)).resolves.toBeNull();
  });
});
