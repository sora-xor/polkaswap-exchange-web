/** Walk-forward evaluation of the lot forecaster against its declared baselines.
 * A calendar start is the unit of evidence. Every score is averaged within a start first. */
import assert from 'node:assert/strict';
import { feeLimit, requiredGain } from './smart-affordable-model';
import { NETWORK } from './smart-dual-margin-model';
import { feeCeiling } from './smart-execution-research';
import { calibration, scoreForecast, weightedMean } from './smart-hazard-estimators';
import {
  HazardModel,
  STRESS,
  type Assumptions,
  type Form,
  type HazardBid,
  type TrainingLot,
} from './smart-hazard-model';
import type { Grant, Row, Session } from './smart-hazard-outcomes';
import { CLASSES, outcomeOf, QUOTE_OFFSET, type Books, type Life, type Pool } from './smart-hazard-paths';
import { HOUR, HOURS, PRIOR, xor } from './smart-validation-replay';

export const FORMS = ['state', 'markov', 'frailty'] as const satisfies readonly Form[];
export const BASELINES = ['pooled', 'independent', 'equal'] as const;
export type Source = Form | 'equal';
const BUDGET = 2n * 10n ** 18n;

/** Join overlapping grant windows into one contiguous hourly tape per panel. */
export function panelBooks(grants: readonly Pick<Grant, 'panel' | 'market'>[]): Books[] {
  const panels = [...Map.groupBy(grants, (g) => g.panel).values()].map((own): Books => {
    const book = new Map<number, Pool>();
    for (const { market: m } of own)
      for (const [i, at] of m.timestamps.entries()) {
        const seen = book.get(at);
        const pool = { x: m.xorReserves[i], t: m.tokenReserves[i] };
        assert(!seen || (seen.x === pool.x && seen.t === pool.t), 'Grants disagree on an hourly book');
        book.set(at, pool);
      }
    const times = [...book.keys()].sort((a, b) => a - b);
    assert(
      times.every((t, i) => !i || t - times[i - 1] === HOUR),
      'A panel has a gap'
    );
    const pools = times.map((t) => book.get(t)!);
    return { start: times[0], xs: pools.map((p) => p.x), ts: pools.map((p) => p.t) };
  });
  return panels.sort((a, b) => a.start - b.start);
}

/** The purchase proposed at one whole hour of a session. */
export function bidAt({ startMs, tape, ordinaryBps }: Session, hour: number, gross: bigint): HazardBid {
  const quoted = hour * HOUR + QUOTE_OFFSET;
  return {
    at: startMs + quoted,
    pool: tape.pool(PRIOR + hour),
    gross,
    timeLeftMs: (HOURS - 1) * HOUR - quoted,
    available: BUDGET,
    ordinaryBps,
  };
}

/** Probability of each protocol class over the branches of one lot. */
export function classMass(lives: readonly Pick<Life, 'p' | 'state' | 'failures'>[]) {
  const mass = CLASSES.map(() => 0);
  for (const l of lives) mass[CLASSES.indexOf(outcomeOf(l))] += l.p;
  return mass;
}

/** A lot with its known outcome, from the enumeration or from an archived ledger. */
export type EvaluatedLot = Pick<Row, 'startMs' | 'hour'> & {
  gross: bigint;
  lives: readonly Pick<Life, 'p' | 'state' | 'failures' | 'net'>[];
};
type Prediction = { rates: number[]; expected: bigint; pessimistic: bigint };
export type Scored = {
  startMs: number;
  hour: number;
  gross: bigint;
  outcome: number[];
  realized: bigint;
  forms: Partial<Record<Form, Prediction>>;
};

/** Forecast each lot from the history before it. The model discards labels that had not matured. */
export function walkForward(
  model: HazardModel,
  sessions: readonly Session[],
  rows: readonly EvaluatedLot[],
  assume: Assumptions = STRESS,
  forms: readonly Form[] = [...FORMS, 'pooled', 'independent']
): Scored[] {
  const byStart = new Map(sessions.map((s) => [s.startMs, s]));
  return rows.map(({ startMs, hour, gross, lives }) => {
    const result = model.forecasts(bidAt(byStart.get(startMs)!, hour, gross), forms, assume);
    assert(result.ready, 'Too little matured history');
    return {
      startMs,
      hour,
      gross,
      outcome: classMass(lives),
      realized: weightedMean(lives.map((l) => ({ value: l.net, weight: l.p })))!,
      forms: Object.fromEntries(
        result.forms.map((f) => [
          f.form,
          { rates: CLASSES.map((c) => f.rates[c]), expected: f.expected, pessimistic: f.pessimistic },
        ])
      ),
    };
  });
}

const EQUAL = CLASSES.map(() => 1 / CLASSES.length);
const ratesOf = (s: Scored, source: Source) => (source === 'equal' ? EQUAL : s.forms[source]!.rates);
const average = (values: readonly number[]) => values.reduce((a, b) => a + b, 0) / values.length;

/** Mean scores of each start, in date order. */
export function startScores(scored: readonly Scored[], source: Source) {
  return [...Map.groupBy(scored, (s) => s.startMs)]
    .sort(([a], [b]) => a - b)
    .map(([startMs, own]) => {
      const rows = own.map((s) => scoreForecast(ratesOf(s, source), s.outcome));
      return {
        startMs,
        rows: rows.length,
        brier: average(rows.map((r) => r.brier)),
        log: average(rows.map((r) => r.log)),
      };
    });
}

/** Mean difference from a baseline, and its worst value after deleting one start or two neighbours.
 * A negative difference is better. Beating the baseline needs both scores to be better every time. */
export function compareScores(form: ReturnType<typeof startScores>, baseline: ReturnType<typeof startScores>) {
  assert(form.length === baseline.length && form.length > 2);
  assert(form.every((f, i) => f.startMs === baseline[i].startMs && f.rows === baseline[i].rows));
  const measure = (key: 'brier' | 'log') => {
    const gaps = form.map((f, i) => f[key] - baseline[i][key]);
    const without = (skip: number[]) => average(gaps.filter((_, i) => !skip.includes(i)));
    return {
      mean: average(gaps),
      worstWithoutOne: Math.max(...gaps.map((_, i) => without([i]))),
      worstWithoutPair: Math.max(...gaps.slice(1).map((_, i) => without([i, i + 1]))),
      startsBetter: gaps.filter((g) => g < 0).length,
    };
  };
  const brier = measure('brier'),
    log = measure('log');
  const better = (m: typeof brier) => m.mean < 0 && m.worstWithoutOne < 0 && m.worstWithoutPair < 0;
  return { brier, log, beats: better(brier) && better(log) };
}

/** All forms against all baselines, with the per-start scores behind them. */
export function scoreReport(scored: readonly Scored[]) {
  const sources = [...FORMS, ...BASELINES];
  const starts = Object.fromEntries(sources.map((s) => [s, startScores(scored, s)]));
  return {
    lots: scored.length,
    starts: starts.equal.length,
    scores: Object.fromEntries(
      sources.map((s) => [
        s,
        { brier: average(starts[s].map((r) => r.brier)), log: average(starts[s].map((r) => r.log)) },
      ])
    ),
    versus: Object.fromEntries(
      FORMS.map((f) => [f, Object.fromEntries(BASELINES.map((b) => [b, compareScores(starts[f], starts[b])]))])
    ),
    byStart: starts.equal.map(({ startMs, rows }, i) => ({
      startMs,
      rows,
      brier: Object.fromEntries(sources.map((s) => [s, starts[s][i].brier])),
      log: Object.fromEntries(sources.map((s) => [s, starts[s][i].log])),
    })),
  };
}

/** Ten-bin calibration of every class for one source. */
export function calibrationTables(scored: readonly Scored[], source: Source) {
  return Object.fromEntries(
    CLASSES.map((c, i) => [
      c,
      calibration(scored.map((s) => ({ cluster: s.startMs, forecast: ratesOf(s, source)[i], outcome: s.outcome[i] }))),
    ])
  );
}

/** What happened when the forecast change, or its pessimistic bound, was positive. Descriptive only. */
export function decisionTable(scored: readonly Scored[], form: Form) {
  const groups = {
    all: scored,
    expected: scored.filter((s) => s.forms[form]!.expected > 0n),
    pessimistic: scored.filter((s) => s.forms[form]!.pessimistic > 0n),
  };
  const mean = (own: readonly Scored[], value: (s: Scored) => bigint) => {
    const m = weightedMean(own.map((s) => ({ value: value(s), weight: 1 })));
    return m === null ? null : xor(m);
  };
  return Object.fromEntries(
    Object.entries(groups).map(([name, own]) => [
      name,
      {
        lots: own.length,
        starts: new Set(own.map((s) => s.startMs)).size,
        forecastXor: mean(own, (s) => s.forms[form]!.expected),
        realizedXor: mean(own, (s) => s.realized),
        realizedPositive: own.filter((s) => s.realized > 0n).length,
        startsPositive: [...Map.groupBy(own, (s) => s.startMs).values()].filter(
          (rows) => rows.reduce((n, s) => n + s.realized, 0n) > 0n
        ).length,
      },
    ])
  );
}

export type CeilingBid = { cash: bigint; capital: Pool; pool: Pool; available: bigint };

/** The largest uniform fee supported by matured lots bought at their own prices. The archived rule
 * applies unchanged: a strict majority and a positive pooled gain, each without its best day.
 * Null means that even a free network is not enough. */
export function ownPriceCeiling(lots: readonly TrainingLot[], bid: CeilingBid, reserve: boolean): bigint | null {
  const { cash, capital, pool, available } = bid;
  const paths = lots.map(({ branches, gross, begin, end }) => {
    assert(branches.length === 1, 'A ceiling needs one certain path per lot');
    const [b] = branches;
    if (b.state === 'missed') return { filled: false, proceeds: 0n, paid: 1, minimum: null };
    if (b.state === 'open') return { filled: true, proceeds: -gross, paid: b.charges, minimum: null };
    // Apply the lot's relative change in reserves to the current price.
    const u = (pool.x * end.x) / begin.x,
      v = (pool.t * end.t) / begin.t;
    const minimum = requiredGain({ cash, capitalX: capital.x, capitalT: capital.t }, u, v);
    return { filled: true, proceeds: b.proceeds - gross, paid: b.charges, minimum };
  });
  const { cap } = feeLimit(paths, available, reserve);
  return cap === null ? null : BigInt(cap);
}

/** The highest fee at which one finished lot still beat both starting amounts. */
export function lifeCeiling(
  life: Pick<Life, 'state' | 'net' | 'charges'>,
  { cash, capital, available }: Omit<CeilingBid, 'pool'>,
  terminal: Pool,
  extra: 0 | 1
): bigint | null {
  if (life.state !== 'closed') return null;
  const minimum = requiredGain({ cash, capitalX: capital.x, capitalT: capital.t }, terminal.x, terminal.t);
  const cap = feeCeiling(life.net, minimum, life.charges, extra);
  if (cap === null) return null;
  const budget = available / BigInt(life.charges + extra);
  return cap < budget ? cap : budget;
}

export type CeilingRow = { startMs: number; hour: number; predicted: bigint | null; realized: bigint | null };

/** Did a predicted ceiling above the network charge lead to a realized one? */
export function ceilingTable(rows: readonly CeilingRow[]) {
  const covers = (v: bigint | null) => v !== null && v >= NETWORK;
  const count = (test: (r: CeilingRow) => boolean) => rows.filter(test).length;
  return {
    offers: rows.length,
    starts: new Set(rows.map((r) => r.startMs)).size,
    hours: new Set(rows.map((r) => r.startMs + '/' + r.hour)).size,
    predictedPass: count((r) => covers(r.predicted)),
    realizedPass: count((r) => covers(r.realized)),
    bothPass: count((r) => covers(r.predicted) && covers(r.realized)),
    missedWinners: count((r) => !covers(r.predicted) && covers(r.realized)),
    predictedImpossible: count((r) => r.predicted === null),
    realizedImpossible: count((r) => r.realized === null),
    reachedPrediction: count((r) => r.predicted !== null && r.realized !== null && r.realized >= r.predicted),
  };
}
