/** Audit the paired cap experiment and report the frozen primary criteria
 * separately from the clock and overlapping-calendar diagnostics.
 * Pass an archive or a directory, or --pack DIRECTORY to write the archive. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';
import { summarizeAdmissions } from './smart-admission-economics';
import { cohortComparison } from './smart-cohort-metrics';
import { auditQueue } from './smart-queue-audit';
import type { queueStudy } from './smart-queue-study';
import { advanceRegime, regimeOdds } from './smart-regime-odds-model';
import { auditRequote } from './smart-requote-audit';
import type { RequoteCheck } from './smart-requote-study';
import { entryActivity } from './smart-second-entry-activity';
import { secondOutcomes } from './smart-second-entry-outcomes';
import { entryCases, entryReferences, type secondEntry } from './smart-second-entry-study';
import { HOUR, units, xor } from './smart-validation-replay';

type Result = ReturnType<typeof secondEntry>;
type Trial = Result['control'];
type Reference = ReturnType<typeof entryReferences>[number];
type Case = ReturnType<typeof entryCases>[number];
type Pair = Pick<Result, 'control' | 'active'>;

/** Pack complete calendars in design order irrespective of worker completion. */
export function packSecond(source: string) {
  const lines = entryCases().map((_, i) => {
    const line = readFileSync(join(source, i + '.json'), 'utf8').trimEnd();
    assert(line && !line.includes('\n'));
    return line;
  });
  return gzipSync(lines.join('\n') + '\n', { level: 9 });
}

/** The first-watch audit consumes only the decision flag from the forecast. */
const auditWatch = auditRequote as (
  trial: ReturnType<typeof queueStudy> & {
    mode: 'shadow' | 'active';
    checks: (Omit<RequoteCheck, 'forecast'> & { forecast: { advance: boolean } })[];
  }
) => void;

/** Extract start identity and launch status without using later outcomes. */
function calendar(trial: Trial) {
  return trial.replay.outcomes.map(({ startMs, rows }) => {
    const { panel, phase, accepted } = rows[0];
    return { startMs, panel, phase, accepted };
  });
}

/** Rejoin disjoint and overlapping starts only to verify the daily calendar.
 * Every phase must end on its pinned offset within its panel. */
function auditCalendar(control: Trial, original: Trial, rolling: boolean) {
  if (!rolling) return assert.deepEqual(calendar(control), calendar(original));
  const panels = Map.groupBy([...calendar(original), ...calendar(control)], (r) => r.panel);
  assert.equal(panels.size, 2);
  for (const series of panels.values()) {
    series.sort((a, b) => b.startMs - a.startMs);
    for (const [day, r] of series.entries()) {
      assert.equal(r.phase, day % 14);
      assert.equal(r.startMs, series[0].startMs - day * 24 * HOUR);
    }
  }
}

/** Recompute decisions with only matured reference labels. Until a second
 * signature changes the path, both limits must see exactly the same proposals. */
export function auditSecond(item: Case, record: Result, reference: Reference) {
  const { kind, design } = item;
  const { control, active, pooled } = record;
  const rolling = kind === 'rolling';
  assert.equal(record.kind, kind);
  if (kind === 'primary') {
    assert(JSON.stringify(control) === JSON.stringify(reference.regime), 'One-entry reference changed');
    assert(pooled);
  } else assert.equal(pooled, undefined);
  auditCalendar(control, reference.regime, rolling);
  const verify = (trial: Trial, arm: 'regime' | 'pooled', prior?: Trial) => {
    const { replay, checks } = trial;
    assert(trial.arm === arm && trial.mode === 'active' && trial.policy === 'guard');
    assert(replay.carry === design.carry && replay.mode === 'spaced');
    assert.deepEqual(replay.schedule, design.schedule);
    assert.deepEqual(calendar(trial), calendar(control));
    const grants = new Map(replay.outcomes.map((g) => [g.startMs, g.rows[0]]));
    assert.equal(grants.size, rolling ? 163 : 14);
    assert.equal(replay.outcomes.filter((g) => g.rows[0].accepted).length, rolling ? 107 : 10);
    for (const { phase } of grants.values())
      assert(Number.isInteger(phase) && (rolling ? phase >= 1 && phase <= 13 : phase === 0));
    auditQueue(replay, trial.denials);
    auditWatch(trial);
    const used = new Map<number, number>();
    const priorWatches = Map.groupBy(prior?.checks ?? [], (c) => c.startMs);
    const changed = new Map<string, number>();
    for (const check of checks) {
      const { panel, phase, startMs, state, supported, advanced, forecast } = check;
      const row = grants.get(startMs);
      assert(row && row.panel === panel && row.phase === phase && typeof supported === 'boolean');
      const { moveBps, priorSumSquares } = state;
      assert(Number.isInteger(moveBps) && Number.isSafeInteger(priorSumSquares) && priorSumSquares >= 0);
      const trend = Math.abs(moveBps) > 50 && 7 * moveBps ** 2 > priorSumSquares;
      assert.equal(state.regime, !trend ? 'range' : moveBps > 0 ? 'rising' : 'falling');
      const count = used.get(startMs) ?? 0;
      const odds = regimeOdds(reference.labels, panel, startMs, state.regime);
      const advance = advanceRegime(odds, supported, count >= (prior ? 2 : 1), arm);
      assert.deepEqual(forecast, { ...odds, advance });
      assert.equal(advanced, advance);
      // Only this panel and phase can inherit this wallet's later receipt history.
      const chain = panel + '/' + phase;
      if (prior && !changed.has(chain)) {
        const c = priorWatches.get(startMs)?.shift();
        assert(c && c.advanced === (advance && count === 0));
        assert.deepEqual(check, { ...c, advanced, forecast: { ...c.forecast, advance } });
      }
      if (advanced) {
        used.set(startMs, count + 1);
        if (count === 1 && !changed.has(chain)) changed.set(chain, startMs);
      }
    }
    if (!prior) return;
    if (!changed.size) return assert.deepEqual(trial, prior);
    for (const [i, g] of replay.outcomes.entries()) {
      const { panel, phase } = g.rows[0];
      if (g.startMs >= (changed.get(panel + '/' + phase) ?? Infinity)) continue;
      assert(!priorWatches.get(g.startMs)?.length, 'Missing control watch');
      assert.deepEqual(g, prior.replay.outcomes[i]);
    }
  };
  verify(control, 'regime');
  verify(active, 'regime', control);
  if (pooled) verify(pooled, 'pooled', reference.pooled);
}

/** Report this descriptive count alongside the unchanged strict criteria. */
function moreActivity({ criteria: c, delta: d }: ReturnType<typeof summarizeAdmissions>['details'][number]) {
  return (
    c.positiveCash &&
    c.moreCash &&
    c.positiveWithoutAnyStart &&
    c.moreFills &&
    c.fewerIdle &&
    d.cycles > 0 &&
    d.failures <= 0 &&
    d.worstDrawdownBps <= 0 &&
    c.noMoreOpen &&
    d.pending <= 0
  );
}

/** Describe which first-watch condition excluded idle approved wallets.
 * Count the cap only if the same watch satisfies every other condition.
 * This describes observed proposals, without simulating another policy. */
export function idleReasons(trials: Trial[], wholeGroupsOnly = false) {
  const counts = { noCheck: 0, unsupported: 0, shortHistory: 0, odds: 0, cap: 0 };
  for (const { replay, checks, arm } of trials) {
    const byStart = Map.groupBy(checks, (c) => c.startMs);
    for (const { startMs, rows, traces } of replay.outcomes) {
      if (wholeGroupsOnly && traces.length) continue;
      const watches = new Map(byStart.get(startMs)?.map((c) => [c.wallet, c]));
      for (const w of rows) {
        if (!w.accepted || w.fills || w.failures || w.pending) continue;
        const watch = watches.get(w.wallet);
        assert(!watch?.advanced);
        if (!watch) counts.noCheck++;
        else if (!watch.supported) counts.unsupported++;
        else if (watch.forecast.days < 14) counts.shortHistory++;
        else if (!advanceRegime(watch.forecast, true, false, arm)) counts.odds++;
        else counts.cap++;
      }
    }
  }
  return counts;
}

/** Describe the distribution of maximum individual drawdowns. A flat
 * worst case can conceal higher losses within the rest of the group. */
function drawdowns(pairs: Pair[]) {
  const approved = (arm: keyof Pair) =>
    pairs.flatMap((p) =>
      p[arm].replay.outcomes.flatMap((g) => g.rows.filter((w) => w.accepted).map((w) => w.drawdownBps))
    );
  const before = approved('control'),
    after = approved('active');
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
  return {
    beforeMeanBps: mean(before),
    afterMeanBps: mean(after),
    higher: after.filter((x, i) => x > before[i]).length,
    lower: after.filter((x, i) => x < before[i]).length,
  };
}

/** Remove the strongest entire start, including both group sizes and all
 * replicas. Reconcile the sum of wallet changes to the paired ledger. */
function primary(pairs: Pair[]) {
  const economics = summarizeAdmissions(pairs);
  const { before, after, details } = economics;
  const activity = entryActivity(pairs);
  const second = secondOutcomes(pairs);
  const delta = units(after.totalCashXor) - units(before.totalCashXor);
  assert.equal(units(second.secondWalletDeltaXor) + units(second.otherWalletDeltaXor), delta);
  const changes = after.starts.map(({ startMs, paths, totalCashXor }, i) => {
    const b = before.starts[i],
      w = second.byStart[i];
    assert(startMs === b.startMs && startMs === w.startMs && b.paths === paths);
    const change = units(totalCashXor) - units(b.totalCashXor);
    assert.equal(change, units(w.secondWalletDeltaXor) + units(w.otherWalletDeltaXor));
    return { startMs, paths, change };
  });
  const best = changes.reduce((a, b) => (a.change >= b.change ? a : b));
  const bySize = Array.from(
    Map.groupBy(pairs, (p) => p.control.replay.schedule.users),
    ([users, group]) => {
      const names = new Set(group.map((p) => p.control.replay.schedule.name));
      const scenarios = details.filter((d) => names.has(d.name));
      const cash = scenarios.reduce((s, d) => s + units(d.delta.totalCashXor), 0n);
      const paths = scenarios.reduce((s, d) => s + d.cash.wallets, 0);
      return {
        users,
        paths,
        meanDeltaXor: xor(cash / BigInt(paths)),
        extraFills: scenarios.reduce((s, d) => s + d.delta.fills, 0),
        extraCycles: scenarios.reduce((s, d) => s + d.delta.cycles, 0),
        descriptive: scenarios.filter(moreActivity).length,
        activity: entryActivity(group),
      };
    }
  );
  return {
    descriptive: details.filter(moreActivity).length,
    moreCycles: details.filter((d) => d.delta.cycles > 0).length,
    affectedStarts: changes.filter((d) => d.change !== 0n).length,
    deltaXor: xor(delta),
    meanDeltaXor: xor(delta / BigInt(after.paths)),
    bestStartMs: best.startMs,
    meanDeltaWithoutBestXor: xor((delta - best.change) / BigInt(after.paths - best.paths)),
    bySize,
    drawdowns: drawdowns(pairs),
    idleReasons: {
      before: idleReasons(pairs.map((p) => p.control)),
      after: idleReasons(pairs.map((p) => p.active)),
      inIdleGroupsAfter: idleReasons(
        pairs.map((p) => p.active),
        true
      ),
      groupsActivated: pairs.reduce(
        (count, { control, active }) =>
          count +
          control.replay.outcomes.filter(
            (g, i) => g.rows[0].accepted && !g.traces.length && active.replay.outcomes[i].traces.length
          ).length,
        0
      ),
    },
    activity,
    second,
    economics,
  };
}

/** Keep the timing stresses and the rolling checks separate by group size. */
function diagnostic({ kind, control, active }: Result) {
  const rows = (trial: Trial) => trial.replay.outcomes.flatMap((g) => g.rows);
  const { baseline, candidate, delta, cash } = cohortComparison(rows(control), rows(active));
  const { byStart, ...second } = secondOutcomes([{ control, active }]);
  assert.equal(units(delta.totalCashXor), units(second.secondWalletDeltaXor) + units(second.otherWalletDeltaXor));
  const totals = ({
    meanCashXor,
    fills,
    cycles,
    idle,
    failures,
    open,
    pending,
    worstDrawdownBps,
  }: typeof baseline) => ({ meanCashXor, fills, cycles, idle, failures, open, pending, worstDrawdownBps });
  return {
    kind,
    users: baseline.walletsPerGrant,
    approved: baseline.accepted,
    starts: baseline.grants,
    withSecond: byStart.filter((s) => s.seconds > 0).length,
    before: totals(baseline),
    after: totals(candidate),
    delta,
    cash,
    second,
    activity: entryActivity([{ control, active }]),
  };
}

/** Recheck all records against the pinned reference before aggregation. */
export function secondReport(source: string) {
  const refs = entryReferences(),
    cases = entryCases();
  const bytes = source.endsWith('.ndjson.gz') ? readFileSync(source) : packSecond(source);
  const lines = gunzipSync(bytes, { maxOutputLength: 256 * 1024 * 1024 })
    .toString()
    .trimEnd()
    .split('\n');
  assert.equal(lines.length, cases.length);
  const runs = cases.map((item, i) => {
    const record: Result = JSON.parse(lines[i]);
    const reference = refs[item.base];
    auditSecond(item, record, reference);
    return { record, reference };
  });
  const book = (carry: boolean) => {
    const all = runs.filter(({ record: r }) => r.control.replay.carry === carry);
    const set = all.filter(({ record: r }) => r.kind === 'primary');
    const pairs = set.map(({ record }) => record);
    return {
      identicalLedgers: pairs.filter(
        ({ active: a, pooled: b }) => JSON.stringify([a.replay, a.denials]) === JSON.stringify([b!.replay, b!.denials])
      ).length,
      zeroBaselineFailures: pairs.filter((p) =>
        p.control.replay.outcomes.every((g) => g.rows.every((r) => !r.failures))
      ).length,
      regime: primary(pairs),
      pooled: primary(set.map(({ reference, record }) => ({ control: reference.pooled, active: record.pooled! }))),
      diagnostics: all.filter(({ record: r }) => r.kind !== 'primary').map(({ record }) => diagnostic(record)),
    };
  };
  const ordinary = book(false),
    persistent = book(true);
  return {
    tradingImproved: [ordinary, persistent].every((b) => b.regime.economics.passed === 24),
    ordinary,
    persistent,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 2 && args[0] === '--pack') process.stdout.write(packSecond(args[1]));
  else {
    assert.equal(args.length, 1);
    process.stdout.write(JSON.stringify(secondReport(args[0]), null, 2) + '\n');
  }
}
