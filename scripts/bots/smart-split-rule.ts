/** Paper only. Compare spending the first fee now with waiting for another confirmed opportunity. */
import assert from 'node:assert/strict';
import { splitForecast } from './smart-split-model';
import type { SplitMode } from './smart-split-validation';
import type { RecoveryTerms } from './smart-recovery-model';
import { shockAccess } from './smart-shock-model';
import type { screenOpening } from './smart-unwind-rule';
import { HOUR } from './smart-window-model';

type Evidence = Pick<ReturnType<typeof splitForecast>['full'], 'enter' | 'wait'>;

/** Both depths must agree. An extra bid also needs majority access under the
 * frozen stress test. A delay cannot spend a fee or reserve a future order. */
export function splitAction(
  mode: SplitMode,
  admitted: boolean,
  active: boolean,
  supported: boolean,
  full: Evidence,
  half: Evidence
) {
  assert(['splitEntry', 'splitRisk', 'splitBoth'].includes(mode));
  const add = active && !admitted && mode !== 'splitRisk' && supported && full.enter && half.enter;
  const veto = active && admitted && mode !== 'splitEntry' && full.wait && half.wait;
  return { add, veto };
}

// Depth sweeps and changing clocks revisit the same observable prefixes.
// Key every model input, keep the cache bounded, and return independent traces.
const forecasts = new Map<string, ReturnType<typeof splitForecast>>();

/** Retain first-order sizing, terminal day and fast-clock guards. Never inspect
 * the later order chosen by the actual simulator or its realized delays. */
export function splitOpening(
  mode: SplitMode,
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
  const q = {
    target: BigInt(offer.target!),
    admitted: offer.admitted,
    input,
    minimum,
    floor,
    estimateMs,
    elapsedMs,
    watching: offer.timing.action === 'watch',
  };
  const args = JSON.stringify([q, terms], (_, v) => (typeof v === 'bigint' ? String(v) : v));
  const key = [args, xs.join(), ts.join()].join('|');
  let forecast = forecasts.get(key);
  if (!forecast) {
    forecast = splitForecast(q, xs, ts, terms);
    if (forecasts.size >= 512) forecasts.clear();
    forecasts.set(key, forecast);
  }
  const { add, veto } = splitAction(mode, offer.admitted, active, supported, forecast.full, forecast.half);
  return {
    ...offer,
    admitted: add || (offer.admitted && !veto),
    split: { mode, original: offer.admitted, add, veto, supported, active, ...stats, ...structuredClone(forecast) },
  };
}
