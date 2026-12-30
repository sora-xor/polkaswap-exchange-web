/** Offline Smart joint entry experiment. Keep actual sale policy and sizing unchanged. */
import assert from 'node:assert/strict';
import type { RecoveryTerms } from './smart-recovery-model';
import type { screenOpening } from './smart-unwind-rule';
import { jointForecast } from './smart-joint-model';
import type { JointMode } from './smart-joint-validation';

type Offer = ReturnType<typeof screenOpening>;
type Evidence = Pick<ReturnType<typeof jointForecast>['full'], 'strong' | 'weak'>;

/** Separate additions from vetoes. A reliable fast clock protects earlier Screen decisions. */
export function jointAction(mode: JointMode, admitted: boolean, fast: boolean, full: Evidence, half: Evidence) {
  assert(['jointCash', 'jointRisk', 'joint'].includes(mode));
  const add = mode !== 'jointRisk' && !admitted && full.strong && half.strong;
  const veto = mode !== 'jointCash' && admitted && !fast && full.weak && half.weak;
  return { add, veto };
}

/** Review only a previously checked opening, before any paid attempt. A veto never signs a substitute order. */
export function jointOpening(
  mode: JointMode,
  offer: Offer,
  xs: readonly bigint[],
  ts: readonly bigint[],
  terms: RecoveryTerms,
  start: number
) {
  assert(Number.isSafeInteger(start) && start <= offer.at && terms.opening);
  if (terms.remainingMs <= 24 * 3600000) return offer;
  const input = BigInt(offer.input),
    minimum = BigInt(offer.minimum);
  assert(input <= BigInt(offer.limit!) && minimum >= BigInt(offer.floor) && BigInt(offer.fee) === terms.costs.buyFee);
  assert.equal(terms.costs.slip, 5n * 10n ** 17n);
  const forecast = jointForecast(
    { input, minimum, elapsedMs: offer.elapsedMs, estimateMs: offer.estimateMs },
    xs,
    ts,
    terms
  );
  const { add, veto } = jointAction(mode, offer.admitted, offer.timing.fast, forecast.full, forecast.half);
  return { ...offer, admitted: add || (offer.admitted && !veto), joint: { mode, add, veto, ...forecast } };
}
