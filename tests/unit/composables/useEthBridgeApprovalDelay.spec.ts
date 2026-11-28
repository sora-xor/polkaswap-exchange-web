import { Observable, ReplaySubject } from 'rxjs';
import { computed, effectScope, nextTick, reactive, ref, type ComputedRef, type EffectScope } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  APPROVAL_DELAY_EXTRA_BLOCKS,
  APPROVAL_DELAY_FINALITY_WAIT_BLOCKS,
  APPROVAL_DELAY_MAX_LOOKUPS,
  APPROVAL_DELAY_MAX_MISSES,
  APPROVAL_DELAY_STATUS_MAX_AGE_MS,
  useEthBridgeApprovalDelay,
} from '@/composables/useEthBridgeApprovalDelay';
import { ETH_BRIDGE_APPROVAL_ALLOWANCE_MS } from '@/features/bridge/pages/bridgeTransactionPage.utils';
import { Operation } from '@/lib/substrate/sdk/types';
import { ETH_BRIDGE_STATES } from '@/utils/bridge/eth/constants';

import type { IBridgeTransaction } from '@/lib/substrate/sdk';

const REQUEST = `0x${'aa'.repeat(32)}`;
const SECOND_REQUEST = `0x${'bb'.repeat(32)}`;
const BLOCK_MS = 6_000;
const TOTAL_MS = 120_000 + ETH_BRIDGE_APPROVAL_ALLOWANCE_MS;

/**
 * Block hashes encode the block number and a tag: 0 is the main best chain, other small values are
 * forks, and `FINAL` marks a header from the finalized stream. (On a real node a finalized block
 * has the same hash as the best block it was; the composable never compares the two streams'
 * hashes, so the tag only lets the spec tell finality checks from height reads.)
 */
const FINAL = 0xf0;
const hashOf = (block: number, tag = 0) =>
  `0x${block.toString(16).padStart(8, '0')}${tag.toString(16).padStart(2, '0')}${'cd'.repeat(27)}`;
const numberOf = (hash: string) => parseInt(hash.slice(2, 10), 16);
const tagOf = (hash: string) => parseInt(hash.slice(10, 12), 16);

const u32 = (value: number) => ({ toNumber: () => value });
const hex = (value: string) => ({ toHex: () => value });

type Header = ReturnType<typeof header>;

/** A best-chain header as `chain_subscribeNewHeads` reports it. */
const header = (block: number, tag = 0, parentTag = tag) => ({
  number: u32(block),
  hash: hex(hashOf(block, tag)),
  parentHash: hex(hashOf(block - 1, parentTag)),
});

/** A header as `chain_subscribeFinalizedHeads` reports it. */
const finalHeader = (block: number) => header(block, FINAL);

/**
 * A node API as far as the composable looks at it: identity, runtime version, connection flag and
 * its own best and finalized head streams. Like the memoised Polkadot.js streams, a new subscriber
 * first gets the last head the node reported.
 */
type Chain = {
  isConnected: boolean;
  runtimeVersion: { specVersion: { toNumber: () => number } };
  best: ReplaySubject<Header>;
  finalized: ReplaySubject<Header>;
  /** Highest best block emitted so far; `advanceTo` advances the clock by the blocks in between. */
  lastBest: number;
  /** Head subscriptions (best and finalized) that are currently open. */
  subscribers: number;
  rx: {
    rpc: { chain: { subscribeNewHeads: ReturnType<typeof vi.fn>; subscribeFinalizedHeads: ReturnType<typeof vi.fn> } };
  };
};

const createChain = (specVersion = 142, best: number | null = null, finalized: number | null = best): Chain => {
  const chain = {
    isConnected: true,
    runtimeVersion: { specVersion: { toNumber: () => specVersion } },
    best: new ReplaySubject<Header>(1),
    finalized: new ReplaySubject<Header>(1),
    lastBest: best ?? 0,
    subscribers: 0,
  } as Chain;
  const streamOf = (source: () => ReplaySubject<Header>) =>
    vi.fn(
      () =>
        new Observable<Header>((subscriber) => {
          chain.subscribers += 1;
          const inner = source().subscribe(subscriber);

          return () => {
            chain.subscribers -= 1;
            inner.unsubscribe();
          };
        })
    );

  chain.rx = {
    rpc: {
      chain: {
        subscribeNewHeads: streamOf(() => chain.best),
        subscribeFinalizedHeads: streamOf(() => chain.finalized),
      },
    },
  };
  if (best !== null) chain.best.next(header(best));
  if (finalized !== null) chain.finalized.next(finalHeader(finalized));

  return chain;
};

const mocks = vi.hoisted(() => ({
  chain: null as unknown,
  getOutgoingApprovalDelayMs: vi.fn(() => 120_000),
  /** `EthBridgeApi.getRequestSubmissionHeightAt(blockHash, requestHash)`: registration height in that block's state. */
  getRequestSubmissionHeightAt: vi.fn(async (_blockHash: string, _requestHash: string): Promise<number> => 100),
  /** `EthBridgeApi.getRequestStatusAt(blockHash, requestHash)`: `toHuman()` of `ethBridge.requestStatuses` in that block. */
  getRequestStatusAt: vi.fn(async (_blockHash: string, _requestHash: string): Promise<unknown> => 'Pending'),
  /** Latest-state reads of the trackers; the panel must never use them. */
  getRequestStatus: vi.fn(),
  getSoraBlockHashByRequestHash: vi.fn(),
  /** `AccountStorage.peek` of the SDK account storage (the side-effect-free read). */
  peek: vi.fn((_key: string): string => ''),
  /** Saved SDK history readers that may migrate legacy storage; the panel must never call them. */
  getHistory: vi.fn(),
  readHistory: vi.fn(),
  saveHistory: vi.fn(),
  removeHistory: vi.fn(),
  setHistory: vi.fn(),
  useBridgeStore: vi.fn(),
  settings: { blockNumber: 100, nodeIsConnected: true },
}));

vi.mock('@/utils/bridge/eth/api', () => ({
  ethBridgeApi: {
    get api() {
      return mocks.chain;
    },
    historyNamespace: 'ethBridgeHistory',
    accountStorage: { peek: mocks.peek },
    getOutgoingApprovalDelayMs: mocks.getOutgoingApprovalDelayMs,
    getRequestSubmissionHeightAt: mocks.getRequestSubmissionHeightAt,
    getRequestStatusAt: mocks.getRequestStatusAt,
    getRequestStatus: mocks.getRequestStatus,
    getSoraBlockHashByRequestHash: mocks.getSoraBlockHashByRequestHash,
    getHistory: mocks.getHistory,
    saveHistory: mocks.saveHistory,
    removeHistory: mocks.removeHistory,
    get history() {
      return mocks.readHistory();
    },
    set history(value: unknown) {
      mocks.setHistory(value);
    },
  },
}));

/** The page's history store: the panel must never touch it (no `updateInternalHistory`, no refresh). */
vi.mock('@/stores/bridge', () => ({ useBridgeStore: mocks.useBridgeStore }));

const settingsStore = reactive(mocks.settings);

vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => settingsStore,
}));

const flush = async () => {
  for (let turn = 0; turn < 20; turn++) await Promise.resolve();
  await nextTick();
};

const currentChain = () => mocks.chain as Chain;

type AdvanceOptions = {
  /** Fork tag of the new best block (0: main chain). */
  tag?: number;
  /** Fork tag of its parent; defaults to its own tag. */
  parentTag?: number;
  /** Finalized block to report with it (defaults to the same number); `null` reports none. */
  finalized?: number | null;
  /** Milliseconds that pass before it arrives; defaults to 6 s per block above the highest one. */
  ms?: number;
  chain?: Chain;
};

/** The node reports a new best (and finalized) block, and so does the wallet's store; the reads it starts settle. */
const advanceTo = async (block: number, options: AdvanceOptions = {}) => {
  const chain = options.chain ?? currentChain();
  const tag = options.tag ?? 0;
  const finalized = options.finalized === undefined ? block : options.finalized;

  vi.advanceTimersByTime(options.ms ?? Math.max(block - chain.lastBest, 0) * BLOCK_MS);
  chain.lastBest = Math.max(chain.lastBest, block);
  chain.best.next(header(block, tag, options.parentTag ?? tag));
  if (finalized !== null) chain.finalized.next(finalHeader(finalized));
  settingsStore.blockNumber = block;
  await flush();
};

/** A chain read that stays in flight until the test settles it. */
const deferred = <T>() => {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });

  return { promise, resolve, reject };
};

/** Block numbers at which registration heights were read at a best block. */
const heightReadBlocks = () =>
  mocks.getRequestSubmissionHeightAt.mock.calls
    .filter(([hash]) => tagOf(hash) !== FINAL)
    .map(([hash]) => numberOf(hash));
/** Finalized block numbers at which the request was looked for to confirm finality. */
const finalityReadBlocks = () =>
  mocks.getRequestSubmissionHeightAt.mock.calls
    .filter(([hash]) => tagOf(hash) === FINAL)
    .map(([hash]) => numberOf(hash));
/** Block numbers at which the status was read. */
const statusReadBlocks = () => mocks.getRequestStatusAt.mock.calls.map(([hash]) => numberOf(hash));

/** Height reads answer `best` at best blocks and `final` at finalized blocks. */
const answerHeight = (best: number | (() => Promise<number>), final: number | (() => Promise<number>) = best) => {
  mocks.getRequestSubmissionHeightAt.mockImplementation((blockHash: string) => {
    const answer = tagOf(blockHash) === FINAL ? final : best;

    return typeof answer === 'number' ? Promise.resolve(answer) : answer();
  });
};

const scopes: EffectScope[] = [];

/** Runs the composable in its own effect scope, as a mounted page does, so the test can stop its watchers. */
const useDelay = (tx: ComputedRef<IBridgeTransaction | null>) => {
  const scope = effectScope();
  scopes.push(scope);

  return scope.run(() => useEthBridgeApprovalDelay(tx))!;
};

/** Closes every page opened so far, as leaving the transaction page does. */
const closePages = () => scopes.splice(0).forEach((scope) => scope.stop());

const outgoingTx = (overrides: Partial<IBridgeTransaction> = {}): IBridgeTransaction =>
  ({
    id: 'history-1',
    type: Operation.EthBridgeOutgoing,
    transactionState: ETH_BRIDGE_STATES.SORA_PENDING,
    hash: REQUEST,
    ...overrides,
  }) as IBridgeTransaction;

/** What the panel shows once the request's block was seen finalized at `start` and the best block is `block`. */
const countdown = (block: number, start = 100, observed = block) => {
  const elapsedMs = Math.max(block - start, 0) * BLOCK_MS;

  return {
    block: observed,
    isFinalized: true,
    percent: Math.min(Math.floor((elapsedMs * 100) / TOTAL_MS), 100),
    remainingMs: Math.max(TOTAL_MS - elapsedMs, 0),
  };
};

/** What the panel shows while the request's block is not yet finalized. */
const finalizing = (observed: number) => ({ block: observed, isFinalized: false, percent: 0, remainingMs: 0 });

/** Saved SDK history as `AccountStorage.peek` returns it (a JSON snapshot). */
const saveRows = (rows: Record<string, unknown>) => {
  mocks.peek.mockImplementation(() => JSON.stringify(rows));
};

describe('useEthBridgeApprovalDelay', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetAllMocks();
    // The node API has reported best and finalized block 100.
    mocks.chain = createChain(142, 100);
    mocks.getOutgoingApprovalDelayMs.mockReturnValue(120_000);
    answerHeight(100);
    mocks.getRequestStatusAt.mockResolvedValue('Pending');
    mocks.peek.mockReturnValue('');
    settingsStore.blockNumber = 100;
    settingsStore.nodeIsConnected = true;
  });

  afterEach(() => {
    closePages();
    vi.useRealTimers();
  });

  describe('what it shows', () => {
    it('counts best blocks from the first one at which the request was seen finalized', async () => {
      const tx = ref<IBridgeTransaction | null>(outgoingTx());
      const { progress, delayMs } = useDelay(computed(() => tx.value));
      await flush();

      expect(delayMs.value).toBe(120_000);
      expect(progress.value).toEqual(countdown(100));
      expect(progress.value).toEqual({ block: 100, isFinalized: true, percent: 0, remainingMs: TOTAL_MS });

      await advanceTo(110);
      expect(progress.value).toEqual({ block: 110, isFinalized: true, percent: 40, remainingMs: 90_000 });

      await advanceTo(130);
      expect(progress.value).toEqual({ block: 130, isFinalized: true, percent: 100, remainingMs: 0 });
    });

    it('shows nothing, reads nothing and observes no heads when the runtime has no outgoing approval delay', async () => {
      mocks.getOutgoingApprovalDelayMs.mockReturnValue(0);
      saveRows({ 'history-1': outgoingTx() });
      const withHash = useDelay(computed(() => outgoingTx()));
      const withoutHash = useDelay(computed(() => outgoingTx({ hash: undefined })));
      await flush();
      await advanceTo(101);

      expect(mocks.getRequestSubmissionHeightAt).not.toHaveBeenCalled();
      expect(mocks.getRequestStatusAt).not.toHaveBeenCalled();
      expect(mocks.peek).not.toHaveBeenCalled();
      expect(currentChain().rx.rpc.chain.subscribeNewHeads).not.toHaveBeenCalled();
      expect(currentChain().rx.rpc.chain.subscribeFinalizedHeads).not.toHaveBeenCalled();
      expect(withHash.progress.value).toBeNull();
      expect(withoutHash.progress.value).toBeNull();
    });

    it('shows nothing and reads nothing for other phases, directions, or before the request hash is known', async () => {
      const cases = [
        outgoingTx({ transactionState: ETH_BRIDGE_STATES.SORA_SUBMITTED }),
        outgoingTx({ transactionState: ETH_BRIDGE_STATES.SORA_REJECTED }),
        outgoingTx({ transactionState: ETH_BRIDGE_STATES.EVM_SUBMITTED }),
        outgoingTx({ type: Operation.EthBridgeIncoming }),
        outgoingTx({ hash: undefined }),
      ];

      for (const item of cases) {
        const { progress } = useDelay(computed(() => item));
        await flush();
        expect(progress.value).toBeNull();
      }
      await advanceTo(101);
      expect(mocks.getRequestSubmissionHeightAt).not.toHaveBeenCalled();
      expect(mocks.getRequestStatusAt).not.toHaveBeenCalled();
      expect(currentChain().subscribers).toBe(0);
    });

    it('shows nothing for an unregistered request and does not read its status', async () => {
      answerHeight(0);
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();

      expect(progress.value).toBeNull();
      expect(mocks.getRequestStatusAt).not.toHaveBeenCalled();
      expect(finalityReadBlocks()).toEqual([]);
    });

    it('hides the progress, stops reading and releases the head streams once the transfer moves to Ethereum', async () => {
      const tx = ref<IBridgeTransaction>(outgoingTx());
      const { progress } = useDelay(computed(() => tx.value));
      await flush();
      expect(progress.value).not.toBeNull();
      expect(currentChain().subscribers).toBe(2);

      tx.value = outgoingTx({ transactionState: ETH_BRIDGE_STATES.EVM_SUBMITTED });
      await flush();
      expect(progress.value).toBeNull();
      expect(currentChain().subscribers).toBe(0);

      await advanceTo(101);
      await advanceTo(102);
      expect(heightReadBlocks()).toEqual([100]);
      expect(statusReadBlocks()).toEqual([100]);
    });

    it('ignores a registration height that arrives for a request the page no longer shows', async () => {
      const first = deferred<number>();
      mocks.getRequestSubmissionHeightAt.mockReturnValueOnce(first.promise);
      const tx = ref<IBridgeTransaction>(outgoingTx());
      const { progress } = useDelay(computed(() => tx.value));
      await flush();

      answerHeight(100);
      tx.value = outgoingTx({ id: 'history-2', hash: SECOND_REQUEST });
      await flush();
      first.resolve(50);
      await flush();

      expect(mocks.getRequestSubmissionHeightAt).toHaveBeenLastCalledWith(hashOf(100, FINAL), SECOND_REQUEST);
      expect(progress.value).toEqual(countdown(100));
    });

    it.each([
      ['ApprovalsReady', 'ApprovalsReady'],
      ['Frozen', 'Frozen'],
      ['Done', 'Done'],
      ['Failed with its dispatch error', { Failed: 'Other' }],
      ['Broken with its two dispatch errors', { Broken: ['Other', { Module: { index: '19', error: '0x2a000000' } }] }],
      ['Failed as a plain name', 'Failed'],
      ['Broken as a plain name', 'Broken'],
    ])('shows nothing and stops reading for a request that is already %s', async (_, status) => {
      mocks.getRequestStatusAt.mockResolvedValue(status);
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();
      expect(progress.value).toBeNull();
      expect(currentChain().subscribers).toBe(0);

      // These statuses never return to Pending, so later blocks read nothing more.
      mocks.getRequestStatusAt.mockResolvedValue('Pending');
      for (const block of [101, 102, 103, 110]) await advanceTo(block);
      expect(progress.value).toBeNull();
      expect(heightReadBlocks()).toEqual([100]);
      expect(statusReadBlocks()).toEqual([100]);
    });

    it.each([
      ['a missing entry', null],
      ['no value', undefined],
      ['an empty name', ''],
      ['an unknown name', 'Unknown'],
      ['an object with two variants', { Failed: 'Other', Pending: null }],
      ['an array', ['Pending']],
      ['a number', 7],
    ])('shows nothing for %s and checks again on a later block', async (_, status) => {
      mocks.getRequestStatusAt.mockResolvedValueOnce(status);
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();
      expect(progress.value).toBeNull();

      await advanceTo(101);
      expect(statusReadBlocks()).toEqual([100, 101]);
      expect(progress.value).toEqual(countdown(101));
    });

    it('hides the progress when a new block reports that the pending request failed, and stays hidden', async () => {
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();
      expect(progress.value).toEqual(countdown(100));

      mocks.getRequestStatusAt.mockResolvedValue({ Failed: 'Other' });
      await advanceTo(101);
      expect(progress.value).toBeNull();

      mocks.getRequestStatusAt.mockResolvedValue('Pending');
      await advanceTo(102);
      await advanceTo(103);
      expect(statusReadBlocks()).toEqual([100, 101]);
      expect(progress.value).toBeNull();
    });

    it('hides the progress when a status read fails', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();
      expect(progress.value).not.toBeNull();

      mocks.getRequestStatusAt.mockRejectedValueOnce(new Error('timeout'));
      await advanceTo(101);
      expect(progress.value).toBeNull();
      expect(warn).toHaveBeenCalledTimes(1);

      await advanceTo(102);
      expect(progress.value).toEqual(countdown(102));
      warn.mockRestore();
    });
  });

  describe('reads are pinned to the blocks the panel attributes them to', () => {
    it('reads the height and status at the best block hash and the finality check at the finalized block hash', async () => {
      useDelay(computed(() => outgoingTx()));
      await flush();
      await advanceTo(101);

      expect(mocks.getRequestSubmissionHeightAt.mock.calls).toEqual([
        [hashOf(100), REQUEST],
        [hashOf(100, FINAL), REQUEST],
      ]);
      expect(mocks.getRequestStatusAt.mock.calls).toEqual([
        [hashOf(100), REQUEST],
        [hashOf(101), REQUEST],
      ]);
      // The trackers' and history restoration's latest-state reads are never used.
      expect(mocks.getRequestStatus).not.toHaveBeenCalled();
      expect(mocks.getSoraBlockHashByRequestHash).not.toHaveBeenCalled();
    });

    it('reads a fork block at its own hash', async () => {
      useDelay(computed(() => outgoingTx()));
      await flush();
      await advanceTo(101, { tag: 3, parentTag: 0 });

      expect(mocks.getRequestStatusAt).toHaveBeenLastCalledWith(hashOf(101, 3), REQUEST);
    });
  });

  describe('finality', () => {
    it('shows no estimate until the request is seen finalized, then counts the full wait from that block', async () => {
      mocks.chain = createChain(142, 100, 98);
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();

      expect(progress.value).toEqual(finalizing(100));
      expect(finalityReadBlocks()).toEqual([]);

      await advanceTo(101, { finalized: 99 });
      expect(progress.value).toEqual(finalizing(101));

      // Block 100 is finalized while the best block is 102: the countdown starts at 102, not 100.
      await advanceTo(102, { finalized: 100 });
      expect(finalityReadBlocks()).toEqual([100]);
      expect(progress.value).toEqual(countdown(102, 102));

      await advanceTo(103, { finalized: 101 });
      expect(progress.value).toEqual(countdown(103, 102));
      expect(progress.value?.remainingMs).toBe(TOTAL_MS - BLOCK_MS);
      expect(finalityReadBlocks()).toEqual([100]);

      // Slow blocks: 24 s pass for one more block. The two blocks (12 s) since block 102 count, not
      // the four blocks since the registration at 100, which the 30 s on the clock would allow.
      await advanceTo(104, { finalized: 102, ms: 24_000 });
      expect(progress.value).toEqual(countdown(104, 102));
      expect(progress.value?.remainingMs).toBe(TOTAL_MS - 2 * BLOCK_MS);
    });

    it('stops reading and hides when the request is not finalized within the finality window', async () => {
      mocks.chain = createChain(142, 100, 99);
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();

      const lastBlock = 100 + APPROVAL_DELAY_FINALITY_WAIT_BLOCKS;
      for (let block = 101; block <= lastBlock; block++) await advanceTo(block, { finalized: null });
      expect(progress.value).toEqual(finalizing(lastBlock));

      await advanceTo(lastBlock + 1, { finalized: null });
      expect(progress.value).toBeNull();
      expect(currentChain().subscribers).toBe(0);

      for (let block = lastBlock + 2; block <= lastBlock + 10; block++) await advanceTo(block);
      expect(statusReadBlocks()).toHaveLength(APPROVAL_DELAY_FINALITY_WAIT_BLOCKS + 1);
      expect(finalityReadBlocks()).toEqual([]);
      expect(progress.value).toBeNull();
    });

    it('does not start the countdown while the finalized block does not contain the request', async () => {
      // The best chain registered the request at 100, but the finalized chain has it at 103.
      answerHeight(100, 0);
      mocks.chain = createChain(142, 100, 99);
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();

      await advanceTo(101, { finalized: 100 });
      expect(finalityReadBlocks()).toEqual([100]);
      expect(progress.value).toEqual(finalizing(101));

      await advanceTo(102, { finalized: 101 });
      expect(finalityReadBlocks()).toEqual([100, 101]);
      expect(progress.value).toEqual(finalizing(102));

      answerHeight(100, 103);
      await advanceTo(103, { finalized: 102 });
      await advanceTo(104, { finalized: 103 });
      expect(finalityReadBlocks()).toEqual([100, 101, 103]);
      expect(progress.value).toEqual(countdown(104, 104));
    });

    it('never counts more time than passed between the blocks arriving', async () => {
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();

      // The node catches up: blocks 101-110 arrive within 12 s.
      for (let block = 101; block <= 109; block++) await advanceTo(block, { ms: 1_000 });
      await advanceTo(110, { ms: 3_000 });

      expect(progress.value).toEqual({ block: 110, isFinalized: true, percent: 8, remainingMs: TOTAL_MS - 12_000 });
    });

    it('starts a page opened after finality from its own first block, never with less than the full wait', async () => {
      mocks.chain = createChain(142, 110, 108);
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();

      expect(progress.value).toEqual(countdown(110, 110));
    });

    it('reads nothing more for a page opened after the finality window without finality', async () => {
      mocks.chain = createChain(142, 100 + APPROVAL_DELAY_FINALITY_WAIT_BLOCKS + 5, 99);
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();
      await advanceTo(126, { finalized: 126 });

      expect(heightReadBlocks()).toHaveLength(1);
      expect(finalityReadBlocks()).toEqual([]);
      expect(mocks.getRequestStatusAt).not.toHaveBeenCalled();
      expect(progress.value).toBeNull();
      expect(currentChain().subscribers).toBe(0);
    });

    it('backs off finality checks that miss, and ends them with the finality window', async () => {
      answerHeight(100, 0);
      mocks.chain = createChain(142, 100, 99);
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();

      for (let block = 101; block <= 140; block++) await advanceTo(block, { finalized: block - 1 });

      expect(finalityReadBlocks()).toEqual([100, 101, 103, 107, 115]);
      expect(finalityReadBlocks().length).toBeLessThanOrEqual(APPROVAL_DELAY_MAX_MISSES);
      expect(progress.value).toBeNull();
      expect(currentChain().subscribers).toBe(0);
    });
  });

  describe('a Pending reading is attributed to its block and counts only while it is fresh', () => {
    it('names the block it was read at while a newer read is outstanding, and hides when it is three blocks old', async () => {
      const pending = deferred<unknown>();
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();
      await advanceTo(110);
      mocks.getRequestStatusAt.mockReturnValueOnce(pending.promise);

      await advanceTo(111);
      expect(progress.value).toEqual(countdown(111, 100, 110));
      await advanceTo(112);
      expect(progress.value).toEqual(countdown(112, 100, 110));
      await advanceTo(113);
      expect(progress.value).toBeNull();

      pending.resolve('Pending');
      await flush();
      // The reply for block 111 is followed by one read at 113, the highest block since.
      expect(statusReadBlocks().slice(-2)).toEqual([111, 113]);
      expect(progress.value).toEqual(countdown(113));
    });

    it('withdraws the reading on another block at the same height until a replacement reading arrives', async () => {
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();
      await advanceTo(110);
      expect(progress.value).toEqual(countdown(110));

      await advanceTo(110, { tag: 1, parentTag: 0 });
      expect(progress.value).toBeNull();
      expect(statusReadBlocks()).toHaveLength(2);

      await advanceTo(111, { tag: 1 });
      expect(mocks.getRequestStatusAt).toHaveBeenLastCalledWith(hashOf(111, 1), REQUEST);
      expect(progress.value).toEqual(countdown(111));
    });

    it('withdraws the reading on a lower block and reads again only above the highest one', async () => {
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();
      await advanceTo(110);
      expect(progress.value).toEqual(countdown(110));

      await advanceTo(109, { tag: 2, parentTag: 0 });
      expect(progress.value).toBeNull();
      await advanceTo(110, { tag: 2 });
      expect(progress.value).toBeNull();
      expect(statusReadBlocks()).toEqual([100, 110]);

      await advanceTo(111, { tag: 2 });
      expect(statusReadBlocks()).toEqual([100, 110, 111]);
      expect(progress.value).toEqual(countdown(111));
    });

    it('withdraws the reading on a block with another parent at the next height', async () => {
      const pending = deferred<unknown>();
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();
      await advanceTo(110);
      mocks.getRequestStatusAt.mockReturnValueOnce(pending.promise);

      await advanceTo(111, { tag: 4, parentTag: 4 });
      expect(progress.value).toBeNull();

      pending.resolve('Pending');
      await flush();
      expect(progress.value).toEqual(countdown(111));
    });

    it('drops a Pending reply for a read that started before the heads changed lineage', async () => {
      const slow = deferred<unknown>();
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();
      mocks.getRequestStatusAt.mockReturnValueOnce(slow.promise);
      await advanceTo(101);

      await advanceTo(101, { tag: 1, parentTag: 0 });
      slow.resolve('Pending');
      await flush();
      expect(progress.value).toBeNull();

      await advanceTo(102, { tag: 1 });
      expect(progress.value).toEqual(countdown(102));
    });

    it('ages a reading from the arrival of its block, not from the start of its read', async () => {
      const first = deferred<unknown>();
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();
      mocks.getRequestStatusAt.mockReturnValueOnce(first.promise);
      await advanceTo(101);

      // Block 102 arrives while the read at 101 is outstanding; its own read starts when that one
      // returns, 14 s after block 102 arrived.
      await advanceTo(102);
      vi.advanceTimersByTime(14_000);
      first.resolve('Pending');
      await flush();
      expect(statusReadBlocks()).toEqual([100, 101, 102]);
      expect(progress.value).toEqual(countdown(102));

      // 30 s after block 102 arrived the reading is withdrawn, although its read started 16 s ago.
      vi.advanceTimersByTime(APPROVAL_DELAY_STATUS_MAX_AGE_MS - 14_000 - 1);
      await flush();
      expect(progress.value).toEqual(countdown(102));
      vi.advanceTimersByTime(1);
      await flush();
      expect(progress.value).toBeNull();
    });

    it('hides the panel 30 s after the block of the last reading arrived when the node stops reporting blocks', async () => {
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();
      await advanceTo(101);
      expect(progress.value).toEqual(countdown(101));

      vi.advanceTimersByTime(APPROVAL_DELAY_STATUS_MAX_AGE_MS - 1);
      await flush();
      expect(progress.value).toEqual(countdown(101));

      vi.advanceTimersByTime(1);
      await flush();
      expect(progress.value).toBeNull();
      expect(statusReadBlocks()).toEqual([100, 101]);

      // The next block reads again and shows a fresh reading.
      await advanceTo(102, { ms: 0 });
      expect(progress.value?.block).toBe(102);
    });

    it('does not show a Pending reply that arrives 30 s after its block arrived', async () => {
      const slow = deferred<unknown>();
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();
      mocks.getRequestStatusAt.mockReturnValueOnce(slow.promise);
      await advanceTo(101);

      vi.advanceTimersByTime(APPROVAL_DELAY_STATUS_MAX_AGE_MS);
      await flush();
      expect(progress.value).toBeNull();

      slow.resolve('Pending');
      await flush();
      expect(progress.value).toBeNull();

      await advanceTo(102, { ms: 0 });
      expect(progress.value?.block).toBe(102);
    });
  });

  describe('polling budget', () => {
    it('stops reading the status 20 blocks after the estimate has run out, then hides', async () => {
      const chain = currentChain();
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();

      // Finalized at 100: the 150 s estimate runs out at block 125, reads continue to block 145.
      const lastBlock = 100 + 25 + APPROVAL_DELAY_EXTRA_BLOCKS;
      for (let block = 101; block <= lastBlock; block++) await advanceTo(block);
      expect(progress.value).toEqual(countdown(lastBlock));
      expect(statusReadBlocks()).toHaveLength(lastBlock - 100 + 1);

      await advanceTo(lastBlock + 1);
      expect(progress.value).toBeNull();
      expect(chain.subscribers).toBe(0);

      for (let block = lastBlock + 2; block <= lastBlock + 30; block++) await advanceTo(block);
      expect(statusReadBlocks()).toHaveLength(46);
      expect(heightReadBlocks()).toEqual([100]);
      expect(finalityReadBlocks()).toEqual([100]);
      expect(progress.value).toBeNull();
    });

    it('reads at most 66 statuses when finality takes the whole finality window', async () => {
      mocks.chain = createChain(142, 100, 99);
      useDelay(computed(() => outgoingTx()));
      await flush();

      const finalizedAt = 100 + APPROVAL_DELAY_FINALITY_WAIT_BLOCKS;
      for (let block = 101; block < finalizedAt; block++) await advanceTo(block, { finalized: null });
      for (let block = finalizedAt; block <= finalizedAt + 100; block++) await advanceTo(block, { finalized: block });

      expect(statusReadBlocks()).toHaveLength(APPROVAL_DELAY_FINALITY_WAIT_BLOCKS + 46);
      expect(Math.max(...statusReadBlocks())).toBe(finalizedAt + 25 + APPROVAL_DELAY_EXTRA_BLOCKS);
    });

    it.each([
      [
        'the saved row alternates between missing and present',
        (block: number, state: { row: IBridgeTransaction }) => {
          state.row = outgoingTx({ hash: undefined });
          saveRows(block % 2 ? {} : { 'history-1': outgoingTx() });
        },
      ],
      [
        'the page row alternates between having its hash and lacking it',
        (block: number, state: { row: IBridgeTransaction }) => {
          state.row = block % 2 ? outgoingTx() : outgoingTx({ hash: undefined });
          saveRows(block % 3 ? {} : { 'history-1': outgoingTx() });
        },
      ],
      [
        'the page row leaves and re-enters the wait while the saved row comes and goes',
        (block: number, state: { row: IBridgeTransaction }) => {
          state.row =
            block % 2
              ? outgoingTx({ hash: undefined, transactionState: ETH_BRIDGE_STATES.SORA_SUBMITTED })
              : outgoingTx({ hash: undefined });
          saveRows(block % 4 < 2 ? {} : { 'history-1': outgoingTx() });
        },
      ],
      [
        'the node connection flaps on the same API object',
        (block: number, state: { row: IBridgeTransaction }) => {
          state.row = outgoingTx();
          settingsStore.nodeIsConnected = !!(block % 2);
        },
      ],
    ])('keeps one budget over hundreds of blocks when %s', async (_, step) => {
      saveRows({ 'history-1': outgoingTx() });
      const state = reactive({ row: outgoingTx({ hash: undefined }) });
      useDelay(computed(() => state.row as IBridgeTransaction));
      await flush();

      for (let block = 101; block <= 700; block++) {
        step(block, state);
        await advanceTo(block);
      }

      expect(heightReadBlocks()).toEqual([100]);
      expect(finalityReadBlocks()).toEqual([100]);
      expect(statusReadBlocks().length).toBeLessThanOrEqual(46);
      expect(Math.max(...statusReadBlocks())).toBeLessThanOrEqual(145);
      expect(mocks.peek.mock.calls.length).toBeLessThanOrEqual(APPROVAL_DELAY_MAX_LOOKUPS);
    });
  });

  describe('chain reads', () => {
    it('reads the height once and the status once per new block number while the request is pending', async () => {
      useDelay(computed(() => outgoingTx()));
      await flush();

      for (let block = 101; block <= 125; block++) await advanceTo(block);
      // A lower or repeated head is not a new block.
      await advanceTo(124, { tag: 1, parentTag: 0 });
      await advanceTo(125, { tag: 1 });

      expect(heightReadBlocks()).toEqual([100]);
      expect(statusReadBlocks()).toHaveLength(26);
    });

    it('makes one follow-up status read for the blocks that arrive during a read', async () => {
      const slow = deferred<unknown>();
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();
      mocks.getRequestStatusAt.mockReturnValueOnce(slow.promise);

      await advanceTo(101);
      await advanceTo(102);
      await advanceTo(103);
      expect(statusReadBlocks()).toEqual([100, 101]);

      slow.resolve('Pending');
      await flush();
      expect(statusReadBlocks()).toEqual([100, 101, 103]);
      expect(progress.value).toEqual(countdown(103));
    });

    it('backs off height lookups 1, 2, 4, ... blocks apart and stops after eight misses', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      answerHeight(0);
      mocks.getRequestSubmissionHeightAt.mockRejectedValueOnce(new Error('timeout'));
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();

      for (let block = 101; block <= 320; block++) await advanceTo(block);

      expect(heightReadBlocks()).toEqual([100, 101, 103, 107, 115, 131, 163, 195]);
      expect(heightReadBlocks()).toHaveLength(APPROVAL_DELAY_MAX_MISSES);
      expect(mocks.getRequestStatusAt).not.toHaveBeenCalled();
      expect(progress.value).toBeNull();
      expect(currentChain().subscribers).toBe(0);
      expect(warn).toHaveBeenCalledTimes(1);
      warn.mockRestore();
    });

    it('shows the progress once a backed-off height lookup finds the request', async () => {
      let answers = [0, 0, 0];
      mocks.getRequestSubmissionHeightAt.mockImplementation(async () => (answers.length ? answers.shift()! : 100));
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();

      for (let block = 101; block <= 106; block++) await advanceTo(block);
      expect(heightReadBlocks()).toEqual([100, 101, 103]);
      expect(mocks.getRequestStatusAt).not.toHaveBeenCalled();
      expect(progress.value).toBeNull();

      answers = [];
      await advanceTo(107);
      expect(heightReadBlocks()).toEqual([100, 101, 103, 107]);
      expect(progress.value).toEqual(countdown(107, 107));
    });

    it('backs off status reads after missing entries and reads every block again after Pending', async () => {
      mocks.getRequestStatusAt
        .mockResolvedValueOnce('Pending')
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValue('Pending');
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();
      expect(progress.value).not.toBeNull();

      const shown: boolean[] = [];
      for (let block = 101; block <= 106; block++) {
        await advanceTo(block);
        shown.push(progress.value !== null);
      }

      expect(statusReadBlocks()).toEqual([100, 101, 102, 104, 105, 106]);
      expect(shown).toEqual([false, false, false, true, true, true]);
    });

    it('stops reading the status after eight failed reads in a row', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      // A long delay keeps the polling budget out of the way.
      mocks.getOutgoingApprovalDelayMs.mockReturnValue(1_200_000);
      mocks.getRequestStatusAt.mockRejectedValue(new Error('timeout'));
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();

      for (let block = 101; block <= 320; block++) {
        await advanceTo(block);
        expect(progress.value).toBeNull();
      }

      expect(statusReadBlocks()).toEqual([100, 101, 103, 107, 115, 131, 163, 195]);
      expect(heightReadBlocks()).toEqual([100]);
      expect(currentChain().subscribers).toBe(0);
      expect(warn).toHaveBeenCalledTimes(1);
      warn.mockRestore();
    });

    it('reads the delay again on the next check when the constant could not be read', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      mocks.getOutgoingApprovalDelayMs.mockImplementationOnce(() => {
        throw new Error('metadata is not ready');
      });
      const { progress, delayMs } = useDelay(computed(() => outgoingTx()));
      await flush();
      expect(progress.value).toBeNull();
      expect(mocks.getRequestSubmissionHeightAt).not.toHaveBeenCalled();

      await advanceTo(101);
      expect(delayMs.value).toBe(120_000);
      expect(progress.value).toEqual(countdown(101, 101));
      expect(warn).toHaveBeenCalledTimes(1);
      warn.mockRestore();
    });

    it('logs and shows nothing when the chain query fails', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      mocks.getRequestSubmissionHeightAt.mockRejectedValue(new Error('disconnected'));
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();

      expect(progress.value).toBeNull();
      expect(warn).toHaveBeenCalledWith('[Bridge] Failed to read the outgoing approval delay', expect.any(Error));
      warn.mockRestore();
    });
  });

  describe('request hash from saved history (read only, bounded)', () => {
    it('shows the delay for a page row without a hash from the saved row with the same id, writing nothing', async () => {
      const setItem = vi.spyOn(localStorage, 'setItem');
      const removeItem = vi.spyOn(localStorage, 'removeItem');
      // The page's row entered SORA_PENDING before the SDK saved the request hash.
      const pageRow = reactive({ ...outgoingTx({ hash: undefined }), blockId: '0xblock', txId: '0xextrinsic' });
      const pageRowBefore = JSON.stringify(pageRow);
      saveRows({ 'history-1': { ...outgoingTx(), blockId: '0xblock', txId: '0xextrinsic' } });

      const { progress } = useDelay(computed(() => pageRow as unknown as IBridgeTransaction));
      await flush();

      expect(mocks.peek).toHaveBeenCalledWith('ethBridgeHistory');
      expect(mocks.getRequestSubmissionHeightAt).toHaveBeenCalledWith(hashOf(100), REQUEST);
      expect(mocks.getRequestStatusAt).toHaveBeenCalledWith(hashOf(100), REQUEST);
      expect(progress.value).toEqual(countdown(100));

      await advanceTo(110);
      expect(progress.value).toEqual(countdown(110));

      closePages();
      // Neither the page's copy nor saved history changed, and no migrating reader or the store was used.
      expect(JSON.stringify(pageRow)).toBe(pageRowBefore);
      expect(mocks.getHistory).not.toHaveBeenCalled();
      expect(mocks.readHistory).not.toHaveBeenCalled();
      expect(mocks.saveHistory).not.toHaveBeenCalled();
      expect(mocks.removeHistory).not.toHaveBeenCalled();
      expect(mocks.setHistory).not.toHaveBeenCalled();
      expect(mocks.useBridgeStore).not.toHaveBeenCalled();
      expect(setItem).not.toHaveBeenCalled();
      expect(removeItem).not.toHaveBeenCalled();
      setItem.mockRestore();
      removeItem.mockRestore();
    });

    it('looks up a missing hash 1, 2, 4, ... wallet blocks apart and stops after eight lookups', async () => {
      const lookups: number[] = [];
      mocks.peek.mockImplementation(() => {
        lookups.push(settingsStore.blockNumber);
        return '';
      });
      const { progress } = useDelay(computed(() => outgoingTx({ hash: undefined })));
      await flush();
      expect(currentChain().subscribers).toBe(0);

      for (let block = 101; block <= 400; block++) await advanceTo(block);

      expect(lookups).toEqual([100, 101, 103, 107, 115, 131, 163, 195]);
      expect(lookups).toHaveLength(APPROVAL_DELAY_MAX_LOOKUPS);
      expect(progress.value).toBeNull();
      expect(mocks.getRequestSubmissionHeightAt).not.toHaveBeenCalled();
    });

    it('shows the delay once a backed-off lookup finds the hash, then stops looking it up', async () => {
      const { progress } = useDelay(computed(() => outgoingTx({ hash: undefined })));
      await flush();
      await advanceTo(101);
      expect(mocks.peek).toHaveBeenCalledTimes(2);

      // The SDK saves the request hash; the page's row still has none.
      saveRows({ 'history-1': outgoingTx() });
      await advanceTo(102);
      expect(mocks.peek).toHaveBeenCalledTimes(2);
      await advanceTo(103);
      expect(mocks.peek).toHaveBeenCalledTimes(3);
      expect(progress.value).toEqual(countdown(103, 103));

      // Found: later blocks do not parse saved history again, even when the row disappears from it.
      saveRows({});
      for (let block = 104; block <= 140; block++) await advanceTo(block);
      expect(mocks.peek).toHaveBeenCalledTimes(3);
      expect(progress.value).toEqual(countdown(140, 103));
    });

    it('does not look up saved history while the node is disconnected', async () => {
      settingsStore.nodeIsConnected = false;
      useDelay(computed(() => outgoingTx({ hash: undefined })));
      await flush();
      for (let block = 101; block <= 140; block++) await advanceTo(block);

      expect(mocks.peek).not.toHaveBeenCalled();
    });

    it.each([
      ['another type', () => JSON.stringify({ 'history-1': { ...outgoingTx(), type: Operation.EthBridgeIncoming } })],
      ['another id', () => JSON.stringify({ 'history-1': { ...outgoingTx(), id: 'history-2' } })],
      [
        'a value that is not a request hash',
        () => JSON.stringify({ 'history-1': { ...outgoingTx(), hash: '0xrequest' } }),
      ],
      ['no row with that id', () => JSON.stringify({ 'history-2': { ...outgoingTx(), id: 'history-2' } })],
      ['corrupt JSON', () => '{"history-1": '],
      [
        'an unreadable storage',
        () => {
          throw new Error('SecurityError');
        },
      ],
    ])('ignores a saved row with %s', async (_, snapshot) => {
      mocks.peek.mockImplementation(snapshot);
      const { progress } = useDelay(computed(() => outgoingTx({ hash: undefined, id: 'history-1' })));
      await flush();
      await advanceTo(101);

      expect(progress.value).toBeNull();
      expect(mocks.getRequestSubmissionHeightAt).not.toHaveBeenCalled();
      expect(mocks.getRequestStatusAt).not.toHaveBeenCalled();
    });

    it("uses the page row's own hash and does not read saved history when it has one", async () => {
      saveRows({ 'history-1': outgoingTx({ hash: SECOND_REQUEST }) });
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();
      await advanceTo(101);

      expect(mocks.peek).not.toHaveBeenCalled();
      expect(mocks.getRequestSubmissionHeightAt).toHaveBeenCalledWith(hashOf(100), REQUEST);
      expect(mocks.getRequestStatusAt).not.toHaveBeenCalledWith(expect.anything(), SECOND_REQUEST);
      expect(progress.value).toEqual(countdown(101));
    });
  });

  describe('heads come from the node API the readings come from', () => {
    it("waits for the node API's own head on first mount instead of the store's block number", async () => {
      // After a node switch the store still holds the previous node's head; the new API has not
      // reported one yet.
      mocks.chain = createChain(142, null);
      settingsStore.blockNumber = 200;
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();

      expect(progress.value).toBeNull();
      expect(mocks.getRequestSubmissionHeightAt).not.toHaveBeenCalled();
      expect(mocks.getRequestStatusAt).not.toHaveBeenCalled();

      // A store change alone is not a head of this API.
      settingsStore.blockNumber = 201;
      await flush();
      expect(progress.value).toBeNull();
      expect(mocks.getRequestSubmissionHeightAt).not.toHaveBeenCalled();

      await advanceTo(110, { finalized: 108 });
      expect(heightReadBlocks()).toEqual([110]);
      expect(progress.value).toEqual(countdown(110, 110));

      await advanceTo(111, { finalized: 109 });
      expect(progress.value).toEqual(countdown(111, 110));
    });

    it('ignores heads of the previous node after a node switch and waits for the new one', async () => {
      const first = currentChain();
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();
      await advanceTo(130);
      expect(progress.value).toEqual(countdown(130));

      settingsStore.nodeIsConnected = false;
      expect(progress.value).toBeNull();
      expect(first.subscribers).toBe(0);

      const second = createChain(142, null);
      mocks.chain = second;
      settingsStore.nodeIsConnected = true;
      await flush();
      expect(progress.value).toBeNull();

      // The previous node's subscription reports one more head, and the store shows it.
      await advanceTo(131, { chain: first });
      expect(progress.value).toBeNull();
      expect(heightReadBlocks()).toEqual([100]);

      await advanceTo(105, { chain: second, finalized: 103 });
      expect(heightReadBlocks()).toEqual([100, 105]);
      expect(progress.value).toEqual(countdown(105, 105));
    });

    it('moves to a replaced API object while connected and drops the old one', async () => {
      const first = currentChain();
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();
      expect(first.subscribers).toBe(2);

      const second = createChain(142, 104, 102);
      mocks.chain = second;
      // The old API is still connected and reports a much higher head.
      await advanceTo(140, { chain: first });

      expect(first.subscribers).toBe(0);
      expect(second.subscribers).toBe(2);
      expect(progress.value).toEqual(countdown(104, 104));
    });

    it('keeps one pair of head subscriptions per connection and releases them when the page closes', async () => {
      const chain = currentChain();
      const tx = ref<IBridgeTransaction>(outgoingTx());
      useDelay(computed(() => tx.value));
      await flush();
      for (let block = 101; block <= 110; block++) await advanceTo(block);
      tx.value = outgoingTx({ id: 'history-2', hash: SECOND_REQUEST });
      await flush();
      await advanceTo(111);

      expect(chain.rx.rpc.chain.subscribeNewHeads).toHaveBeenCalledTimes(1);
      expect(chain.rx.rpc.chain.subscribeFinalizedHeads).toHaveBeenCalledTimes(1);
      expect(chain.subscribers).toBe(2);

      closePages();
      expect(chain.subscribers).toBe(0);
    });

    it('releases the head streams on a disconnect and continues the same budget after reconnecting', async () => {
      const chain = currentChain();
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();

      chain.isConnected = false;
      settingsStore.nodeIsConnected = false;
      expect(chain.subscribers).toBe(0);
      expect(progress.value).toBeNull();

      chain.isConnected = true;
      settingsStore.nodeIsConnected = true;
      await flush();
      expect(chain.subscribers).toBe(2);
      // Block 100 was already read; the next reading comes with the next block.
      expect(progress.value).toBeNull();

      await advanceTo(101);
      expect(heightReadBlocks()).toEqual([100]);
      expect(statusReadBlocks()).toEqual([100, 101]);
      expect(progress.value).toEqual(countdown(101));
    });

    it.each([
      ['best', (chain: Chain) => chain.best],
      ['finalized', (chain: Chain) => chain.finalized],
    ])(
      'hides the panel when the %s head stream fails and does not observe that API again until the connection changes',
      async (_, stream) => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const chain = currentChain();
        const { progress } = useDelay(computed(() => outgoingTx()));
        await flush();
        expect(progress.value).not.toBeNull();

        stream(chain).error(new Error('subscription closed'));
        await flush();
        expect(progress.value).toBeNull();
        expect(chain.subscribers).toBe(0);
        expect(warn).toHaveBeenCalledTimes(1);

        settingsStore.blockNumber = 101;
        await flush();
        settingsStore.blockNumber = 102;
        await flush();
        expect(chain.rx.rpc.chain.subscribeNewHeads).toHaveBeenCalledTimes(1);
        expect(statusReadBlocks()).toEqual([100]);

        vi.advanceTimersByTime(3 * BLOCK_MS);
        chain.best = new ReplaySubject(1);
        chain.finalized = new ReplaySubject(1);
        chain.best.next(header(103, 0, 0));
        chain.finalized.next(finalHeader(103));
        settingsStore.nodeIsConnected = false;
        settingsStore.nodeIsConnected = true;
        await flush();
        expect(chain.rx.rpc.chain.subscribeNewHeads).toHaveBeenCalledTimes(2);
        expect(progress.value).toEqual(countdown(103, 100));
        warn.mockRestore();
      }
    );
  });

  describe('node connection and runtime changes', () => {
    it('reads the delay and the height again after the node connection is replaced', async () => {
      const { progress, delayMs } = useDelay(computed(() => outgoingTx()));
      await flush();
      await advanceTo(110);
      expect(progress.value).toEqual(countdown(110));

      settingsStore.nodeIsConnected = false;
      expect(progress.value).toBeNull();
      expect(delayMs.value).toBe(0);

      // The new node runs another delay and reports another height.
      mocks.chain = createChain(142, null);
      mocks.getOutgoingApprovalDelayMs.mockReturnValue(60_000);
      answerHeight(99);
      settingsStore.nodeIsConnected = true;
      await flush();

      expect(mocks.getOutgoingApprovalDelayMs).toHaveBeenCalledTimes(2);
      expect(delayMs.value).toBe(60_000);
      // Nothing is read or shown until the new node reports its own head.
      expect(heightReadBlocks()).toEqual([100]);
      expect(progress.value).toBeNull();

      await advanceTo(104);
      expect(heightReadBlocks()).toEqual([100, 104]);
      expect(progress.value).toEqual({ block: 104, isFinalized: true, percent: 0, remainingMs: 90_000 });
    });

    it('drops a Pending status that the old connection returns after the API was replaced', async () => {
      const stale = deferred<unknown>();
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();
      mocks.getRequestStatusAt.mockReturnValueOnce(stale.promise);
      await advanceTo(101);

      mocks.chain = createChain(142, null);
      stale.resolve('Pending');
      await flush();
      expect(progress.value).toBeNull();

      await advanceTo(102);
      expect(heightReadBlocks()).toEqual([100, 102]);
      expect(progress.value).toEqual(countdown(102, 102));
    });

    it('discards a height that the old connection returns after the API was replaced', async () => {
      const stale = deferred<number>();
      mocks.getRequestSubmissionHeightAt.mockReturnValueOnce(stale.promise);
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();

      // The reply arrives after the API object changed, before the new API reports a head.
      mocks.chain = createChain(142, null);
      answerHeight(98);
      stale.resolve(50);
      await flush();
      expect(progress.value).toBeNull();

      await advanceTo(101);
      expect(heightReadBlocks()).toEqual([100, 101]);
      expect(progress.value).toEqual(countdown(101, 101));
    });

    it('reads the delay and the height again when the runtime version changes', async () => {
      const { progress, delayMs } = useDelay(computed(() => outgoingTx()));
      await flush();
      expect(delayMs.value).toBe(120_000);

      currentChain().runtimeVersion = createChain(143).runtimeVersion;
      mocks.getOutgoingApprovalDelayMs.mockReturnValue(180_000);
      await advanceTo(101);

      expect(heightReadBlocks()).toEqual([100, 101]);
      expect(delayMs.value).toBe(180_000);
      expect(progress.value).toEqual({ block: 101, isFinalized: true, percent: 0, remainingMs: 210_000 });
    });

    it('shows the delay for a pending request once a runtime upgrade adds the constant', async () => {
      mocks.chain = createChain(141, 100);
      mocks.getOutgoingApprovalDelayMs.mockReturnValue(0);
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();
      expect(progress.value).toBeNull();

      // Blocks on the same runtime do not read the constant again.
      await advanceTo(101);
      expect(mocks.getOutgoingApprovalDelayMs).toHaveBeenCalledTimes(1);
      expect(progress.value).toBeNull();

      currentChain().runtimeVersion = createChain(142).runtimeVersion;
      mocks.getOutgoingApprovalDelayMs.mockReturnValue(120_000);
      await advanceTo(102);

      expect(mocks.getRequestSubmissionHeightAt).toHaveBeenCalledWith(hashOf(102), REQUEST);
      expect(progress.value).toEqual(countdown(102, 102));
    });

    it('drops a height that arrives after a runtime upgrade on the same API object', async () => {
      const height = deferred<number>();
      mocks.getRequestSubmissionHeightAt.mockReturnValueOnce(height.promise);
      const { progress, delayMs } = useDelay(computed(() => outgoingTx()));
      await flush();
      expect(delayMs.value).toBe(120_000);

      // The upgraded runtime has no delay, and the reply arrives before the next block.
      currentChain().runtimeVersion = createChain(143).runtimeVersion;
      mocks.getOutgoingApprovalDelayMs.mockReturnValue(0);
      height.resolve(100);
      await flush();

      expect(delayMs.value).toBe(0);
      expect(progress.value).toBeNull();
      expect(mocks.getRequestStatusAt).not.toHaveBeenCalled();
    });
  });

  describe('closing and reopening the page', () => {
    it('drops replies and follow-up reads once the page is closed, and reads nothing on later blocks', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const status = deferred<unknown>();
      useDelay(computed(() => outgoingTx()));
      await flush();
      mocks.getRequestStatusAt.mockReturnValueOnce(status.promise);
      await advanceTo(101);
      await advanceTo(102);

      closePages();
      expect(currentChain().subscribers).toBe(0);
      status.reject(new Error('connection closed'));
      await flush();
      await advanceTo(103);
      await advanceTo(104);
      vi.advanceTimersByTime(APPROVAL_DELAY_STATUS_MAX_AGE_MS * 2);

      expect(warn).not.toHaveBeenCalled();
      expect(heightReadBlocks()).toEqual([100]);
      expect(statusReadBlocks()).toEqual([100, 101]);
      expect(vi.getTimerCount()).toBe(0);
      warn.mockRestore();
    });

    it('needs a fresh Pending reading after the page is reopened', async () => {
      const first = useDelay(computed(() => outgoingTx()));
      await flush();
      expect(first.progress.value).not.toBeNull();
      closePages();

      const reopened = deferred<unknown>();
      mocks.getRequestStatusAt.mockReturnValueOnce(reopened.promise);
      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();
      expect(progress.value).toBeNull();

      // The reopened page's first read finds no entry: the earlier Pending reading does not count.
      reopened.resolve(null);
      await flush();
      expect(progress.value).toBeNull();

      await advanceTo(101);
      expect(progress.value).toEqual(countdown(101));
    });

    it('starts a reopened page from its own first sight of finality, never with less than the full wait', async () => {
      useDelay(computed(() => outgoingTx()));
      await flush();
      await advanceTo(120);
      closePages();

      const { progress } = useDelay(computed(() => outgoingTx()));
      await flush();

      expect(progress.value).toEqual(countdown(120, 120));
    });
  });
});
