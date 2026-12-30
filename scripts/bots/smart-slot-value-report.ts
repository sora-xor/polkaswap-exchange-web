/** Rebuild the shared-slot evidence from a replay directory or .ndjson.gz.
 * Pass --pack DIRECTORY to write the archive to stdout. */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { summarizeAdmissions } from './smart-admission-economics';
import { cohortComparison } from './smart-cohort-metrics';
import { displacementAttribution } from './smart-displacement-attribution';
import { slotConflict } from './smart-displacement-scores';
import { firstGroups } from './smart-first-group-metrics';
import { packSecond } from './smart-second-entry-report';
import { auditedValueRuns } from './smart-slot-value-audit';
import { realizedSlots, slotScores } from './smart-slot-value-scores';
import { units, xor } from './smart-validation-replay';

type Run = ReturnType<typeof auditedValueRuns>[number];
type Arm = 'model' | 'rollingBid';

/** Count actual actions once, even when multiple proposals were evaluated. */
export function valueDecisions(runs: readonly Run[], arm: Arm) {
  const choices = runs.flatMap((r) => r[arm].choices);
  const reasons = ['history', 'recovery', 'cash', 'unsupported', 'displaced', 'unpriced', 'reserve', 'enter'] as const;
  const counts = Object.fromEntries(
    reasons.map((reason) => [reason, choices.filter((c) => c.forecast.reason === reason).length])
  ) as Record<(typeof reasons)[number], number>;
  assert.equal(
    Object.values(counts).reduce((a, b) => a + b, 0),
    choices.length
  );
  const additions = runs.flatMap((r) => r[arm].probes.filter((p) => p.added).map((p) => ({ r, p })));
  assert.equal(counts.enter, additions.length);
  const conflicts = additions.flatMap(({ r, p }) => slotConflict(r.control, r[arm].trial, p) ?? []);
  return {
    proposals: choices.length,
    ...counts,
    noHistoricalUses: choices.filter((c) => c.forecast.reason === 'enter' && !c.forecast.uses).length,
    noFreshWallets: choices.filter((c) => c.forecast.reason === 'enter' && !c.forecast.remaining).length,
    blockedWatches: conflicts.length,
    peerWatches: conflicts.filter((c) => c.peer).length,
  };
}

/** Reconcile all trades at the wallet level. Delete the strongest whole
 * calendar date across all repeats, holding subsequent predictions fixed. */
function summarize(runs: Run[], arm: Arm) {
  const pairs = runs.map((r) => ({ control: r.control, active: r[arm].trial, action: r[arm] }));
  const economics = summarizeAdmissions(pairs);
  const attribution = displacementAttribution(pairs);
  const groups = firstGroups(pairs);
  const decisions = valueDecisions(runs, arm);
  const { before, after } = economics;
  const delta = units(after.totalCashXor) - units(before.totalCashXor);
  const a = attribution.all;
  assert.equal(units(a.deltaXor), delta);
  assert.equal(a.orders, decisions.enter);
  assert.equal(after.cycles - before.cycles, a.closed + a.otherCyclesDelta + a.spilloverCyclesDelta);
  assert.equal(
    after.failures - before.failures,
    a.failedBuys + a.failedSales + a.otherFailuresDelta + a.spilloverFailuresDelta
  );
  const starts = after.starts.map(({ startMs, paths, totalCashXor }, i) => {
    const b = before.starts[i];
    assert(startMs === b.startMs && paths === b.paths);
    return { startMs, paths, change: units(totalCashXor) - units(b.totalCashXor) };
  });
  const best = starts.reduce((a, b) => (a.change >= b.change ? a : b));
  const prior = summarizeAdmissions(runs.map((r) => ({ control: r.prior.trial, active: r[arm].trial })));
  return {
    economics,
    attribution,
    decisions,
    idleGroups: groups.idle.idleAfter + groups.trading.idleAfter,
    activated: groups.idle.activated,
    profitable: groups.idle.profitable,
    idleWithoutBestXor: groups.idle.meanDeltaWithoutBestXor,
    meanDeltaXor: xor(delta / BigInt(after.paths)),
    meanDeltaWithoutBestXor: xor((delta - best.change) / BigInt(after.paths - best.paths)),
    bestStartMs: best.startMs,
    starts: starts.map(({ startMs, change }) => ({ startMs, deltaXor: xor(change) })),
    vsDisplacement: {
      totalXor: xor(units(after.totalCashXor) - units(prior.before.totalCashXor)),
      higherCash: prior.criteria.moreCash,
      identical: runs.filter((r) => JSON.stringify(r.prior.trial.replay) === JSON.stringify(r[arm].trial.replay))
        .length,
    },
  };
}

/** Keep the clock stresses and overlapping calendar out of the primary totals. */
function diagnostic(r: Run) {
  const rows = (trial: Run['control']) => trial.replay.outcomes.flatMap((g) => g.rows);
  const compare = (arm: Arm) => {
    const action = r[arm];
    const { delta, cash } = cohortComparison(rows(r.control), rows(action.trial));
    const { all, idle } = displacementAttribution([{ control: r.control, action }]);
    assert.equal(delta.totalCashXor, all.deltaXor);
    return { delta, cash, attribution: all, idleGains: idle.positiveLotAndGroup, decisions: valueDecisions([r], arm) };
  };
  return {
    kind: r.kind,
    users: r.control.replay.schedule.users,
    model: compare('model'),
    rollingBid: compare('rollingBid'),
    scores: slotScores([r]).all,
    realized: realizedSlots([r]).all,
  };
}

/** The repeated-opportunity diagnostic is excluded from the joint decision. */
export function valueReport(source: string) {
  const runs = auditedValueRuns(source);
  const book = (carry: boolean) => {
    const set = runs.filter((r) => r.control.replay.carry === carry);
    const main = set.filter((r) => r.kind === 'primary');
    return {
      matchedGrants: main.reduce((n, r) => n + r.blocked.replay.outcomes.length, 0),
      model: summarize(main, 'model'),
      rollingBid: summarize(main, 'rollingBid'),
      scores: slotScores(main),
      realized: realizedSlots(main),
      diagnostics: set.filter((r) => r.kind !== 'primary').map(diagnostic),
    };
  };
  const ordinary = book(false),
    persistent = book(true);
  const tradingImproved = [ordinary, persistent].every(
    (b) => b.model.economics.passed === 24 && b.model.attribution.idle.positiveLotAndGroup > 0
  );
  return { tradingImproved, ordinary, persistent };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 2 && args[0] === '--pack') process.stdout.write(packSecond(args[1]));
  else {
    assert(args.length === 1);
    process.stdout.write(JSON.stringify(valueReport(args[0]), null, 2) + '\n');
  }
}
