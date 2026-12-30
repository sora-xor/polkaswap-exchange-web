/**
 * When a signed order can no longer enter a block, and what proves that it never did.
 *
 * Live orders are signed with a mortal era. The signature names the era's first block, `birth`, so the
 * chain accepts the order only in blocks n with birth < n < birth + period. Once the chain is final
 * beyond that range and every block in it was read without finding the order, it can never be included
 * and its reservation can be released.
 *
 * The scan relies on two bounds only: the period is at most 64 blocks, and the signing header is at
 * least `signedAtBlock` - 8. `birth` is then above `signedAtBlock` - 72, so a scan from there covers
 * every block that can hold the order, also after a reorganization below the height read at signing.
 *
 * The arithmetic follows the Polkadot SDK and @polkadot/types sources. It has not been checked on a
 * chain yet: chain tests a and e in docs/reports/smart-prospect/chain-tests.md are still to be run.
 */
import type { BotOrder } from './types';

/** Blocks added to `signedAtBlock` before deriving the era's birth: the signing header is never later. */
export const BOT_ERA_READ_SLACK_BLOCKS = 8;
/** Finalized blocks required beyond the era's end before an absent order counts as expired. */
export const BOT_EXPIRY_MARGIN_BLOCKS = 2;
/** Era end assumed for orders signed before `expiresAtBlock` was stored: the old receipt scan's outer limit. */
export const BOT_LEGACY_EXPIRY_BLOCKS = 128;
/** Longest era a live order may be signed with. */
const MAX_ERA_PERIOD = 64;
/** An expiry scan starts this many blocks before `signedAtBlock`, below the earliest possible era. */
export const BOT_EXPIRY_SCAN_LEAD_BLOCKS = BOT_ERA_READ_SLACK_BLOCKS + MAX_ERA_PERIOD;
/** While the era is not over, an order is only looked for from this many blocks before `signedAtBlock`. */
export const BOT_RECEIPT_SCAN_LEAD_BLOCKS = 8;

/** One complete scan: every finalized block of the range was read and none contained the order. */
export interface BotOrderExpiryProof {
  finalizedBlock: number;
  scannedFrom: number;
  scannedThrough: number;
}

/**
 * First block at which a transaction signed with this mortal era can no longer be included. Never early,
 * as long as the signing header is at most {@link BOT_ERA_READ_SLACK_BLOCKS} above `signedAtBlock`.
 */
export function botOrderEraEnd(era: { period: number; phase: number }, signedAtBlock: number): number {
  const { period, phase } = era;
  const latest = signedAtBlock + BOT_ERA_READ_SLACK_BLOCKS;
  if (
    !Number.isInteger(period) ||
    period < 4 ||
    period > MAX_ERA_PERIOD ||
    (period & (period - 1)) !== 0 ||
    !Number.isInteger(phase) ||
    phase < 0 ||
    phase >= period ||
    !Number.isSafeInteger(signedAtBlock) ||
    signedAtBlock < 0 ||
    !Number.isSafeInteger(latest + period)
  )
    throw new Error('bots.errors.intent');
  const current = Math.max(latest, phase);
  return current - ((current - phase) % period) + period;
}

/** A genuine era end is above every signing height allowed for. Anything else is a damaged record. */
export function validBotOrderEraEnd(signedAtBlock: number, expiresAtBlock: unknown): expiresAtBlock is number {
  return Number.isSafeInteger(expiresAtBlock) && Number(expiresAtBlock) > signedAtBlock + BOT_ERA_READ_SLACK_BLOCKS;
}

/** Inclusive finalized range that must be read without finding the order. Undefined: never expirable. */
export function botOrderExpiryWindow(
  order: Pick<BotOrder, 'signedAtBlock' | 'expiresAtBlock'>
): { from: number; through: number } | undefined {
  const { signedAtBlock, expiresAtBlock } = order;
  if (signedAtBlock === undefined || !Number.isSafeInteger(signedAtBlock) || signedAtBlock < 0) return undefined;
  const end = expiresAtBlock ?? signedAtBlock + BOT_LEGACY_EXPIRY_BLOCKS;
  if (!validBotOrderEraEnd(signedAtBlock, end)) return undefined;
  return {
    from: Math.max(1, signedAtBlock - BOT_EXPIRY_SCAN_LEAD_BLOCKS),
    through: end + BOT_EXPIRY_MARGIN_BLOCKS,
  };
}

/** True only when the proof covers the order's whole window and the chain is final beyond it. */
export function provesBotOrderExpired(
  order: Pick<BotOrder, 'signedAtBlock' | 'expiresAtBlock'>,
  proof: unknown
): proof is BotOrderExpiryProof {
  const window = botOrderExpiryWindow(order);
  if (!window || !proof || typeof proof !== 'object') return false;
  const { finalizedBlock, scannedFrom, scannedThrough } = proof as BotOrderExpiryProof;
  return (
    Number.isSafeInteger(finalizedBlock) &&
    Number.isSafeInteger(scannedFrom) &&
    Number.isSafeInteger(scannedThrough) &&
    scannedFrom >= 1 &&
    scannedFrom <= window.from &&
    scannedThrough >= window.through &&
    finalizedBlock >= scannedThrough
  );
}
