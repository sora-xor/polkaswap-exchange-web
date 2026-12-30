/** Exploratory check on unchanged shadow paths only. Keep every wallet,
 * scenario and panel separate. Nothing in this module enters the replay. */
import assert from 'node:assert/strict';
import { afterWait } from './smart-requote-outcomes';
import type { requoteStudy } from './smart-requote-study';
import { HOUR, HOURS, xor } from './smart-validation-replay';

const scale = 10n ** 18n;
type Trial = ReturnType<typeof requoteStudy>;
type Prediction = { probability: number; cash: bigint; input: bigint | null; ms: number | null };

/** Evaluate the expanding mean from earlier, fully observed grants on the
 * same windows as the two forecasts. Reserve conditional errors for orders
 * where all three methods have an estimate and the wallet actually signs. */
export function earlierSessions(trials: Trial[]) {
  const rows: {
    actual: ReturnType<typeof afterWait>;
    history: Prediction;
    fixed: Prediction;
    variable: Prediction;
  }[] = [];
  let skipped = 0;
  for (const t of trials) {
    assert(t.mode === 'shadow' && t.policy === 'guard' && t.replay.schedule.primary);
    const grants = new Map(t.replay.outcomes.map((g) => [g.startMs, g]));
    const history = new Map<
      string,
      { end: number; total: number; signed: number; cash: bigint; ratios: bigint; ms: number }
    >();
    const depth = t.replay.schedule.depth === 100 ? 'full' : 'half';
    for (const c of t.checks) {
      assert(!c.advanced);
      const g = grants.get(c.startMs)!;
      const key = g.rows[c.wallet].panel + '/' + c.wallet;
      const prior = history.get(key) ?? { end: 0, total: 0, signed: 0, cash: 0n, ratios: 0n, ms: 0 };
      assert(prior.end <= c.startMs, 'Unfinished prior grant');
      const net = (BigInt(c.input) * 994n) / 1000n;
      const prediction = prior.total
        ? {
            probability: prior.signed / prior.total,
            cash: prior.cash / BigInt(prior.total),
            input: prior.signed ? (net * prior.ratios) / (scale * BigInt(prior.signed)) : null,
            ms: prior.signed ? Math.floor(prior.ms / prior.signed) : null,
          }
        : null;
      const projected = (key: 'fixed' | 'variable') => {
        const forecast = c.forecast[key];
        return {
          probability: 1 - forecast.sizes.unsigned / c.forecast.paths,
          cash: BigInt(forecast[depth].later.cash),
          input: forecast.sizes.meanInput === null ? null : (BigInt(forecast.sizes.meanInput) * 994n) / 1000n,
          ms: forecast.sizes.meanSignMs,
        };
      };
      const actual = afterWait(g, { ...c, net });
      assert(actual.clean && actual.outcome !== 'pending');
      if (prediction)
        rows.push({ actual, history: prediction, fixed: projected('fixed'), variable: projected('variable') });
      else skipped++;
      prior.end = c.startMs + HOURS * HOUR;
      prior.total++;
      prior.cash += actual.cash;
      if (actual.input !== null) {
        prior.signed++;
        prior.ratios += (actual.input * scale) / net;
        prior.ms += actual.signMs!;
      }
      history.set(key, prior);
    }
  }
  const signed = rows.filter((r) => r.actual.input !== null);
  const common = signed.filter((r) => r.history.input !== null && r.fixed.input !== null && r.variable.input !== null);
  const abs = (n: bigint) => (n < 0n ? -n : n);
  const score = (key: 'fixed' | 'variable' | 'history') => ({
    meanSignProbability: rows.length ? rows.reduce((s, r) => s + r[key].probability, 0) / rows.length : null,
    signBrier: rows.length
      ? rows.reduce((s, r) => s + (r[key].probability - Number(r.actual.input !== null)) ** 2, 0) / rows.length
      : null,
    meanAbsoluteCashErrorXor: rows.length
      ? xor(rows.reduce((s, r) => s + abs(r[key].cash - r.actual.cash), 0n) / BigInt(rows.length))
      : null,
    meanAbsoluteInputErrorXor: common.length
      ? xor(common.reduce((s, r) => s + abs(r[key].input! - r.actual.input!), 0n) / BigInt(common.length))
      : null,
    meanAbsoluteSignHoursError: common.length
      ? common.reduce((s, r) => s + Math.abs(r[key].ms! - r.actual.signMs!), 0) / common.length / HOUR
      : null,
  });
  return {
    skipped,
    scored: rows.length,
    starts: new Set(rows.map((r) => r.actual.startMs)).size,
    signed: signed.length,
    comparable: common.length,
    comparableStarts: new Set(common.map((r) => r.actual.startMs)).size,
    history: score('history'),
    fixed: score('fixed'),
    variable: score('variable'),
  };
}
