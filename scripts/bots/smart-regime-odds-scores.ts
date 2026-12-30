/** Compare fixed replacement forecasts without fitting to their outcomes. */
import assert from 'node:assert/strict';

type Endpoint = 'signed' | 'filled' | 'positive';
type Forecast = 'model' | 'pooled' | 'history' | 'admission';
type Row = { startMs: number; regime: string } & Record<Endpoint, boolean> & Record<Forecast, Record<Endpoint, number>>;

/** Brier loss for an unconditional event, including all unsigned waits. */
function loss(row: Row, key: Endpoint, forecast: Forecast) {
  return (row[forecast][key] - Number(row[key])) ** 2;
}

/** Each unsigned watch has the same weight within a report or regime. */
function summary(rows: readonly Row[], key: Endpoint, forecast: Forecast) {
  return {
    mean: rows.reduce((s, r) => s + r[forecast][key], 0) / rows.length,
    brier: rows.reduce((s, r) => s + loss(r, key, forecast), 0) / rows.length,
  };
}

/** Remove whole dates across all schedules, wallets and regimes. Positive
 * gain means the regime forecast reduced squared error on the same watches. */
function paired(rows: readonly Row[], key: Endpoint, baseline: 'pooled' | 'history') {
  const dates = [...Map.groupBy(rows, (r) => r.startMs).values()].map((group) => ({
    count: group.length,
    gain: group.reduce((s, r) => s + (loss(r, key, baseline) - loss(r, key, 'model')), 0),
  }));
  const total = dates.reduce((s, d) => s + d.gain, 0);
  return {
    gain: total / rows.length,
    improved: dates.filter((d) => d.gain / d.count > 1e-12).length,
    tied: dates.filter((d) => Math.abs(d.gain / d.count) <= 1e-12).length,
    worse: dates.filter((d) => d.gain / d.count < -1e-12).length,
    worstLeaveOneOutGain:
      dates.length > 1 ? Math.min(...dates.map((d) => (total - d.gain) / (rows.length - d.count))) : null,
  };
}

/** Report observed rates, forecast means and errors on the same set of watches. */
function breakdown(rows: readonly Row[]) {
  const endpoint = (key: Endpoint) => {
    const events = rows.filter((r) => r[key]).length;
    return {
      events,
      rate: events / rows.length,
      model: summary(rows, key, 'model'),
      pooled: summary(rows, key, 'pooled'),
    };
  };
  return {
    watches: rows.length,
    starts: new Set(rows.map((r) => r.startMs)).size,
    signed: endpoint('signed'),
    filled: endpoint('filled'),
    positive: endpoint('positive'),
  };
}

/** Score signing, filling and closing profitably as nested events. The
 * zero forecast's mean squared error equals the observed event rate. */
export function regimeScores(rows: readonly Row[]) {
  assert(rows.length > 0);
  for (const r of rows) {
    assert(Number.isSafeInteger(r.startMs) && r.startMs > 0 && typeof r.regime === 'string' && r.regime.trim());
    assert([r.signed, r.filled, r.positive].every((v) => typeof v === 'boolean'));
    assert((!r.positive || r.filled) && (!r.filled || r.signed));
    for (const { signed, filled, positive } of [r.model, r.pooled, r.history, r.admission]) {
      assert([signed, filled, positive].every(Number.isFinite));
      assert(positive >= 0 && positive <= filled && filled <= signed && signed <= 1);
    }
  }
  const all = breakdown(rows);
  const score = (key: Endpoint) => ({
    ...all[key],
    history: summary(rows, key, 'history'),
    admission: summary(rows, key, 'admission'),
    none: { mean: 0, brier: all[key].rate },
    vsPooled: paired(rows, key, 'pooled'),
    vsHistory: paired(rows, key, 'history'),
  });
  const regimes = Map.groupBy(rows, (r) => r.regime);
  return {
    watches: all.watches,
    starts: all.starts,
    signed: score('signed'),
    filled: score('filled'),
    positive: score('positive'),
    byRegime: [...regimes.keys()].sort().map((regime) => ({ regime, ...breakdown(regimes.get(regime)!) })),
  };
}
