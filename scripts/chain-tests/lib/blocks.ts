/** Reading blocks: heights, contents, balances and the outcome of a transaction. */
import type { ApiPromise } from '@polkadot/api';
import type { EventRecord } from '@polkadot/types/interfaces';

import { DAI, XOR } from './amounts';
import { feeFromBalances, type Exchange } from './fee';
import { poll, rpcOf, type Rpc } from './rpc';

/** Expected block time of the runtime. */
export const BLOCK_MS = 6_000;

export interface Header {
  number: number;
  hash: string;
  parentHash: string;
}

interface RawHeader {
  number: string;
  parentHash: string;
}

export async function headerAt(rpc: Rpc, hash: string): Promise<Header> {
  const header = await rpc.send<RawHeader | null>('chain_getHeader', [hash]);
  if (!header) throw new Error(`The node has no block ${hash}`);
  return { number: Number(header.number), hash, parentHash: header.parentHash };
}

/** The best block of the node. */
export async function best(rpc: Rpc): Promise<Header> {
  return headerAt(rpc, await rpc.send<string>('chain_getBlockHash', []));
}

/** The last final block of the node. */
export async function finalized(rpc: Rpc): Promise<Header> {
  return headerAt(rpc, await rpc.send<string>('chain_getFinalizedHead', []));
}

export async function hashOf(rpc: Rpc, block: number): Promise<string> {
  const hash = await rpc.send<string | null>('chain_getBlockHash', [block]);
  if (!hash) throw new Error(`The node has no block ${block}`);
  return hash;
}

/** Waits until the best or the finalized block has at least the given number. Fails after twice the expected time. */
export async function waitForBlock(rpc: Rpc, kind: 'best' | 'finalized', block: number): Promise<Header> {
  const read = kind === 'best' ? best : finalized;
  const start = await read(rpc);
  const limit = (Math.max(block - start.number, 0) * 2 + 20) * BLOCK_MS;
  const header = await poll(async () => {
    const now = await read(rpc);
    return now.number >= block ? now : undefined;
  }, limit);
  if (!header) throw new Error(`The ${kind} block did not reach ${block} in ${limit / 1_000} s`);
  return header;
}

/** Position of a transaction in a block, found by comparing the encoded bytes. */
export interface Position {
  block: number;
  hash: string;
  index: number;
}

/**
 * Looks for signed transactions in every block of a range. The blocks must be final, otherwise the answer could
 * change. A block that cannot be read is an error and never counts as empty.
 */
export async function findInBlocks(
  rpc: Rpc,
  signed: readonly string[],
  from: number,
  to: number
): Promise<Map<string, Position[]>> {
  const found = new Map<string, Position[]>(signed.map((hex) => [hex, []]));
  const last = await finalized(rpc);
  if (last.number < to) throw new Error(`Block ${to} is not final yet, the last final block is ${last.number}`);
  for (let block = from; block <= to; block++) {
    const hash = await hashOf(rpc, block);
    const extrinsics = await blockExtrinsics(rpc, hash);
    extrinsics.forEach((hex, index) => found.get(hex)?.push({ block, hash, index }));
  }
  return found;
}

/** The encoded transactions of a block, in order. */
export async function blockExtrinsics(rpc: Rpc, hash: string): Promise<string[]> {
  const answer = await rpc.send<{ block: { extrinsics: string[] } } | null>('chain_getBlock', [hash]);
  if (!answer) throw new Error(`The node cannot read block ${hash}`);
  return answer.block.extrinsics;
}

export interface AccountState {
  block: number;
  hash: string;
  /** Spendable balances in base units. */
  xor: bigint;
  dai: bigint;
  /** Nonce in the state of the block, without waiting transactions. */
  nonce: number;
}

interface Funds {
  free: { toBigInt(): bigint };
  frozen: { toBigInt(): bigint };
}

const spendable = ({ free, frozen }: Funds): bigint => {
  const amount = free.toBigInt() - frozen.toBigInt();
  return amount > 0n ? amount : 0n;
};

/** Spendable balance of any token other than XOR in the state of a block. */
export async function tokenBalance(api: ApiPromise, address: string, asset: string, hash: string): Promise<bigint> {
  const at = await api.at(hash);
  return spendable((await at.query.tokens.accounts(address, { code: asset })) as unknown as Funds);
}

/** Balances and nonce of an account in the state of a block. */
export async function accountAt(api: ApiPromise, address: string, hash: string): Promise<AccountState> {
  const [{ number }, at] = await Promise.all([headerAt(rpcOf(api), hash), api.at(hash)]);
  const account = (await at.query.system.account(address)) as unknown as {
    data: Funds;
    nonce: { toNumber(): number };
  };
  return {
    block: number,
    hash,
    xor: spendable(account.data),
    dai: await tokenBalance(api, address, DAI, hash),
    nonce: account.nonce.toNumber(),
  };
}

/** The account at the last final block, once that block has at least the given number. */
export async function accountAtFinal(api: ApiPromise, address: string, block = 0): Promise<AccountState> {
  const { hash } = await waitForBlock(rpcOf(api), 'finalized', block);
  return accountAt(api, address, hash);
}

/** `xorFee.multiplier` in the state of a block. */
export async function multiplierAt(api: ApiPromise, hash: string): Promise<bigint> {
  const at = await api.at(hash);
  return ((await at.query.xorFee.multiplier()) as unknown as { toBigInt(): bigint }).toBigInt();
}

/** The outcome of one transaction, read from the events of its block. */
export interface Outcome {
  success: boolean;
  /** `pallet.Error` or the name of a system error. */
  error: string | null;
  /** Amounts of the events `xorFee.FeeWithdrawn`. */
  feeWithdrawn: bigint[];
  /** From `transactionPayment.TransactionFeePaid`. */
  feePaid: { fee: bigint; tip: bigint } | null;
  exchanges: Exchange[];
  /** Weight charged for the transaction. */
  refTime: bigint;
  /** Names of all its events, in order. */
  events: string[];
}

type Field = { toBigInt(): bigint; toString(): string; toHuman(): unknown };
interface DispatchInfo {
  weight: { refTime: { toBigInt(): bigint } };
}
interface DispatchError {
  isModule: boolean;
  asModule: never;
  toString(): string;
}

const assetHex = (field: Field): string => (field as unknown as { code: { toHex(): string } }).code.toHex();

/** Name of a dispatch error, such as `system.CallFiltered`. */
export function dispatchErrorName(api: ApiPromise, error: DispatchError): string {
  if (!error.isModule) return error.toString();
  const { section, name } = api.registry.findMetaError(error.asModule);
  return `${section}.${name}`;
}

/** Collects the outcome of transaction `index` from the events of its block. */
export function readOutcome(api: ApiPromise, records: readonly EventRecord[], index: number): Outcome {
  const outcome: Outcome = {
    success: false,
    error: null,
    feeWithdrawn: [],
    feePaid: null,
    exchanges: [],
    refTime: 0n,
    events: [],
  };
  for (const { phase, event } of records) {
    if (!phase.isApplyExtrinsic || phase.asApplyExtrinsic.toNumber() !== index) continue;
    const name = `${event.section}.${event.method}`;
    const data = event.data as unknown as Field[];
    outcome.events.push(name);
    if (name === 'system.ExtrinsicSuccess') {
      outcome.success = true;
      outcome.refTime = (data[0] as unknown as DispatchInfo).weight.refTime.toBigInt();
    } else if (name === 'system.ExtrinsicFailed') {
      outcome.error = dispatchErrorName(api, data[0] as unknown as DispatchError);
      outcome.refTime = (data[1] as unknown as DispatchInfo).weight.refTime.toBigInt();
    } else if (name === 'xorFee.FeeWithdrawn') {
      outcome.feeWithdrawn.push(data[1].toBigInt());
    } else if (name === 'transactionPayment.TransactionFeePaid') {
      outcome.feePaid = { fee: data[1].toBigInt(), tip: data[2].toBigInt() };
    } else if (name === 'liquidityProxy.Exchange') {
      outcome.exchanges.push({
        who: data[0].toString(),
        assetIn: assetHex(data[2]),
        assetOut: assetHex(data[3]),
        amountIn: data[4].toBigInt(),
        amountOut: data[5].toBigInt(),
        sources: (data[7] as unknown as { liquiditySourceIndex: Field }[]).map((source) =>
          source.liquiditySourceIndex.toString()
        ),
      });
    }
  }
  return outcome;
}

export async function eventsAt(api: ApiPromise, hash: string): Promise<EventRecord[]> {
  const at = await api.at(hash);
  return (await at.query.system.events()) as unknown as EventRecord[];
}

/** The liquidity sources that filled the swaps of a transaction, each named once. */
export const sourcesOf = ({ exchanges }: Pick<Outcome, 'exchanges'>): string[] => [
  ...new Set(exchanges.flatMap(({ sources }) => sources)),
];

/** An included transaction with everything that its fee can be checked against. */
export interface Inclusion extends Outcome, Position {
  who: string;
  bytes: number;
  /** Multiplier in force at the start of the block. */
  multiplier: bigint;
  before: AccountState;
  after: AccountState;
  /** Fee as the change of the account's own XOR balance, without swaps and transfers. */
  balanceFee: bigint;
}

/**
 * Reads an included transaction once its block is final. `before` is the state of the parent block, so the account
 * must have no other transaction in the same block.
 */
export async function readInclusion(
  api: ApiPromise,
  who: string,
  signed: string,
  position: Position,
  sent = 0n
): Promise<Inclusion> {
  const rpc = rpcOf(api);
  await waitForBlock(rpc, 'finalized', position.block);
  if ((await hashOf(rpc, position.block)) !== position.hash)
    throw new Error(`Block ${position.block} ${position.hash} was replaced by another block`);
  const { parentHash } = await headerAt(rpc, position.hash);
  const [records, before, after, multiplier] = await Promise.all([
    eventsAt(api, position.hash),
    accountAt(api, who, parentHash),
    accountAt(api, who, position.hash),
    multiplierAt(api, parentHash),
  ]);
  const outcome = readOutcome(api, records, position.index);
  const balanceFee = feeFromBalances({
    who,
    xorBefore: before.xor,
    xorAfter: after.xor,
    exchanges: outcome.exchanges,
    sent,
  });
  return { ...position, ...outcome, who, bytes: (signed.length - 2) / 2, multiplier, before, after, balanceFee };
}

/** Reserves of the direct XOR/DAI pool in the state of a block. */
export async function poolReserves(api: ApiPromise, asset: string, hash: string): Promise<[bigint, bigint]> {
  const at = await api.at(hash);
  const [xor, other] = (await at.query.poolXYK.reserves({ code: XOR }, { code: asset })) as unknown as Field[];
  return [xor.toBigInt(), other.toBigInt()];
}
