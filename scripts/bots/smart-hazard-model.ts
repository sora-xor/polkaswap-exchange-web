/** What may happen to a proposed Smart purchase, estimated before signing.
 *
 * Usage from an offline policy:
 *
 *   const f = hazardForecast([books], { at, pool, gross, timeLeftMs, available });
 *   if (f.ready && f.pessimistic > 0n) …
 *
 * `books` holds hourly reserves that end before the quote hour. Keep one HazardModel
 * to forecast many bids on the same history.
 *
 * Each training lot spends the same XOR at a past hour, at that hour's own price,
 * and follows the engine's sale rule with the assumed delay to the end of an equal
 * session. It counts only after its whole session ended before the decision.
 * Balances are integers in base units. Probabilities are floating point. */
import assert from 'node:assert/strict';
import { NETWORK } from './smart-dual-margin-model';
import {
  cumulativeIncidence,
  fitMissLaw,
  missChance,
  weightedMean,
  type MissLaw,
  type MissRun,
  type Spell,
} from './smart-hazard-estimators';
import {
  buyPrice,
  CLASSES,
  GRID,
  lotLives,
  netInput,
  outcomeOf,
  Tape,
  type Books,
  type Delay,
  type Execution,
  type Life,
  type Outcome,
  type Pool,
  type Rule,
} from './smart-hazard-paths';
import { HOUR, HOURS } from './smart-validation-replay';

const WEEK = 168;
const DAY = 24;
/** Prior weight of the pooled frequencies inside a state cell, in training lots. */
const SHRINK = 48;
const UNIT = 1_000_000_000;

export type Form = 'state' | 'markov' | 'frailty' | 'independent' | 'pooled';
export type HazardBid = {
  /** Quote time and the reserves it saw. The history must end strictly earlier. */
  at: number;
  pool: Pool;
  gross: bigint;
  /** Time from the quote to the final observation of the session. */
  timeLeftMs: number;
  /** Network allowance left before the purchase. */
  available: bigint;
  /** Approved sale impact in basis points. */
  ordinaryBps?: bigint;
};
export type Assumptions = { delay: Delay; rule: Rule; execution: Execution };
/** One hour for every order, half of the pool's depth for sales, and the full signed haircut. */
export const STRESS: Assumptions = {
  delay: GRID.hour,
  rule: 'policy',
  execution: { depth: 50, haircut: 50, persistent: false },
};

type Branch = Pick<Life, 'p' | 'net' | 'charges' | 'proceeds' | 'failures' | 'state' | 'opened'> & {
  outcome: Outcome;
  hours: number[];
};
export type TrainingLot = {
  /** Purchase hour in its panel, and the length of its session in hours. */
  at: number;
  last: number;
  gross: bigint;
  /** Recorded reserves at the purchase hour and at the end of the session. */
  begin: Pool;
  end: Pool;
  branches: Branch[];
  /** Billionths of the spendable change after one more charge on a filled lot. */
  stressed: bigint;
  low?: boolean;
  range?: number;
};

/** Round the remaining session down, so training sessions never get more time than the bid. */
export function trainingHorizon(hours: number) {
  assert(Number.isInteger(hours) && hours >= 5 && hours < HOURS);
  return hours >= DAY ? hours - (hours % DAY) : hours >= 12 ? 12 : 5;
}

/** Two causal features of a purchase within its last 168 hourly quotes, itself included:
 * does it buy less DAI than the median, and how wide was the range? */
export function purchaseState(quotes: readonly bigint[]) {
  assert(quotes.length === WEEK && quotes.every((q) => q > 0n));
  const sorted = quotes.slice().sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const median2 = sorted[WEEK / 2 - 1] + sorted[WEEK / 2];
  return { low: 2n * quotes[WEEK - 1] < median2, range: Number((sorted[WEEK - 1] * 10n ** 9n) / sorted[0]) / 1e9 };
}

const middle = (values: number[]) => {
  const sorted = values.sort((a, b) => a - b);
  const n = sorted.length;
  return (sorted[Math.floor(n / 2)] + sorted[Math.ceil(n / 2) - 1]) / 2;
};

/** Class frequencies with a Jeffreys count of one half. */
export function classRates(weights: readonly number[], prior: readonly number[] = CLASSES.map(() => 0.5)) {
  assert(weights.length === CLASSES.length && prior.length === CLASSES.length);
  const total = [...weights, ...prior].reduce((a, b) => a + b, 0);
  return weights.map((w, i) => (w + prior[i]) / total);
}

/** Combine hourly offer hazards and a miss law over one session.
 * Failed sales restart the search for an offer with less time left. */
export function chainRates(missed: number, first: readonly number[], later: readonly number[], law: MissLaw) {
  const hours = first.length;
  const closed: number[] = [];
  let arrivals = first.map((p) => p * (1 - missed));
  for (let k = 0; k < 24; k++) {
    const mass = arrivals.reduce((a, b) => a + b, 0);
    if (mass < 1e-12) break;
    const miss = missChance(law, k);
    closed.push(mass * (1 - miss));
    const next: number[] = Array(hours).fill(0);
    for (const [t, p] of arrivals.entries()) {
      if (!p) continue;
      for (let gap = 1; t + gap < hours && gap < later.length; gap++) next[t + gap] += p * miss * later[gap];
    }
    arrivals = next;
  }
  const [zero = 0, one = 0, ...rest] = closed;
  const two = rest.reduce((a, b) => a + b, 0);
  return [missed, zero, one, two, Math.max(0, 1 - missed - zero - one - two)];
}

/** Event probabilities per hour from a cumulative incidence curve. */
function increments(spells: readonly Spell[], length: number) {
  const mass: number[] = Array(length).fill(0);
  if (!spells.length) return mass;
  let before = 0;
  for (const { time, reached } of cumulativeIncidence(spells, 1)) {
    if (time < length) mass[time] = reached[0] - before;
    before = reached[0];
  }
  return mass;
}

/** Split one billion parts by the largest remainder, so integer averages use every part once. */
export function wholeParts(rates: readonly number[]) {
  const raw = rates.map((p) => p * UNIT);
  const parts = raw.map(Math.floor);
  const order = raw.map((v, i) => ({ i, rest: v - parts[i] })).sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (let left = UNIT - parts.reduce((a, b) => a + b, 0), n = 0; left > 0; left--, n++)
    parts[order[n % order.length].i]++;
  assert.equal(
    parts.reduce((a, b) => a + b, 0),
    UNIT
  );
  return parts.map(BigInt);
}

const floorDiv = (a: bigint, b: bigint) => (a >= 0n ? a / b : -((-a + b - 1n) / b));

/** Charge one more network fee to every filled branch, in billionths of a base unit. */
export function stressedChange(branches: readonly Pick<Branch, 'p' | 'net' | 'state'>[]) {
  const parts = wholeParts(branches.map((b) => b.p));
  return branches.reduce((s, b, i) => s + parts[i] * (b.net - (b.state === 'missed' ? 0n : NETWORK)), 0n);
}

/** Mean stressed change per purchase without the best 24 consecutive training hours. */
export function cautiousMean(lots: readonly Pick<TrainingLot, 'stressed'>[]) {
  assert(lots.length > DAY);
  let total = 0n,
    day = 0n,
    best: bigint | undefined;
  for (const [i, { stressed }] of lots.entries()) {
    total += stressed;
    day += stressed;
    if (i >= DAY) day -= lots[i - DAY].stressed;
    if (i >= DAY - 1 && (best === undefined || day > best)) best = day;
  }
  return floorDiv(total - best!, BigInt(UNIT) * BigInt(lots.length - DAY));
}

/** Reserves, quotes and matured lots of one or more panels. Reuse one instance for many bids. */
export class HazardModel {
  readonly tapes: readonly Tape[];
  private readonly labels = new Map<string, TrainingLot[]>();
  private readonly quotes = new Map<string, bigint[]>();

  /** Panels are contiguous hourly books in time order, without overlap. */
  constructor(panels: readonly Books[]) {
    assert(panels.length > 0);
    this.tapes = panels.map((b) => new Tape(b));
    for (const [i, t] of this.tapes.entries())
      assert(!i || t.time(0) > this.tapes[i - 1].time(this.tapes[i - 1].length - 1), 'Overlapping panels');
  }

  /** Every past purchase of this size on one panel, whether matured or not. */
  private lots(panel: number, bid: HazardBid, horizon: number, assume: Assumptions): TrainingLot[] {
    const { gross, available, ordinaryBps = 500n } = bid;
    const { delay, rule, execution } = assume;
    const terms = [
      gross,
      available,
      ordinaryBps,
      rule,
      delay.next,
      delay.late,
      delay.delayMs,
      delay.expires ?? 0,
      ...Object.values(execution),
    ];
    const key = [panel, horizon, ...terms].join('/');
    const saved = this.labels.get(key);
    if (saved) return saved;
    const tape = this.tapes[panel];
    const quotes = this.quoted(panel, gross);
    const rows = Array.from({ length: Math.max(0, tape.length - horizon) }, (_, at): TrainingLot => {
      const lot = { at, last: at + horizon, gross, available, ordinaryBps, launch: tape.pool(at) };
      const branches = lotLives(tape, lot, rule, delay, execution).map((l) => ({
        p: l.p,
        net: l.net,
        charges: l.charges,
        proceeds: l.proceeds,
        failures: l.failures,
        state: l.state,
        opened: l.opened - at,
        outcome: outcomeOf(l),
        hours: l.attempts.map((a) => a.hour - at),
      }));
      const state = at >= WEEK - 1 ? purchaseState(quotes.slice(at + 1 - WEEK, at + 1)) : {};
      const [begin, end] = [tape.pool(at), tape.pool(at + horizon)];
      return { at, last: horizon, gross, begin, end, branches, stressed: stressedChange(branches), ...state };
    });
    this.labels.set(key, rows);
    return rows;
  }

  private quoted(panel: number, gross: bigint) {
    const key = panel + '/' + gross;
    let row = this.quotes.get(key);
    if (!row) {
      const { xs, ts } = this.tapes[panel].books;
      this.quotes.set(key, (row = xs.map((x, i) => buyPrice({ x, t: ts[i] }, netInput(gross), 50))));
    }
    return row;
  }

  /** Lots whose complete session was observed strictly before the decision hour. */
  matured(bid: HazardBid, assume: Assumptions = STRESS) {
    const horizon = trainingHorizon(Math.ceil(bid.timeLeftMs / HOUR));
    const hour = Math.floor(bid.at / HOUR) * HOUR;
    return this.tapes.flatMap((tape, i) => {
      const known = Math.min(tape.length, Math.floor((hour - tape.time(0)) / HOUR));
      return known > horizon ? this.lots(i, bid, horizon, assume).slice(0, known - horizon) : [];
    });
  }

  /** The bid's own state, from the 167 completed quotes before it and its current quote. */
  private state(bid: HazardBid) {
    const hour = Math.floor(bid.at / HOUR) * HOUR;
    const i = this.tapes.findLastIndex((t) => t.time(0) < hour);
    assert(i >= 0, 'No history');
    const end = Math.round((hour - this.tapes[i].time(0)) / HOUR);
    assert(end <= this.tapes[i].length && end >= WEEK - 1, 'The history must reach the hour before the quote');
    const past = this.quoted(i, bid.gross).slice(end + 1 - WEEK, end);
    return purchaseState([...past, buyPrice(bid.pool, netInput(bid.gross), 50)]);
  }

  /** Probabilities, expected spendable change and a pessimistic bound for one bid. */
  forecast(bid: HazardBid, form: Form = 'state', assume: Assumptions = STRESS) {
    const result = this.forecasts(bid, [form], assume);
    return result.ready ? ({ ready: true, reason: 'forecast', ...result.forms[0] } as const) : result;
  }

  /** The same bid under several forms, sharing one pass over the matured lots. */
  forecasts(bid: HazardBid, forms: readonly Form[], assume: Assumptions = STRESS) {
    const hours = Math.ceil(bid.timeLeftMs / HOUR);
    assert(Number.isSafeInteger(bid.at) && bid.at > 0 && Number.isSafeInteger(bid.timeLeftMs) && hours < HOURS);
    assert(bid.gross > 0n && bid.available >= 0n && bid.pool.x > 0n && bid.pool.t > 0n);
    if (hours < 5) return { ready: false, reason: 'expiry' } as const;
    if (bid.available < 2n * NETWORK) return { ready: false, reason: 'budget' } as const;
    const lots = this.matured(bid, assume);
    if (lots.length <= 2 * DAY) return { ready: false, reason: 'history' } as const;
    const totals = pooledLots(lots);
    const state = this.state(bid);
    return { ready: true, reason: 'forecast', forms: forms.map((f) => formForecast(totals, state, f)) } as const;
  }
}

/** One forecast from reserves observed strictly before the quote hour. Later books are refused. */
export function hazardForecast(
  history: readonly Books[],
  bid: HazardBid,
  form: Form = 'state',
  assume: Assumptions = STRESS
) {
  const last = history.at(-1);
  assert(last && last.start + (last.xs.length - 1) * HOUR < Math.floor(bid.at / HOUR) * HOUR, 'Unmatured reserves');
  return new HazardModel(history).forecast(bid, form, assume);
}

const INDEX = new Map(CLASSES.map((c, i) => [c, i]));

/** Counts, results, waiting times and miss histories of matured lots. */
export function pooledLots(lots: readonly TrainingLot[]) {
  assert(lots.length > DAY);
  const counts = CLASSES.map(() => 0);
  const values = CLASSES.map((): { value: bigint; weight: number }[] => []);
  const first: Spell[] = [],
    later: Spell[] = [],
    runs: MissRun[] = [];
  let length = 0;
  for (const { branches, last: end } of lots)
    for (const b of branches) {
      const { hours, failures, opened, p: weight } = b;
      const c = INDEX.get(b.outcome)!;
      counts[c] += weight;
      values[c].push({ value: b.net, weight });
      if (b.state === 'missed') continue;
      runs.push({ misses: failures, closed: b.state === 'closed', weight });
      length = Math.max(length, end - opened + 1);
      first.push(hours.length ? { time: hours[0] - opened, cause: 0, weight } : { time: end - opened, weight });
      for (let k = 1; k <= failures; k++) {
        const signed = hours[k];
        later.push(
          signed === undefined
            ? { time: end - hours[k - 1], weight }
            : { time: signed - hours[k - 1], cause: 0, weight }
        );
      }
    }
  // A sale outcome never seen earns nothing. An unsold lot loses its cost and at least one charge.
  const unseen = [-NETWORK, 0n, 0n, 0n, -lots[0].gross - NETWORK];
  const mean = (keep: (c: Outcome) => boolean) =>
    weightedMean(values.flatMap((rows, i) => (keep(CLASSES[i]) ? rows : [])));
  return {
    lots,
    counts,
    pooled: classRates(counts),
    means: values.map((rows, i) => weightedMean(rows) ?? unseen[i]),
    cautious: cautiousMean(lots),
    gain: mean((c) => c.startsWith('closed')),
    loss: mean((c) => c === 'open'),
    first,
    later,
    runs,
    length,
  };
}

/** Turn pooled lots and the bid's state into one forecast. */
export function formForecast(
  totals: ReturnType<typeof pooledLots>,
  state: { low: boolean; range: number },
  form: Form
) {
  const { lots, counts, pooled, means, cautious, gain, loss } = totals;
  let rates = pooled,
    cell = lots.length,
    law: MissLaw | undefined;
  if (form === 'state') {
    const known = lots.filter((l) => l.range !== undefined);
    const edge = known.length ? middle(known.map((l) => l.range!)) : Infinity;
    const same = known.filter((l) => l.low === state.low && l.range! > edge === state.range > edge);
    const local = CLASSES.map(() => 0);
    for (const l of same) for (const b of l.branches) local[INDEX.get(b.outcome)!] += b.p;
    cell = same.length;
    rates = classRates(
      local,
      pooled.map((p) => p * SHRINK)
    );
  } else if (form !== 'pooled') {
    const { first, later, length, runs } = totals;
    law = fitMissLaw(form === 'independent' ? 'common' : form, runs);
    const chain = chainRates(counts[0] / lots.length, increments(first, length), increments(later, length), law);
    rates = classRates(chain.map((p) => p * lots.length));
  }
  const parts = wholeParts(rates);
  const expected = floorDiv(
    parts.reduce((s, w, i) => s + w * means[i], 0n),
    BigInt(UNIT)
  );
  return {
    form,
    lots: lots.length,
    cell,
    rates: Object.fromEntries(CLASSES.map((c, i) => [c, rates[i]])) as Record<Outcome, number>,
    law,
    expected,
    pessimistic: cautious < expected ? cautious : expected,
    gain,
    loss,
  };
}
