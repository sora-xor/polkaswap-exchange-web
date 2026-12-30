/** Paper only. Compare spending the first fee now with waiting for another confirmed opportunity. */
import assert from 'node:assert/strict';
import { deferForecast } from './smart-defer-model';
import type { DeferMode } from './smart-defer-validation';
import type { RecoveryTerms } from './smart-recovery-model';
import { shockAccess } from './smart-shock-model';
import type { screenOpening } from './smart-unwind-rule';
import { HOUR } from './smart-window-model';

type Evidence = Pick<ReturnType<typeof deferForecast>['full'], 'enter' | 'wait'>;

/** Both depths must agree. An extra bid also needs majority access under the
 * frozen stress test. A deferral cannot spend a fee or reserve a future order. */
export function deferAction(
  mode: DeferMode,
  admitted: boolean,
  active: boolean,
  supported: boolean,
  full: Evidence,
  half: Evidence
) {
  assert(['deferEntry', 'deferRisk', 'defer'].includes(mode));
  const add = active && !admitted && mode !== 'deferRisk' && supported && full.enter && half.enter;
  const veto = active && admitted && mode !== 'deferEntry' && full.wait && half.wait;
  return { add, veto };
}

/** Retain first-order sizing, terminal day and fast-clock guards. Never inspect
 * the later order chosen by the actual simulator or its realized delays. */
export function deferOpening(
  mode: DeferMode,
  offer: ReturnType<typeof screenOpening>,
  xs: readonly bigint[],
  ts: readonly bigint[],
  terms: RecoveryTerms
) {
  assert(terms.opening);
  if (terms.remainingMs <= 24 * HOUR) return offer;
  const input = BigInt(offer.input),
    minimum = BigInt(offer.minimum),
    floor = BigInt(offer.floor);
  assert(input <= BigInt(offer.limit!) && minimum >= floor && BigInt(offer.fee) === terms.costs.buyFee);
  assert(terms.costs.slip === 5n * 10n ** 17n);
  const { estimateMs, elapsedMs } = offer;
  const { stress, stats } = shockAccess(input, minimum, terms, xs, ts, elapsedMs, estimateMs);
  const supported = stress.fill > stress.missed;
  const active = !offer.timing.fast && stats.days >= 3;
  const forecast = deferForecast({ input, minimum, floor, estimateMs, elapsedMs }, xs, ts, terms);
  const { add, veto } = deferAction(mode, offer.admitted, active, supported, forecast.full, forecast.half);
  return {
    ...offer,
    admitted: add || (offer.admitted && !veto),
    defer: { mode, original: offer.admitted, add, veto, supported, active, ...stats, ...forecast },
  };
}
