/** Statistics for the executable-price study. Inputs are dimensionless (log
 * ratios, probabilities, scores). No token balance passes through here. The unit
 * of evidence is a calendar start, so tests work on one value per start. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

/** Two-sided 95% Student quantiles for 1 to 30 degrees of freedom. */
const T975 = [
  12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131, 2.12, 2.11,
  2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042,
];

/** Reproducible uniform draws in [0, 1) from a text label (sfc32 seeded by SHA-256). */
export function generator(label: string) {
  const seed = createHash('sha256').update(`fillprice/${label}`).digest();
  let a = seed.readUInt32LE(0) | 0,
    b = seed.readUInt32LE(4) | 0,
    c = seed.readUInt32LE(8) | 0,
    d = seed.readUInt32LE(12) | 1;
  return () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}

/** Arithmetic mean of a nonempty finite sample. */
export function mean(values: ArrayLike<number>) {
  assert(values.length > 0);
  let total = 0;
  for (let i = 0; i < values.length; i++) total += values[i];
  assert(Number.isFinite(total));
  return total / values.length;
}

/** Delete-one jackknife of any statistic over `count` starts. `stat` receives the
 * omitted index, or -1 for the full sample. */
export function jackknife(count: number, stat: (omitted: number) => number) {
  assert(Number.isInteger(count) && count >= 2);
  const full = stat(-1);
  const parts = Array.from({ length: count }, (_, i) => stat(i));
  const centre = mean(parts);
  const se = Math.sqrt(((count - 1) / count) * parts.reduce((s, v) => s + (v - centre) ** 2, 0));
  const width = (T975[count - 2] ?? 1.96) * se;
  return { value: full, se, low: full - width, high: full + width, starts: count };
}

/** Jackknife interval of the mean of one value per start. */
export function startMean(values: readonly number[]) {
  if (values.length < 2) {
    const value = values.length ? values[0] : null;
    return { value, se: null, low: null, high: null, starts: values.length };
  }
  return jackknife(values.length, (omitted) => mean(values.filter((_, i) => i !== omitted)));
}

/** Exact sign-flip test on one difference per start. `greater` tests a positive mean. */
export function signFlip(values: readonly number[]) {
  const n = values.length;
  assert(n >= 1 && n <= 20 && values.every(Number.isFinite));
  const total = values.reduce((a, b) => a + b, 0);
  const scale = values.reduce((a, b) => a + Math.abs(b), 0);
  const slack = 1e-12 * scale;
  let greater = 0,
    either = 0;
  for (let mask = 0; mask < 2 ** n; mask++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += mask & (1 << i) ? -values[i] : values[i];
    if (sum >= total - slack) greater++;
    if (Math.abs(sum) >= Math.abs(total) - slack) either++;
  }
  return { greater: greater / 2 ** n, twoSided: either / 2 ** n };
}

/** Worst mean after deleting any start and any two calendar-adjacent starts. */
export function deletions(starts: readonly number[], values: readonly number[], gapMs: number) {
  assert(starts.length === values.length && starts.length >= 3);
  assert(starts.every((s, i) => !i || s > starts[i - 1]));
  const without = (omit: readonly number[]) => mean(values.filter((_, i) => !omit.includes(i)));
  const one = Math.min(...starts.map((_, i) => without([i])));
  const pairs = starts.flatMap((s, i) => (i && s - starts[i - 1] === gapMs ? [without([i - 1, i])] : []));
  return { one, pair: pairs.length ? Math.min(...pairs) : null, pairs: pairs.length };
}

/** Squared error of a probability. */
export const brier = (p: number, event: boolean) => (p - Number(event)) ** 2;

/** Negative log likelihood with the frozen clip of [0.01, 0.99]. */
export function logLoss(p: number, event: boolean) {
  const q = Math.min(0.99, Math.max(0.01, p));
  return -Math.log(event ? q : 1 - q);
}

export const LEVELS = [0.1, 0.25, 0.5, 0.75, 0.9] as const;

/** Mean pinball loss of the five frozen quantile levels. */
export function pinball(quantiles: readonly number[], outcome: number) {
  assert(quantiles.length === LEVELS.length && Number.isFinite(outcome));
  return mean(LEVELS.map((level, i) => (outcome - quantiles[i]) * (level - Number(outcome < quantiles[i]))));
}

/** Weighted empirical quantiles at the frozen levels (lower inverse of the distribution). */
export function weightedQuantiles(values: readonly number[], weights?: readonly number[]) {
  assert(values.length > 0 && (!weights || weights.length === values.length));
  const order = values.map((v, i) => ({ v, w: weights ? weights[i] : 1 })).sort((a, b) => a.v - b.v);
  const total = order.reduce((s, o) => s + o.w, 0);
  assert(total > 0);
  return LEVELS.map((level) => {
    let mass = 0;
    for (const { v, w } of order) {
      mass += w;
      if (mass >= level * total - 1e-12 * total) return v;
    }
    return order.at(-1)!.v;
  });
}

/** Five equal probability bins with counts, mean forecast and observed rate. */
export function reliability(rows: readonly { p: number; event: boolean; weight: number }[]) {
  return Array.from({ length: 5 }, (_, bin) => {
    const group = rows.filter((r) => Math.min(4, Math.floor(r.p * 5)) === bin);
    const mass = group.reduce((s, r) => s + r.weight, 0);
    return {
      from: bin / 5,
      count: group.length,
      forecast: mass ? group.reduce((s, r) => s + r.weight * r.p, 0) / mass : null,
      observed: mass ? group.reduce((s, r) => s + r.weight * Number(r.event), 0) / mass : null,
    };
  });
}

/** Chance that a random event ranks above a random non-event. Ties count one half. */
export function concordance(rows: readonly { p: number; event: boolean }[]) {
  const yes = rows.filter((r) => r.event),
    no = rows.filter((r) => !r.event);
  if (!yes.length || !no.length) return null;
  let score = 0;
  for (const a of yes) for (const b of no) score += a.p > b.p ? 1 : a.p === b.p ? 0.5 : 0;
  return score / (yes.length * no.length);
}

/** Sum of squared k-hour moves over k times the sum of squared one-hour moves,
 * both per observation. No mean is removed, so a driftless walk gives one. */
export function varianceRatio(windows: readonly (readonly number[])[], k: number) {
  assert(Number.isInteger(k) && k >= 1);
  let long = 0,
    n = 0,
    short = 0,
    m = 0;
  for (const z of windows) {
    for (let i = 1; i < z.length; i++) {
      short += (z[i] - z[i - 1]) ** 2;
      m++;
      if (i >= k) {
        long += (z[i] - z[i - k]) ** 2;
        n++;
      }
    }
  }
  assert(n > 0 && short > 0);
  return long / n / (k * (short / m));
}

/** Trailing mean of the `window` values strictly before each index, NaN before that. */
export function trailingMean(z: ArrayLike<number>, window: number) {
  const out = new Float64Array(z.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < z.length; i++) {
    if (i >= window) {
      out[i] = sum / window;
      sum -= z[i - window];
    }
    sum += z[i];
  }
  return out;
}

/** Cross products for the regression through the origin of the h-hour move on the
 * gap to the trailing mean. Origins run over [from, z.length - h). */
export function gapMoments(z: ArrayLike<number>, window: number, h: number, from: number) {
  const level = trailingMean(z, window);
  let cross = 0,
    square = 0;
  for (let i = Math.max(from, window); i + h < z.length; i++) {
    const gap = level[i] - z[i];
    cross += gap * (z[i + h] - z[i]);
    square += gap * gap;
  }
  return { cross, square };
}

/** Rebuild a log-price path after flipping the sign of each change independently.
 * Update times and sizes are preserved, so the result is a martingale. */
export function flipSigns(z: ArrayLike<number>, random: () => number) {
  const out = new Float64Array(z.length);
  out[0] = z[0];
  for (let i = 1; i < z.length; i++) {
    const r = z[i] - z[i - 1];
    out[i] = out[i - 1] + (r !== 0 && random() < 0.5 ? -r : r);
  }
  return out;
}

/** Same update times and sizes with random signs. Each update also closes the part
 * of the gap to `centre` that has decayed since the previous update at the given
 * half-life in hours. Used only to measure the power of the reversion test. */
export function revertingPath(z: ArrayLike<number>, halfLife: number, random: () => number) {
  assert(halfLife > 0);
  const out = new Float64Array(z.length);
  const centre = z[0];
  out[0] = centre;
  let waited = 0;
  for (let i = 1; i < z.length; i++) {
    const r = Math.abs(z[i] - z[i - 1]);
    waited++;
    out[i] = out[i - 1];
    if (r === 0) continue;
    out[i] += (1 - 2 ** (-waited / halfLife)) * (centre - out[i - 1]) + (random() < 0.5 ? -r : r);
    waited = 0;
  }
  return out;
}
