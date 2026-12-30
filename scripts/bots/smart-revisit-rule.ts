/** Offline only. Require a viable replacement sale before skipping a paid retry. */
import assert from 'node:assert/strict';
import type { ExitQuote } from './smart-opportunity-rule';
import type { SaleMiss } from './smart-relapse-model';
import { relapseSale } from './smart-relapse-rule';
import { revisitForecast, revisitTracks } from './smart-revisit-model';
import type { RevisitMode } from './smart-revisit-validation';

/** The old retry cost test remains necessary. The deadline can veto its
 * recommendation. Only the independent replay knows future receipts.
 */
export function revisitSale(
  mode: RevisitMode,
  q: ExitQuote,
  xs: readonly bigint[],
  ts: readonly bigint[],
  previousWait: boolean,
  misses: readonly SaleMiss[],
  at: number,
  expiresAt: number
) {
  assert(['revisitScreen', 'revisitOdds', 'revisit'].includes(mode));
  assert(Number.isSafeInteger(expiresAt) && expiresAt > at);
  const prior = relapseSale('relapse', q, xs, ts, previousWait, misses, at);
  const remainingMs = expiresAt - at;
  const tracks = revisitTracks(q, xs, ts, prior.pairs.cutoff, remainingMs);
  const forecast = revisitForecast(q, tracks, remainingMs);
  const signal = prior.value && (mode === 'revisitOdds' ? forecast.majority : forecast.robust);
  return { ...prior, mode, forecast, signal, wait: signal && !previousWait };
}
