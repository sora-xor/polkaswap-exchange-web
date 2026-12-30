/**
 * Offline paired moving-block sensitivity for Smart. Supply consecutive, disjoint
 * 336-hour grants via pairedGrantBootstrap(rows), including all-cash refusals.
 *
 * Blocks follow Künsch (1989), https://doi.org/10.1214/aos/1176347265. No circular
 * wrap: each uninterrupted panel is resampled separately and retains its length.
 * Short panels and edge weighting can materially affect drawdown estimates
 * (Dichtl et al., 2026, https://doi.org/10.1016/j.jempfin.2026.101738).
 * Percentiles describe resampled histories. They cannot bound unobserved losses,
 * correct policy selection or create independent evidence from overlapping starts.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const GRANT_MS = 336 * 3_600_000;
const UINT32_RANGE = 2 ** 32;

/** Dimensionless statistics only. Token balances and fee debits must already be settled by the replay. */
export interface GrantResult {
  /** Fee-net terminal marked equity divided by starting equity, minus one. */
  netReturn: number;
  /** Largest peak-to-subsequent-trough fractional decline inside the grant, including the initial mark. */
  maxDrawdown: number;
}

/** Both policies see the same market, timing and fees. An uninvested grant has two zero statistics. */
export interface PairedGrant {
  panel: string;
  startMs: number;
  candidate: GrantResult;
  baseline: GrantResult;
}

/** Block lengths count complete grants. Length one preserves only within-grant dependence. */
export interface GrantBootstrapOptions {
  seed?: number;
  replications?: number;
  blockLengths?: readonly number[];
}

/** Each reset grant carries equal weight, including refusals and idle launches. */
export interface GrantMetrics {
  meanNetReturn: number;
  /** Unconditional first lower partial moment at zero, expressed as a positive loss. */
  meanDownside: number;
  lossRate: number;
  meanDrawdown: number;
  /** Worst single grant. No equity or peak carries over into a new grant. */
  maxDrawdown: number;
}

/** Descriptive empirical quantiles. Null endpoints mean no block could be redrawn. */
export interface BootstrapBand {
  p025: number | null;
  p50: number | null;
  p975: number | null;
  /** True when there was no variation across all draws, even if other metrics varied. */
  degenerate: boolean;
}

type Bands = Record<keyof GrantMetrics, BootstrapBand>;
type Comparison<T> = { candidate: T; baseline: T; improvement: T };

/** The observed contiguous span is also the resampling stratum. */
interface Run {
  panel: string;
  startMs: number;
  grants: number;
}

/** One draw takes size adjacent grants starting at one of choices offsets within a run. */
interface Block {
  first: number;
  size: number;
  choices: number;
}

/** Reject pseudo-replication, malformed rates, and misordered calendar periods before drawing. */
function contiguousRuns(rows: readonly PairedGrant[]): Run[] {
  assert(rows.length > 0, 'Expected at least one complete paired grant');
  const runs: Run[] = [];
  let next = 0;
  for (const { panel, startMs, candidate, baseline } of rows) {
    assert(typeof panel === 'string' && panel.trim().length, 'Missing grant panel');
    assert(Number.isSafeInteger(startMs) && Number.isSafeInteger(startMs + GRANT_MS), 'Invalid grant start');
    assert(startMs >= next, 'Expected ordered, non-overlapping 336-hour grants');
    for (const result of [candidate, baseline]) {
      assert(result && Number.isFinite(result.netReturn) && result.netReturn >= -1, 'Invalid normalized net return');
      assert(
        Number.isFinite(result.maxDrawdown) && result.maxDrawdown >= 0 && result.maxDrawdown <= 1,
        'Invalid normalized drawdown'
      );
    }
    const run = runs.at(-1);
    if (run && run.panel === panel && next === startMs) run.grants++;
    else runs.push({ panel, startMs, grants: 1 });
    next = startMs + GRANT_MS;
  }
  return runs;
}

/** Seed each block length separately so adding a sensitivity leaves prior draws unchanged. */
function sampler(seed: number, length: number) {
  let words = Buffer.alloc(0);
  let counter = 0;
  return (choices: number) => {
    // Reject the incomplete last interval before mapping 32-bit words to block starts.
    const limit = UINT32_RANGE - (UINT32_RANGE % choices);
    for (;;) {
      if (!words.length) words = createHash('sha256').update(`smart-grants:${seed}:${length}:${counter++}`).digest();
      const word = words.readUInt32BE();
      words = words.subarray(4);
      if (word < limit) return word % choices;
    }
  };
}

/**
 * Define valid starts inside each run. For the residual block
 * use every valid start of its own shorter length, so neither edge is preferred.
 * If the full run fits in one block its only possible draw is itself.
 */
function plan(runs: Run[], length: number): Block[] {
  const blocks: Block[] = [];
  let first = 0;
  for (const { grants } of runs) {
    for (let left = grants; left > 0; left -= length) {
      const size = Math.min(length, left);
      blocks.push({ first, size, choices: grants - size + 1 });
    }
    first += grants;
  }
  return blocks;
}

/** Draw entire pairs with replacement, retaining original time order within each block. */
function draw(rows: readonly PairedGrant[], blocks: Block[], choose: (n: number) => number): PairedGrant[] {
  const sample: PairedGrant[] = [];
  for (const { first, size, choices } of blocks) {
    const start = first + (choices === 1 ? 0 : choose(choices));
    for (let j = 0; j < size; j++) sample.push(rows[start + j]);
  }
  return sample;
}

/** Compute worst drawdown on each replay before taking the paired difference of maxima. */
function compare(rows: readonly PairedGrant[]): Comparison<GrantMetrics> {
  const metrics = (side: 'candidate' | 'baseline'): GrantMetrics => {
    let net = 0;
    let downside = 0;
    let losses = 0;
    let totalDD = 0;
    let worst = 0;
    for (const row of rows) {
      const { netReturn, maxDrawdown } = row[side];
      net += netReturn;
      downside += Math.max(0, -netReturn);
      if (netReturn < 0) losses++;
      totalDD += maxDrawdown;
      worst = Math.max(worst, maxDrawdown);
    }
    assert(Number.isFinite(net), 'Overflow in normalized net return');
    return {
      meanNetReturn: net / rows.length,
      meanDownside: downside / rows.length,
      lossRate: losses / rows.length,
      meanDrawdown: totalDD / rows.length,
      maxDrawdown: worst,
    };
  };
  const candidate = metrics('candidate');
  const baseline = metrics('baseline');
  return {
    candidate,
    baseline,
    improvement: {
      meanNetReturn: candidate.meanNetReturn - baseline.meanNetReturn,
      meanDownside: baseline.meanDownside - candidate.meanDownside,
      lossRate: baseline.lossRate - candidate.lossRate,
      meanDrawdown: baseline.meanDrawdown - candidate.meanDrawdown,
      maxDrawdown: baseline.maxDrawdown - candidate.maxDrawdown,
    },
  };
}

/** Empirical inverse CDF (nearest rank) keeps endpoints on observed draws, even for discrete losses. */
function bands(samples: Comparison<GrantMetrics>[], side: keyof Comparison<GrantMetrics>): Bands {
  const band = (metric: keyof GrantMetrics): BootstrapBand => {
    const values = samples.map((sample) => sample[side][metric]).sort((a, b) => a - b);
    const percentile = (k: number) => values[Math.ceil((values.length * k) / 40) - 1] ?? null;
    return {
      p025: percentile(1),
      p50: percentile(20),
      p975: percentile(39),
      degenerate: values[0] === values.at(-1),
    };
  };
  return {
    meanNetReturn: band('meanNetReturn'),
    meanDownside: band('meanDownside'),
    lossRate: band('lossRate'),
    meanDrawdown: band('meanDrawdown'),
    maxDrawdown: band('maxDrawdown'),
  };
}

/**
 * Estimate paired differences within each resampled calendar. Positive improvement
 * favors the candidate for every metric. Never discard flat, tied or loss-free
 * draws: diagnostics count them and they stay in all percentile denominators.
 */
export function pairedGrantBootstrap(rows: readonly PairedGrant[], options: GrantBootstrapOptions = {}) {
  const { seed = 20261218, replications = 10000, blockLengths = [1, 2, 3, 4] } = options;
  assert(Number.isInteger(seed) && seed >= 0 && seed < UINT32_RANGE, 'Expected a uint32 seed');
  assert(Number.isInteger(replications) && replications >= 2 && replications <= 100000, 'Invalid replication count');
  assert(
    Array.isArray(blockLengths) &&
      blockLengths.length > 0 &&
      new Set(blockLengths).size === blockLengths.length &&
      Array.from(blockLengths).every((value) => Number.isSafeInteger(value) && value > 0),
    'Expected distinct positive integer block lengths'
  );
  const runs = contiguousRuns(rows);
  const sensitivity = blockLengths.map((blockLength) => {
    const blocks = plan(runs, blockLength);
    const fixedGrants = blocks.reduce((acc, block) => acc + (block.choices === 1 ? block.size : 0), 0);
    // Distinct index sequences can still have identical returns or drawdowns.
    const possibleSequences = blocks.reduce((count, block) => count * BigInt(block.choices), 1n).toString();
    const choose = sampler(seed, blockLength);
    const samples: Comparison<GrantMetrics>[] = [];
    const diagnostics = { originalOrder: 0, allFlat: 0, noPairDifference: 0, noCandidateLoss: 0, noBaselineLoss: 0 };
    if (fixedGrants < rows.length) {
      for (let i = 0; i < replications; i++) {
        const sample = draw(rows, blocks, choose);
        const result = compare(sample);
        samples.push(result);
        if (sample.every((row, j) => row === rows[j])) diagnostics.originalOrder++;
        if (
          sample.every(
            ({ candidate: c, baseline: b }) => c.netReturn === b.netReturn && c.maxDrawdown === b.maxDrawdown
          )
        )
          diagnostics.noPairDifference++;
        if (!result.candidate.lossRate) diagnostics.noCandidateLoss++;
        if (!result.baseline.lossRate) diagnostics.noBaselineLoss++;
        if (
          sample.every(
            ({ candidate: c, baseline: b }) => !c.netReturn && !b.netReturn && !c.maxDrawdown && !b.maxDrawdown
          )
        )
          diagnostics.allFlat++;
      }
    }
    return {
      blockLength,
      possibleSequences,
      fixedGrants,
      resampledGrants: rows.length - fixedGrants,
      draws: samples.length,
      diagnostics,
      candidate: bands(samples, 'candidate'),
      baseline: bands(samples, 'baseline'),
      improvement: bands(samples, 'improvement'),
    };
  });
  return {
    method: 'paired-noncircular-moving-block' as const,
    grantHours: 336,
    grants: rows.length,
    runs,
    seed,
    replications,
    point: compare(rows),
    sensitivity,
  };
}
