import { computed, getCurrentScope, onScopeDispose, ref, shallowRef, watch, type ComputedRef } from 'vue';

import {
  ETH_BRIDGE_APPROVAL_ALLOWANCE_MS,
  type EthBridgeApprovalDelayProgress,
  getEthBridgeApprovalDelayEstimate,
} from '@/features/bridge/pages/bridgeTransactionPage.utils';
import { BridgeTxStatus } from '@/lib/substrate/sdk/bridgeProxy/consts';
import { Operation } from '@/lib/substrate/sdk/types';
import { useSettingsStore } from '@/stores/settings';
import { ethBridgeApi } from '@/utils/bridge/eth/api';
import { BLOCK_PRODUCE_TIME_MS, ETH_BRIDGE_STATES } from '@/utils/bridge/eth/constants';

import type { IBridgeTransaction } from '@/lib/substrate/sdk';
import type { Nullable } from '@/types/common';

/** Longest wait between two reads of one kind after reads that gave nothing usable: SORA blocks, or wallet block updates for saved-history lookups. */
export const APPROVAL_DELAY_MAX_BACKOFF_BLOCKS = 32;

/** Reads of one kind that may give nothing usable in a row before the panel stops reading for the source. */
export const APPROVAL_DELAY_MAX_MISSES = 8;

/** Saved-history lookups per page row and page activation while the row waits for its first request hash. */
export const APPROVAL_DELAY_MAX_LOOKUPS = 8;

/**
 * Age, in SORA blocks, after which a `Pending` reading no longer shows the panel. The status is
 * read again on every new block while the request is pending, so a reading only gets this old
 * when the reads hang or fail.
 */
export const APPROVAL_DELAY_STATUS_MAX_AGE_BLOCKS = 2;

/**
 * Wall time, in milliseconds on the monotonic clock (`performance.now()`), for which a `Pending`
 * reading counts after the block it was read at arrived. It hides the panel when no fresh reading
 * arrives, also when the node stops reporting new blocks.
 */
export const APPROVAL_DELAY_STATUS_MAX_AGE_MS = 30_000;

/**
 * Best blocks after the registration height within which the panel must see the request's block
 * finalized. Past them it stops reading and hides, as production shows no panel.
 */
export const APPROVAL_DELAY_FINALITY_WAIT_BLOCKS = 20;

/**
 * SORA blocks after the estimate has run out during which the panel keeps reading the status.
 * After them it stops reading and hides, as production shows no panel.
 */
export const APPROVAL_DELAY_EXTRA_BLOCKS = 20;

/** Request and block hashes are 32-byte hex values; nothing else is passed to a chain read. */
const HASH_PATTERN = /^0x[0-9a-fA-F]{64}$/;

const isHash = (value: unknown): value is string => typeof value === 'string' && HASH_PATTERN.test(value);

/**
 * Statuses that an outgoing request never leaves for `Pending` again on SORA spec 142: `Pending`
 * is written only when a request is registered, and an outgoing transfer's request hash is unique.
 * Once one of these is read, the panel stops reading for that request.
 */
const SETTLED_STATUSES = new Set<string>([
  BridgeTxStatus.Ready,
  BridgeTxStatus.Frozen,
  BridgeTxStatus.Done,
  BridgeTxStatus.Failed,
  BridgeTxStatus.Broken,
]);

/**
 * Returns the variant name of an `ethBridge.requestStatuses` value as `toHuman()` renders it:
 * a variant without data is its name (`Pending`), while `Failed` and `Broken`, which carry
 * dispatch errors, are a one-key object such as `{ Failed: 'Other' }`. Anything else, including a
 * missing entry, is `null`. Only this panel uses it; the bridge trackers are not changed.
 */
const getRequestStatusVariant = (status: unknown): string | null => {
  if (typeof status === 'string') return status || null;
  if (!status || typeof status !== 'object' || Array.isArray(status)) return null;

  const variants = Object.keys(status);

  return variants.length === 1 ? variants[0] : null;
};

/** The node API object the panel reads from. */
type ChainApi = typeof ethBridgeApi.api;

/** A best or finalized block reported by the observed API, with the monotonic time it arrived. */
type Head = {
  number: number;
  hash: string;
  parentHash: string;
  arrivedAt: number;
};

/** A finalized block, with the best block the panel held when it arrived. */
type FinalizedHead = Head & { observedAt: Head | null };

/** Scheduling of one kind of chain read for one source. */
type ReadSchedule = {
  inFlight: boolean;
  /** Reads in a row that gave nothing usable. */
  misses: number;
  /** First block number at which the next read may start. */
  nextBlock: number;
};

/**
 * One request hash for one page row, on one node API object and runtime version, with what the
 * panel has learned and spent for it. Records live for the page activation: a source that goes
 * away (a saved-history miss, a disconnect, another row) and comes back keeps its budget.
 */
type SourceRecord = {
  rowId: string;
  hash: string;
  chain: ChainApi;
  specVersion: number;
  /** The runtime's `outgoingApprovalDelayMs`; 0 when it has none. */
  delayMs: number;
  /** Registration height read at a best block; `null` until known. */
  height: number | null;
  /** The best block at which the request's block was first seen finalized; `null` until then. */
  start: { number: number; arrivedAt: number } | null;
  heightReads: ReadSchedule;
  finalityReads: ReadSchedule;
  statusReads: ReadSchedule;
  /** No more reads (and nothing shown) for this source. */
  isStopped: boolean;
  isFailureLogged: boolean;
};

/** A `Pending` reading: the source and the best block whose state was read. */
type Reading = {
  record: SourceRecord;
  block: number;
  hash: string;
  /** Monotonic arrival time of that block. */
  arrivedAt: number;
};

/** Minimal shape of an RxJS subscription to a head stream. */
type HeadSubscription = { unsubscribe: () => void };

type HeadStream = {
  subscribe: (observer: {
    next: (value: unknown) => void;
    error: (error: unknown) => void;
    complete: () => void;
  }) => HeadSubscription;
};

/** The head observation of one composable: best and finalized head subscriptions on one API object. */
type HeadObservation = {
  chain: ChainApi;
  subscriptions: HeadSubscription[];
};

const createReadSchedule = (): ReadSchedule => ({ inFlight: false, misses: 0, nextBlock: 0 });

/**
 * Counts a read that gave nothing usable. The next read waits 1, 2, 4, ... blocks, up to
 * `APPROVAL_DELAY_MAX_BACKOFF_BLOCKS`, from the block at which this read started. Returns `true`
 * after `APPROVAL_DELAY_MAX_MISSES` such reads in a row: reading stops for the source.
 */
const backOff = (schedule: ReadSchedule, startBlock: number): boolean => {
  schedule.misses += 1;

  if (schedule.misses >= APPROVAL_DELAY_MAX_MISSES) return true;

  schedule.nextBlock = Math.max(
    schedule.nextBlock,
    startBlock + Math.min(2 ** (schedule.misses - 1), APPROVAL_DELAY_MAX_BACKOFF_BLOCKS)
  );
  return false;
};

/** Monotonic milliseconds; `Date.now()` only where `performance` is missing. */
const now = (): number =>
  typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();

/** A block number from a `u32`/`Compact` codec (or a plain number); 0 when it is not a usable block number. */
const toBlockNumber = (value: unknown): number => {
  try {
    const number = typeof value === 'number' ? value : (value as { toNumber?: () => number } | null)?.toNumber?.();

    return typeof number === 'number' && Number.isSafeInteger(number) && number > 0 ? number : 0;
  } catch {
    return 0;
  }
};

/** A 32-byte hash from a codec's `toHex()`; '' otherwise. */
const toHash = (value: unknown): string => {
  const hex = (value as { toHex?: () => unknown } | null)?.toHex?.();

  return isHash(hex) ? hex : '';
};

/** A header from `chain_subscribeNewHeads` / `chain_subscribeFinalizedHeads`, stamped with its arrival time; `null` if unusable. */
const toHead = (value: unknown): Head | null => {
  try {
    const header = value as { number?: unknown; hash?: unknown; parentHash?: unknown } | null;
    const number = toBlockNumber(header?.number);
    const hash = toHash(header?.hash);
    const parentHash = toHash(header?.parentHash);

    return number && hash && parentHash ? { number, hash, parentHash, arrivedAt: now() } : null;
  } catch {
    return null;
  }
};

/**
 * The API object's own best and finalized head streams (`chain_subscribeNewHeads`,
 * `chain_subscribeFinalizedHeads`). Polkadot.js memoises each per API object and shares it between
 * subscribers. `null` while the API has no decorated RPC yet.
 */
const getHeadStreams = (chain: ChainApi): { best: HeadStream; finalized: HeadStream } | null => {
  const rpc = (
    chain as unknown as {
      rx?: { rpc?: { chain?: { subscribeNewHeads?: () => HeadStream; subscribeFinalizedHeads?: () => HeadStream } } };
    }
  ).rx?.rpc?.chain;

  if (typeof rpc?.subscribeNewHeads !== 'function' || typeof rpc.subscribeFinalizedHeads !== 'function') return null;

  return { best: rpc.subscribeNewHeads(), finalized: rpc.subscribeFinalizedHeads() };
};

/** Starts a chain read, turning a synchronous throw into a rejected read. */
const startRead = <T>(read: () => Promise<T>): Promise<T> => {
  try {
    return read();
  } catch (error) {
    return Promise.reject(error);
  }
};

/**
 * Reads the request hash of an outgoing transfer from saved SDK history by row id, without side
 * effects: `AccountStorage.peek` returns the current or legacy snapshot as stored and, unlike
 * `getHistory`, the `history` getter and `AccountStorage.get`, never migrates, writes or removes a
 * key and never replaces the SDK's history cache.
 */
const peekSavedRequestHash = (id: string): string => {
  try {
    const raw = ethBridgeApi.accountStorage?.peek(ethBridgeApi.historyNamespace) ?? '';
    const history: unknown = raw ? JSON.parse(raw) : null;

    if (!history || typeof history !== 'object' || !Object.prototype.hasOwnProperty.call(history, id)) return '';

    const saved = (history as Record<string, unknown>)[id] as Nullable<{
      id?: unknown;
      type?: unknown;
      hash?: unknown;
    }>;

    return saved?.id === id && saved.type === Operation.EthBridgeOutgoing && isHash(saved.hash) ? saved.hash : '';
  } catch {
    return '';
  }
};

/**
 * Follows the bridge peers' signing delay for an outgoing Hashi transfer that is waiting for
 * approvals, so the transaction page can show where the wait stands instead of a silent spinner.
 * It only reads the chain and saved history and computes what to show; it never changes the
 * transfer, its history (saved or in the store) or its tracking, and it emits nothing that other
 * code observes.
 *
 * The delay comes from the runtime constant `ethBridge.outgoingApprovalDelayMs`; on a runtime
 * without it `progress` stays `null` and nothing is read.
 *
 * Request hash. The page row's `hash` is used when it has one. Otherwise the saved SDK history row
 * with the same id is read with `AccountStorage.peek` (no migration, no write, no cache change), at
 * most `APPROVAL_DELAY_MAX_LOOKUPS` times per row, 1, 2, 4, ... wallet block updates apart, only
 * while the node is connected and its runtime has the delay, and not again once the hash is found.
 *
 * Heads. Every block the panel uses comes from its own subscriptions to the captured API object's
 * best and finalized heads (`chain_subscribeNewHeads`, `chain_subscribeFinalizedHeads`); the
 * store's block number only prompts re-checks. Until the captured API reports a head, nothing is
 * read or shown. The subscriptions are replaced when the API object changes and released on a
 * disconnect, when nothing more is read, and when the page closes.
 *
 * Reads are pinned. The registration height and the status are read at the hash of the best block
 * the panel attributes them to, and the finality check at the hash of a finalized block
 * (`EthBridgeApi.getRequestSubmissionHeightAt` / `getRequestStatusAt`, i.e. `state_getStorage`
 * with a block hash). Polkadot.js memoises outstanding RPC requests by method and parameters, so a
 * pinned read can never be shared with the trackers' or history restoration's latest-state reads.
 *
 * What it shows (`progress`), only on a fresh, positive `Pending` reading:
 * - before the request's block is seen finalized: no estimate (`isFinalized: false`);
 * - after: the delay plus `ETH_BRIDGE_APPROVAL_ALLOWANCE_MS`, counted from the best block at which
 *   finality was first seen (peers start their timers only after finality), in best blocks at 6 s
 *   but never faster than the monotonic clock between those blocks' arrival;
 * - `block`: the best block whose state was read as `Pending`.
 * A reading is fresh while it was taken on the active source, the best block is at most
 * `APPROVAL_DELAY_STATUS_MAX_AGE_BLOCKS` past it, every head since extended the previous one
 * (a lower head, another head at the same height or a head on another parent withdraws it until a
 * new reading arrives), and its block arrived less than `APPROVAL_DELAY_STATUS_MAX_AGE_MS` ago.
 *
 * Reads per source (request hash, page row, API object, runtime version), one of each kind at a time:
 * - height: at a best block until known; back-off after misses, at most `APPROVAL_DELAY_MAX_MISSES`;
 * - finality: at a finalized block at or above the height until the request is found there; same
 *   back-off and limit;
 * - status: at most once per new best block number from the height, while the best block is within
 *   `APPROVAL_DELAY_FINALITY_WAIT_BLOCKS` of the height before finality, and within
 *   `APPROVAL_DELAY_EXTRA_BLOCKS` of the end of the estimate after it; a missing, unrecognised or
 *   failed read backs off; a status in `SETTLED_STATUSES` ends all reads for the source.
 * A source that goes away and comes back keeps what it has read and spent.
 */
export function useEthBridgeApprovalDelay(tx: ComputedRef<Nullable<IBridgeTransaction>>) {
  const settingsStore = useSettingsStore();
  const delayMs = ref(0);
  /** Latest best block reported by the observed API; `null` until it reports one. */
  const head = shallowRef<Head | null>(null);
  /** The current `Pending` reading; `null` when there is none or it no longer counts. */
  const reading = shallowRef<Reading | null>(null);
  /** Request hash found in saved SDK history for a waiting page row without one, with that row's id. */
  const savedRequest = shallowRef<{ id: string; hash: string } | null>(null);
  /** Changes whenever the active source or what it has learned changes, so `progress` is recomputed. */
  const revision = ref(0);
  /** Every source of this page activation, per API object. */
  const records = new WeakMap<ChainApi, Map<string, SourceRecord>>();
  /** The delay constant per API object and runtime version. */
  const delays = new WeakMap<ChainApi, { specVersion: number; delayMs: number }>();
  /** Saved-history lookups per page row id. */
  const lookups = new Map<string, { attempts: number; nextTick: number }>();
  /** Wallet block updates seen; the clock for saved-history lookups. */
  let walletTicks = 0;
  let lastWalletBlock: unknown = Symbol('none');
  let active: SourceRecord | null = null;
  let observation: HeadObservation | null = null;
  /** API object whose head streams failed; it is not observed again until the connection changes. */
  let failedHeadChain: ChainApi | null = null;
  let finalized: FinalizedHead | null = null;
  /**
   * Changes whenever the observed best heads stop extending one another (a lower head, another head
   * at the same height, a head on another parent, a new observation). A status read that started
   * in an earlier lineage gives no reading.
   */
  let lineage = 0;
  let freshnessTimer: ReturnType<typeof setTimeout> | null = null;
  let isDelayFailureLogged = false;
  let isDisposed = false;

  const touch = (): void => {
    revision.value += 1;
  };

  /** The page row while it is an outgoing Hashi transfer waiting for approvals, with its own request hash if any. */
  const waitingRow = computed(() => {
    const item = tx.value;
    const isWaitingForApprovals =
      item?.type === Operation.EthBridgeOutgoing && item.transactionState === ETH_BRIDGE_STATES.SORA_PENDING;

    if (!isWaitingForApprovals) return null;

    return { id: typeof item.id === 'string' ? item.id : '', hash: isHash(item.hash) ? item.hash : '' };
  });

  /** Request hash of the waiting row: its own, else the one saved for the same row id. */
  const requestHash = computed(() => {
    const row = waitingRow.value;

    if (!row) return '';
    if (row.hash) return row.hash;

    const saved = savedRequest.value;

    return saved && saved.id === row.id ? saved.hash : '';
  });

  /** Logs the first failure of a source (or of the delay constant); later failures stay quiet. */
  const logFailure = (error: unknown, record: SourceRecord | null = active): void => {
    if (record ? record.isFailureLogged : isDelayFailureLogged) return;
    if (record) {
      record.isFailureLogged = true;
    } else {
      isDelayFailureLogged = true;
    }
    console.warn('[Bridge] Failed to read the outgoing approval delay', error);
  };

  const resolveChain = (): ChainApi | null => {
    if (!settingsStore.nodeIsConnected) return null;

    try {
      const chain = ethBridgeApi.api;

      return chain?.isConnected ? chain : null;
    } catch {
      return null;
    }
  };

  const readSpecVersion = (chain: ChainApi): number | null => {
    try {
      return chain.runtimeVersion?.specVersion?.toNumber() ?? 0;
    } catch {
      return null;
    }
  };

  /** The delay of the current API object's runtime, read from loaded metadata once per runtime version; `null` if unreadable. */
  const readDelay = (chain: ChainApi, specVersion: number): number | null => {
    const cached = delays.get(chain);

    if (cached?.specVersion === specVersion) return cached.delayMs;

    try {
      const value = ethBridgeApi.getOutgoingApprovalDelayMs();

      delays.set(chain, { specVersion, delayMs: value });
      return value;
    } catch (error) {
      logFailure(error, null);
      return null;
    }
  };

  /**
   * Keeps the saved request hash of a waiting row without one. Looks it up only while the node is
   * connected and its runtime has the delay, and only until it is found, with back-off.
   */
  const updateSavedRequest = (): void => {
    const row = waitingRow.value;
    const id = row && !row.hash ? row.id : '';

    if (savedRequest.value && savedRequest.value.id !== id) savedRequest.value = null;
    if (!id || savedRequest.value) return;

    let lookup = lookups.get(id);

    if (!lookup) {
      lookup = { attempts: 0, nextTick: 0 };
      lookups.set(id, lookup);
    }
    if (lookup.attempts >= APPROVAL_DELAY_MAX_LOOKUPS || walletTicks < lookup.nextTick) return;

    const chain = resolveChain();
    const specVersion = chain ? readSpecVersion(chain) : null;

    if (!chain || specVersion === null || !readDelay(chain, specVersion)) return;

    lookup.attempts += 1;

    const hash = peekSavedRequestHash(id);

    if (hash) {
      savedRequest.value = { id, hash };
    } else {
      lookup.nextTick = walletTicks + Math.min(2 ** (lookup.attempts - 1), APPROVAL_DELAY_MAX_BACKOFF_BLOCKS);
    }
  };

  /** The record of the current source, created on first sight; `null` when there is no source. */
  const resolveRecord = (chain: ChainApi | null): SourceRecord | null => {
    const row = waitingRow.value;
    const hash = requestHash.value;

    if (!(row && hash && chain)) return null;

    const specVersion = readSpecVersion(chain);
    const delay = specVersion === null ? null : readDelay(chain, specVersion);

    if (specVersion === null || delay === null) return null;

    let byKey = records.get(chain);

    if (!byKey) {
      byKey = new Map();
      records.set(chain, byKey);
    }

    const key = JSON.stringify([specVersion, row.id, hash]);
    let record = byKey.get(key);

    if (!record) {
      record = {
        rowId: row.id,
        hash,
        chain,
        specVersion,
        delayMs: delay,
        height: null,
        start: null,
        heightReads: createReadSchedule(),
        finalityReads: createReadSchedule(),
        statusReads: createReadSchedule(),
        isStopped: !(delay > 0),
        isFailureLogged: false,
      };
      byKey.set(key, record);
    }

    return record;
  };

  const clearFreshnessTimer = (): void => {
    if (freshnessTimer === null) return;
    clearTimeout(freshnessTimer);
    freshnessTimer = null;
  };

  const clearReading = (): void => {
    clearFreshnessTimer();
    reading.value = null;
  };

  /** Withdraws the reading once its block arrived `APPROVAL_DELAY_STATUS_MAX_AGE_MS` ago, whether or not new blocks arrive. */
  const scheduleFreshnessCheck = (): void => {
    clearFreshnessTimer();

    const current = reading.value;

    if (!current || isDisposed) return;

    freshnessTimer = setTimeout(
      () => {
        freshnessTimer = null;
        if (isDisposed || reading.value !== current) return;
        if (now() - current.arrivedAt >= APPROVAL_DELAY_STATUS_MAX_AGE_MS) {
          reading.value = null;
        } else {
          scheduleFreshnessCheck();
        }
      },
      Math.max(current.arrivedAt + APPROVAL_DELAY_STATUS_MAX_AGE_MS - now(), 0)
    );
  };

  const setReading = (next: Reading): void => {
    reading.value = next;
    scheduleFreshnessCheck();
  };

  /** Ends the head observation and everything derived from it. */
  const releaseObservation = (): void => {
    const current = observation;

    observation = null;
    current?.subscriptions.forEach((subscription) => subscription.unsubscribe());
    head.value = null;
    finalized = null;
    lineage += 1;
    clearReading();
  };

  const stopRecord = (record: SourceRecord): void => {
    if (record.isStopped) return;
    record.isStopped = true;
    if (record === active) clearReading();
    touch();
  };

  /** Last best block at which the status is read once the request's block was seen finalized at `start`. */
  const getLastStatusBlock = (record: SourceRecord, start: { number: number }): number =>
    start.number +
    Math.ceil((record.delayMs + ETH_BRIDGE_APPROVAL_ALLOWANCE_MS) / BLOCK_PRODUCE_TIME_MS) +
    APPROVAL_DELAY_EXTRA_BLOCKS;

  /** Whether the best block is past the window in which the panel reads and shows anything for the source. */
  const isPastWindow = (record: SourceRecord, block: number): boolean => {
    if (record.height === null) return false;
    if (record.start === null) return block > record.height + APPROVAL_DELAY_FINALITY_WAIT_BLOCKS;

    return block > getLastStatusBlock(record, record.start);
  };

  /** Ends a read; if it belonged to the active source, starts the reads that became due meanwhile. */
  const finishRead = (record: SourceRecord, schedule: ReadSchedule): void => {
    schedule.inFlight = false;
    if (record === active) sync();
  };

  /** Counts a miss and stops the source once reads of that kind are used up. */
  const miss = (record: SourceRecord, schedule: ReadSchedule, startBlock: number): void => {
    if (backOff(schedule, startBlock)) stopRecord(record);
  };

  /** Starts whichever reads are due for the active source, once the captured API has reported a best block. */
  function startDueReads(record: SourceRecord): void {
    const best = head.value;

    if (isDisposed || record.isStopped || !best || observation?.chain !== record.chain) return;

    if (isPastWindow(record, best.number)) {
      stopRecord(record);
      return;
    }

    readHeight(record, best);
    readFinality(record);
    readStatus(record, best);
  }

  /** Reads the registration height at a best block until it is known, backing off after misses. */
  function readHeight(record: SourceRecord, best: Head): void {
    const schedule = record.heightReads;

    if (record.height !== null || schedule.inFlight || best.number < schedule.nextBlock) return;

    schedule.inFlight = true;
    startRead(() => ethBridgeApi.getRequestSubmissionHeightAt(best.hash, record.hash))
      .then(
        (height) => {
          if (isDisposed || record.isStopped) return;
          if (Number.isSafeInteger(height) && height > 0) {
            record.height = height;
            touch();
          } else {
            miss(record, schedule, best.number);
          }
        },
        (error) => {
          if (isDisposed || record.isStopped) return;
          logFailure(error, record);
          miss(record, schedule, best.number);
        }
      )
      .finally(() => finishRead(record, schedule));
  }

  /**
   * Checks that the request's block is finalized: reads the registration height at the latest
   * finalized block once that block is at or above the height. A positive value there means the
   * request is in finalized state. The countdown then starts at the best block the panel held when
   * that finalized block arrived.
   */
  function readFinality(record: SourceRecord): void {
    const block = finalized;
    const schedule = record.finalityReads;
    const observedAt = block?.observedAt;

    if (record.height === null || record.start !== null || !block || !observedAt) return;
    if (block.number < record.height || schedule.inFlight || block.number < schedule.nextBlock) return;

    schedule.inFlight = true;
    startRead(() => ethBridgeApi.getRequestSubmissionHeightAt(block.hash, record.hash))
      .then(
        (height) => {
          if (isDisposed || record.isStopped || record.start !== null) return;
          if (!(Number.isSafeInteger(height) && height > 0)) {
            miss(record, schedule, block.number);
            return;
          }

          const start = { number: Math.max(observedAt.number, block.number), arrivedAt: block.arrivedAt };

          // Keeps the status-read bound: a countdown never starts later than the finality window.
          if (record.height !== null && start.number > record.height + APPROVAL_DELAY_FINALITY_WAIT_BLOCKS) {
            stopRecord(record);
            return;
          }
          record.start = start;
          touch();
        },
        (error) => {
          if (isDisposed || record.isStopped) return;
          logFailure(error, record);
          miss(record, schedule, block.number);
        }
      )
      .finally(() => finishRead(record, schedule));
  }

  /**
   * Reads the request status at a best block once the height is known and the best block has
   * reached it: at most once per new best block number while it is `Pending`, with back-off after
   * a missing, unrecognised or failed read, and not at all after a settled status.
   */
  function readStatus(record: SourceRecord, best: Head): void {
    const schedule = record.statusReads;

    if (record.height === null || best.number < record.height) return;
    if (schedule.inFlight || best.number < schedule.nextBlock) return;

    const startLineage = lineage;

    schedule.inFlight = true;
    schedule.nextBlock = best.number + 1;
    startRead(() => ethBridgeApi.getRequestStatusAt(best.hash, record.hash))
      .then(
        (status) => {
          if (isDisposed || record.isStopped) return;

          const variant = getRequestStatusVariant(status);

          if (variant === BridgeTxStatus.Pending) {
            schedule.misses = 0;
            if (record !== active) return;
            // The API object or runtime may have changed since the last check: never show such a reply.
            if (resolveRecord(resolveChain()) !== record) {
              sync();
              return;
            }
            // The reading counts only in the head lineage it was read in and while its block is fresh.
            if (lineage === startLineage && now() - best.arrivedAt < APPROVAL_DELAY_STATUS_MAX_AGE_MS) {
              setReading({ record, block: best.number, hash: best.hash, arrivedAt: best.arrivedAt });
            } else {
              clearReading();
            }
            return;
          }

          if (record === active) clearReading();
          if (variant && SETTLED_STATUSES.has(variant)) {
            stopRecord(record);
          } else {
            miss(record, schedule, best.number);
          }
        },
        (error) => {
          if (isDisposed || record.isStopped) return;
          if (record === active) clearReading();
          logFailure(error, record);
          miss(record, schedule, best.number);
        }
      )
      .finally(() => finishRead(record, schedule));
  }

  /**
   * Takes a best block from the observed API. A block that does not extend the previous one (lower,
   * at the same height, or on another parent) starts a new lineage and withdraws the reading.
   */
  const onBestHead = (entry: HeadObservation, value: unknown): void => {
    if (isDisposed || observation !== entry) return;
    // A head counts only while its API object is still the current, connected one.
    if (resolveChain() !== entry.chain) {
      sync();
      return;
    }

    const next = toHead(value);
    const previous = head.value;

    if (!next || next.hash === previous?.hash) return;
    if (previous && !(next.number === previous.number + 1 && next.parentHash === previous.hash)) {
      lineage += 1;
      clearReading();
    }
    head.value = next;
    sync();
  };

  /** Takes a finalized block from the observed API, with the best block held when it arrived. */
  const onFinalizedHead = (entry: HeadObservation, value: unknown): void => {
    if (isDisposed || observation !== entry) return;
    if (resolveChain() !== entry.chain) {
      sync();
      return;
    }

    const next = toHead(value);

    if (!next || (finalized && next.number <= finalized.number)) return;
    finalized = { ...next, observedAt: head.value };
    sync();
  };

  /** A head stream failed or ended: hide, and do not observe this API object again until the connection changes. */
  const onHeadsLost = (entry: HeadObservation, error?: unknown): void => {
    if (observation !== entry) return;

    failedHeadChain = entry.chain;
    if (error !== undefined) logFailure(error);
    releaseObservation();
  };

  /** Keeps exactly one head observation, on the captured API object. */
  const observe = (chain: ChainApi): void => {
    if (observation?.chain === chain || failedHeadChain === chain) return;

    releaseObservation();

    const entry: HeadObservation = { chain, subscriptions: [] };

    try {
      const streams = getHeadStreams(chain);

      if (!streams) return;

      observation = entry;

      const subscribe = (stream: HeadStream, onValue: (target: HeadObservation, value: unknown) => void): boolean => {
        const subscription = stream.subscribe({
          next: (value) => onValue(entry, value),
          error: (error) => onHeadsLost(entry, error),
          complete: () => onHeadsLost(entry),
        });

        if (observation === entry) {
          entry.subscriptions.push(subscription);
          return true;
        }
        // Released while subscribing (a replayed head can end all reads).
        subscription.unsubscribe();
        return false;
      };

      // Best heads first, so the first finalized head already has a best block to count from.
      if (subscribe(streams.best, onBestHead)) subscribe(streams.finalized, onFinalizedHead);
    } catch (error) {
      if (observation === entry) {
        onHeadsLost(entry, error);
      } else {
        failedHeadChain = chain;
        logFailure(error);
      }
    }
  };

  function sync(): void {
    if (isDisposed) return;

    const chain = resolveChain();

    // The head observation belongs to one connection.
    if (observation && observation.chain !== chain) releaseObservation();
    if (failedHeadChain !== chain) failedHeadChain = null;

    const next = resolveRecord(chain);

    if (next !== active) {
      active = next;
      clearReading();
      delayMs.value = next?.delayMs ?? 0;
      touch();
    }

    const record = active;

    if (!record || record.isStopped) {
      releaseObservation();
      return;
    }

    observe(record.chain);
    startDueReads(record);

    if (record.isStopped) releaseObservation();
  }

  // The row, the connection flag and the wallet's block number prompt a re-check: the saved request
  // hash may be looked up, and a replaced API or a new runtime version, which are not reactive, is
  // noticed. The wallet's block number itself is never used as a height.
  watch(
    [waitingRow, () => settingsStore.nodeIsConnected, () => settingsStore.blockNumber],
    () => {
      const walletBlock = settingsStore.blockNumber;

      if (walletBlock !== lastWalletBlock) {
        lastWalletBlock = walletBlock;
        walletTicks += 1;
      }
      updateSavedRequest();
      sync();
    },
    { immediate: true, flush: 'sync' }
  );

  if (getCurrentScope()) {
    onScopeDispose(() => {
      isDisposed = true;
      active = null;
      releaseObservation();
    });
  }

  const progress = computed<EthBridgeApprovalDelayProgress | null>(() => {
    void revision.value;

    const current = reading.value;
    const best = head.value;
    const record = active;

    if (!(current && best && record && current.record === record) || record.isStopped || record.height === null) {
      return null;
    }
    if (best.number < current.block || best.number - current.block > APPROVAL_DELAY_STATUS_MAX_AGE_BLOCKS) return null;
    if (isPastWindow(record, best.number)) return null;

    const start = record.start;

    if (!start) return { block: current.block, isFinalized: false, percent: 0, remainingMs: 0 };

    const estimate = getEthBridgeApprovalDelayEstimate({
      delayMs: record.delayMs,
      startBlock: start.number,
      currentBlock: best.number,
      maxElapsedMs: best.arrivedAt - start.arrivedAt,
    });

    return estimate ? { ...estimate, block: current.block, isFinalized: true } : null;
  });

  return { delayMs, progress };
}
