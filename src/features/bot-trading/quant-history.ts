/** Current, exact hourly reserves shared by ready-made strategies and Strategy Studio. */
import { gql } from '@urql/core';
import { getCurrentIndexer, type PolkaswapIndexer } from '@/lib/soraneo-wallet/src/services/indexer';
import { DAI, ETH, PSWAP, VAL, XOR, XST, XSTUSD } from '@/lib/substrate/sdk/assets/consts';
import { readHistoryIdentity } from './playground-history';
import { parseIndexedQuantRows, type IndexedPoolHistoryRow, type IndexedQuantRow } from './pool-history';
import { quantCloseAt } from './quant-refresh';

const HOUR = 3_600_000;
const GENESIS = '0x7e4e32d0feafd4f9c9414b0be86373f9a1efa904809b683453a9af6856d38ad5';
/** Six continuous weeks, split evenly between initial training and blind testing. */
export const QUANT_HISTORY_HOURS = 42 * 24;
const ASSETS = [XOR, VAL, PSWAP, DAI, ETH, XSTUSD, XST].map(({ address, symbol, decimals }) => ({
  address,
  symbol,
  decimals,
}));
const METADATA = Object.fromEntries(ASSETS.map(({ address, symbol, decimals }) => [address, { symbol, decimals }]));
const PAGE_HOURS = 100;
type Explorer = PolkaswapIndexer['services']['explorer'];
type Page = Record<string, { pageInfo: { hasNextPage: boolean }; edges: { node: IndexedPoolHistoryRow }[] }>;

// The seven aliases are fixed SDK symbols. All request parameters travel as GraphQL variables.
const HourlyPools =
  gql<Page>(`query QuantHourlyPools(${ASSETS.map((a) => '$' + a.symbol + ': AssetSnapshotFilter!').join(', ')}) {
  ${ASSETS.map(
    (a) => `${a.symbol}: assetSnapshots(first: 100, filter: $${a.symbol}, orderBy: [TIMESTAMP_ASC]) {
    pageInfo { hasNextPage }
    edges { node { timestamp denominator closeEvidence } }
  }`
  ).join('\n')}
}`);

/**
 * Release a stalled read so automatic retries can run. The indexer client is shared with
 * the rest of the wallet, so an expired reader must never close its transport.
 */
async function boundedRead<T>(task: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('bots.errors.history')), 30_000);
  });
  try {
    return await Promise.race([task, expired]);
  } finally {
    clearTimeout(timer);
  }
}

/** Query a bounded range independently so a duplicate or truncated page cannot silently shift another hour. */
async function loadPage(
  session: Explorer,
  denominator: string,
  startAt: number,
  endAt: number
): Promise<IndexedQuantRow[]> {
  const variables = Object.fromEntries(
    ASSETS.map(({ address, symbol }) => [
      symbol,
      {
        assetId: { equalTo: address },
        type: { equalTo: 'HOUR' },
        timestamp: { greaterThanOrEqualTo: startAt / 1000, lessThanOrEqualTo: endAt / 1000 - 1 },
      },
    ])
  );
  const data = await boundedRead(session.request(HourlyPools, variables));
  const rows = new Map<string, IndexedPoolHistoryRow[]>();
  for (const { address, symbol } of ASSETS) {
    const page = data?.[symbol];
    if (page?.pageInfo?.hasNextPage !== false || !Array.isArray(page.edges) || page.edges.length > PAGE_HOURS)
      throw new Error('bots.errors.history');
    rows.set(
      address,
      page.edges.map(({ node }) => node)
    );
  }
  return parseIndexedQuantRows(rows, ASSETS, { startAt, endAt, genesisHash: GENESIS, denominator });
}

/**
 * Keep only one verified rolling window in memory. Re-read its last hour when extending it
 * and compare its finalized block pair, so an interrupted branch cannot be joined by timestamp.
 */
export function createQuantHistoryLoader() {
  let cached: { key: string; client: Explorer['client']; rows: IndexedQuantRow[] } | undefined;
  let pending: { key: string; client: Explorer['client']; task: Promise<string> } | undefined;

  /** Bind the current RPC, denomination, indexer and completed interval before sharing any work. */
  return async function fetchHistory(): Promise<string> {
    const identity = await boundedRead(readHistoryIdentity());
    const endAt = quantCloseAt(Date.now());
    const startAt = endAt - QUANT_HISTORY_HOURS * HOUR;
    const denominator = identity.currentDenominator;
    if (identity.genesisHash !== GENESIS || !denominator || !identity.finalizedAt || identity.finalizedAt < endAt)
      throw new Error('bots.errors.stale');
    const explorer = getCurrentIndexer()?.services.explorer;
    if (!explorer?.initClient()) throw new Error('bots.errors.history');
    const session = explorer.captureNetworkOnly();
    const client = session.client;
    const key = identity.key;
    const requestKey = JSON.stringify([key, endAt]);
    if (pending?.key === requestKey && pending.client === client) return pending.task;

    /** An endpoint change or a newly due close invalidates the whole in-flight study. */
    const check = () => {
      identity.assertCurrent();
      session.captureNetworkOnly();
      if (getCurrentIndexer()?.services.explorer !== explorer || quantCloseAt(Date.now()) !== endAt)
        throw new Error('bots.errors.stale');
    };

    /** Bound cold loads to three simultaneous reads. Hourly refreshes need just one small query. */
    async function load(denominator: string): Promise<string> {
      check();
      const retained =
        cached?.key === key && cached.client === client
          ? cached.rows.filter((row) => row.timestamp > startAt && row.timestamp <= endAt)
          : [];
      const overlap = retained.pop();
      let cursor = overlap ? overlap.timestamp - HOUR : startAt;
      if (retained.length && retained[0].timestamp !== startAt + HOUR) throw new Error('bots.errors.history');
      const pages: IndexedQuantRow[][] = [];
      let stopped = false;
      const read = async () => {
        while (!stopped && cursor < endAt) {
          check();
          const from = cursor;
          cursor = Math.min(endAt, cursor + PAGE_HOURS * HOUR);
          const index = pages.length;
          pages.push([]);
          pages[index] = await loadPage(session, denominator, from, cursor);
        }
      };
      try {
        await Promise.all([read(), read(), read()]);
      } finally {
        stopped = true;
      }
      check();
      const fresh = pages.flat();
      if (overlap && JSON.stringify(overlap) !== JSON.stringify(fresh[0])) {
        cached = undefined;
        throw new Error('bots.errors.stale');
      }
      const rows = retained.concat(fresh);
      if (
        rows.length !== QUANT_HISTORY_HOURS ||
        rows.some(
          (row, i) =>
            row.timestamp !== startAt + (i + 1) * HOUR ||
            (i > 0 &&
              (row.blockHeight <= rows[i - 1].blockHeight ||
                (row.blockHeight === rows[i - 1].blockHeight + 1 && row.blockHash !== rows[i - 1].nextBlockHash)))
        )
      )
        throw new Error('bots.errors.history');
      cached = { key, client, rows };
      return JSON.stringify({
        version: 1,
        kind: 'sora-pool-reserves-hourly',
        genesisHash: GENESIS,
        baseAsset: XOR.address,
        assets: ASSETS,
        generatedAt: Date.now(),
        rows: rows.map((row) => ({ ...row, metadata: METADATA })),
      });
    }

    const task = load(denominator);
    pending = { key: requestKey, client, task };
    try {
      return await task;
    } finally {
      if (pending?.task === task) pending = undefined;
    }
  };
}

/** A shared session prevents opening Studio from duplicating a full research download. */
export const fetchQuantArchiveText = createQuantHistoryLoader();
