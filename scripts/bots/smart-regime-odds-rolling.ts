/** Descriptive scores on the overlapping, non-primary calendar. Forecast
 * first using only expired controls, then give each watched date one vote
 * within the schedule. Do not pool histories between clocks or panels. */
import assert from 'node:assert/strict';
import { regimeOdds, type Label } from './smart-regime-odds-model';

/** Compare the three empirical forecasts with equal weight per watched
 * start, regardless of how many wallets in the group saw a fresh signal. */
export function rollingScores(scenarios: readonly (readonly Label[])[]) {
  const days = scenarios.flatMap((labels) => {
    const later = labels.filter((r) => r.phase !== 0);
    return Array.from(
      Map.groupBy(later, (r) => r.startMs),
      ([startMs, group]) => {
        assert(new Set(group.map((r) => r.wallet)).size === group.length);
        return group.map((row) => ({ row, odds: regimeOdds(labels, row.panel, startMs, row.regime) }));
      }
    );
  });
  assert(days.length);
  const mean = (score: (sample: (typeof days)[number][number]) => number) =>
    days.reduce((total, day) => total + day.reduce((s, r) => s + score(r), 0) / day.length, 0) / days.length;
  const endpoint = (k: 'signed' | 'filled' | 'positive') => {
    const forecast = (m: 'model' | 'pooled' | 'history') => ({
      mean: mean((r) => r.odds[m][k]),
      brier: mean((r) => (r.odds[m][k] - Number(r.row[k])) ** 2),
    });
    return {
      rate: mean((r) => Number(r.row[k])),
      model: forecast('model'),
      pooled: forecast('pooled'),
      history: forecast('history'),
    };
  };
  return {
    schedules: scenarios.length,
    scheduleDates: days.length,
    starts: new Set(days.map((d) => d[0].row.startMs)).size,
    watches: days.reduce((s, d) => s + d.length, 0),
    signed: endpoint('signed'),
    filled: endpoint('filled'),
    positive: endpoint('positive'),
  };
}
