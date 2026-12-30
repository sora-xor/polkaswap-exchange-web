/** Causal forecasts of the amount a Smart order would actually receive.
 *
 * Separates an attractive quoted price from the probability of receiving it. The
 * forms are frozen in docs/reports/smart-fillprice/protocol.md. Research only: no
 * strategy, wallet or application module imports this file.
 *
 * Inputs are completed hourly reserve pairs strictly before the decision and the
 * pool quoted at the decision. Token amounts are integer base units. Floats hold
 * logarithms of reserve ratios and probabilities only. A simulated price move
 * becomes a pool again before any amount is computed.
 *
 *   const signal = observe(history, quote);
 *   const params = fitParams(segments, samples);         // refit once per start
 *   saleSurvival(signal, params, form)                   // signed sale minimum
 *   entryForecast({ history, quote, gross, hours, ... }) // fill, passage, proceeds
 */
import assert from 'node:assert/strict';
import { priceCohortOrder } from './smart-cohort-book';
import { flipSigns, gapMoments, generator, LEVELS, mean, weightedQuantiles } from './smart-fillprice-stats';

export type Pool = Readonly<{ x: bigint; t: bigint }>;
/** Oldest first, hourly, every pair observed strictly before the decision. */
export type History = Readonly<{ xs: readonly bigint[]; ts: readonly bigint[] }>;
export type Form = 'walk' | 'reversion' | 'state' | 'calibrated';
export type PathForm = Exclude<Form, 'calibrated'>;
export type Depth = 50 | 100;
/** `hour` settles each leg at the next hourly book, `prompt` in the same one. */
export type Profile = 'hour' | 'prompt';

export const LOOKBACK = 502;
export const LEVEL_WINDOW = 168;
const DAY = 24;
const SCALE = 2 ** 50;
const FEE = 100020612589707326n;
const SELL_RATE = 600000000000000018n;
const MAX = (1n << 128n) - 1n;

/** ln(DAI per XOR). Both reserves carry 18 decimals, so the ratio needs no scaling. */
export function logPrice({ x, t }: Pool) {
  assert(x > 0n && t > 0n && x <= MAX && t <= MAX);
  return Math.log(Number(t) / Number(x));
}

/** ln of the geometric mean reserve. Constant when a swap fee leaves the pool. */
export function logDepth({ x, t }: Pool) {
  assert(x > 0n && t > 0n && x <= MAX && t <= MAX);
  return (Math.log(Number(x)) + Math.log(Number(t))) / 2;
}

export type Signal = {
  z: number;
  /** Chance of a reserve update in one hour, with one added example of each kind. */
  update: number;
  /** Absolute log moves of the observed updates. */
  sizes: Float64Array;
  /** Hours since the last reserve update. Zero means the quote is a fresh change. */
  age: number;
  /** Direction of the last update, zero if none was seen. */
  last: -1 | 0 | 1;
  /** Mean log price over the 168 hours before the quote. */
  level: number;
  /** Root mean square hourly move over 502 hours. */
  rms: number;
  /** Clipped ratio of the 24-hour to the 502-hour root mean square move. */
  heat: number;
  /** Clipped 24-hour move in units of its 502-hour standard deviation. */
  shock: number;
};

const clip = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));

/** Summarize the information available at the decision. Only the last 502
 * completed hours and the quoted pool can affect the result. */
export function observe(history: History, quote: Pool): Signal {
  const { xs, ts } = history;
  assert(xs.length === ts.length && xs.length >= LOOKBACK, 'Need 502 completed hours');
  const pools = Array.from({ length: LOOKBACK }, (_, i) => ({
    x: xs[xs.length - LOOKBACK + i],
    t: ts[ts.length - LOOKBACK + i],
  }));
  const all: Pool[] = [...pools, quote];
  const z = all.map(logPrice);
  const sizes: number[] = [];
  let age = LOOKBACK,
    last: Signal['last'] = 0,
    square = 0,
    recent = 0;
  for (let i = 1; i < all.length; i++) {
    const r = z[i] - z[i - 1];
    square += r * r;
    if (i > LOOKBACK - DAY) recent += r * r;
    if (all[i].x === all[i - 1].x && all[i].t === all[i - 1].t) continue;
    sizes.push(Math.abs(r));
    age = LOOKBACK - i;
    if (r !== 0) last = r > 0 ? 1 : -1;
  }
  const rms = Math.sqrt(square / LOOKBACK);
  const now = z[LOOKBACK];
  return {
    z: now,
    update: (sizes.length + 1) / (LOOKBACK + 2),
    sizes: Float64Array.from(sizes),
    age,
    last,
    level: mean(z.slice(LOOKBACK - LEVEL_WINDOW, LOOKBACK)),
    rms,
    heat: rms > 0 ? clip(Math.sqrt(recent / DAY) / rms, 0.25, 4) : 1,
    shock: rms > 0 ? clip((now - z[LOOKBACK - DAY]) / (Math.sqrt(DAY) * rms), -3, 3) : 0,
  };
}

/** Hourly pull towards the 168-hour mean, shrunk to zero without support. */
export type Reversion = { speed: number; raw: number; bias: number; sd: number; hours: number };
/** Update and repeat chances after an hour with (fresh) and without an update. */
export type State = { fresh: { update: number; repeat: number }; stale: { update: number; repeat: number } };
/** Logistic recalibration of a walk probability: intercept, slope, heat, shock. */
export type Calibration = readonly [number, number, number, number];
export type Params = {
  reversion: Reversion;
  state: State;
  calibration: { purchase: Calibration; sale: Calibration; passage: Calibration };
};
export const IDENTITY: Calibration = [0, 1, 0, 0];

/** Least squares through the origin of the next hourly change on the gap to the
 * trailing mean, centred and scaled by the same estimate under random signs. */
export function fitReversion(segments: readonly (readonly number[])[], label: string, flips = 200): Reversion {
  const usable = segments.filter((z) => z.length > LEVEL_WINDOW + 1);
  const slope = (paths: readonly ArrayLike<number>[]) => {
    let cross = 0,
      square = 0;
    for (const z of paths) {
      const m = gapMoments(z, LEVEL_WINDOW, 1, LEVEL_WINDOW);
      cross += m.cross;
      square += m.square;
    }
    return square > 0 ? cross / square : 0;
  };
  const raw = slope(usable);
  const hours = usable.reduce((n, z) => n + z.length - LEVEL_WINDOW - 1, 0);
  if (raw === 0) return { speed: 0, raw, bias: 0, sd: 0, hours };
  const random = generator(`reversion/${label}`);
  const nulls = Array.from({ length: flips }, () => slope(usable.map((z) => flipSigns(z, random))));
  const bias = mean(nulls);
  const sd = Math.sqrt(nulls.reduce((s, v) => s + (v - bias) ** 2, 0) / (flips - 1));
  const net = raw - bias;
  const ratio = sd > 0 ? net / sd : 0;
  return { speed: ratio > 0 ? net * Math.max(0, 1 - 1 / ratio ** 2) : 0, raw, bias, sd, hours };
}

/** Count updates and direction repeats separately after active and quiet hours.
 * Shrink with 24 pseudo-counts towards the pooled update rate and one half. */
export function fitState(segments: readonly (readonly Pool[])[]): State {
  const count = () => ({ hours: 0, updates: 0, signed: 0, repeats: 0 });
  const fresh = count(),
    stale = count();
  for (const pools of segments) {
    const z = pools.map(logPrice);
    let last = 0,
      active: boolean | undefined;
    for (let i = 1; i < pools.length; i++) {
      const update = pools[i].x !== pools[i - 1].x || pools[i].t !== pools[i - 1].t;
      const direction = Math.sign(z[i] - z[i - 1]);
      if (active !== undefined) {
        const cell = active ? fresh : stale;
        cell.hours++;
        if (update) {
          cell.updates++;
          if (last && direction) {
            cell.signed++;
            cell.repeats += Number(direction === last);
          }
        }
      }
      if (update && direction) last = direction;
      active = update;
    }
  }
  const pooled = (fresh.updates + stale.updates + 1) / (fresh.hours + stale.hours + 2);
  const shrink = (c: typeof fresh) => ({
    update: (c.updates + DAY * pooled) / (c.hours + DAY),
    repeat: (c.repeats + DAY / 2) / (c.signed + DAY),
  });
  return { fresh: shrink(fresh), stale: shrink(stale) };
}

export type Sample = { start: number; p: number; heat: number; shock: number; event: boolean };
const PRIOR_SD = [1, 0.5, 0.5, 0.5] as const;
const START_WEIGHT = 4;
const logit = (p: number) => Math.log(p / (1 - p));
const features = (p: number, heat: number, shock: number) => {
  assert(p >= 0 && p <= 1 && heat > 0);
  return [1, logit(clip(p, 0.001, 0.999)), Math.log(heat), shock];
};

/** Solve a small positive definite system by Gaussian elimination with pivoting. */
function solve(matrix: number[][], vector: readonly number[]) {
  const a = matrix.map((row, i) => [...row, vector[i]]);
  const n = a.length;
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[pivot][c])) pivot = r;
    [a[c], a[pivot]] = [a[pivot], a[c]];
    assert(Math.abs(a[c][c]) > 1e-12, 'Singular calibration');
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const ratio = a[r][c] / a[c][c];
      for (let k = c; k <= n; k++) a[r][k] -= ratio * a[c][k];
    }
  }
  return a.map((row, i) => row[n] / row[i]);
}

/** Penalized logistic fit by damped Newton steps. Every earlier start carries a
 * total weight of four observations, however many hours it contributed. */
export function fitCalibration(samples: readonly Sample[]): Calibration {
  if (!samples.length) return IDENTITY;
  const size = new Map<number, number>();
  for (const s of samples) size.set(s.start, (size.get(s.start) ?? 0) + 1);
  const rows = samples.map((s) => ({
    f: features(s.p, s.heat, s.shock),
    y: Number(s.event),
    w: START_WEIGHT / size.get(s.start)!,
  }));
  const loss = (b: readonly number[]) => {
    let total = 0;
    for (const { f, y, w } of rows) {
      const eta = f.reduce((s, v, i) => s + v * b[i], 0);
      total += w * (Math.log1p(Math.exp(-Math.abs(eta))) + Math.max(eta, 0) - y * eta);
    }
    return total + b.reduce((s, v, i) => s + (v - IDENTITY[i]) ** 2 / (2 * PRIOR_SD[i] ** 2), 0);
  };
  let b = [...IDENTITY];
  for (let step = 0; step < 50; step++) {
    const gradient = b.map((v, i) => (v - IDENTITY[i]) / PRIOR_SD[i] ** 2);
    const hessian = b.map((_, i) => b.map((__, j) => (i === j ? 1 / PRIOR_SD[i] ** 2 : 0)));
    for (const { f, y, w } of rows) {
      const p = 1 / (1 + Math.exp(-f.reduce((s, v, i) => s + v * b[i], 0)));
      for (let i = 0; i < 4; i++) {
        gradient[i] += w * (p - y) * f[i];
        for (let j = 0; j < 4; j++) hessian[i][j] += w * p * (1 - p) * f[i] * f[j];
      }
    }
    const move = solve(hessian, gradient);
    const now = loss(b);
    let scale = 1,
      next = b.map((v, i) => v - move[i]);
    while (loss(next) > now && scale > 1e-6) {
      scale /= 2;
      next = b.map((v, i) => v - scale * move[i]);
    }
    const change = Math.max(...next.map((v, i) => Math.abs(v - b[i])));
    b = next;
    if (change < 1e-10) break;
  }
  return b as unknown as Calibration;
}

/** Apply a frozen recalibration to a walk probability. */
export function calibrate(p: number, { heat, shock }: Pick<Signal, 'heat' | 'shock'>, b: Calibration) {
  if (b === IDENTITY) return p;
  return 1 / (1 + Math.exp(-features(p, heat, shock).reduce((s, v, i) => s + v * b[i], 0)));
}

/** Fit every parameter from panel hours before a start and expired samples. */
export function fitParams(
  segments: readonly History[],
  samples: { purchase: readonly Sample[]; sale: readonly Sample[]; passage: readonly Sample[] },
  label: string
): Params {
  const pools = segments.map(({ xs, ts }) => xs.map((x, i) => ({ x, t: ts[i] })));
  return {
    reversion: fitReversion(
      pools.map((p) => p.map(logPrice)),
      label
    ),
    state: fitState(pools),
    calibration: {
      purchase: fitCalibration(samples.purchase),
      sale: fitCalibration(samples.sale),
      passage: fitCalibration(samples.passage),
    },
  };
}

/** Chances that the log price falls, stays and rises over the first `delay` of an hour. */
export function nextMove(signal: Signal, params: Params, form: PathForm, delay = 1) {
  assert(delay > 0 && delay <= 1);
  const { update: u, sizes, age, last } = signal;
  const cell = age === 0 ? params.state.fresh : params.state.stale;
  const update = 1 - (1 - (form === 'state' ? cell.update : u)) ** delay;
  let up = 0.5;
  if (form === 'state' && last) up = last > 0 ? cell.repeat : 1 - cell.repeat;
  if (form === 'reversion' && sizes.length) {
    const shift = (params.reversion.speed * (signal.level - signal.z)) / u;
    let rises = 0;
    for (const m of sizes) rises += Number(m + shift > 0) + Number(shift - m > 0);
    up = rises / (2 * sizes.length);
  }
  return { fall: update * (1 - up), stay: 1 - update, rise: update * up };
}

/** Probability that a signed DAI minimum survives until inclusion. */
export function purchaseSurvival(signal: Signal, params: Params, form: Form, delay = 1) {
  if (form !== 'calibrated') return 1 - nextMove(signal, params, form, delay).fall;
  const hour = calibrate(purchaseSurvival(signal, params, 'walk'), signal, params.calibration.purchase);
  return delay === 1 ? hour : hour ** delay;
}

/** Probability that a signed XOR minimum survives until inclusion. */
export function saleSurvival(signal: Signal, params: Params, form: Form, delay = 1) {
  if (form !== 'calibrated') return 1 - nextMove(signal, params, form, delay).rise;
  const hour = calibrate(saleSurvival(signal, params, 'walk'), signal, params.calibration.sale);
  return delay === 1 ? hour : hour ** delay;
}

/** Survival range for an order included within its signed era, at most 414 s in the
 * shipped app. Hourly books only identify the chance that nothing moves for a whole
 * hour, which keeps both minimums whole. Nothing narrower is supported by the data. */
export function eraSurvival(signal: Signal, params: Params, form: PathForm) {
  return { low: nextMove(signal, params, form).stay, high: 1 };
}

/** Simulated log-price changes from the quote. Row `p` starts at `p * (hours + 1)`
 * and its first entry is zero. Consecutive rows are sign-mirrored pairs. */
export type Paths = { moves: Float64Array; count: number; hours: number };

/** Simulate a path form with a fixed seed. No later observation is an input. */
export function simulate(
  signal: Signal,
  params: Params,
  form: PathForm,
  hours: number,
  label: string,
  count = 2000
): Paths {
  assert(Number.isInteger(hours) && hours >= 1 && hours <= 335 && count >= 2 && count % 2 === 0);
  const width = hours + 1;
  const moves = new Float64Array(count * width);
  const { sizes, update: u } = signal;
  if (!sizes.length) return { moves, count, hours };
  const random = generator(`paths/${label}`);
  const { fresh, stale } = params.state;
  const pull = form === 'reversion' ? params.reversion.speed / u : 0;
  const gap = signal.level - signal.z;
  for (let p = 0; p < count; p += 2) {
    let a = 0,
      b = 0,
      lastA = signal.last,
      lastB = signal.last,
      active = signal.age === 0;
    for (let h = 1; h <= hours; h++) {
      const cell = active ? fresh : stale;
      active = random() < (form === 'state' ? cell.update : u);
      if (active) {
        const size = sizes[Math.floor(random() * sizes.length)];
        const v = random();
        const repeat = form === 'state' ? cell.repeat : 0.5;
        // With no known direction, or without memory, the coin decides the sign itself.
        const refA = form === 'state' && lastA ? lastA : 1,
          refB = form === 'state' && lastB ? lastB : 1;
        const signA = v < (form === 'state' && !lastA ? 0.5 : repeat) ? refA : -refA;
        const signB = 1 - v <= (form === 'state' && !lastB ? 0.5 : repeat) ? refB : -refB;
        a += signA * size + pull * (gap - a);
        b += signB * size + pull * (gap - b);
        lastA = signA as Signal['last'];
        lastB = signB as Signal['last'];
      }
      moves[p * width + h] = a;
      moves[(p + 1) * width + h] = b;
    }
  }
  return { moves, count, hours };
}

/** Pool after a log-price change along the constant product, in integer reserves. */
export function shifted({ x, t }: Pool, move: number): Pool {
  assert(Number.isFinite(move) && Math.abs(move) < 20);
  if (move === 0) return { x, t };
  const factor = BigInt(Math.round(Math.exp(move / 2) * SCALE));
  return { x: (x * BigInt(SCALE)) / factor, t: (t * factor) / BigInt(SCALE) };
}

/** Signed 50 bp minimum of a whole sale after pool fee and own impact. */
export function saleMinimum(pool: Pool, held: bigint, depth: Depth) {
  const factor = depth === 50 ? 2n : 1n;
  if (pool.x / factor === 0n || pool.t / factor === 0n) return 0n;
  return priceCohortOrder(
    pool,
    { kind: 'order', side: 'sell', input: held, at: 0, sold: 0n, minimum: 1n, fee: FEE },
    { depth, haircut: 50, sellRate: SELL_RATE }
  ).output;
}

/** Signed 50 bp minimum of a purchase with gross XOR input, after the 0.6% pool fee. */
export function purchaseMinimum(pool: Pool, gross: bigint) {
  const input = (gross * 994n) / 1000n;
  assert(input > 0n);
  return priceCohortOrder(
    pool,
    { kind: 'order', side: 'buy', input, at: 0, sold: 0n, minimum: 1n, fee: FEE },
    { depth: 100, haircut: 50, sellRate: SELL_RATE }
  ).output;
}

/** The standing 5% whole-sale impact limit. */
export const legalSale = (pool: Pool, held: bigint, depth: Depth) => 19n * held <= pool.t / (depth === 50 ? 2n : 1n);

/** Highest log-price move at which the sale minimum still reaches `target`, and the
 * lowest move at which the impact limit still allows the sale. */
export function saleBounds(quote: Pool, held: bigint, depth: Depth, target: bigint) {
  assert(held > 0n && target > 0n);
  const search = (accept: (move: number) => boolean, low: number, high: number) => {
    // `low` accepts and `high` rejects.
    let a = low,
      b = high;
    for (let i = 0; i < 60; i++) {
      const mid = (a + b) / 2;
      if (accept(mid)) a = mid;
      else b = mid;
    }
    return a;
  };
  const reaches = (move: number) => saleMinimum(shifted(quote, move), held, depth) >= target;
  const legal = (move: number) => legalSale(shifted(quote, move), held, depth);
  const top = !reaches(-6) ? -Infinity : reaches(6) ? 6 : search(reaches, -6, 6);
  const floor = legal(-6) ? -6 : !legal(6) ? Infinity : -search((m) => legal(-m), -6, 6);
  return { top, floor };
}

/** Lowest executable move of every path (the best signed minimum that would also
 * fill), NaN when no legal sale fills. The hour profile buys at the next book and
 * needs the following book to honour the signature. */
export function bestMoves({ moves, count, hours }: Paths, floor: number, profile: Profile) {
  const width = hours + 1,
    first = profile === 'hour' ? 2 : 1;
  const best = new Float64Array(count).fill(NaN);
  for (let p = 0; p < count; p++) {
    let low = Infinity;
    for (let s = p * width + first; s < p * width + hours; s++) {
      const z = moves[s];
      if (z < low && z >= floor && (profile === 'prompt' || moves[s + 1] <= z)) low = z;
    }
    if (low < Infinity) best[p] = low;
  }
  return best;
}

export type SaleQuery = {
  history: History;
  quote: Pool;
  /** Integer DAI to sell. */
  held: bigint;
  /** Whole hours to the end of the session. */
  hours: number;
  depth: Depth;
  profile: Profile;
  /** Integer XOR targets for the signed minimum. */
  targets: readonly bigint[];
  params: Params;
  form: Form;
  /** Stable text, for example the decision time. Equal labels give equal draws. */
  label: string;
  count?: number;
};

const share = (values: Float64Array, test: (v: number, p: number) => boolean) => {
  let n = 0;
  for (let p = 0; p < values.length; p++) n += Number(test(values[p], p));
  return (n + 1) / (values.length + 2);
};

/** Chance that a held lot reaches each target before expiry with a signature that
 * fills, and quantiles of its best executable signed minimum in integer XOR. The
 * calibrated form recalibrates the probabilities. Its quantiles are the walk's. */
export function saleForecast(q: SaleQuery) {
  const signal = observe(q.history, q.quote);
  const paths = simulate(signal, q.params, q.form === 'calibrated' ? 'walk' : q.form, q.hours, q.label, q.count);
  return { signal, ...pathForecast(q, signal, paths) };
}

/** Reuse simulated paths across depths, delays, lots and targets. */
export function pathForecast(
  q: Pick<SaleQuery, 'quote' | 'held' | 'depth' | 'profile' | 'targets' | 'params' | 'form'>,
  signal: Signal,
  paths: Paths
) {
  const { floor } = saleBounds(q.quote, q.held, q.depth, 1n);
  const best = bestMoves(paths, floor, q.profile);
  const width = paths.hours + 1;
  const adjust = (p: number) => (q.form === 'calibrated' ? calibrate(p, signal, q.params.calibration.passage) : p);
  const filled = (p: number) => q.profile === 'prompt' || paths.moves[p * width + 1] >= 0;
  const passage = q.targets.map((target) => {
    const { top } = saleBounds(q.quote, q.held, q.depth, target);
    const hit = (v: number) => v <= top;
    return {
      /** Lot already held. */
      held: adjust(share(best, hit)),
      /** Purchase signed now fills and the lot later reaches the target. */
      joint: share(best, (v, p) => filled(p) && hit(v)),
    };
  });
  const minimum = (move: number) => (Number.isNaN(move) ? 0n : saleMinimum(shifted(q.quote, move), q.held, q.depth));
  // Larger moves mean smaller proceeds. An unsellable path ranks last.
  const order = weightedQuantiles(Array.from(best, (v) => (Number.isNaN(v) ? -Infinity : -v)));
  return { passage, quantiles: order.map((v) => (v === -Infinity ? 0n : minimum(-v))), levels: LEVELS };
}

export type EntryQuery = Omit<SaleQuery, 'held'> & {
  /** Gross XOR of the proposed purchase. The lot is its signed DAI minimum. */
  gross: bigint;
};

/** Everything a policy needs before signing a purchase: the chance that the quoted
 * DAI amount survives, the chance that the lot then reaches each target, and both. */
export function entryForecast(q: EntryQuery) {
  const held = purchaseMinimum(q.quote, q.gross);
  const { signal, passage, quantiles, levels } = saleForecast({ ...q, held });
  const fill = q.profile === 'prompt' ? 1 : purchaseSurvival(signal, q.params, q.form);
  return {
    signal,
    held,
    fill,
    passage: passage.map((p) => {
      const joint = q.form === 'calibrated' ? fill * p.held : Math.min(fill, p.joint);
      return { joint, afterFill: fill > 0 ? joint / fill : 0 };
    }),
    quantiles,
    levels,
  };
}
