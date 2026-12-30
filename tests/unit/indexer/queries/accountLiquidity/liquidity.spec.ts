import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchAccountLiquidityData } from '@/indexer/queries/accountLiquidity/liquidity';

const fetchEntities = vi.hoisted(() => vi.fn());

vi.mock('@/lib/soraneo-wallet/src/services/indexer', () => ({
  getCurrentIndexer: () => ({ services: { explorer: { fetchEntities } } }),
}));

const pageInfo = { hasNextPage: false, endCursor: 'end-cursor' };
const snapshot = {
  timestamp: '1700',
  poolTokens: '1500000000000000000',
  liquidityUSD: '44.25',
};

describe('account liquidity query', () => {
  beforeEach(() => {
    fetchEntities.mockReset();
  });

  it('fetches Polkaswap account liquidity snapshots and transforms amounts', async () => {
    fetchEntities.mockResolvedValueOnce({ pageInfo, edges: [{ cursor: 'edge-cursor-0', node: snapshot }] });

    const result = await fetchAccountLiquidityData('account-1', 'pool-1', 20, 'cursor-1');

    expect(fetchEntities).toHaveBeenCalledWith(expect.any(Object), {
      filter: {
        accountLiquidityId: { equalTo: 'account-1-pool-1' },
      },
      first: 20,
      after: 'cursor-1',
    });
    expect(result?.pageInfo).toEqual({
      hasNextPage: false,
      endCursor: 'end-cursor',
    });
    expect(result?.edges[0]?.cursor).toBe('edge-cursor-0');
    expect(result?.edges[0]?.node.timestamp).toBe(1_700_000);
    expect(result?.edges[0]?.node.poolTokens.toString()).toBe('1.5');
    expect(result?.edges[0]?.node.liquidityUSD.toString()).toBe('44.25');
  });

  it('passes optional pagination values through when omitted', async () => {
    const emptyPage = { pageInfo, edges: [] };
    fetchEntities.mockResolvedValueOnce(emptyPage);

    await expect(fetchAccountLiquidityData('account-1', 'pool-1')).resolves.toEqual(emptyPage);

    expect(fetchEntities).toHaveBeenCalledWith(expect.any(Object), {
      filter: {
        accountLiquidityId: { equalTo: 'account-1-pool-1' },
      },
      first: undefined,
      after: undefined,
    });
  });

  it('returns null when Polkaswap returns no connection data', async () => {
    fetchEntities.mockResolvedValueOnce(null);

    await expect(fetchAccountLiquidityData('account-1', 'pool-1')).resolves.toBeNull();
  });
});
