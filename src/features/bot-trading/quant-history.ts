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
// Each alias stays within the indexer's 100-row limit. At most 28 aliases share a request.
const PAGES_PER_REQUEST = 4;
type Explorer = PolkaswapIndexer['services']['explorer'];
type Page = Record<string, { pageInfo: { hasNextPage: boolean }; edges: { node: IndexedPoolHistoryRow }[] }>;

/** Derive GraphQL names only from fixed SDK symbols and the page position. */
function alias(symbol: string, page: number): string {
  return page === 0 ? symbol : `${symbol}_${page}`;
}

/** Build the four bounded query shapes once. All filter values remain GraphQL variables. */
const queries = Array.from({ length: PAGES_PER_REQUEST }, (_, index) => {
  const names = Array.from({ length: index + 1 }, (_, page) => ASSETS.map(({ symbol }) => alias(symbol, page))).flat();
  return gql<Page>(`query QuantHourlyPools(${names.map((name) => '$' + name + ': AssetSnapshotFilter!').join(', ')}) {
    ${names
      .map(
        (name) => `${name}: assetSnapshots(first: ${PAGE_HOURS}, filter: $${name}, orderBy: [TIMESTAMP_ASC]) {
      pageInfo { hasNextPage }
      edges { node { timestamp denominator closeEvidence } }
    }`
      )
      .join('\n')}
  }`);
});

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

type DecodeBatch = (denominator: string) => IndexedQuantRow[];

/** Fetch only public data. Delay decoding until the connected node has confirmed its denomination. */
async function loadBatch(session: Explorer, startAt: number, endAt: number): Promise<DecodeBatch> {
  const ranges: Array<{ startAt: number; endAt: number }> = [];
  for (let from = startAt; from < endAt; from += PAGE_HOURS * HOUR) {
    ranges.push({ startAt: from, endAt: Math.min(endAt, from + PAGE_HOURS * HOUR) });
  }
  const variables = Object.fromEntries(
    ranges.flatMap((range, index) =>
      ASSETS.map(({ address, symbol }) => [
        alias(symbol, index),
        {
          assetId: { equalTo: address },
          type: { equalTo: 'HOUR' },
          timestamp: { greaterThanOrEqualTo: range.startAt / 1000, lessThanOrEqualTo: range.endAt / 1000 - 1 },
        },
      ])
    )
  );
  const data = await boundedRead(session.request(queries[ranges.length - 1], variables));
  return (denominator) =>
    ranges.flatMap((range, index) => {
      const rows = new Map<string, IndexedPoolHistoryRow[]>();
      for (const { address, symbol } of ASSETS) {
        const page = data?.[alias(symbol, index)];
        if (page?.pageInfo?.hasNextPage !== false || !Array.isArray(page.edges) || page.edges.length > PAGE_HOURS)
          throw new Error('bots.errors.history');
        rows.set(
          address,
          page.edges.map(({ node }) => node)
        );
      }
      return parseIndexedQuantRows(rows, ASSETS, { ...range, genesisHash: GENESIS, denominator });
    });
}

/** Keep the bounded batch order independent of network completion order. */
function fetchBatches(session: Explorer, cursor: number, endAt: number): Promise<DecodeBatch[]> {
  const requests: Promise<DecodeBatch>[] = [];
  const span = PAGES_PER_REQUEST * PAGE_HOURS * HOUR;
  for (let from = cursor; from < endAt; from += span) {
    requests.push(loadBatch(session, from, Math.min(endAt, from + span)));
  }
  return Promise.all(requests);
}

interface OpeningRead {
  valid: boolean;
  batch?: {
    explorer: Explorer;
    session: Explorer;
    client: Explorer['client'];
    endAt: number;
    task: Promise<DecodeBatch[]>;
  };
}

/**
 * Keep only one verified rolling window in memory. Re-read its last hour when extending it
 * and compare its finalized block pair, so an interrupted branch cannot be joined by timestamp.
 */
export function createQuantHistoryLoader() {
  let cached: { key: string; client: Explorer['client']; rows: IndexedQuantRow[] } | undefined;
  let pending: { key: string; client: Explorer['client']; task: Promise<string> } | undefined;

  let opening: OpeningRead | undefined;

  /** Warm only a first dashboard visit, sharing the raw response with any concurrent verified reader. */
  return async function fetchHistory(mode?: 'dashboard'): Promise<string> {
    if (mode !== 'dashboard' || cached || pending || opening) return verifiedHistory();
    const read: OpeningRead = { valid: true };
    opening = read;
    let stop: (() => void) | undefined;

    /** Only the public indexer may run ahead of RPC. Configuration changes permanently revoke this attempt. */
    function considerSource(ready: boolean): void {
      if (read.batch && !ready) read.valid = false;
      if (!ready || read.batch || pending || cached) return;
      try {
        const explorer = getCurrentIndexer()?.services.explorer;
        if (!explorer?.initClient()) return;
        const session = explorer.captureNetworkOnly();
        const client = session.client;
        const endAt = quantCloseAt(Date.now());
        const task = fetchBatches(session, endAt - QUANT_HISTORY_HOURS * HOUR, endAt);
        // A rejected node identity may discard this task before verifiedHistory awaits it.
        void task.catch(() => undefined);
        read.batch = { explorer, session, client, endAt, task };
      } catch {
        // A client still initializing will be checked again after the node is ready.
      }
    }

    void import('./quant-dashboard-source')
      .then(({ watchDashboardSource }) => {
        if (opening === read && !pending && !cached) stop = watchDashboardSource(GENESIS, considerSource);
      })
      .catch(() => {
        // Optional initialization must never prevent the normal verified path.
      });
    try {
      return await verifiedHistory();
    } finally {
      read.valid = false;
      stop?.();
      opening = undefined;
    }
  };

  /** Bind the current RPC, denomination, indexer and completed interval before sharing any work. */
  async function verifiedHistory(): Promise<string> {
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
    const read = opening;
    const batch = read?.batch;
    if (pending?.key === requestKey && pending.client === client) return pending.task;

    /** An endpoint change or a newly due close invalidates the whole in-flight study. */
    const check = () => {
      identity.assertCurrent();
      session.captureNetworkOnly();
      if (batch) {
        if (!read?.valid || batch.client !== client || batch.endAt !== endAt || batch.explorer !== explorer)
          throw new Error('bots.errors.stale');
        batch.session.captureNetworkOnly();
      }
      if (
        session.client !== client ||
        getCurrentIndexer()?.services.explorer !== explorer ||
        quantCloseAt(Date.now()) !== endAt
      )
        throw new Error('bots.errors.stale');
    };

    /** Bound cold loads to three simultaneous reads. Hourly refreshes need just one small query. */
    async function load(denominator: string): Promise<string> {
      check();
      // Another reader can finish the same full batch while the dashboard is still binding its RPC.
      const retained =
        !batch && cached?.key === key && cached.client === client
          ? cached.rows.filter((row) => row.timestamp > startAt && row.timestamp <= endAt)
          : [];
      const overlap = retained.pop();
      const cursor = overlap ? overlap.timestamp - HOUR : startAt;
      if (retained.length && retained[0].timestamp !== startAt + HOUR) throw new Error('bots.errors.history');
      const batches = await (batch?.task ?? fetchBatches(session, cursor, endAt));
      check();
      const fresh = batches.flatMap((decode) => decode(denominator));
      check();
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
  }
}

/** A shared session prevents opening Studio from duplicating a full research download. */
export const fetchQuantArchiveText = createQuantHistoryLoader();
