/** Offline probability checks on the first replacement after an unsigned watch. */
import assert from 'node:assert/strict';

const GRANT = 336 * 3600000;
type Row = {
  startMs: number;
  schedule?: string;
  panel?: string;
  paths: number;
  signed: number;
  filled: number;
  oldPaths: number;
  oldSigned: number;
  oldFillBps: number;
  signMs: number | null;
  fillMs: number | null;
};

/** Both forecasts describe unconditional events. Unsigned waits count as
 * negatives for both, whereas a failed purchase is positive only for signing. */
export function admissionScores(rows: readonly Row[]) {
  assert(rows.length > 0);
  for (const r of rows) {
    assert([r.startMs, r.paths, r.signed, r.filled, r.oldPaths, r.oldSigned, r.oldFillBps].every(Number.isSafeInteger));
    assert(r.startMs > 0 && Number.isSafeInteger(r.startMs + GRANT));
    assert(r.paths > 0 && r.paths >= r.signed && r.signed >= r.filled && r.filled >= 0);
    assert(r.oldPaths > 0 && r.oldPaths >= r.oldSigned && r.oldFillBps >= 0);
    assert(r.oldFillBps * r.oldPaths <= 10000 * r.oldSigned);
    assert(r.signMs === null || (Number.isSafeInteger(r.signMs) && r.signMs > 0 && r.signMs < GRANT));
    assert(
      r.fillMs === null ||
        (Number.isSafeInteger(r.fillMs) && r.signMs !== null && r.fillMs >= r.signMs && r.fillMs < GRANT)
    );
  }
  const starts = new Set(rows.map((r) => r.startMs)).size;

  /** Keep the history benchmark inside one schedule and panel. Each fully
   * elapsed start contributes one rate, with one prior success and one miss. */
  const score = (key: 'signed' | 'filled') => {
    const actual = (r: Row) => Number((key === 'signed' ? r.signMs : r.fillMs) !== null);
    const history = new Map<string, Map<number, { events: number; count: number }>>();
    const group = (r: Row) => JSON.stringify([r.schedule, r.panel]);
    for (const r of rows) {
      const id = group(r);
      const past = history.get(id) ?? new Map<number, { events: number; count: number }>();
      const window = past.get(r.startMs) ?? { events: 0, count: 0 };
      window.events += actual(r);
      window.count++;
      past.set(r.startMs, window);
      history.set(id, past);
    }
    const prior = (r: Row) => {
      let sum = 1,
        count = 2;
      for (const [start, w] of history.get(group(r))!) {
        if (start + GRANT > r.startMs) continue;
        sum += w.events / w.count;
        count++;
      }
      return sum / count;
    };
    const admission = (r: Row) => r[key] / r.paths;
    const requote = (r: Row) => (key === 'signed' ? r.oldSigned / r.oldPaths : r.oldFillBps / 10000);
    const loss = (r: Row, p: number) => (p - actual(r)) ** 2;
    const summary = (forecast: (r: Row) => number) => ({
      mean: rows.reduce((s, r) => s + forecast(r), 0) / rows.length,
      brier: rows.reduce((s, r) => s + loss(r, forecast(r)), 0) / rows.length,
    });
    // Remove the entire date across all clocks and wallets, keeping predictions fixed.
    const paired = new Map<number, { gain: number; count: number }>();
    let total = 0;
    for (const r of rows) {
      const date = paired.get(r.startMs) ?? { gain: 0, count: 0 };
      const gain = loss(r, requote(r)) - loss(r, admission(r));
      date.gain += gain;
      total += gain;
      date.count++;
      paired.set(r.startMs, date);
    }
    const dates = [...paired.values()];
    const events = rows.reduce((s, r) => s + actual(r), 0);
    return {
      events,
      rate: events / rows.length,
      admission: summary(admission),
      requote: summary(requote),
      none: { mean: 0, brier: events / rows.length },
      history: summary(prior),
      byStart: {
        improved: dates.filter((d) => d.gain / d.count > 1e-12).length,
        tied: dates.filter((d) => Math.abs(d.gain / d.count) <= 1e-12).length,
        worse: dates.filter((d) => d.gain / d.count < -1e-12).length,
        worstLeaveOneOutGain:
          starts > 1 ? Math.min(...dates.map((d) => (total - d.gain) / (rows.length - d.count))) : null,
      },
    };
  };
  return { checks: rows.length, starts, signed: score('signed'), filled: score('filled') };
}
