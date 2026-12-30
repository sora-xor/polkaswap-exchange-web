/** Distribution of spendable XOR by a wallet's assigned first quote time.
 * Call rotationEquity once per paired schedule, using its original seed.
 */
import { cohortTime } from './smart-cohort-clock';
import { cohortComparison, type WalletRow } from './smart-cohort-metrics';
import { units, xor } from './smart-validation-replay';

/** Difference between maximum and minimum for a nonempty set of exact balances. */
function range(cash: readonly bigint[]) {
  const low = cash.reduce((a, b) => (a < b ? a : b));
  const high = cash.reduce((a, b) => (a > b ? a : b));
  return high - low;
}

/** Rank both arms by the same initial assignment, including refused starts at zero.
 * Ranks describe scheduled quotes. Delays can change actual execution order.
 * Each unordered pair has equal weight within each start. A solo wallet has no
 * pairs. Compute changes before truncating means to one XOR base unit.
 */
export function rotationEquity(fixed: readonly WalletRow[], rotated: readonly WalletRow[], seed: number) {
  // Validates all amounts, outcomes, identifiers and matched calendars before pairing by index.
  const { baseline, candidate } = cohortComparison(fixed, rotated);
  const { scenario, grants: starts, walletsPerGrant: walletsPerStart } = baseline;
  const ordered = (rows: readonly WalletRow[]) =>
    [...rows].sort((a, b) => a.startMs - b.startMs || a.wallet - b.wallet);
  const next = ordered(rotated);
  const paired = ordered(fixed).map((row, i) => ({
    fixed: row,
    rotated: next[i],
    offset: cohortTime('mixed', 'spread', seed, row.wallet, row.startMs).offsetMs,
  }));
  const pairs = (n: number) => (n * (n - 1)) / 2;
  const groups = Array.from(Map.groupBy(paired, (r) => r.fixed.startMs).values());
  let tiedPairs = 0,
    startsWithTies = 0;
  for (const group of groups) {
    group.sort((a, b) => a.offset - b.offset || a.fixed.wallet - b.fixed.wallet);
    const times = Map.groupBy(group, (r) => r.offset);
    if (times.size < group.length) startsWithTies++;
    for (const common of times.values()) tiedPairs += pairs(common.length);
  }

  const measure = (arm: 'fixed' | 'rotated', metrics: typeof baseline) => {
    const ranks = Array.from({ length: walletsPerStart }, (_, i) => ({
      rank: i + 1,
      paths: starts,
      eligible: 0,
      cash: 0n,
      wins: 0,
      losses: 0,
      fills: 0,
      failures: 0,
      idle: 0,
      worstDrawdownBps: 0,
    }));
    let ranges = 0n,
      gaps = 0n;
    for (const group of groups) {
      const outcomes = group.map((r) => units(r[arm].cashXor));
      ranges += range(outcomes);
      for (const [i, pair] of group.entries()) {
        const row = pair[arm],
          rank = ranks[i],
          cash = outcomes[i];
        rank.cash += cash;
        rank.eligible += Number(row.accepted);
        rank.wins += Number(cash > 0n);
        rank.losses += Number(cash < 0n);
        rank.fills += row.fills;
        rank.failures += row.failures;
        rank.idle += Number(row.accepted && !row.fills && !row.failures && !row.pending);
        rank.worstDrawdownBps = Math.max(rank.worstDrawdownBps, row.drawdownBps);
        for (let j = 0; j < i; j++) {
          const difference = cash - outcomes[j];
          gaps += difference < 0n ? -difference : difference;
        }
      }
    }
    const totals = ranks.map((r) => r.cash);
    return {
      ranks,
      ranges,
      gaps,
      firstMinusLast: totals[0] - totals.at(-1)!,
      rankRange: range(totals),
      majorityLosingPositiveStarts: metrics.winningGrants.filter((g) => 2 * g.losingWallets > walletsPerStart).length,
    };
  };
  const before = measure('fixed', baseline),
    after = measure('rotated', candidate);
  const mean = (total: bigint) => xor(total / BigInt(starts));
  const pairCount = BigInt(starts) * BigInt(pairs(walletsPerStart));
  const summarize = (r: typeof before, prior?: typeof before) => ({
    meanRangeXor: mean(r.ranges - (prior?.ranges ?? 0n)),
    meanPairGapXor: pairCount ? xor((r.gaps - (prior?.gaps ?? 0n)) / pairCount) : null,
    firstMinusLastXor: mean(r.firstMinusLast - (prior?.firstMinusLast ?? 0n)),
    rankRangeXor: mean(r.rankRange - (prior?.rankRange ?? 0n)),
    majorityLosingPositiveStarts: r.majorityLosingPositiveStarts - (prior?.majorityLosingPositiveStarts ?? 0),
  });
  const report = (r: typeof before) => ({
    ...summarize(r),
    ranks: r.ranks.map(({ cash, ...rest }) => ({ ...rest, totalCashXor: xor(cash), meanCashXor: mean(cash) })),
  });
  return {
    scenario,
    seed,
    starts,
    walletsPerStart,
    startsWithTies,
    tiedPairs,
    fixed: report(before),
    rotated: report(after),
    delta: summarize(after, before),
  };
}
