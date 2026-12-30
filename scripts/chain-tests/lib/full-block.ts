/**
 * Test c: blocks that are full. A block has two limits for ordinary transactions, encoded bytes and weight, and either
 * can be full while the other is almost empty.
 */
import type { ApiPromise } from '@polkadot/api';

import { blockExtrinsics, type Position } from './blocks';
import { rpcOf } from './rpc';

interface BlockLimits {
  /** Encoded bytes for ordinary transactions. */
  bytes: number;
  /** Weight (`refTime`) for ordinary transactions, all together and for a single one. */
  weight: bigint;
  weightEach: bigint;
  /** Weight that every ordinary transaction adds to its own. */
  weightBase: bigint;
  /** Weight of a whole block. */
  weightTotal: bigint;
}

/** What a block holds, against its limits. */
export interface BlockUse {
  transactions: number;
  bytes: number;
  /** `system.blockWeight` in the state of the block: `refTime` by class. */
  weight: { normal: bigint; operational: bigint; mandatory: bigint };
  limits: BlockLimits;
}

type Big = { toBigInt(): bigint };
interface Weights {
  maxBlock: { refTime: Big };
  perClass: {
    normal: {
      baseExtrinsic: { refTime: Big };
      maxExtrinsic: { unwrap(): { refTime: Big } };
      maxTotal: { unwrap(): { refTime: Big } };
    };
  };
}

/** The limits of the runtime for ordinary transactions. */
export function blockLimits(api: ApiPromise): BlockLimits {
  const weights = api.consts.system.blockWeights as unknown as Weights;
  const { normal } = weights.perClass;
  const length = api.consts.system.blockLength as unknown as { max: { normal: { toNumber(): number } } };
  return {
    bytes: length.max.normal.toNumber(),
    weight: normal.maxTotal.unwrap().refTime.toBigInt(),
    weightEach: normal.maxExtrinsic.unwrap().refTime.toBigInt(),
    weightBase: normal.baseExtrinsic.refTime.toBigInt(),
    weightTotal: weights.maxBlock.refTime.toBigInt(),
  };
}

/** Reads how full a block is. */
export async function blockUse(api: ApiPromise, hash: string): Promise<BlockUse> {
  const [contents, at] = await Promise.all([blockExtrinsics(rpcOf(api), hash), api.at(hash)]);
  const used = (await at.query.system.blockWeight()) as unknown as Record<keyof BlockUse['weight'], { refTime: Big }>;
  return {
    transactions: contents.length,
    bytes: contents.reduce((sum, hex) => sum + (hex.length - 2) / 2, 0),
    weight: {
      normal: used.normal.refTime.toBigInt(),
      operational: used.operational.refTime.toBigInt(),
      mandatory: used.mandatory.refTime.toBigInt(),
    },
    limits: blockLimits(api),
  };
}

/** A share in tenths of a percent, rounded down: `share(1, 3)` is 333. */
export function share(part: bigint | number, whole: bigint | number): number {
  if (BigInt(whole) <= 0n || BigInt(part) < 0n) throw new Error(`No share of ${part} in ${whole}`);
  return Number((BigInt(part) * 1_000n) / BigInt(whole));
}

const percent = (tenths: number): string => `${Math.floor(tenths / 10)}.${tenths % 10}%`;

/** How full a block is for ordinary transactions, in tenths of a percent and in words. */
export function fullness({ bytes, weight, limits }: BlockUse): { bytes: number; weight: number; text: string } {
  const used = { bytes: share(bytes, limits.bytes), weight: share(weight.normal, limits.weight) };
  return { ...used, text: `${percent(used.bytes)} full by bytes and ${percent(used.weight)} by weight` };
}

/**
 * Weights of `count` equal filler transactions that leave room for one more transaction of the given declared weight.
 * The runtime adds a base weight to every transaction, and `overhead` for the checks around a filler.
 */
export function weightFillers(
  { weight, weightEach, weightBase }: Pick<BlockLimits, 'weight' | 'weightEach' | 'weightBase'>,
  declared: bigint,
  count: number,
  overhead: bigint
): bigint[] {
  if (!Number.isSafeInteger(count) || count < 1) throw new Error(`Not a number of fillers: ${count}`);
  const each = (weight - declared - weightBase * BigInt(count + 1)) / BigInt(count) - overhead;
  if (each <= 0n || each + overhead > weightEach)
    throw new Error(`${count} fillers cannot fill the block, each needs ${each}`);
  return Array<bigint>(count).fill(each);
}

/**
 * Whether the swap ran in the block of all fillers and behind at least `ahead` of them. Only then was the block already
 * full when its fee was taken.
 */
export function ranBehind(
  swap: Position | undefined,
  fillers: readonly (Position | undefined)[],
  ahead: number
): boolean {
  if (!swap || !fillers.every((filler) => filler?.hash === swap.hash)) return false;
  return fillers.filter((filler) => filler!.index < swap.index).length >= ahead;
}
