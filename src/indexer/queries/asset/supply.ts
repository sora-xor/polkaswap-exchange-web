import { FPNumber } from '@/lib/substrate/math';
import { isBalanceCodec } from '@/lib/soraneo-wallet/src/util/assetAmount';
import { marketRequestOptions } from '@/indexer/queries/asset/batches';
import { VAL, PSWAP, VAL_CIRCULATING_DIFF, PSWAP_CIRCULATING_DIFF } from '@/lib/substrate/sdk/assets/consts';
import { getCurrentIndexer, type PolkaswapIndexer } from '@/lib/soraneo-wallet/src/services/indexer';
import { gql } from '@urql/core';

import { useSettingsStore } from '@/stores/settings';
import { waitForSoraNetworkFromEnv } from '@/utils';

import type {
  SnapshotTypes,
  AssetSnapshotEntity,
  ConnectionQueryResponse,
} from '@/lib/soraneo-wallet/src/services/indexer/types';

export type ChartData = {
  timestamp: number;
  value: FPNumber;
  mint: FPNumber;
  burn: FPNumber;
};

const PolkaswapAssetSupplyQuery = gql<ConnectionQueryResponse<AssetSnapshotEntity>>`
  query AssetSupplyQuery($after: Cursor, $type: SnapshotType, $id: String, $from: Int, $to: Int) {
    data: assetSnapshots(
      after: $after
      orderBy: TIMESTAMP_DESC
      filter: {
        and: [
          { type: { equalTo: $type } }
          { assetId: { equalTo: $id } }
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
          supply
          mint
          burn
        }
      }
    }
  }
`;

/** The indexer serializes both whole and fractional flows in natural units. */
const toFlow = (value: unknown): FPNumber | null => {
  if (typeof value !== 'string' || value.length > 160 || !/^(?:0|[1-9]\d*)(?:\.\d{1,18})?$/.test(value)) return null;
  return FPNumber.fromNatural(value);
};

/** Supply alone is a chain balance. Archive close-only rows lack the required observations. */
const parse = (node: AssetSnapshotEntity, decimals: number): ChartData | null => {
  if (!isBalanceCodec(node?.supply) || !/^(?:0|[1-9]\d*)$/.test(node.supply)) return null;
  if (
    (typeof node.timestamp !== 'string' && typeof node.timestamp !== 'number') ||
    !/^\d+$/.test(String(node.timestamp))
  )
    return null;
  const timestamp = Number(node.timestamp) * 1000;
  const mint = toFlow(node.mint);
  const burn = toFlow(node.burn);
  if (!mint || !burn || !Number.isSafeInteger(timestamp)) return null;
  return { timestamp, value: FPNumber.fromCodecValue(node.supply, decimals), mint, burn };
};

/** Prefer the active network when applying production-only circulating supply corrections. */
const resolveSoraNetwork = async (): Promise<string> => {
  try {
    return useSettingsStore().soraNetwork ?? (await waitForSoraNetworkFromEnv());
  } catch {
    return waitForSoraNetworkFromEnv();
  }
};

/** Read exact supply and flows for the selected token and interval, newest first. */
export async function fetchAssetSupplyData(
  id: string,
  from: number,
  to: number,
  type: SnapshotTypes,
  decimals = FPNumber.DEFAULT_PRECISION
): Promise<ChartData[]> {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > FPNumber.DEFAULT_PRECISION) return [];
  const polkaswapIndexer = getCurrentIndexer() as PolkaswapIndexer;
  const data = await polkaswapIndexer.services.explorer.fetchAllEntities(
    PolkaswapAssetSupplyQuery,
    { id, from, to, type },
    (node) => parse(node, decimals),
    marketRequestOptions
  );
  if (!data) throw new Error('Asset supply query failed');

  const indexedData = data.filter((item): item is ChartData => item !== null);

  if (![VAL.address, PSWAP.address].includes(id)) {
    return indexedData;
  }
  // VAL & PSWAP have huge difference between circulating & total supply on prod env
  const env = await resolveSoraNetwork();
  if (env !== 'Prod') return indexedData;

  const diff = id === VAL.address ? VAL_CIRCULATING_DIFF : PSWAP_CIRCULATING_DIFF;
  return indexedData.flatMap((item) => {
    if (item.value.isZero()) return [item];
    if (FPNumber.lt(item.value, diff)) return [];
    return [{ ...item, value: item.value.sub(diff) }];
  });
}
