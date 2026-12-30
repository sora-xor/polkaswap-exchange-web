/** Paper decisions only. Unsold inventory and an executed loss use different cash outcomes. */
import assert from 'node:assert/strict';
import { expiryBook } from './smart-expiry-model';
import type { ExitQuote } from './smart-opportunity-rule';
import { HOUR, passageTracks } from './smart-passage-model';
import type { RecoveryTerms } from './smart-recovery-model';
import type { screenOpening } from './smart-unwind-rule';
import { bidAccess } from './smart-window-model';
import { horizonComparison, horizonDepth } from './smart-horizon-model';
import type { HorizonMode } from './smart-horizon-validation';

type Series = readonly bigint[];
type Offer = ReturnType<typeof screenOpening>;

/** Reconsider the last unsigned opening only. Both depths must agree on a change.
 * Preserve the incumbent on established immediate execution.
 */
export function horizonOpening(mode: HorizonMode, offer: Offer, xs: Series, ts: Series, terms: RecoveryTerms) {
  assert(['horizonEntry', 'horizonExit', 'horizon'].includes(mode) && terms.opening);
  if (terms.remainingMs <= 24 * HOUR) return offer;
  const held = BigInt(offer.minimum),
    input = BigInt(offer.input);
  const { buyFee, sellFee, sellRate, slip } = terms.costs;
  assert(input <= BigInt(offer.limit!) && held >= BigInt(offer.floor) && buyFee === BigInt(offer.fee));
  assert(slip === 5n * 10n ** 17n && terms.available >= buyFee + sellFee);
  const access = bidAccess(input, held, terms, xs, ts, offer.elapsedMs, offer.estimateMs);
  const position = {
    held,
    cost: input + buyFee,
    fee: sellFee,
    available: terms.available - buyFee,
    sellRate,
    remainingMs: terms.remainingMs,
  };
  const depth = (d: 1n | 2n) => horizonDepth(expiryBook(position, xs, ts, d), position, access, buyFee);
  const full = depth(1n),
    half = depth(2n);
  const active = mode !== 'horizonExit' && !offer.timing.fast;
  const add =
    active && !offer.admitted && access.examples > 0 && access.fill > access.missed && full.strong && half.strong;
  const veto = active && offer.admitted && full.weak && half.weak;
  return {
    ...offer,
    admitted: add || (offer.admitted && !veto),
    horizon: {
      mode,
      add,
      veto,
      original: offer.admitted,
      examples: access.examples,
      fillBps: Number((10000n * access.fill) / (access.fill + access.missed)),
      full,
      half,
    },
  };
}

/** Advance a profitable, unprotected whole sale only when the estimated open probability,
 * amount stranded and cash all improve. No signed sale may be deferred.
 */
export function horizonSale(
  mode: HorizonMode,
  q: ExitQuote,
  xs: Series,
  ts: Series,
  principal: bigint,
  ageMs: number,
  remainingMs: number
) {
  assert(principal > 0n && principal < q.basis && ageMs > 0);
  const tracks = passageTracks(q, xs, ts, remainingMs);
  const result = horizonComparison(q, tracks, { principal, ageMs, remainingMs });
  return { mode, advance: mode !== 'horizonEntry' && result.prefer, ...result };
}
