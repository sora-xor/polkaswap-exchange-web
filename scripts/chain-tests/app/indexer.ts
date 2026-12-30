/**
 * The price history of the private chain, served to the app like the public indexer serves it for SORA.
 *
 * Smart decides on 48 completed hourly closes of a pool, and a new chain has none. So the hours before the test are
 * made up and marked as such in the evidence. Every hour that ends while the chain runs is read from the chain: the
 * reserves in its last block before the hour and the block after it. The app cannot tell the two apart.
 */
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';

import { finalized, headerAt, poolReserves } from '../lib/blocks';
import { rpcOf } from '../lib/rpc';

import type { ApiPromise } from '@polkadot/api';
import type { AddressInfo } from 'node:net';

export const HOUR_S = 3_600;
const PAGE = 100;

/** A token as the indexer names it. */
export interface PricedAsset {
  address: string;
  symbol: string;
  decimals: number;
}

export interface ClosingBlock {
  height: number;
  hash: string;
  /** Chain time in whole seconds. */
  timestamp: number;
}

/** One completed hour: its last block, the next one, and the reserves of every pool in the last block. */
export interface HourClose {
  /** End of the hour, in seconds. */
  completedAt: number;
  closing: ClosingBlock;
  next: ClosingBlock;
  /** XOR and token reserves by token address, in base units. */
  pools: Record<string, [string, string]>;
  source: 'made up' | 'chain';
}

const madeUpHash = (text: string): string => `0x${createHash('sha256').update(`made up: ${text}`).digest('hex')}`;

/** An hour before the chain existed. Heights and hashes only have to look right; nothing on the chain has them. */
export function madeUpHour(completedAt: number, height: number, pools: HourClose['pools']): HourClose {
  return {
    completedAt,
    closing: { height, hash: madeUpHash(`${height}`), timestamp: completedAt - 6 },
    next: { height: height + 1, hash: madeUpHash(`${height + 1}`), timestamp: completedAt },
    pools,
    source: 'made up',
  };
}

/** The last final block before the hour ends, the first one after it, and the reserves in the former. */
export async function chainHour(api: ApiPromise, completedAt: number, tokens: readonly string[]): Promise<HourClose> {
  const rpc = rpcOf(api);
  const read = async (hash: string) => {
    const [{ number, parentHash }, at] = await Promise.all([headerAt(rpc, hash), api.at(hash)]);
    const time = (await at.query.timestamp.now()) as unknown as { toNumber(): number };
    return { height: number, hash, timestamp: Math.floor(time.toNumber() / 1000), parentHash };
  };
  let next = await read((await finalized(rpc)).hash);
  if (next.timestamp < completedAt) throw new Error(`No final block after ${completedAt} yet`);
  for (;;) {
    const block = await read(next.parentHash);
    if (block.timestamp < completedAt) {
      const pools = await Promise.all(
        tokens.map(async (token) => [token, (await poolReserves(api, token, block.hash)).map(String)] as const)
      );
      const plain = ({ height, hash, timestamp }: ClosingBlock) => ({ height, hash, timestamp });
      return {
        completedAt,
        closing: plain(block),
        next: plain(next),
        pools: Object.fromEntries(pools) as HourClose['pools'],
        source: 'chain',
      };
    }
    next = block;
  }
}

/** The record of one token and hour in the form of the indexer's `assetSnapshots`. XOR itself has no pool. */
export function hourRow(
  hour: HourClose,
  asset: PricedAsset,
  chain: { genesisHash: string; denominator: string; xor: PricedAsset }
) {
  const reserves = hour.pools[asset.address];
  return {
    timestamp: hour.closing.timestamp,
    denominator: chain.denominator,
    closeEvidence: {
      kind: 'finalized-hour-close',
      genesisHash: chain.genesisHash,
      completedAt: hour.completedAt,
      timestamp: hour.closing.timestamp,
      symbol: asset.symbol,
      requestedSymbol: asset.symbol,
      decimals: asset.decimals,
      blockHeight: hour.closing.height,
      blockHash: hour.closing.hash,
      nextBlockHeight: hour.next.height,
      nextBlockHash: hour.next.hash,
      nextTimestamp: hour.next.timestamp,
      xorPool:
        asset.address === chain.xor.address
          ? null
          : {
              baseAssetId: chain.xor.address,
              targetAssetId: asset.address,
              baseDecimals: chain.xor.decimals,
              targetDecimals: asset.decimals,
              baseAssetReserves: reserves[0],
              targetAssetReserves: reserves[1],
            },
    },
  };
}

interface SnapshotVariables {
  first?: number;
  after?: string;
  filter?: {
    assetId?: { equalTo?: string };
    type?: { equalTo?: string };
    timestamp?: { greaterThanOrEqualTo?: number; lessThanOrEqualTo?: number };
  };
}

/** One request of the app for hourly closes. */
export interface PriceRequest {
  at: number;
  asset: string;
  rows: number;
  /** End of the newest hour in the answer, in seconds. */
  last: number | null;
}

/** The hours that the server knows, and what the app asked for. */
export class PriceHistory {
  readonly hours = new Map<number, HourClose>();
  readonly requests: PriceRequest[] = [];

  constructor(
    private readonly assets: readonly PricedAsset[],
    private readonly chain: { genesisHash: string; denominator: string; xor: PricedAsset },
    private readonly now: () => number = Date.now
  ) {}

  add(hour: HourClose): void {
    this.hours.set(hour.completedAt, hour);
  }

  /** Answer one GraphQL request. Only the query for hourly pool closes is known. */
  answer(query: string, variables: SnapshotVariables): unknown {
    const { first = PAGE, after = '', filter = {} } = variables;
    const asset = this.assets.find(({ address }) => address === filter.assetId?.equalTo);
    if (
      !query.includes('assetSnapshots') ||
      !query.includes('closeEvidence') ||
      filter.type?.equalTo !== 'HOUR' ||
      !asset
    )
      return { errors: [{ message: 'The local price server only knows hourly pool closes' }] };
    const from = filter.timestamp?.greaterThanOrEqualTo ?? 0;
    const to = filter.timestamp?.lessThanOrEqualTo ?? Infinity;
    const rows = [...this.hours.values()]
      .filter(({ closing }) => closing.timestamp >= from && closing.timestamp <= to)
      .sort((a, b) => a.completedAt - b.completedAt);
    const start = after ? Number(after) : 0;
    const page = rows.slice(start, start + Math.min(first, PAGE));
    const end = start + page.length;
    this.requests.push({
      at: this.now(),
      asset: asset.symbol,
      rows: page.length,
      last: page.at(-1)?.completedAt ?? null,
    });
    return {
      data: {
        data: {
          pageInfo: { hasNextPage: end < rows.length, endCursor: String(end) },
          edges: page.map((hour) => ({ node: hourRow(hour, asset, this.chain) })),
        },
      },
    };
  }
}

/** Serve a history on a free loopback port. The app asks with GET or POST, as GraphQL clients do. */
export async function servePrices(history: PriceHistory): Promise<{ url: string; close(): Promise<void> }> {
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      let status = 200;
      let answer: unknown;
      try {
        const { searchParams } = new URL(request.url ?? '/', 'http://127.0.0.1');
        const asked =
          request.method === 'POST'
            ? (JSON.parse(Buffer.concat(chunks).toString('utf8')) as { query: string; variables?: SnapshotVariables })
            : {
                query: searchParams.get('query') ?? '',
                variables: JSON.parse(searchParams.get('variables') ?? '{}') as SnapshotVariables,
              };
        answer = history.answer(asked.query, asked.variables ?? {});
      } catch {
        status = 400;
        answer = { errors: [{ message: 'Not a GraphQL request' }] };
      }
      response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
