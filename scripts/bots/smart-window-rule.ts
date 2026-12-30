/** Offline only. Augment an unsigned Screen decision using the current approval's elapsed time. */
import assert from 'node:assert/strict';
import type { RecoveryTerms } from './smart-recovery-model';
import type { screenOpening } from './smart-unwind-rule';
import { bidAccess, HOUR, windowDepth } from './smart-window-model';
import type { WindowMode } from './smart-window-validation';

type Offer = ReturnType<typeof screenOpening>;
type Evidence = Pick<ReturnType<typeof windowDepth>, 'entry' | 'exit' | 'robust'>;

/** Require majority access and cash recovery under both full and half sale liquidity. */
export function windowAction(mode: WindowMode, access: ReturnType<typeof bidAccess>, full: Evidence, half: Evidence) {
  assert(['windowEntry', 'windowExit', 'window'].includes(mode));
  const liquid = access.examples > 0 && access.fill > access.missed;
  const key = mode === 'windowEntry' ? 'entry' : mode === 'windowExit' ? 'exit' : 'robust';
  return liquid && full[key] && half[key];
}

/** Never displace an already approved quote, resize a bid or change any sale term. */
export function windowOpening(
  mode: WindowMode,
  offer: Offer,
  xs: readonly bigint[],
  ts: readonly bigint[],
  terms: RecoveryTerms,
  start: number
) {
  assert(Number.isSafeInteger(start) && start <= offer.at && terms.opening);
  if (offer.admitted || offer.at - start < 24 * HOUR || terms.remainingMs <= 24 * HOUR) return offer;
  const input = BigInt(offer.input),
    held = BigInt(offer.minimum);
  const { buyFee, sellFee, sellRate } = terms.costs;
  assert(input <= BigInt(offer.limit!) && held >= BigInt(offer.floor) && BigInt(offer.fee) === buyFee);
  assert(buyFee > 0n && sellFee > 0n && terms.available >= buyFee + sellFee && terms.costs.slip === 5n * 10n ** 17n);
  const position = {
    held,
    cost: input + buyFee,
    fee: sellFee,
    available: terms.available - buyFee,
    sellRate,
    remainingMs: terms.remainingMs,
  };
  const access = bidAccess(input, held, terms, xs, ts, offer.elapsedMs, offer.estimateMs);
  const full = windowDepth(position, xs, ts, 1n, access, buyFee);
  const half = windowDepth(position, xs, ts, 2n, access, buyFee);
  const add = windowAction(mode, access, full, half);
  const { fill, missed, ...observed } = access;
  return {
    ...offer,
    admitted: add,
    window: { mode, add, ...observed, fillBps: Number((10000n * fill) / (fill + missed)), full, half },
  };
}
