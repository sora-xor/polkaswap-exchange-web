import { gql } from '@urql/core';

import { getCurrentIndexer } from '@/lib/soraneo-wallet/src/services/indexer';
import { ModuleMethods, ModuleNames } from '@/lib/soraneo-wallet/src/services/indexer/types/calls';
import { FPNumber } from '@/lib/substrate/sdk';
import { chartPriceRatio } from '@/utils/fp';
import { isJsonRecord } from '@/utils/indexerParsing';

import type { Asset } from '@/lib/substrate/sdk/assets/types';

type ChartToken = Pick<Asset, 'address' | 'decimals'>;

export interface ChartTrade {
  timestamp: number;
  side: 'buy' | 'sell';
  amount: FPNumber;
  quote: FPNumber;
  price: FPNumber;
}

export interface ChartHistory {
  trades: ChartTrade[];
  entry: FPNumber | null;
  avgBuy: FPNumber | null;
  avgSell: FPNumber | null;
}

const LIMIT = 100;
const U128_MAX = ((1n << 128n) - 1n).toString();
const query = gql<{ historyElements: { edges: { node: unknown }[] } }>`
  query ChartSwapHistory($filter: HistoryElementFilter!, $first: Int!) {
    historyElements(first: $first, filter: $filter, orderBy: [TIMESTAMP_DESC, ID_DESC]) {
      edges {
        node {
          id
          timestamp
          address
          module
          method
          execution
          data
        }
      }
    }
  }
`;

/** Indexed swap legs are natural units already. Reject excess precision instead of truncating it. */
function readAmount(value: unknown, decimals: number): FPNumber | null {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) return null;
  if (typeof value !== 'string' || !/^\d{1,39}(?:\.\d{1,18})?$/.test(value)) return null;
  const amount = FPNumber.fromNatural(value);
  const codec = amount.value.shiftedBy(decimals);
  return codec.isInteger() && codec.gt(0) && codec.lte(U128_MAX) ? amount : null;
}

/** Weight the price by base quantity, dividing once after both legs have been summed. */
export function averageTradePrice(trades: ChartTrade[]): FPNumber | null {
  if (!trades.length) return null;
  let amount = FPNumber.ZERO;
  let quote = FPNumber.ZERO;
  for (const trade of trades) {
    amount = amount.add(trade.amount);
    quote = quote.add(trade.quote);
  }
  return chartPriceRatio(quote, amount);
}

/** Read only this account's recent swaps, independent of wallet history pagination and local drafts. */
export async function fetchChartHistory(
  owner: string,
  base: ChartToken,
  quote: ChartToken
): Promise<ChartHistory | null> {
  if (!owner.trim() || !base.address.trim() || !quote.address.trim() || base.address === quote.address) return null;
  const explorer = getCurrentIndexer().services.explorer.captureNetworkOnly();
  const result = await explorer.request(query, {
    first: LIMIT,
    filter: {
      address: { equalTo: owner },
      module: { equalTo: ModuleNames.LiquidityProxy },
      method: { equalTo: ModuleMethods.LiquidityProxySwap },
      dataAssets: { contains: [base.address, quote.address] },
    },
  });
  const edges = result?.historyElements?.edges;
  if (!Array.isArray(edges) || edges.length > LIMIT) return null;

  const seen = new Set<string>();
  const trades: ChartTrade[] = [];
  for (const edge of edges) {
    const row = edge?.node;
    if (
      !isJsonRecord(row) ||
      row.address !== owner ||
      row.module !== ModuleNames.LiquidityProxy ||
      row.method !== ModuleMethods.LiquidityProxySwap ||
      !isJsonRecord(row.execution) ||
      row.execution.success !== true ||
      row.execution.error ||
      !isJsonRecord(row.data)
    )
      continue;
    const { id, timestamp, data } = row;
    if (
      typeof id !== 'string' ||
      !id ||
      id.trim() !== id ||
      seen.has(id) ||
      typeof timestamp !== 'number' ||
      !Number.isSafeInteger(timestamp) ||
      timestamp <= 0 ||
      timestamp > 0x7fffffff
    )
      continue;

    const buy = data.baseAssetId === quote.address && data.targetAssetId === base.address;
    if (!buy && !(data.baseAssetId === base.address && data.targetAssetId === quote.address)) continue;
    const amount = readAmount(buy ? data.targetAssetAmount : data.baseAssetAmount, base.decimals);
    const cost = readAmount(buy ? data.baseAssetAmount : data.targetAssetAmount, quote.decimals);
    if (!amount || !cost) continue;
    const price = chartPriceRatio(cost, amount);
    if (!FPNumber.gt(price, FPNumber.ZERO)) continue;
    seen.add(id);
    trades.push({ timestamp: timestamp * 1000, side: buy ? 'buy' : 'sell', price, amount, quote: cost });
  }
  if (!trades.length) return null;

  // Reverse ID_DESC ties before the stable timestamp sort, matching the explorer's ordering.
  trades.reverse().sort((a, b) => a.timestamp - b.timestamp);
  const buys = trades.filter((trade) => trade.side === 'buy');
  return {
    trades,
    entry: buys[0]?.price ?? null,
    avgBuy: averageTradePrice(buys),
    avgSell: averageTradePrice(trades.filter((trade) => trade.side === 'sell')),
  };
}
