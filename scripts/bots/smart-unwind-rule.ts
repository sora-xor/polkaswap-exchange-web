/** Paper-only decisions for the Unwind experiment. */
import assert from 'node:assert/strict';
import { salePortion, stressedExitFloor } from '@/features/bot-trading/quote-target';
import type { recheckEntry } from './smart-recheck-rule';
import type { RecoveryTerms } from './smart-recovery-model';
import { splitBook, unwindForecast } from './smart-unwind-model';

type Candidate = ReturnType<typeof recheckEntry>['opening'];
type Forecast = ReturnType<typeof unwindForecast>;
export type UnwindMode = 'screen' | 'split' | 'unwind';
const HOUR = 3_600_000;

/** Require recoverable cash after removing the best continuous exit opportunity.
 * A prior Wait admission keeps its own evidence unless both depths fail even
 * before trimming and neither has recent support.
 */
export function screenAction(offer: Candidate, forecast: Forecast) {
  const { fast, incumbent, state, action } = offer.timing;
  const depths = [forecast.full, forecast.half];
  const strong = depths.every((d) => d.recent && BigInt(d.ordinary.trimmed) > 0n);
  const resilient = strong && depths.every((d) => d.recentRetry && BigInt(d.retry.trimmed) > 0n);
  const exhausted = depths.every((d) => !d.recent && BigInt(d.ordinary.cash) <= 0n);
  if (offer.admitted) {
    if (exhausted || (!fast && !incumbent && !strong)) return 'veto';
    return 'retain';
  }
  if (
    action === 'watch' &&
    offer.timing.from === undefined &&
    state === 'quiet' &&
    resilient &&
    BigInt(offer.minimum) >= BigInt(offer.prior) &&
    BigInt(offer.prior) >= BigInt(offer.earlier)
  )
    return 'advance';
  return 'observe';
}

/** Score only the final ordinary proposal. A veto drops the unsigned watch, and
 * an early bid must pass the same final quote checks as an existing admission.
 */
export function screenOpening(offer: Candidate, xs: readonly bigint[], ts: readonly bigint[], terms: RecoveryTerms) {
  if (offer.timing.action === 'pass') return offer;
  const forecast = unwindForecast(BigInt(offer.input), BigInt(offer.minimum), xs, ts, terms);
  const decision = screenAction(offer, forecast);
  return {
    ...offer,
    admitted: decision === 'advance' || (offer.admitted && decision === 'retain'),
    unwind: { decision, ...forecast },
  };
}

type Sale = {
  held: bigint;
  x: bigint;
  t: bigint;
  sellRate: bigint;
  cost: bigint;
  buyFee: bigint;
  fee: bigint;
  available: bigint;
  remainingMs: number;
  lagMs: number;
  originalMinimum: bigint;
};

/** Test one voluntary 55/45 sale after a slow purchase. Require an executable,
 * positive two-sale outcome at the current depleted curve before risking the extra
 * fee. Only terminal liquidation can establish that the gain was actually realized.
 */
export function partialPlan(s: Sale) {
  const { held, x, t, sellRate, cost, buyFee, fee, available, remainingMs, lagMs, originalMinimum } = s;
  assert(cost > buyFee && buyFee > 0n && fee > 0n && originalMinimum > 0n && available >= fee);
  assert(
    Number.isSafeInteger(remainingMs) && remainingMs > 0 && Number.isSafeInteger(lagMs) && lagMs >= 0 && lagMs <= HOUR
  );
  if (lagMs <= 300000) return { reason: 'fast' } as const;
  if (remainingMs <= 6 * HOUR) return { reason: 'expiry' } as const;
  if (available < 2n * fee) return { reason: 'budget' } as const;
  if (held < 3n || held * 19n > t) return { reason: 'impact' } as const;
  const p = splitBook(held, x, t, sellRate);
  const floor = salePortion(cost, p.first, held) + fee;
  const minimum = floor > originalMinimum ? floor : originalMinimum;
  const second = salePortion(stressedExitFloor(cost - buyFee, buyFee), p.last, held) + fee;
  const surplus = p.firstOut + p.lastOut - cost - 2n * fee;
  const reason = !p.legal || p.firstOut < minimum || p.lastOut < second || surplus <= 0n ? 'insufficient' : 'split';
  return {
    reason,
    input: String(p.first),
    minimum: String(minimum),
    first: String(p.firstOut),
    last: String(p.lastOut),
    surplus: String(surplus),
  } as const;
}
