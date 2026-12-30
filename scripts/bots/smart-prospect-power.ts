/**
 * How many starts, or how many small measurements, does a prospective study need?
 *
 * Two kinds of evidence are sized here: mean differences, one per approved 14-day start and book, and event
 * rates such as "an order misses its limit", also when events cluster in time. Everything is a statistic in
 * floats. No market data is read. The report module supplies published numbers.
 */
import assert from 'node:assert/strict';
import type { Rule, Value } from './smart-prospect-sequence';

/** Disjoint 336-hour starts in a year of 365.25 days. */
export const STARTS_PER_YEAR = 365.25 / 14;

/** Mean and standard deviation with n - 1 degrees of freedom. */
export function moments(values: readonly number[]) {
  assert(values.length >= 2 && values.every(Number.isFinite));
  const n = values.length,
    mean = values.reduce((a, b) => a + b, 0) / n,
    sd = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1));
  return { n, mean, sd };
}

/** Standard normal distribution function, from the error function series and continued fraction. */
export function normalCdf(z: number): number {
  if (z < 0) return 1 - normalCdf(-z);
  if (z > 38) return 1;
  const density = Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI);
  if (z < 3) {
    let term = z,
      sum = z;
    for (let k = 1; k < 200 && term > 1e-18 * sum; k++) {
      term *= (z * z) / (2 * k + 1);
      sum += term;
    }
    return 0.5 + density * sum;
  }
  let tail = 0;
  for (let k = 60; k >= 1; k--) tail = k / (z + tail);
  return 1 - density / (z + tail);
}

/** ln Gamma by the Stirling series after shifting the argument above 10. */
export function logGamma(x: number) {
  assert(x > 0);
  let shift = 0;
  while (x < 10) shift -= Math.log(x++);
  const y = 1 / (x * x);
  return (
    shift +
    (x - 0.5) * Math.log(x) -
    x +
    0.5 * Math.log(2 * Math.PI) +
    (1 / 12 - y * (1 / 360 - y * (1 / 1260 - y / 1680))) / x
  );
}

/**
 * P(T > t) for Student's t with noncentrality `shift`, by integrating the normal tail over the
 * distribution of the sample standard deviation.
 */
export function studentTail(t: number, df: number, shift = 0) {
  assert(df >= 1);
  // S = sqrt(chi-square / df) has density 2 (df/2)^(df/2) / Gamma(df/2) s^(df-1) exp(-df s^2 / 2).
  const scale = Math.log(2) + (df / 2) * Math.log(df / 2) - logGamma(df / 2),
    top = 1 + 12 / Math.sqrt(df),
    steps = 2000,
    h = top / steps;
  let sum = 0;
  for (let i = 1; i <= steps; i++) {
    const s = i * h,
      density = Math.exp(scale + (df - 1) * Math.log(s) - (df * s * s) / 2);
    sum += (i === steps ? 1 : i % 2 ? 4 : 2) * density * normalCdf(shift - t * s);
  }
  // At s = 0 the integrand vanishes unless df = 1.
  if (df === 1) sum += Math.exp(scale) * normalCdf(shift);
  return (sum * h) / 3;
}

/** Solve f(x) = goal for a decreasing f by bisection. */
function bisect(f: (x: number) => number, goal: number, low: number, high: number) {
  for (let i = 0; i < 60; i++) {
    const x = (low + high) / 2;
    if (f(x) > goal) low = x;
    else high = x;
  }
  return (low + high) / 2;
}

export const criticalT = (df: number, alpha: number) => bisect((t) => studentTail(t, df), alpha, 0, 700);

/** Power of the one-sided one-sample t-test for a mean of `effect` standard deviations. */
export const tPower = (n: number, effect: number, alpha = 0.05) =>
  studentTail(criticalT(n - 1, alpha), n - 1, effect * Math.sqrt(n));

/** Smallest fixed sample with the requested power. Null when it exceeds the limit. */
export function fixedStarts(effect: number, power = 0.8, alpha = 0.05, limit = 100_000) {
  assert(effect > 0 && power > alpha && power < 1);
  let low = 1,
    high = 2;
  while (tPower(high, effect, alpha) < power) {
    low = high;
    high *= 2;
    if (high > limit) return null;
  }
  while (high - low > 1) {
    const n = (low + high) >> 1;
    if (tPower(n, effect, alpha) < power) low = n;
    else high = n;
  }
  return high;
}

/** First look at which a rule fires, or Infinity by the horizon. `draw` returns one start, one value per stream. */
export function crossing(draw: () => readonly Value[], rule: Rule, horizon: number) {
  for (let n = 1; n <= horizon; n++) if (rule(draw())) return n;
  return Infinity;
}

/**
 * Looks needed for the median and 80% of simulated studies to finish. `within(n)` is the share that has
 * finished after n starts, which is the power of a study with that horizon. `rule` makes a fresh rule.
 */
export function sequentialStarts(draw: () => readonly Value[], rule: () => Rule, reps: number, horizon: number) {
  const times = Array.from({ length: reps }, () => crossing(draw, rule(), horizon)).sort((a, b) => a - b);
  const at = (share: number) => {
    const n = times[Math.ceil(share * reps) - 1];
    return Number.isFinite(n) ? n : null;
  };
  return { median: at(0.5), power80: at(0.8), within: (n: number) => times.filter((t) => t <= n).length / reps };
}

/** Only the shift changes during the 60 steps of the effect-size search. */
export function detectable(n: number, power = 0.8, alpha = 0.05) {
  const critical = criticalT(n - 1, alpha);
  const scale = Math.sqrt(n);
  return bisect((d) => -studentTail(critical, n - 1, d * scale), -power, 0, 50);
}

/** Calendar years for a number of approved starts when only a share of launches is approved. */
export const years = (starts: number, approval: number) => starts / approval / STARTS_PER_YEAR;

/** P(X <= k) for a binomial count. */
export function binomialCdf(k: number, n: number, p: number) {
  assert(n >= 0 && p >= 0 && p <= 1);
  if (k < 0) return 0;
  if (k >= n) return 1;
  return binomialSum(k, n, p);
}

/** Sum in ascending order, optionally reusing the log coefficients of a fixed sample. */
function binomialSum(k: number, n: number, p: number, coefficients?: Float64Array) {
  if (p === 0) return 1;
  if (p === 1) return 0;
  const logP = Math.log(p);
  const logQ = Math.log1p(-p);
  const logFactorial = logGamma(n + 1);
  let total = 0;
  for (let i = 0; i <= k; i++) {
    const coefficient = coefficients?.[i] ?? logFactorial - logGamma(i + 1) - logGamma(n - i + 1);
    total += Math.exp(coefficient + i * logP + (n - i) * logQ);
  }
  return Math.min(1, total);
}

/** Exact (Clopper-Pearson) interval for a rate from k events in n independent trials. */
export function exactInterval(k: number, n: number, confidence = 0.95) {
  assert(Number.isInteger(k) && Number.isInteger(n) && k >= 0 && k <= n && n > 0);
  const tail = (1 - confidence) / 2;
  // Both endpoints use the same binomial coefficients at every bisection step.
  // Bound scratch space at 64 KiB and evaluate any larger indices directly.
  const coefficients = new Float64Array(Math.min(k + 1, 8192));
  const logFactorial = logGamma(n + 1);
  for (let i = 0; i < coefficients.length; i++) coefficients[i] = logFactorial - logGamma(i + 1) - logGamma(n - i + 1);
  return {
    low: k ? 1 - bisect((q) => 1 - binomialSum(k - 1, n, 1 - q, coefficients), tail, 0, 1) : 0,
    high: k < n ? bisect((p) => binomialSum(k, n, p, coefficients), tail, 0, 1) : 1,
  };
}

/** Smallest sample whose exact interval stays within `half` of the expected rate on both sides. */
export function trialsForRate(rate: number, half: number, confidence = 0.95) {
  assert(rate > 0 && rate < 1 && half > 0);
  const fits = (n: number) => {
    const { low, high } = exactInterval(Math.round(rate * n), n, confidence);
    return high - rate <= half && rate - low <= half;
  };
  // The rounded count makes the width jump, so require a full step of the count to fit as well.
  for (let n = Math.ceil(1 / rate); n < 1_000_000; n = Math.ceil(n * 1.005) + 1)
    if ([0, 0.25, 0.5, 0.75, 1].every((u) => fits(n + Math.round(u / rate)))) return n;
  throw new Error('No sample below one million fits');
}

/** Trials without a single event that push the upper limit of an exact interval below `rate`. */
export const cleanTrials = (rate: number, sides: 1 | 2 = 2, confidence = 0.95) =>
  Math.ceil(Math.log((1 - confidence) / sides) / Math.log1p(-rate) - 1e-9);

/**
 * Inflation of a sample size when trials arrive in clusters (calendar starts, days) that share conditions.
 * The between-cluster variance is estimated from observed cluster rates after removing binomial noise.
 */
export function designEffect(rates: readonly number[], perCluster: number, planned: number) {
  const { mean, sd } = moments(rates);
  assert(mean > 0 && mean < 1 && perCluster > 1 && planned >= 1);
  const unit = mean * (1 - mean),
    correlation = Math.max(0, (sd ** 2 - unit / perCluster) / (unit * (1 - 1 / perCluster)));
  return { mean, correlation, factor: 1 + (planned - 1) * correlation };
}

/**
 * Distribution of the number of events when each cluster has its own rate around `rate` (beta-binomial), with
 * the given correlation between two trials of one cluster. Exact, as a list of probabilities.
 */
export function clusteredCounts(rate: number, correlation: number, clusters: readonly number[]) {
  assert(rate > 0 && rate < 1 && correlation > 0 && correlation < 1);
  const strength = 1 / correlation - 1,
    a = rate * strength,
    b = (1 - rate) * strength;
  let all = [1];
  for (const n of clusters) {
    const one = Array.from({ length: n + 1 }, (_, k) =>
      Math.exp(
        logGamma(n + 1) -
          logGamma(k + 1) -
          logGamma(n - k + 1) +
          logGamma(k + a) +
          logGamma(n - k + b) -
          logGamma(n + a + b) +
          logGamma(a + b) -
          logGamma(a) -
          logGamma(b)
      )
    );
    const next = new Array<number>(all.length + n).fill(0);
    all.forEach((x, i) => one.forEach((y, k) => (next[i + k] += x * y)));
    all = next;
  }
  return all;
}

/** Rate of a cluster at each quantile, for a mean and a correlation between two trials of one cluster. */
export type ClusterShape = (rate: number, correlation: number) => (u: number) => number;

/** Rates of a calm and a bad cluster with this mean and correlation, if a share of the clusters is bad. */
function calmAndBad(rate: number, correlation: number, badShare: number) {
  const spread = Math.sqrt(correlation * rate * (1 - rate)),
    calm = rate - spread * Math.sqrt(badShare / (1 - badShare)),
    bad = rate + spread * Math.sqrt((1 - badShare) / badShare);
  return calm >= 0 && bad <= 1 ? [calm, bad] : null;
}

/** Two states instead of a beta distribution: each cluster is either calm or bad. */
export const twoStates =
  (badShare: number): ClusterShape =>
  (rate, correlation) => {
    assert(badShare > 0 && badShare < 1);
    const states = calmAndBad(rate, correlation, badShare);
    assert(states, 'No two states have this mean and correlation');
    return (u) => states[u < 1 - badShare ? 0 : 1];
  };

/** Quantile function of a cluster's rate, a beta distribution with this mean and correlation. */
export function clusterRate(rate: number, correlation: number) {
  assert(rate >= 0 && rate < 0.9 && correlation > 0 && correlation < 0.2);
  if (rate === 0) return () => 0;
  const strength = 1 / correlation - 1,
    a = rate * strength,
    b = (1 - rate) * strength,
    steps = 4000;
  assert(b >= 1);
  // With x = t^e the density of t is t^(ea - 1) (1 - x)^(b - 1). For a < 1, e = 1/a removes the pole at 0.
  // Otherwise e = 1.
  const e = Math.max(1, 1 / a),
    power = Math.max(0, a - 1),
    density = (t: number) => t ** power * (1 - t ** e) ** (b - 1),
    cumulative = [0];
  for (let i = 1; i <= steps; i++)
    cumulative.push(cumulative[i - 1] + (density((i - 1) / steps) + density(i / steps)) / 2);
  return (u: number) => {
    const goal = u * cumulative[steps];
    let low = 0,
      high = steps;
    while (high - low > 1) {
      const i = (low + high) >> 1;
      if (cumulative[i] <= goal) low = i;
      else high = i;
    }
    const width = cumulative[high] - cumulative[low];
    return ((low + (width > 0 ? (goal - cumulative[low]) / width : 0)) / steps) ** e;
  };
}

/** One binomial draw by walking up the distribution. */
function binomial(n: number, p: number, u: number) {
  if (p <= 0) return 0;
  let k = 0,
    term = Math.exp(n * Math.log1p(-p)),
    left = u - term;
  while (left > 0 && k < n) {
    term *= ((n - k) / (k + 1)) * (p / (1 - p));
    k++;
    left -= term;
  }
  return k;
}

/** What one signed lot loses, in XOR, per unit of the two miss rates, against its gain without any miss. */
export interface MissCosts {
  gain: number;
  purchase: number;
  sale: number;
}

/**
 * Simulated values of the loss index `purchase * p + sale * q` from measured miss rates of hourly quotes. Each
 * hour gives one quote per side. In each cluster of hours both rates are high or low together, which spreads
 * the index the most. How the rates of clusters are distributed is an assumption: a beta, unless told otherwise.
 */
export function lossIndex(
  costs: MissCosts,
  rates: { purchase: number; sale: number },
  correlation: number,
  clusters: readonly number[],
  random: () => number,
  reps: number,
  shape: ClusterShape = clusterRate
) {
  const purchase = shape(rates.purchase, correlation),
    sale = shape(rates.sale, correlation),
    hours = clusters.reduce((a, b) => a + b, 0);
  return Array.from({ length: reps }, () => {
    let index = 0;
    for (const n of clusters) {
      const u = random();
      index += costs.purchase * binomial(n, purchase(u), random()) + costs.sale * binomial(n, sale(u), random());
    }
    return index / hours;
  });
}

/** Pairs of true miss rates at which a signed lot earns nothing, in ten steps from "purchases only" to "sales only". */
export const breakEvenLine = ({ gain, purchase, sale }: MissCosts) =>
  Array.from({ length: 11 }, (_, i) => ({
    purchase: ((1 - i / 10) * gain) / purchase,
    sale: ((i / 10) * gain) / sale,
  }));

/**
 * Smallest index at which to stop, so that the chance of stopping is at most `alpha` for every pair of true
 * rates on the break-even line. It holds for this correlation, these clusters and beta-distributed rates.
 * Stronger clustering, by a higher correlation or fewer clusters, spreads the index further and needs a higher
 * threshold. So does another shape: see `falseStopsWithTwoStates`.
 */
export function stopThreshold(
  costs: MissCosts,
  correlation: number,
  clusters: readonly number[],
  random: () => number,
  reps: number,
  alpha = 0.05
) {
  return Math.max(
    ...breakEvenLine(costs).map((rates) => {
      const sorted = lossIndex(costs, rates, correlation, clusters, random, reps).sort((a, b) => a - b);
      return sorted[Math.ceil((1 - alpha) * reps) - 1];
    })
  );
}

/** Probabilities of 0 to n events in n independent trials. */
export function binomialCounts(n: number, p: number) {
  if (p <= 0 || p >= 1) return Array.from({ length: n + 1 }, (_, k) => (k === (p > 0 ? n : 0) ? 1 : 0));
  const odds = Math.log(p) - Math.log1p(-p);
  let log = n * Math.log1p(-p);
  return Array.from({ length: n + 1 }, (_, k) => {
    if (k) log += Math.log((n - k + 1) / k) + odds;
    return Math.exp(log);
  });
}

/** Exact chance that the index reaches `limit`, from the distributions of missed purchases and of missed sales. */
export function indexReaches(costs: MissCosts, purchases: readonly number[], sales: readonly number[], limit: number) {
  const hours = purchases.length - 1,
    atLeast = [...sales, 0];
  assert(sales.length === purchases.length);
  for (let k = hours; k >= 0; k--) atLeast[k] += atLeast[k + 1];
  return purchases.reduce((sum, chance, k) => {
    const rest = Math.ceil((limit * hours - costs.purchase * k) / costs.sale - 1e-9);
    return sum + chance * (atLeast[Math.max(0, rest)] ?? 0);
  }, 0);
}

/**
 * Largest chance that the index reaches `limit` at break-even when each cluster is either calm or bad, over the
 * break-even line and the shares of bad clusters from 1% to 50%. Exact, without simulation.
 */
export function falseStopsWithTwoStates(
  costs: MissCosts,
  correlation: number,
  clusters: readonly number[],
  limit: number
) {
  const both = (a: readonly number[], b: readonly number[]) => {
    const sum = new Array<number>(a.length + b.length - 1).fill(0);
    for (let i = 0; i < a.length; i++) {
      const x = a[i];
      if (x > 1e-18) for (let k = 0; k < b.length; k++) sum[i + k] += x * b[k];
    }
    return sum;
  };
  let worst = { chance: 0, badShare: 0 };
  for (const rates of breakEvenLine(costs))
    for (let percent = 1; percent <= 50; percent++) {
      const badShare = percent / 100,
        purchase = calmAndBad(rates.purchase, correlation, badShare),
        sale = calmAndBad(rates.sale, correlation, badShare);
      if (!purchase || !sale) continue;
      // Every combination of calm and bad clusters, with the counts of both sides.
      let cases = [{ weight: 1, purchases: [1], sales: [1] }];
      for (const n of clusters) {
        // The next cluster's distributions do not depend on the previous states.
        const buys = purchase.map((p) => binomialCounts(n, p));
        const sells = sale.map((p) => binomialCounts(n, p));
        cases = cases.flatMap((c) =>
          [1 - badShare, badShare].map((weight, state) => ({
            weight: c.weight * weight,
            purchases: both(c.purchases, buys[state]),
            sales: both(c.sales, sells[state]),
          }))
        );
      }
      const chance = cases.reduce((sum, c) => sum + c.weight * indexReaches(costs, c.purchases, c.sales, limit), 0);
      if (chance > worst.chance) worst = { chance, badShare };
    }
  return worst;
}
