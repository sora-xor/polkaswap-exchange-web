/** Building, signing and submitting the transactions of the tests. */
import type { ApiPromise } from '@polkadot/api';
import type { SubmittableExtrinsic } from '@polkadot/api/types';
import type { KeyringPair } from '@polkadot/keyring/types';
import type { Call } from '@polkadot/types/interfaces';

import { DEX_ID } from './amounts';
import {
  best,
  blockExtrinsics,
  BLOCK_MS,
  hashOf,
  headerAt,
  readInclusion,
  type Inclusion,
  type Position,
} from './blocks';
import { birthAt, mortalEra, type MortalEra } from './era';
import { pause, poll, rpcOf, toRefusal, type Refusal, type Rpc } from './rpc';

export type Tx = SubmittableExtrinsic<'promise'>;

export interface SwapOrder {
  assetIn: string;
  assetOut: string;
  /** Exact input with the smallest accepted output, or exact output with the largest accepted input. */
  amount: { exactIn: bigint; minOut: bigint } | { exactOut: bigint; maxIn: bigint };
  /** Empty for the app's automatic route. */
  sources?: string[];
  filter?: 'Disabled' | 'AllowSelected' | 'ForbidSelected';
}

/** The arguments of `liquidityProxy.swap`, in the form that the app's `buildSwapCall` produces. */
export function swapArguments({ assetIn, assetOut, amount, sources = [], filter = 'Disabled' }: SwapOrder) {
  const bounds =
    'exactIn' in amount
      ? { WithDesiredInput: { desiredAmountIn: `${amount.exactIn}`, minAmountOut: `${amount.minOut}` } }
      : { WithDesiredOutput: { desiredAmountOut: `${amount.exactOut}`, maxAmountIn: `${amount.maxIn}` } };
  return [DEX_ID, assetIn, assetOut, bounds, sources, filter] as const;
}

export const buildSwap = (api: ApiPromise, order: SwapOrder): Tx =>
  api.tx.liquidityProxy.swap(...swapArguments(order)) as Tx;

/**
 * Quote of the node for the automatic route, in base units of the wanted side. `null` when there is no route. With
 * `at`, the quote for the state of that block.
 */
export async function quote(
  rpc: Rpc,
  assetIn: string,
  assetOut: string,
  exactIn: bigint,
  at?: string
): Promise<{ amountOut: bigint; route: string[] } | null> {
  const answer = await rpc.send<{ amount: string; route: string[] } | null>('liquidityProxy_quote', [
    DEX_ID,
    assetIn,
    assetOut,
    `${exactIn}`,
    'WithDesiredInput',
    [],
    'Disabled',
    ...(at ? [at] : []),
  ]);
  return answer && { amountOut: BigInt(answer.amount), route: answer.route };
}

export interface SignOptions {
  /** Next free nonce of the account when omitted. */
  nonce?: number;
  /** Era in blocks. The app uses 64. `0` signs without an expiry. */
  period: number;
  /** Birth block. The last final block when omitted, like in the app. */
  birth?: { number: number; hash: string };
  tip?: bigint;
}

export interface SignedOrder {
  hex: string;
  /** Transaction hash. */
  hash: string;
  bytes: number;
  nonce: number;
  tip: bigint;
  era: MortalEra | null;
  /** Hash that the signature covers as the birth block. */
  birthHash: string;
}

export const nextNonce = async (rpc: Rpc, address: string): Promise<number> =>
  rpc.send<number>('system_accountNextIndex', [address]);

/** Signs with an explicit birth block, so a test knows the last valid block before it submits. */
export async function signOrder(
  api: ApiPromise,
  tx: Tx,
  pair: KeyringPair,
  { nonce, period, birth, tip = 0n }: SignOptions
): Promise<SignedOrder> {
  const rpc = rpcOf(api);
  const used = nonce ?? (await nextNonce(rpc, pair.address));
  const start = birth ?? (await headerAt(rpc, await rpc.send<string>('chain_getFinalizedHead', [])));
  const era = period ? mortalEra(start.number, period) : null;
  if (era && era.birth !== start.number) throw new Error(`An era of ${period} cannot start at block ${start.number}`);
  const birthHash = era ? start.hash : api.genesisHash.toHex();
  // A fresh object, because signing changes the transaction it is called on.
  const signed = api.tx(tx.method as Call).sign(pair, {
    blockHash: birthHash,
    era: api.registry.createType('ExtrinsicEra', era ? { current: start.number, period: era.period } : '0x00'),
    genesisHash: api.genesisHash,
    nonce: used,
    runtimeVersion: api.runtimeVersion,
    tip,
  });
  return describe(signed as Tx, { nonce: used, tip, era, birthHash });
}

/** Signs exactly like the live bots: next free nonce, `era: 64` and the library's own birth block. */
export async function signLikeApp(api: ApiPromise, tx: Tx, pair: KeyringPair): Promise<SignedOrder> {
  const nonce = await api.rpc.system.accountNextIndex(pair.address);
  const signed = await tx.signAsync(pair, { nonce, era: 64 });
  const { period, phase } = signed.era.asMortalEra;
  if (period.toNumber() !== 64) throw new Error(`The app's envelope has an era of ${period.toString()} blocks`);
  const head = (await best(rpcOf(api))).number;
  const born = mortalEra(birthAt({ period: 64, phase: phase.toNumber() }, head), 64);
  return describe(signed as Tx, {
    nonce: nonce.toNumber(),
    tip: 0n,
    era: born,
    birthHash: await hashOf(rpcOf(api), born.birth),
  });
}

function describe(signed: Tx, rest: Pick<SignedOrder, 'nonce' | 'tip' | 'era' | 'birthHash'>): SignedOrder {
  const hex = signed.toHex();
  return { hex, hash: signed.hash.toHex(), bytes: (hex.length - 2) / 2, ...rest };
}

/** One status event of the node, with the best block of that moment. */
export interface StatusEvent {
  status: string;
  /** Block or transaction hash that belongs to the status. */
  detail: string | null;
  best: number;
  at: string;
}

/** Status names after which the node sends no more events. */
const LAST_STATUSES = ['finalized', 'finalityTimeout', 'usurped', 'dropped', 'invalid'];

/** Splits `"ready"` or `{ "inBlock": "0x…" }` into a name and its hash. */
export function parseStatus(value: unknown): Pick<StatusEvent, 'status' | 'detail'> {
  if (typeof value === 'string') return { status: value, detail: null };
  const [entry] = Object.entries((value ?? {}) as Record<string, unknown>);
  if (!entry) return { status: 'unknown', detail: null };
  return { status: entry[0], detail: typeof entry[1] === 'string' ? entry[1] : null };
}

/** A submitted order and everything the node said about it. */
export interface Submission {
  order: SignedOrder;
  /** Best block when the order was sent. */
  sentAt: number;
  /** The node's refusal, or `null` when the order entered the pool. */
  refusal: Refusal | null;
  statuses: StatusEvent[];
  /** Waits for one of the given status names. `undefined` after `ms`. */
  until(names: readonly string[], ms: number): Promise<StatusEvent | undefined>;
  /** Waits until no more events can come. */
  untilOver(ms: number): Promise<StatusEvent | undefined>;
}

/** Adds the best block to an event. It is read after the event, so it is exact or one block late, never early. */
async function noteHeight(rpc: Rpc, event: StatusEvent): Promise<void> {
  try {
    event.best = (await best(rpc)).number;
  } catch {
    // The connection is gone. The submission itself reports that.
  }
}

/** Submits an order and records every status. A refusal is an answer, a lost connection is an error. */
export async function submit(rpc: Rpc, order: SignedOrder): Promise<Submission> {
  const statuses: StatusEvent[] = [];
  const sentAt = (await best(rpc)).number;
  let lost: Error | null = null;
  const until = (names: readonly string[], ms: number) =>
    poll(async () => {
      if (lost) throw lost;
      return statuses.find(({ status }) => names.includes(status));
    }, ms);
  const submission: Submission = {
    order,
    sentAt,
    refusal: null,
    statuses,
    until,
    untilOver: (ms) => until(LAST_STATUSES, ms),
  };
  try {
    await rpc.subscribe('author_extrinsicUpdate', 'author_submitAndWatchExtrinsic', [order.hex], (error, result) => {
      if (error) {
        lost = error;
        return;
      }
      const event: StatusEvent = { ...parseStatus(result), best: sentAt, at: new Date().toISOString() };
      statuses.push(event);
      void noteHeight(rpc, event);
    });
  } catch (error) {
    submission.refusal = toRefusal(error);
  }
  return submission;
}

/** Position of an order in the block that the node named in its status, or `undefined` if it was not included. */
export async function positionOf(rpc: Rpc, submission: Submission, ms: number): Promise<Position | undefined> {
  if (submission.refusal) return undefined;
  const last = await submission.untilOver(ms);
  if (last?.status !== 'finalized' || !last.detail) return undefined;
  const [{ number }, extrinsics] = await Promise.all([headerAt(rpc, last.detail), blockExtrinsics(rpc, last.detail)]);
  const index = extrinsics.indexOf(submission.order.hex);
  if (index < 0) throw new Error(`Block ${number} does not contain the order that the node called finalized`);
  return { block: number, hash: last.detail, index };
}

/** Submits an order that is meant to be included, waits until it is final and reads its outcome. */
export async function include(
  api: ApiPromise,
  who: string,
  order: SignedOrder,
  sent = 0n
): Promise<{ submission: Submission; inclusion: Inclusion }> {
  const rpc = rpcOf(api);
  const submission = await submit(rpc, order);
  if (submission.refusal) throw new Error(`Order refused: ${submission.refusal.message}`);
  const position = await positionOf(rpc, submission, 20 * BLOCK_MS);
  if (!position) throw new Error(`Order not included: ${submission.statuses.map(({ status }) => status).join(', ')}`);
  return { submission, inclusion: await readInclusion(api, who, order.hex, position, sent) };
}

/** Whether the node still lists the order as waiting. */
export const isWaiting = async (rpc: Rpc, order: SignedOrder): Promise<boolean> =>
  (await rpc.send<string[]>('author_pendingExtrinsics', [])).includes(order.hex);

/** Waits for the next best block, so that a whole block interval lies ahead. */
export async function nextBlock(rpc: Rpc): Promise<number> {
  const { number } = await best(rpc);
  const next = await poll(async () => {
    const now = await best(rpc);
    return now.number > number ? now.number : undefined;
  }, 10 * BLOCK_MS);
  if (next === undefined) throw new Error(`No block after ${number}`);
  await pause(100);
  return next;
}
