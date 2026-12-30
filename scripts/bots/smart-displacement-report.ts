/** Build the paired displacement report from a directory or an ordered
 * replay archive. Use --pack DIRECTORY to produce the archive on stdout. */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { summarizeAdmissions } from './smart-admission-economics';
import { cohortComparison } from './smart-cohort-metrics';
import { displacementAttribution } from './smart-displacement-attribution';
import { auditedDisplacement } from './smart-displacement-audit';
import { displacementScores } from './smart-displacement-scores';
import { firstGroups } from './smart-first-group-metrics';
import { packSecond } from './smart-second-entry-report';
import { units, xor } from './smart-validation-replay';

type Run = ReturnType<typeof auditedDisplacement>[number];
type Policy = 'wait' | 'fee' | 'model' | 'slot';

/** Account for decisions actually reached under each policy. Quotes on
 * diverging paths may differ from the mechanical retrospective test. */
function choices(runs: Run[], arm: 'fee' | 'model' | 'slot') {
  const decisions = runs.flatMap((r) =>
    r[arm].choices.map((c, i) => {
      const reason = c.forecast[arm === 'fee' ? 'feeReason' : 'reason'];
      return arm === 'slot' && reason === 'enter' && r.slot.reservations[i].regimes.length ? 'reserved' : reason;
    })
  );
  const count = (name: string) => decisions.filter((k) => k === name).length;
  return {
    proposals: decisions.length,
    history: count('history'),
    recovery: count('recovery'),
    cash: count('cash'),
    unsupported: count('unsupported'),
    displaced: count('displaced'),
    reserved: count('reserved'),
    enter: count('enter'),
  };
}

/** Pair complete calendars and delete one start across all repeated
 * allocations. Reconcile first lots, later orders and indirect changes. */
function pooled(runs: Run[], arm: Policy) {
  const pairs = runs.map((r) => ({ control: r.control, active: r[arm].trial, action: r[arm] }));
  const economics = summarizeAdmissions(pairs);
  const attribution = displacementAttribution(pairs);
  const groups = firstGroups(pairs);
  const decisions = arm === 'wait' ? null : choices(runs, arm);
  const trading = displacementScores(pairs.map(({ control, action }) => ({ control, wait: action }))).trading;
  if (decisions) assert.equal(decisions.enter, attribution.all.orders);
  const { before, after } = economics;
  const delta = units(after.totalCashXor) - units(before.totalCashXor);
  const a = attribution.all;
  assert.equal(delta, units(a.lotXor) + units(a.otherXor) + units(a.spilloverXor));
  assert.equal(after.cycles - before.cycles, a.closed + a.otherCyclesDelta + a.spilloverCyclesDelta);
  assert.equal(
    after.failures - before.failures,
    a.failedBuys + a.failedSales + a.otherFailuresDelta + a.spilloverFailuresDelta
  );
  const dates = after.starts.map(({ startMs, totalCashXor, paths }, i) => {
    const b = before.starts[i];
    assert(b.startMs === startMs && b.paths === paths);
    return { startMs, paths, change: units(totalCashXor) - units(b.totalCashXor) };
  });
  const best = dates.reduce((a, b) => (a.change >= b.change ? a : b));
  return {
    economics,
    attribution,
    decisions,
    trading: {
      orders: trading.proposals,
      blockedWatches: trading.blockedWatches,
      peerWatches: trading.peerWatches,
      blockedAfterForecast: trading.blockedAfterForecast,
      meanGapMs: trading.meanGapMs,
      forecastBusyMs: trading.forecastBusyMs,
      realizedBusyMs: trading.realizedBusyMs,
      paired: trading.paired,
    },
    changed: pairs.filter((p) => JSON.stringify(p.active.replay) !== JSON.stringify(p.control.replay)).length,
    moreCycles: economics.details.filter((d) => d.delta.cycles > 0).length,
    idleGroups: groups.idle.idleAfter + groups.trading.idleAfter,
    activated: groups.idle.activated,
    profitable: groups.idle.profitable,
    idleWithoutBestXor: groups.idle.meanDeltaWithoutBestXor,
    meanDeltaXor: xor(delta / BigInt(after.paths)),
    bestStartMs: best.startMs,
    meanDeltaWithoutBestXor: xor((delta - best.change) / BigInt(after.paths - best.paths)),
    starts: dates.map(({ startMs, change }) => ({ startMs, deltaXor: xor(change) })),
  };
}

/** Do not pool fixed delay profiles or overlapping starts. */
function diagnostic(run: Run) {
  const { control, kind } = run;
  const rows = (t: Run['control']) => t.replay.outcomes.flatMap((g) => g.rows);
  const compare = (arm: Policy) => {
    const action = run[arm];
    const { cash, delta } = cohortComparison(rows(control), rows(action.trial));
    const { all, idle } = displacementAttribution([{ control, action }]);
    assert.equal(delta.totalCashXor, all.deltaXor);
    const { orders, positive, feesRecovered, lotXor, otherXor, spilloverXor } = all;
    return {
      cash,
      delta,
      orders,
      positive,
      feesRecovered,
      lotXor,
      otherXor,
      spilloverXor,
      idleOrders: idle.orders,
      idleGains: idle.positiveLotAndGroup,
      decisions: arm === 'wait' ? null : choices([run], arm),
    };
  };
  const { all } = displacementScores([run]);
  return {
    kind,
    users: control.replay.schedule.users,
    wait: compare('wait'),
    fee: compare('fee'),
    model: compare('model'),
    exploratory: compare('slot'),
    scores: all,
  };
}

/** Score both liquidity models independently. Neither new policy gets to
 * use the reference's future inactivity or the outcomes of these tests. */
export function displacementReport(source: string, slotSource: string) {
  const runs = auditedDisplacement(source, slotSource);
  const book = (carry: boolean) => {
    const all = runs.filter((r) => r.control.replay.carry === carry);
    const primary = all.filter((r) => r.kind === 'primary');
    const fee = pooled(primary, 'fee'),
      model = pooled(primary, 'model'),
      wait = pooled(primary, 'wait');
    const scores = displacementScores(primary);
    assert.equal(scores.all.proposals, wait.attribution.all.orders);
    assert.equal(scores.all.lotXor, wait.attribution.all.lotXor);
    assert.equal(
      units(scores.all.deltaXor) + units(wait.attribution.all.spilloverXor),
      units(wait.attribution.all.deltaXor)
    );
    return {
      wait,
      fee,
      model,
      scores,
      exploratory: pooled(primary, 'slot'),
      differentFromFee: primary.filter(
        (r) => JSON.stringify(r.fee.trial.replay) !== JSON.stringify(r.model.trial.replay)
      ).length,
      diagnostics: all.filter((r) => r.kind !== 'primary').map(diagnostic),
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
    assert.equal(args.length, 2);
    process.stdout.write(JSON.stringify(displacementReport(args[0], args[1]), null, 2) + '\n');
  }
}
