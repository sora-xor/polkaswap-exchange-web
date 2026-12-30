/** Offline Smart control for delayed purchase failures. Never change the signed minimum. */
import assert from 'node:assert/strict';
import { expiryBook } from './smart-expiry-model';
import { horizonDepth } from './smart-horizon-model';
import type { RecoveryTerms } from './smart-recovery-model';
import { surgeAccess } from './smart-surge-model';
import type { SurgeMode } from './smart-surge-validation';
import type { screenOpening } from './smart-unwind-rule';
import { HOUR } from './smart-window-model';

/** Evaluate the unsigned first order. Require a stressed majority for additions
 * and an adverse majority even after forgiving one miss for a veto.
 */
export function surgeOpening(
  mode: SurgeMode,
  offer: ReturnType<typeof screenOpening>,
  xs: readonly bigint[],
  ts: readonly bigint[],
  terms: RecoveryTerms
) {
  assert(['surgeEntry', 'surgeRisk', 'surge'].includes(mode) && terms.opening);
  if (terms.remainingMs <= 24 * HOUR) return offer;
  const held = BigInt(offer.minimum),
    input = BigInt(offer.input);
  const { buyFee, sellFee, sellRate, slip } = terms.costs;
  assert(input <= BigInt(offer.limit!) && held >= BigInt(offer.floor) && buyFee === BigInt(offer.fee));
  assert(slip === 5n * 10n ** 17n && terms.available >= buyFee + sellFee);
  const { stats, stress, optimistic } = surgeAccess(input, held, terms, xs, ts, offer.elapsedMs, offer.estimateMs);
  const position = {
    held,
    cost: input + buyFee,
    fee: sellFee,
    available: terms.available - buyFee,
    sellRate,
    remainingMs: terms.remainingMs,
  };
  const access = offer.admitted ? optimistic : stress;
  const depth = (d: 1n | 2n) =>
    stats.examples ? horizonDepth(expiryBook(position, xs, ts, d), position, access, buyFee) : null;
  const full = depth(1n),
    half = depth(2n);
  const active = !offer.timing.fast && stats.examples >= 3;
  const add =
    active &&
    mode !== 'surgeRisk' &&
    !offer.admitted &&
    stress.fill > stress.missed &&
    !!full?.strong &&
    !!half?.strong;
  const veto =
    active &&
    mode !== 'surgeEntry' &&
    offer.admitted &&
    stats.rapid &&
    optimistic.missed > optimistic.fill &&
    BigInt(full!.expected) < 0n &&
    BigInt(half!.expected) < 0n;
  return {
    ...offer,
    admitted: add || (offer.admitted && !veto),
    surge: { mode, add, veto, original: offer.admitted, ...stats, full, half },
  };
}
