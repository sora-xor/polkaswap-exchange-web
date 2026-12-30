/**
 * Anytime-valid conclusions about two frozen policies, one value per calendar start and liquidity book.
 *
 * D is the challenger's mean spendable XOR per approved wallet session minus the comparator's, over all
 * wallets, seeds and depths of one start. Two claims are tested after every start.
 *
 * Gain. "The average expected D so far is above zero" is claimed when
 *
 *   G(n) = product over i of (1 + D_i / B) >= 1 / alpha   in every book at the same look.
 *
 * B is the most that a session can lose under the frozen rules, so D_i >= -B holds by construction. Nothing is
 * cut: a rare large loss counts in full. G is the money of somebody who starts with one unit and earns the
 * study's gains on a stake of B.
 *
 * Dismissal. "In at least one book, the average expected gain is below m" is claimed when the mean of
 *
 *   L(n) = average over s in {1/4, 1/2, 3/4, 1} of  product over i of (1 + s (m - min(D_i, U)) / (U - m))
 *
 * over the two books reaches 1 / alpha. Losses count in full. Gains count up to U, so the claim is about gains
 * cut at U. Only this side needs a cut, because no rule limits a gain.
 *
 * Why this is valid. Let y_i >= -1 be the bracket without its stake and mu_i its mean given everything before
 * start i. The product of (1 + s y_i) / (1 + s mu_i) is a nonnegative martingale with mean 1. Because
 * 1 + u <= exp(u), the product of (1 + s y_i) is at most that martingale whenever the average of mu_1..mu_n is
 * at most 0. An average of such products is bounded by an average of martingales, which is a martingale. By
 * Ville's inequality the chance that it ever reaches 1 / alpha while the claim is false is at most alpha. For
 * the dismissal, "false" means that both books gain at least m on average, so both products are bounded.
 *
 * The product is the betting construction of Waudby-Smith and Ramdas (JRSS B 86(1), 2024, arXiv:2010.09686).
 * The average ("weak") null follows Choe and Ramdas (Operations Research 72(4), 2024, arXiv:2110.00115).
 *
 * A lost start, which was approved but has no result, still counts. Each test takes the value that is worst for
 * its own claim: -B in G and U in L. Both statistics are then at most what they would have been with the true
 * result, at every look. So the 5% holds for any reason a start was lost, also if somebody gave it up because it
 * went badly. One value cannot serve both claims: -B in L would raise the evidence for a dismissal tenfold.
 *
 * Floats here are statistics. Token totals enter only as integers, in `perSession`.
 */
import assert from 'node:assert/strict';

/** Stakes of the dismissal test, with equal weight. Changing them after the first start voids the guarantee. */
export const STAKES = [0.25, 0.5, 0.75, 1] as const;

export interface Design {
  /** Most that one session can lose under the frozen rules, in base units of XOR. */
  worstLoss: bigint;
  /** Smallest mean gain per session worth having (m). */
  worthwhile: bigint;
  /** Largest mean gain per session that the dismissal test counts for one start (U). */
  gainCap: bigint;
  /** Error rate of each of the two claims. */
  alpha: number;
  /** Approved starts after which the study ends without a claim. */
  horizon: number;
}

/** Mean difference per session of one start in XOR, or null for a lost start. */
export type Value = number | null;

export type Verdict = 'better' | 'dismissed' | 'bound broken' | 'horizon' | 'continue';

function checkDesign({ worstLoss, worthwhile, gainCap, alpha, horizon }: Design) {
  assert(worstLoss > 0n && worthwhile > 0n && worthwhile < gainCap, 'The worthwhile gain must lie below the gain cap');
  assert(alpha > 0 && alpha < 0.5, 'Alpha must lie between 0 and 0.5');
  assert(Number.isSafeInteger(horizon) && horizon > 0, 'The horizon must be a positive number of starts');
}

/** Ratio of base-unit integers as a float, for statistics only. Precision is about 1e-15. */
export function ratio(value: bigint, unit: bigint) {
  assert(unit > 0n);
  return Number((value * 10n ** 15n) / unit) / 1e15;
}

const ONE = 10n ** 18n;

/** Mean difference in XOR per session, from the exact totals of both arms over the same approved sessions. */
export function perSession(challenger: bigint, comparator: bigint, sessions: number) {
  assert(Number.isSafeInteger(sessions) && sessions > 0);
  return ratio(challenger - comparator, ONE * BigInt(sessions));
}

/** Evidence that the average expected value is above `m`, for values that cannot fall below -worst. */
export function gainEvidence(values: readonly Value[], worst: number, m = 0) {
  assert(worst > 0 && m > -worst);
  assert(
    values.every((d) => d === null || (Number.isFinite(d) && d >= -worst)),
    'A value lies below the worst possible loss'
  );
  return values.reduce<number>((wealth, d) => wealth * (1 + ((d ?? -worst) - m) / (worst + m)), 1);
}

/** Evidence that the average expected value, with gains cut at `cap`, is below `m`. */
export function dismissalEvidence(values: readonly Value[], m: number, cap: number) {
  assert(m < cap && values.every((d) => d === null || Number.isFinite(d)));
  let total = 0;
  for (const stake of STAKES)
    total += values.reduce<number>(
      (wealth, d) => wealth * (1 + (stake * (m - Math.min(d ?? cap, cap))) / (cap - m)),
      1
    );
  return total / STAKES.length;
}

/** A rule that takes one more start (one value per stream) and says whether its claim is reached. */
export type Rule = (values: readonly Value[]) => boolean;

/** The gain claim, start by start: every stream needs 1 / alpha at the same look. */
export function gainRule(worst: number, alpha: number): Rule {
  const target = 1 / alpha;
  let wealth: number[] | undefined;
  return (values) => {
    wealth ??= new Array<number>(values.length).fill(1);
    if (values.length !== wealth.length) assert.fail('The number of streams changed');
    // Every stream needs its update, including those after one that missed the target.
    for (let i = 0; i < values.length; i++) {
      const d = values[i];
      assert(d === null || d >= -worst, 'A value lies below the worst possible loss');
      wealth[i] *= 1 + (d ?? -worst) / worst;
    }
    for (let i = 0; i < wealth.length; i++) if (!(wealth[i] >= target)) return false;
    return true;
  };
}

/** The dismissal claim, start by start: the average evidence of the streams needs 1 / alpha. */
export function dismissalRule(m: number, cap: number, alpha: number): Rule {
  const target = 1 / alpha;
  const range = cap - m;
  let wealth: number[] | undefined;
  return (values) => {
    // Keep stream-major order so both the products and their sum round exactly as before.
    wealth ??= new Array<number>(values.length * STAKES.length).fill(1);
    if (values.length * STAKES.length !== wealth.length) assert.fail('The number of streams changed');
    let total = 0;
    for (let i = 0, index = 0; i < values.length; i++) {
      const difference = m - Math.min(values[i] ?? cap, cap);
      for (let k = 0; k < STAKES.length; k++, index++) {
        wealth[index] *= 1 + (STAKES[k] * difference) / range;
        total += wealth[index];
      }
    }
    return total / (values.length * STAKES.length) >= target;
  };
}

/** Root of a decreasing test in `m`: the largest m that the evidence still rejects. */
function largestRejected(rejects: (m: number) => boolean, low: number, high: number) {
  for (let i = 0; i < 60; i++) {
    const m = (low + high) / 2;
    if (rejects(m)) low = m;
    else high = m;
  }
  return low;
}

/**
 * Lower limit in XOR per session: every smaller constant mean is rejected at level alpha. It holds at all
 * looks together. If the expected difference drifts, it bounds the largest running average instead.
 */
export function lowerLimit(values: readonly Value[], worst: number, alpha: number) {
  // The product falls as m rises, because every factor (worst + d) / (worst + m) does.
  // No mean lies below the worst loss, so everything down there counts as rejected.
  return largestRejected(
    (m) => m <= -worst || gainEvidence(values, worst, m) >= 1 / alpha,
    -worst,
    Math.max(0, ...values.map((d) => d ?? 0))
  );
}

/** Upper limit for the mean of gains cut at `cap`. It equals the cap until there is evidence. */
export function upperLimit(values: readonly Value[], cap: number, alpha: number) {
  const low = Math.min(...values.map((d) => d ?? 0), 0) - 1;
  // No mean of values cut at the cap exceeds the cap, so everything from the cap upwards counts as rejected.
  return -largestRejected((m) => -m >= cap || dismissalEvidence(values, -m, cap) >= 1 / alpha, -cap, -low);
}

/**
 * Fewest approved starts with which any test can confirm a mean gain at this error rate and power, when a
 * session can lose `worst`. A policy that earns the same in all but a share p = gain / (gain + worst) of the
 * starts and loses `worst` in the others has mean zero, and shows no loss in n starts with chance (1 - p)^n.
 * A test that confirms the honest policy with the given power confirms this one with chance
 * power * (1 - p)^n, which must not exceed alpha.
 */
export const fewestStarts = (gain: number, worst: number, power = 0.8, alpha = 0.05) =>
  Math.ceil(Math.log(power / alpha) / Math.log1p(gain / worst));

export interface Stream {
  name: string;
  /** `comparator` streams are tested for dismissal. `cash` streams compare the challenger with doing nothing. */
  against: 'comparator' | 'cash';
  /** One value for every approved start in calendar order. None may be left out: a lost start is null. */
  values: readonly Value[];
}

/**
 * One verdict for all streams at the current look. The first verdict other than `continue` is final.
 *
 * `better` needs every stream at once, so it is wrong only if a true "no gain" stream crosses: at most alpha.
 * `dismissed` uses the average evidence of the comparator streams. It fires whenever one of two books alone has
 * twice the needed evidence or both have the needed evidence, and is still wrong with chance at most alpha.
 * `bound broken` means that a value fell below the worst possible loss. For a cash stream the bound was wrong.
 * This is the statistical part only. The predeclared gates apply on top.
 */
export function verdict(streams: readonly Stream[], design: Design): Verdict {
  checkDesign(design);
  const compared = streams.filter((s) => s.against === 'comparator');
  assert(compared.length > 0, 'At least one stream must be against the comparator');
  const starts = streams[0].values.length;
  assert(
    streams.every((s) => s.values.length === starts),
    'Every stream needs the same starts'
  );
  assert(starts <= design.horizon, 'No start may be scored after the horizon');
  const [worst, m, cap] = [design.worstLoss, design.worthwhile, design.gainCap].map((x) => ratio(x, ONE)),
    goal = 1 / design.alpha;
  if (streams.some((s) => s.values.some((d) => d !== null && d < -worst))) return 'bound broken';
  if (streams.every((s) => gainEvidence(s.values, worst) >= goal)) return 'better';
  const against = compared.map((s) => dismissalEvidence(s.values, m, cap));
  if (against.reduce((a, b) => a + b, 0) / against.length >= goal) return 'dismissed';
  return starts === design.horizon ? 'horizon' : 'continue';
}
