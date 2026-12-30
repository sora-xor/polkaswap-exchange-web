/** Statistics for lot histories with competing outcomes. Pure functions on counts,
 * times and probabilities. No token balance is computed here.
 * Weights allow one lot to carry several probability-weighted branches. */
import assert from 'node:assert/strict';

export type Spell = {
  /** Hours from the origin to the event, or to the end of observation. */
  time: number;
  /** Zero or higher names the event. Undefined marks a censored spell. */
  cause?: number;
  weight?: number;
};

/** Aalen–Johansen cumulative incidence for competing events after a common origin.
 * With a single cause, `free` is the Kaplan–Meier curve. A spell censored at the
 * same hour as an event is still at risk for that event. */
export function cumulativeIncidence(spells: readonly Spell[], causes: number) {
  assert(spells.length > 0 && Number.isInteger(causes) && causes > 0);
  const byTime = new Map<number, { events: number[]; leaving: number }>();
  let atRisk = 0;
  for (const { time, cause, weight = 1 } of spells) {
    assert(Number.isFinite(time) && time >= 0 && weight >= 0);
    assert(cause === undefined || (Number.isInteger(cause) && cause >= 0 && cause < causes));
    let row = byTime.get(time);
    if (!row) byTime.set(time, (row = { events: Array(causes).fill(0), leaving: 0 }));
    if (cause !== undefined) row.events[cause] += weight;
    row.leaving += weight;
    atRisk += weight;
  }
  let free = 1;
  const reached: number[] = Array(causes).fill(0);
  const steps: { time: number; atRisk: number; free: number; reached: number[] }[] = [];
  for (const [time, { events, leaving }] of [...byTime].sort(([a], [b]) => a - b)) {
    const total = events.reduce((a, b) => a + b, 0);
    if (total > 0) {
      for (let c = 0; c < causes; c++) reached[c] += (free * events[c]) / atRisk;
      free *= 1 - total / atRisk;
      steps.push({ time, atRisk, free: Math.max(0, free), reached: [...reached] });
    }
    atRisk -= leaving;
  }
  return steps;
}

/** Read a step function at an hour. */
export function incidenceAt(steps: ReturnType<typeof cumulativeIncidence>, time: number, causes: number) {
  const last = steps.findLast((s) => s.time <= time);
  return last ? { free: last.free, reached: last.reached } : { free: 1, reached: Array<number>(causes).fill(0) };
}

/** Pooled ratio with a delete-one-cluster jackknife error, and its range after
 * deleting one cluster or two neighbours. Clusters are calendar starts in date order. */
export function clusterRatio(clusters: readonly { count: number; total: number }[]) {
  const used = clusters.filter((c) => c.total > 0);
  const ratio = (rows: readonly { count: number; total: number }[]) => {
    const total = rows.reduce((s, r) => s + r.total, 0);
    return total > 0 ? rows.reduce((s, r) => s + r.count, 0) / total : NaN;
  };
  const value = ratio(used);
  const without = (skip: number[]) => ratio(used.filter((_, i) => !skip.includes(i)));
  const single = used.map((_, i) => without([i])).filter(Number.isFinite);
  const pairs = used
    .slice(1)
    .map((_, i) => without([i, i + 1]))
    .filter(Number.isFinite);
  const n = single.length;
  const mean = single.reduce((a, b) => a + b, 0) / n;
  const variance = n > 1 ? ((n - 1) / n) * single.reduce((s, v) => s + (v - mean) ** 2, 0) : NaN;
  const span = (rows: number[]) => (rows.length ? ([Math.min(...rows), Math.max(...rows)] as const) : null);
  return {
    value,
    clusters: used.length,
    total: used.reduce((s, r) => s + r.total, 0),
    error: Math.sqrt(variance),
    withoutOne: span(single),
    withoutPair: span(pairs),
  };
}

/** Signed misses of one lot. It ended by closing, or stopped while still unsold. */
export type MissRun = { misses: number; closed: boolean; weight?: number };
export type MissLaw =
  | { kind: 'common'; first: number; later: number }
  | { kind: 'markov'; first: number; later: number }
  | { kind: 'frailty'; a: number; b: number };

/** Chance that attempt k + 1 misses when the first k attempts of this lot missed. */
export function missChance(law: MissLaw, k: number) {
  assert(Number.isInteger(k) && k >= 0);
  if (law.kind === 'frailty') return (law.a + k) / (law.a + law.b + k);
  return k ? law.later : law.first;
}

/** Log likelihood of the recorded attempts. Offers that never came say nothing about misses. */
export function missLikelihood(law: MissLaw, runs: readonly MissRun[]) {
  let sum = 0;
  for (const { misses, closed, weight = 1 } of runs) {
    if (!weight) continue;
    for (let k = 0; k < misses; k++) sum += weight * Math.log(missChance(law, k));
    if (closed) sum += weight * Math.log(1 - missChance(law, misses));
  }
  return sum;
}

/** Maximize a unimodal function of one variable on an interval. Deterministic. */
export function goldenMax(f: (x: number) => number, lo: number, hi: number, steps = 48) {
  assert(hi > lo && steps > 0);
  const ratio = (Math.sqrt(5) - 1) / 2;
  let a = lo,
    b = hi,
    c = b - ratio * (b - a),
    d = a + ratio * (b - a),
    fc = f(c),
    fd = f(d);
  for (let i = 0; i < steps; i++) {
    if (fc >= fd) {
      b = d;
      d = c;
      fd = fc;
      c = b - ratio * (b - a);
      fc = f(c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + ratio * (b - a);
      fd = f(d);
    }
  }
  return (a + b) / 2;
}

/** Group equal histories. The likelihood needs only their total weights. */
export function compactRuns(runs: readonly MissRun[]): MissRun[] {
  const groups = new Map<string, Required<MissRun>>();
  for (const { misses, closed, weight = 1 } of runs) {
    assert(Number.isInteger(misses) && misses >= 0 && weight >= 0);
    const key = misses + '/' + closed;
    const row = groups.get(key);
    if (row) row.weight += weight;
    else groups.set(key, { misses, closed, weight });
  }
  return [...groups.values()];
}

/** Fit one structure. Rates carry a Jeffreys count of one half on each side.
 * The frailty law is a beta mixture, with its mean and concentration searched in turn
 * under the same half counts. Its concentration is capped, which contains the common law. */
export function fitMissLaw(kind: MissLaw['kind'], runs: readonly MissRun[]): MissLaw {
  const rows = compactRuns(runs);
  const tally = (from: number, to: number) => {
    let missed = 0,
      made = 0;
    for (const { misses, closed, weight = 1 } of rows) {
      const attempts = misses + Number(closed);
      missed += weight * Math.max(0, Math.min(misses, to) - from);
      made += weight * Math.max(0, Math.min(attempts, to) - from);
    }
    return (missed + 0.5) / (made + 1);
  };
  if (kind === 'common') {
    const rate = tally(0, Infinity);
    return { kind, first: rate, later: rate };
  }
  if (kind === 'markov') return { kind, first: tally(0, 1), later: tally(1, Infinity) };
  const at = (mean: number, size: number): MissLaw => ({ kind, a: mean * size, b: (1 - mean) * size });
  const value = (mean: number, size: number) =>
    missLikelihood(at(mean, size), rows) + 0.5 * Math.log(mean) + 0.5 * Math.log(1 - mean);
  const bestMean = (size: number) => goldenMax((m) => value(m, size), 1e-4, 1 - 1e-4, 40);
  const size = Math.exp(
    goldenMax(
      (s) => {
        const n = Math.exp(s);
        return value(bestMean(n), n);
      },
      Math.log(0.05),
      Math.log(1e4),
      40
    )
  );
  return at(bestMean(size), size);
}

/** Multiclass Brier and logarithmic scores of a forecast against outcome probabilities.
 * A certain outcome is a one. Delay mixtures are scored by their expectation. */
export function scoreForecast(forecast: readonly number[], outcome: readonly number[]) {
  assert(forecast.length === outcome.length && forecast.length > 1);
  assert(forecast.every((p) => p > 0 && p < 1) && outcome.every((p) => p >= 0));
  assert(Math.abs(forecast.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert(Math.abs(outcome.reduce((a, b) => a + b, 0) - 1) < 1e-6);
  const square = forecast.reduce((s, p) => s + p * p, 0);
  let brier = 0,
    log = 0;
  for (const [i, y] of outcome.entries()) {
    if (!y) continue;
    brier += y * (square - 2 * forecast[i] + 1);
    log -= y * Math.log(forecast[i]);
  }
  return { brier, log };
}

/** Compare forecast and observed frequency in fixed bins. Starts have equal weight. */
export function calibration(rows: readonly { cluster: number; forecast: number; outcome: number }[], bins = 10) {
  const sizes = new Map<number, number>();
  for (const r of rows) sizes.set(r.cluster, (sizes.get(r.cluster) ?? 0) + 1);
  const table = Array.from({ length: bins }, () => ({
    rows: 0,
    weight: 0,
    forecast: 0,
    outcome: 0,
    at: new Set<number>(),
  }));
  for (const { cluster, forecast, outcome } of rows) {
    assert(forecast >= 0 && forecast <= 1 && outcome >= 0 && outcome <= 1 + 1e-9);
    const bin = table[Math.min(bins - 1, Math.floor(forecast * bins))];
    const weight = 1 / sizes.get(cluster)!;
    bin.rows++;
    bin.weight += weight;
    bin.forecast += weight * forecast;
    bin.outcome += weight * outcome;
    bin.at.add(cluster);
  }
  return table.flatMap((b, i) =>
    b.rows
      ? [
          {
            from: i / bins,
            to: (i + 1) / bins,
            rows: b.rows,
            starts: b.at.size,
            forecast: b.forecast / b.weight,
            observed: b.outcome / b.weight,
          },
        ]
      : []
  );
}

/** Weighted quantiles by the lower inverse of the distribution function. Exact for integers. */
export function weightedQuantiles<T extends number | bigint>(
  rows: readonly { value: T; weight: number }[],
  levels: readonly number[]
): (T | null)[] {
  const sorted = rows.filter((r) => r.weight > 0).sort((a, b) => (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
  const total = sorted.reduce((s, r) => s + r.weight, 0);
  return levels.map((level) => {
    assert(level >= 0 && level <= 1);
    let seen = 0;
    for (const r of sorted) {
      seen += r.weight;
      if (seen >= level * total - 1e-12 * total) return r.value;
    }
    return sorted.at(-1)?.value ?? null;
  });
}

/** Weighted integer mean. Probabilities become counts of one billionth, never token amounts. */
export function weightedMean(rows: readonly { value: bigint; weight: number }[]): bigint | null {
  let total = 0n,
    sum = 0n;
  for (const { value, weight } of rows) {
    assert(weight >= 0 && weight <= 1 + 1e-9);
    const count = BigInt(Math.round(weight * 1e9));
    total += count;
    sum += count * value;
  }
  if (!total) return null;
  return sum >= 0n ? sum / total : -((-sum + total - 1n) / total);
}
