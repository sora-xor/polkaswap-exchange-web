/** Separate hindsight-only exit diagnostic. Run inside the private
 * calibration snapshot with the completed replay archive as sole argument.
 * This module is never loaded by a decision or by the trial runner. */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { cohortPanels } from './smart-cohort-panels';
import { firstExit } from './smart-first-group-exits';
import { auditedFirstRuns } from './smart-first-group-report';

type Run = ReturnType<typeof auditedFirstRuns>[number];
type Market = Parameters<typeof firstExit>[1];

/** Fraction of feasible versus infeasible pairs ranked correctly within
 * one group. Give tied scores half credit and never pair different dates. */
export function withinGroupRank(rows: { feasible: boolean; score: bigint }[]) {
  const wins = rows.filter((r) => r.feasible);
  const losses = rows.filter((r) => !r.feasible);
  if (!wins.length || !losses.length) return null;
  let correct = 0;
  for (const a of wins) for (const b of losses) correct += a.score > b.score ? 1 : a.score === b.score ? 0.5 : 0;
  return correct / (wins.length * losses.length);
}

/** Isolate each quote in the absence of competing orders and count
 * groups only once, even when several quotes could have been profitable. */
export function reviewIdle(runs: Run[], markets: ReadonlyMap<number, Market>) {
  const rows = runs.flatMap(({ control, record }) => {
    assert.equal(record.kind, 'primary');
    const offers = Map.groupBy(record.observed, (c) => c.startMs);
    return control.replay.outcomes.flatMap((g) => {
      if (!g.rows[0].accepted || g.traces.length) return [];
      const market = markets.get(g.startMs);
      assert(market);
      const probes = (offers.get(g.startMs) ?? []).map((p) => {
        const exit = firstExit(p, market, control);
        const { full, half } = p.forecast;
        const score = BigInt(Math.min(full.winBps, half.winBps));
        return { action: p.action, enter: p.forecast.enter, score, feasible: exit.status === 'profitable', ...exit };
      });
      return [{ startMs: g.startMs, probes, rank: withinGroupRank(probes) }];
    });
  });
  const summarize = (groups: typeof rows) => {
    const proposals = groups.flatMap((g) => g.probes);
    const any = (test: (p: (typeof proposals)[number]) => boolean) => groups.filter((g) => g.probes.some(test)).length;
    const profitable = (p: (typeof proposals)[number]) => p.status === 'profitable';
    const first = groups.filter((g) => g.probes.length && profitable(g.probes[0])).length;
    const feasible = any(profitable);
    const ranks = groups.flatMap((g) => (g.rank === null ? [] : [g.rank]));
    return {
      groups: groups.length,
      rankableGroups: ranks.length,
      meanWithinGroupRank: ranks.length ? ranks.reduce((a, b) => a + b, 0) / ranks.length : null,
      withoutProbe: groups.filter((g) => !g.probes.length).length,
      atLeastOneFill: any((p) => p.status === 'open' || profitable(p)),
      saleMinimumCoveredCosts: any((p) => p.quoteSlots > 0),
      executableProfit: feasible,
      profitableAtFirst: first,
      onlyLater: feasible - first,
      withModelOpportunity: any((p) => p.enter && profitable(p)),
      probes: proposals.length,
      missedBuys: proposals.filter((p) => p.status === 'failed').length,
      noSale: proposals.filter((p) => p.status === 'open').length,
      profitable: proposals.filter(profitable).length,
      profitablePass: proposals.filter((p) => p.action === 'pass' && profitable(p)).length,
      profitableWatch: proposals.filter((p) => p.action === 'watch' && profitable(p)).length,
    };
  };
  return {
    ...summarize(rows),
    byStart: Array.from(
      Map.groupBy(rows, (r) => r.startMs),
      ([startMs, group]) => ({ startMs, ...summarize(group) })
    ),
  };
}

/** Only run on a fully audited archive, using the two pinned panels. */
export function firstReview(source: string) {
  const runs = auditedFirstRuns(source).filter((r) => r.record.kind === 'primary');
  const markets = new Map(
    cohortPanels()
      .grants.filter((g) => !g.phase)
      .map((g) => [g.startMs, g.market])
  );
  const book = (carry: boolean) =>
    reviewIdle(
      runs.filter((r) => r.control.replay.carry === carry),
      markets
    );
  return { ordinary: book(false), persistent: book(true) };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3);
  process.stdout.write(JSON.stringify(firstReview(process.argv[2]), null, 2) + '\n');
}
