/** Rebuild the first-group evidence from a directory or archived replay.
 * Use --pack DIRECTORY to produce an ordered gzip archive. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { summarizeAdmissions } from './smart-admission-economics';
import { cohortComparison } from './smart-cohort-metrics';
import { auditFirst } from './smart-first-group-audit';
import { firstGroups } from './smart-first-group-metrics';
import { opportunities, purchaseScores } from './smart-first-group-scores';
import { firstControls, type firstStudy } from './smart-first-group-study';
import { packSecond } from './smart-second-entry-report';
import { entryCases, entryReferences } from './smart-second-entry-study';
import { units, xor } from './smart-validation-replay';

type Result = ReturnType<typeof firstStudy>;
type Trial = Result['model']['trial'];
type Run = { control: Trial; record: Result };

/** Bind the original control in design order and independently recheck
 * every recorded forecast, economic threshold, signature and reservation. */
export function auditedFirstRuns(source: string): Run[] {
  const controls = firstControls(),
    cases = entryCases(),
    refs = entryReferences();
  const archive = source.endsWith('.ndjson.gz') ? readFileSync(source) : packSecond(source);
  const lines = gunzipSync(archive, { maxOutputLength: 256 * 1024 * 1024 })
    .toString()
    .trimEnd()
    .split('\n');
  assert.equal(lines.length, cases.length);
  return cases.map((item, i) => {
    const record: Result = JSON.parse(lines[i]);
    assert.equal(record.kind, item.kind);
    const control = controls[i];
    auditFirst(record, control, refs[item.base].labels);
    return { control, record };
  });
}

/** Preserve complete schedules when aggregating. The original grant is
 * the deletion unit across both wallet counts, seeds and sale depths. */
function primary(runs: Run[], arm: 'model' | 'first') {
  const pairs = runs.map(({ control, record }) => {
    const action = record[arm];
    assert(action);
    return { control, active: action.trial, action };
  });
  const economics = summarizeAdmissions(pairs);
  const groups = firstGroups(pairs),
    purchases = purchaseScores(pairs);
  const { before, after, details } = economics;
  const delta = units(after.totalCashXor) - units(before.totalCashXor);
  assert.equal(delta, units(groups.idle.deltaXor) + units(groups.trading.deltaXor));
  const startDeltas = after.starts.map(({ totalCashXor, paths, startMs }, i) => {
    assert.equal(before.starts[i].startMs, startMs);
    return { startMs, paths, deltaXor: xor(units(totalCashXor) - units(before.starts[i].totalCashXor)) };
  });
  const best = startDeltas.reduce((a, b) => (units(a.deltaXor) >= units(b.deltaXor) ? a : b));
  return {
    identical: pairs.filter((p) => JSON.stringify(p.active.replay) === JSON.stringify(p.control.replay)).length,
    moreCycles: details.filter((d) => d.delta.cycles > 0).length,
    meanDeltaXor: xor(delta / BigInt(after.paths)),
    bestStartMs: best.startMs,
    meanDeltaWithoutBestXor: xor((delta - units(best.deltaXor)) / BigInt(after.paths - best.paths)),
    startDeltas,
    groups,
    purchases,
    economics,
  };
}

/** Show each receipt stress separately. Rolling dates overlap the primary
 * price windows, so they never add observations to the decision. */
function diagnostic({ control, record: { model, kind, observed } }: Run) {
  const rows = (t: Trial) => t.replay.outcomes.flatMap((g) => g.rows);
  const { baseline, candidate, delta, cash } = cohortComparison(rows(control), rows(model.trial));
  const groups = firstGroups([{ control, active: model.trial }]);
  const orders = purchaseScores([{ control, action: model }]);
  const compact = ({
    meanCashXor,
    fills,
    cycles,
    idle,
    failures,
    open,
    pending,
    worstDrawdownBps,
  }: typeof candidate) => ({ meanCashXor, fills, cycles, idle, failures, open, pending, worstDrawdownBps });
  const segment = ({ groups, activated, idleAfter, profitable, addedCycles, deltaXor }: typeof groups.idle) => ({
    groups,
    activated,
    idleAfter,
    profitable,
    addedCycles,
    deltaXor,
  });
  return {
    kind,
    users: baseline.walletsPerGrant,
    starts: baseline.grants,
    before: compact(baseline),
    after: compact(candidate),
    delta,
    cash,
    idle: segment(groups.idle),
    trading: segment(groups.trading),
    purchases: orders.all,
    opportunities: opportunities([{ trial: control, probes: observed }]),
  };
}

/** Score the frozen model and keep the indiscriminate policy diagnostic. */
export function firstReport(source: string) {
  const runs = auditedFirstRuns(source);
  const book = (carry: boolean) => {
    const all = runs.filter((r) => r.control.replay.carry === carry);
    const matched = all.filter((r) => r.record.kind === 'primary');
    return {
      opportunities: opportunities(matched.map(({ control, record }) => ({ trial: control, probes: record.observed }))),
      model: primary(matched, 'model'),
      first: primary(matched, 'first'),
      diagnostics: all.filter((r) => r.record.kind !== 'primary').map(diagnostic),
    };
  };
  const ordinary = book(false),
    persistent = book(true);
  return {
    tradingImproved: [ordinary, persistent].every(
      (b) => b.model.economics.passed === 24 && b.model.purchases.idle.positive > 0
    ),
    ordinary,
    persistent,
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 2 && args[0] === '--pack') process.stdout.write(packSecond(args[1]));
  else {
    assert.equal(args.length, 1);
    process.stdout.write(JSON.stringify(firstReport(args[0]), null, 2) + '\n');
  }
}
