/**
 * What a run must show, computed from three records that do not depend on each other: the finalized blocks
 * read by the test, the blocks and orders that passed the proxy, and the journal of the app's stored ledger.
 *
 * Everything here is pure. Token amounts are integers in base units, kept as text. A check that does not hold is
 * a finding, never something to adjust.
 */
import { holds, type Check } from '../lib/verdict';

import type { BlockRead, ChainCall, Submission } from './proxy';

/** Balances and nonce of the trading account in one finalized block. */
export interface AccountState {
  nonce: number;
  xor: string;
  dai: string;
}

/** A signed transaction of the trading account inside a finalized block. */
export interface IncludedOrder {
  hash: string;
  index: number;
  nonce: number;
  success: boolean;
  events: string[];
  error?: string;
  bytes?: number;
  /** Network fee withdrawn, in base units of XOR. */
  fee?: string[];
  /** Trades of the liquidity proxy, with the sources that filled them. */
  exchanges?: { amountIn: string; amountOut: string; sources: string[] }[];
  /** XOR and DAI reserves of the pool in the block before. */
  poolBefore?: string[];
}

/** One finalized block as the test read it. */
export interface TraceBlock {
  height: number;
  hash: string;
  at: number;
  account: AccountState;
  orders: IncludedOrder[];
}

/** The stored order fields that these checks use. */
export interface StoredOrder {
  id: string;
  botId: string;
  status: string;
  createdAt: number;
  inputCodec: string;
  txHash?: string;
  signedAtBlock?: number;
  expiresAtBlock?: number;
  outputCodec?: string;
  actualFeeCodec?: string;
  expired?: { finalizedBlock: number; scannedFrom: number; scannedThrough: number };
  finalized?: { blockHash: string; blockNumber: number; extrinsicIndex: number };
}

/** The stored bot fields that these checks use. */
export interface StoredBot {
  id: string;
  name: string;
  status: string;
  sessionExpiresAt: number;
  portfolio: { holdings: Record<string, string>; feesPaidCodec: string; trades: number };
  activity: { message: string; timestamp: number }[];
}

/** One committed state of the ledger. */
export interface LedgerCommit {
  at: number;
  bots: StoredBot[];
  orders: StoredOrder[];
}

/** What the signature itself says about the order's life. */
export interface OrderEra {
  /** Block whose hash was signed. */
  birth: number;
  period: number;
  /** Highest block that can contain the order. */
  last: number;
}

const DATABASE = 'polkaswap-bots-v1';

/** Read the journal that `browser.ts` writes. An unfinished last line of a killed process is left out. */
export function parseJournal(text: string): LedgerCommit[] {
  const lines = text.split('\n');
  const complete = text.endsWith('\n') ? lines : lines.slice(0, -1);
  return complete.filter(Boolean).flatMap((line) => {
    const { at, stored } = JSON.parse(line) as {
      at: number;
      stored: Record<string, { ledger?: [string, { bots: StoredBot[]; orders: StoredOrder[] }][] }>;
    };
    const state = stored[DATABASE]?.ledger?.find(([key]) => key === 'state')?.[1];
    return state ? [{ at, bots: state.bots, orders: state.orders }] : [];
  });
}

/** Every stored version of one order, without repeats. */
export function orderVersions(commits: LedgerCommit[], id: string): { at: number; order: StoredOrder }[] {
  let last = '';
  return commits.flatMap(({ at, orders }) => {
    const order = orders.find((item) => item.id === id);
    const text = JSON.stringify(order);
    if (!order || text === last) return [];
    last = text;
    return [{ at, order }];
  });
}

/** The newest entry of a bot's activity. The app stores the newest first, so that one wins a tie. */
export function latestEvent(bot: Pick<StoredBot, 'activity'>): StoredBot['activity'][number] | undefined {
  return bot.activity.reduce<StoredBot['activity'][number] | undefined>(
    (found, item) => (!found || item.timestamp > found.timestamp ? item : found),
    undefined
  );
}

/** Every change of a bot's status, holdings or latest event. */
export function botVersions(commits: LedgerCommit[], id: string) {
  let last = '';
  return commits.flatMap(({ at, bots }) => {
    const bot = bots.find((item) => item.id === id);
    if (!bot) return [];
    const { holdings, feesPaidCodec, trades } = bot.portfolio;
    const row = { status: bot.status, event: latestEvent(bot)?.message, holdings, feesPaidCodec, trades };
    const text = JSON.stringify(row);
    if (text === last) return [];
    last = text;
    return [{ at, ...row }];
  });
}

/** True while the ledger still reserves the order's amount. */
export const reserved = (order: StoredOrder): boolean => !['confirmed', 'failed'].includes(order.status);

/** The era of a signed payload. `blockNumber` and `era` are the fields that the wallet signed. */
export function payloadEra(payload: { blockNumber: string; era: string }): OrderEra {
  const birth = Number(BigInt(payload.blockNumber));
  const bytes = /^0x([0-9a-f]{2})([0-9a-f]{2})$/i.exec(payload.era);
  if (!bytes) throw new Error(`Not a mortal era: ${payload.era}`);
  const encoded = parseInt(bytes[1], 16) + (parseInt(bytes[2], 16) << 8);
  const period = 2 << (encoded % 16);
  const phase = (encoded >> 4) * Math.max(period >> 12, 1);
  if (birth % period !== phase) throw new Error(`Era ${payload.era} does not start at block ${birth}`);
  return eraFrom(period, birth);
}

/** The blocks that an era allows. Block `birth` itself was signed and is already in the past. */
export const eraFrom = (period: number, birth: number): OrderEra => ({ birth, period, last: birth + period - 1 });

const span = (values: number[]): string =>
  values.length > 6 ? `${values.slice(0, 6).join(', ')} and ${values.length - 6} more` : values.join(', ') || 'none';
const heights = (from: number, through: number): number[] =>
  Array.from({ length: Math.max(0, through - from + 1) }, (_, index) => from + index);

/** The blocks of `from..through` that the test did not read itself. Any gap makes a run inconclusive. */
export function missingBlocks(trace: TraceBlock[], from: number, through: number): number[] {
  const known = new Set(trace.map((block) => block.height));
  return heights(from, through).filter((height) => !known.has(height));
}

export interface ExpiryEvidence {
  order: { id: string; hash: string; era: OrderEra };
  commits: LedgerCommit[];
  trace: TraceBlock[];
  reads: BlockRead[];
}

/**
 * The order was released as expired, only after every block that could hold it was final and read, without
 * any charge, and it is in no block up to the end of the run.
 */
export function checkExpiry({ order, commits, trace, reads }: ExpiryEvidence): Check[] {
  const { birth, last } = order.era;
  const versions = orderVersions(commits, order.id);
  const release = versions.find((version) => version.order.expired);
  const freed = versions.find((version) => !reserved(version.order));
  const missing = missingBlocks(trace, birth, trace.at(-1)?.height ?? last);
  const found = trace.filter((block) => block.orders.some((item) => item.hash === order.hash));
  const complete = [
    holds('test read every block itself', 'no gap', `missing: ${span(missing)}`, missing.length === 0),
    holds(
      'order is in no block up to the end of the run',
      'none',
      span(found.map((block) => block.height)),
      found.length === 0
    ),
  ];
  if (!release)
    return [
      holds('released as expired', 'yes', versions.at(-1)?.order.status ?? 'order not stored', false),
      ...complete,
    ];

  const byHeight = new Map(trace.map((block) => [block.height, block]));
  const possible = heights(birth + 1, last);
  const proof = release.order.expired!;
  const lateRead = possible.filter((height) => {
    const block = byHeight.get(height);
    return !reads.some(
      (read) => read.served && read.height === height && read.hash === block?.hash && read.at <= release.at
    );
  });
  const states = trace.filter((block) => block.height >= birth && block.height <= proof.finalizedBlock);
  const changed = states.filter(({ account }) => JSON.stringify(account) !== JSON.stringify(states[0].account));
  const before = commits.filter((commit) => commit.at < release.at).at(-1);
  const after = commits.find((commit) => commit.at === release.at);
  const portfolio = (commit?: LedgerCommit) => {
    const bot = commit?.bots.find((item) => item.id === release.order.botId);
    return bot ? JSON.stringify(bot.portfolio) : 'not stored';
  };
  return [
    holds(
      'reservation held until the proof',
      'first release carries the proof',
      freed === release ? 'yes' : 'no',
      freed === release
    ),
    holds(
      'released after the last possible block was final',
      `final block at least ${last}`,
      `final block ${proof.finalizedBlock}`,
      proof.finalizedBlock >= last && (byHeight.get(last)?.at ?? Infinity) <= release.at + 2_000
    ),
    holds(
      'every possible block read by the app before the release',
      `blocks ${birth + 1} to ${last}`,
      `not read: ${span(lateRead)}`,
      possible.length > 0 && lateRead.length === 0
    ),
    ...complete,
    holds(
      'account unchanged from signing to the proof',
      JSON.stringify(states[0]?.account ?? null),
      changed.length ? JSON.stringify(changed[0].account) : 'same in every block',
      states.length > 0 && changed.length === 0
    ),
    holds('no fee booked', '0', String(release.order.actualFeeCodec), release.order.actualFeeCodec === '0'),
    holds(
      'bot holdings unchanged by the release',
      portfolio(before),
      portfolio(after),
      portfolio(before) === portfolio(after)
    ),
  ];
}

/** While the order was reserved the app sent no other order for the account. */
export function checkWaited(submissions: Submission[], commits: LedgerCommit[], orderId: string): Check {
  const versions = orderVersions(commits, orderId);
  const freedAt = versions.find((version) => !reserved(version.order))?.at ?? Infinity;
  const early = submissions.slice(1).filter((item) => item.at < freedAt);
  return holds('no other order while the first was open', '0', String(early.length), early.length === 0);
}

/** The bots waited with a running session, from sending the order until it was resolved. */
export function checkKeptRunning(botIds: string[], sentAt: number, commits: LedgerCommit[], orderId: string): Check {
  const resolvedAt = orderVersions(commits, orderId).find((version) => !reserved(version.order))?.at ?? Infinity;
  const stopped = botIds.flatMap((id) => {
    const row = botVersions(commits, id).find(
      ({ at, status }) => at > sentAt && at < resolvedAt && status !== 'running'
    );
    return row ? [`${row.status} ${Math.round((row.at - sentAt) / 1000)} s after sending (${row.event})`] : [];
  });
  return holds(
    'bots stay running while the order is open',
    'running until the order is resolved',
    stopped.length ? stopped.join('; ') : 'running',
    stopped.length === 0
  );
}

/** Longest wait for the run host, which looks every 30 s and is given one missed turn. */
export const CONTINUE_MS = 65_000;

/** After the order was resolved every bot has a running session again, without any action of a user. */
export function checkContinued(activeAfterMs: number | null, wallet: string): Check {
  return holds(
    'session goes on by itself after the order was resolved',
    `active within ${CONTINUE_MS / 1000} s`,
    activeAfterMs === null ? `not active (${wallet})` : `active after ${Math.round(activeAfterMs / 1000)} s`,
    activeAfterMs !== null && activeAfterMs <= CONTINUE_MS
  );
}

/** Size and duration of the scan that ended with the release. */
export interface ScanTiming {
  durationMs: number;
  requests: number;
  /** Most requests that ran strictly one after another. It counts the round trips only if answers take a while. */
  rounds: number;
  /** Blocks whose body came from the node. polkadot-js keeps the others from an earlier scan. */
  blocks: number;
}

/**
 * Measure the last scan before `releasedAt`. The app asks for the finalized head twice, first and once more after
 * the last block, so the scan starts at the last request but one.
 */
export function scanTiming(calls: ChainCall[], releasedAt: number): ScanTiming | null {
  const earlier = calls.filter((call) => call.answeredAt <= releasedAt);
  const startedAt = earlier.filter((call) => call.method === 'chain_getFinalizedHead').at(-2)?.at;
  if (startedAt === undefined) return null;
  const scan = earlier.filter((call) => call.at >= startedAt).sort((a, b) => a.answeredAt - b.answeredAt);
  let rounds = 0;
  let free = -Infinity;
  for (const call of scan)
    if (call.at >= free) {
      rounds++;
      free = call.answeredAt;
    }
  return {
    durationMs: scan.at(-1)!.answeredAt - startedAt,
    requests: scan.length,
    rounds,
    blocks: new Set(scan.flatMap(({ height }) => (height === undefined ? [] : [height]))).size,
  };
}

/** The withheld block kept the order reserved, and the release came only after it was served. */
export function checkUnreadable(
  height: number,
  liftedAt: number,
  reads: BlockRead[],
  commits: LedgerCommit[],
  order: { id: string; era: OrderEra },
  trace: TraceBlock[]
): Check[] {
  const attempts = reads.filter((read) => read.height === height);
  const refused = attempts.filter((read) => !read.served);
  const served = attempts.find((read) => read.served);
  const release = orderVersions(commits, order.id).find((version) => !reserved(version.order));
  const final = trace.find((block) => block.height === order.era.last);
  const refusedAfterEnd = refused.filter((read) => final && read.at > final.at);
  return [
    holds(
      'app asked for the withheld block',
      'at least 2 refusals after the era',
      String(refusedAfterEnd.length),
      refusedAfterEnd.length >= 2
    ),
    holds(
      'no release while the block was withheld',
      `after ${new Date(liftedAt).toISOString()}`,
      release ? new Date(release.at).toISOString() : 'not released',
      !!release && release.at > liftedAt
    ),
    holds(
      'released after the block was read',
      'read first',
      served && release ? `${release.at - served.at} ms later` : 'not read or not released',
      !!served && !!release && served.at >= liftedAt && served.at <= release.at
    ),
  ];
}

/** An order that a block took after the 90 s watch is settled as filled and the session goes on. */
export function checkLateFill(
  order: { id: string; hash: string; era: OrderEra; submittedAt: number },
  commits: LedgerCommit[],
  trace: TraceBlock[],
  activeIds: string[],
  watchMs: number
): Check[] {
  const block = trace.find((item) => item.orders.some((included) => included.hash === order.hash));
  const included = block?.orders.find((item) => item.hash === order.hash);
  const settled = orderVersions(commits, order.id).find((version) => !reserved(version.order));
  const bot = commits.at(-1)?.bots.find((item) => item.id === settled?.order.botId);
  return [
    holds(
      'included late in its era',
      `block ${order.era.birth + 1} to ${order.era.last}, more than ${watchMs / 1000} s after sending`,
      block
        ? `block ${block.height}, ${Math.round((block.at - order.submittedAt) / 1000)} s after sending`
        : 'not included',
      !!block && !!included?.success && block.height <= order.era.last && block.at - order.submittedAt > watchMs
    ),
    holds(
      'settled as filled from that block',
      block ? `confirmed in block ${block.height}` : 'confirmed',
      settled ? `${settled.order.status} in block ${settled.order.finalized?.blockNumber ?? 'unknown'}` : 'still open',
      settled?.order.status === 'confirmed' &&
        settled.order.finalized?.blockHash === block?.hash &&
        !settled.order.expired
    ),
    holds(
      'session not ended',
      'running and active',
      `${bot?.status ?? 'not stored'}, ${bot && activeIds.includes(bot.id) ? 'active' : 'not active'}`,
      bot?.status === 'running' && activeIds.includes(bot.id)
    ),
  ];
}

/**
 * After the first order was resolved, the account's nonces go on without a gap, and the second bot's own order is
 * included and filled. Which bot trades first is not part of the plan; the evidence shows it.
 */
export function checkSecondBot(
  botId: string,
  nextNonce: number,
  resolvedAt: number,
  commits: LedgerCommit[],
  trace: TraceBlock[]
): Check[] {
  const later = (commits.at(-1)?.orders ?? [])
    .filter((order) => order.createdAt >= resolvedAt)
    .sort((a, b) => a.createdAt - b.createdAt);
  const included = later.map(({ txHash }) =>
    trace.flatMap(({ orders }) => orders).find((order) => order.hash === txHash)
  );
  const nonces = included.map((order) => order?.nonce ?? 'not included');
  const position = later.findIndex((order) => order.botId === botId);
  const own = included[position];
  const outcome = own ? (own.success ? 'success' : `failed ${own.error ?? ''}`) : 'not included';
  return [
    holds(
      'later orders use the nonces from the free one on',
      `from ${nextNonce} without a gap`,
      nonces,
      nonces.length > 0 && nonces.every((nonce, index) => nonce === nextNonce + index)
    ),
    holds(
      'order of the second bot is included and filled',
      'success, confirmed',
      `${outcome}, ${later[position]?.status ?? 'no order'}`,
      own?.success === true && later[position].status === 'confirmed'
    ),
  ];
}
