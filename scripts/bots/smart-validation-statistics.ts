/**
 * Offline diagnostics for a fixed menu of strategies. Rows must be aligned,
 * nonoverlapping, equal-length periods of unitless excess returns. Include a
 * zero for a refused start that earned nothing. Never pass balances or fees.
 * Neither statistic validates the independence of these observations.
 */
type ReturnMatrix = readonly (readonly number[])[];

const ROUNDING = 16 * Number.EPSILON;
const EULER_MASCHERONI = 0.5772156649015329;

/** Reject missing outcomes instead of silently evaluating different histories. */
function columns(rows: ReturnMatrix): number[][] {
  const count = rows[0]?.length;
  if (rows.length < 4 || !count) throw new RangeError('Expected at least four periods and one strategy');
  for (const row of rows) {
    if (row?.length !== count) throw new RangeError('Unaligned strategy returns');
    for (const value of row) {
      if (!Number.isFinite(value)) throw new RangeError('Nonfinite strategy return');
    }
  }
  return Array.from({ length: count }, (_, i) => rows.map((row) => row[i]));
}

/** Scale before centering to avoid overflow and treat unresolved variation as zero. */
function sample(values: readonly number[]) {
  const scale = values.reduce((largest, value) => Math.max(largest, Math.abs(value)), 0);
  if (!scale || values.length < 2) return null;
  const mean = values.reduce((sum, x) => sum + x / scale, 0) / values.length;
  const centered = values.map((x) => x / scale - mean);
  const squares = centered.reduce((sum, x) => sum + x * x, 0);
  const sd = Math.sqrt(squares / (values.length - 1));
  if (sd <= ROUNDING) return null;
  return { sharpe: mean / sd, deviation: sd * scale, centered, populationSd: Math.sqrt(squares / values.length) };
}

/**
 * Standard normal upper tail for nonnegative x. Use the central series
 * and Laplace's continued fraction in the tail to avoid subtracting from 1.
 * https://dlmf.nist.gov/7.6 and https://dlmf.nist.gov/7.9
 */
function normalTail(x: number): number {
  const density = Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI);
  if (x < 2) {
    let sum = x;
    let term = x;
    for (let k = 3; k <= 65; k += 2) {
      term *= (x * x) / k;
      sum += term;
    }
    return 0.5 - density * sum;
  }
  let fraction = 0;
  for (let k = 100; k > 0; k--) fraction = k / (x + fraction);
  return density / (x + fraction);
}

/** Invert the tail directly. All safe integer trial counts give quantiles below ten. */
function upperQuantile(probability: number): number {
  let lo = 0;
  let hi = 10;
  for (let i = 0; i < 56; i++) {
    const mid = (lo + hi) / 2;
    if (normalTail(mid) > probability) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * Bailey and López de Prado (2014), equation 2, with a zero-skill null.
 * https://www.davidhbailey.com/dhbpapers/deflated-sharpe.pdf
 * Use the unannualized sample Sharpe, empirical skewness and Pearson
 * kurtosis. For multiple trials, identical Sharpes cannot calibrate DSR.
 *
 * The menu size is always shown. Larger independent trial counts penalize
 * selection more for the same measured dispersion. Correlated variants,
 * unrecorded searches and small samples limit how these sensitivity
 * scenarios can be interpreted. They cannot predict live profitability.
 */
export function sharpeDiagnostics(rows: ReturnMatrix, selectedIndex: number, trialCounts: readonly number[] = []) {
  const series = columns(rows);
  if (!Number.isInteger(selectedIndex) || selectedIndex < 0 || selectedIndex >= series.length) {
    throw new RangeError('Invalid strategy index');
  }
  const trialsToCheck = [...new Set([series.length, ...trialCounts])].sort((a, b) => a - b);
  const samples = series.map(sample);
  const sharpes = samples.flatMap((entry) => (entry ? [entry.sharpe] : []));
  const sharpeDispersion = sharpes.length < 2 ? null : (sample(sharpes)?.deviation ?? 0);
  const selected = samples[selectedIndex];
  const sharpe = selected?.sharpe ?? null;
  const z = selected?.centered.map((value) => value / selected.populationSd);
  const skewness = z ? z.reduce((sum, x) => sum + x ** 3, 0) / z.length : null;
  const kurtosis = z ? z.reduce((sum, x) => sum + x ** 4, 0) / z.length : null;

  /** PSR relative to a fixed Sharpe threshold, including both non-normality terms. */
  function probability(benchmark: number | null) {
    if (benchmark === null || sharpe === null || skewness === null || kurtosis === null) return null;
    const skew = skewness * sharpe;
    const tail = ((kurtosis - 1) * sharpe ** 2) / 4;
    const variance = 1 - skew + tail;
    if (variance <= ROUNDING * (1 + Math.abs(skew) + Math.abs(tail))) return null;
    const score = (sharpe - benchmark) * Math.sqrt((rows.length - 1) / variance);
    const tailProbability = normalTail(Math.abs(score));
    return score < 0 ? tailProbability : 1 - tailProbability;
  }

  const sensitivity = trialsToCheck.map((trials) => {
    if (!Number.isSafeInteger(trials) || trials < 1) throw new RangeError('Invalid trial count');
    let expectedMaxSharpe: number | null = null;
    if (trials === 1) expectedMaxSharpe = 0;
    else if (sharpeDispersion) {
      expectedMaxSharpe =
        sharpeDispersion *
        ((1 - EULER_MASCHERONI) * upperQuantile(1 / trials) + EULER_MASCHERONI * upperQuantile(1 / (trials * Math.E)));
    }
    return { trials, expectedMaxSharpe, dsr: probability(expectedMaxSharpe) };
  });
  return {
    periods: rows.length,
    strategies: series.length,
    validStrategies: sharpes.length,
    excludedStrategies: series.length - sharpes.length,
    sharpe,
    skewness,
    kurtosis,
    psr: probability(0),
    sharpeDispersion,
    sensitivity,
  };
}

/** Treat last-bit variation in equivalent rescalings as a tie. */
function tied(a: number, b: number): boolean {
  return Math.abs(a - b) <= ROUNDING * Math.max(1, Math.abs(a), Math.abs(b));
}

/**
 * Combinatorially symmetric cross-validation (CSCV), Bailey et al., §2.
 * https://www.davidhbailey.com/dhbpapers/backtest-prob.pdf
 * Each row is one block. Rank by sample Sharpe in each half independently.
 * Split one vote equally among training winners and use midranks out of
 * sample. A missing test rank never triggers reselection. Count those splits
 * and all median ties as failures in the upper sensitivity bound.
 */
export function cscvDiagnostics(rows: ReturnMatrix) {
  const periods = rows.length;
  if (periods % 2 || periods > 18) throw new RangeError('CSCV requires an even number of periods from 4 to 18');
  const series = columns(rows);
  if (series.length < 2) throw new RangeError('CSCV requires at least two strategies');
  let splits = 0;
  let usableSplits = 0;
  let invalidTrainingRanks = 0;
  let invalidTestRanks = 0;
  let tiedSelections = 0;
  let medianTies = 0;
  let below = 0;
  let at = 0;
  let above = 0;
  let logits = 0;

  /** Record one orientation, excluding unresolved comparisons on either side. */
  function evaluate(training: (number | null)[], testing: (number | null)[]) {
    splits++;
    const trainScores = training.filter((x) => x !== null);
    const testScores = testing.filter((x) => x !== null);
    invalidTrainingRanks += series.length - trainScores.length;
    invalidTestRanks += series.length - testScores.length;
    if (trainScores.length < 2 || testScores.length < 2) return;
    const best = trainScores.reduce((a, b) => Math.max(a, b));
    const winners = training.flatMap((score, i) => (score !== null && tied(score, best) ? [i] : []));
    const selected = winners.map((i) => testing[i]).filter((x) => x !== null);
    if (selected.length !== winners.length) return;
    usableSplits++;
    if (winners.length > 1) tiedSelections++;
    const denominator = testScores.length + 1;
    let belowCount = 0;
    let atCount = 0;
    let logit = 0;
    for (const score of selected) {
      // The 1-based midrank is #lower + (#equal + 1) / 2.
      let rank = 0.5;
      for (const other of testScores) {
        if (tied(score, other)) rank += 0.5;
        else if (other < score) rank++;
      }
      if (rank * 2 < denominator) belowCount++;
      if (rank * 2 === denominator) atCount++;
      logit += Math.log(rank / (denominator - rank));
    }
    if (atCount) medianTies++;
    below += belowCount / winners.length;
    at += atCount / winners.length;
    above += (winners.length - belowCount - atCount) / winners.length;
    logits += logit / winners.length;
  }

  const first = [0];
  /** Anchor one block, then score both directions to reuse each half's estimates. */
  function partitions(start: number) {
    if (first.length === periods / 2) {
      const second = rows.map((_, i) => i).filter((i) => !first.includes(i));
      const scores = (indices: number[]) =>
        series.map((values) => sample(indices.map((i) => values[i]))?.sharpe ?? null);
      const a = scores(first);
      const b = scores(second);
      evaluate(a, b);
      evaluate(b, a);
      return;
    }
    for (let i = start; i <= periods / 2 + first.length; i++) {
      first.push(i);
      partitions(i + 1);
      first.pop();
    }
  }
  partitions(1);
  const belowMedian = usableSplits ? below / usableSplits : null;
  return {
    periods,
    strategies: series.length,
    splits,
    usableSplits,
    excludedSplits: splits - usableSplits,
    invalidTrainingRanks,
    invalidTestRanks,
    tiedSelections,
    medianTies,
    belowMedian,
    atMedian: usableSplits ? at / usableSplits : null,
    aboveMedian: usableSplits ? above / usableSplits : null,
    pbo: belowMedian,
    pboUpper: Math.min(1, (below + at + (splits - usableSplits)) / splits),
    meanLogit: usableSplits ? logits / usableSplits : null,
  };
}
