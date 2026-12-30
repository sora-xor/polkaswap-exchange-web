/** Reconcile the sealed regime study against Smart Admission. Pass an
 * output directory, a packed archive, or --pack and a directory. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { summarizeAdmissions } from './smart-admission-economics';
import { packAdmissions } from './smart-admission-report';
import type { admissionStudy } from './smart-admission-study';
import { auditQueue } from './smart-queue-audit';
import type { queueStudy } from './smart-queue-study';
import { advanceRegime, regimeOdds } from './smart-regime-odds-model';
import { rollingScores } from './smart-regime-odds-rolling';
import { regimeScores } from './smart-regime-odds-scores';
import { oddsManifest, watchLabels, type oddsStudy } from './smart-regime-odds-study';
import { auditRequote } from './smart-requote-audit';
import { units, xor } from './smart-validation-replay';
import { immediateCases } from './smart-requote-immediate';
import type { RequoteCheck } from './smart-requote-study';

type Result = ReturnType<typeof oddsStudy>;
type Trial = Result['shadow'];
type Baseline = ReturnType<typeof admissionStudy>;
const folder = 'docs/reports/smart-regime-odds/';

/** Restrict the previous verifier to the shared order and decision fields. */
const auditWatch = auditRequote as (
  trial: ReturnType<typeof queueStudy> & {
    mode: 'shadow' | 'active';
    checks: (Omit<RequoteCheck, 'forecast'> & { forecast: { advance: boolean } })[];
  }
) => void;

/** Rebuild each probability from elapsed labels and check that the first
 * intervention uses the same watch the original policy would have seen. */
export function auditOdds(record: Result, baseline: Baseline) {
  const { labels, shadow } = record;
  assert(/^[0-9a-f]{64}$/.test(record.trainingDigest));
  const ledger = ({ policy, replay, denials }: Trial | Baseline) => JSON.stringify({ policy, replay, denials });
  assert(baseline.mode === 'shadow' && ledger(shadow) === ledger(baseline), 'Control changed');
  const actual = watchLabels(shadow);
  assert.deepEqual(
    labels.filter((r) => r.phase === 0),
    actual
  );
  assert.equal(baseline.checks.length, actual.length);
  for (const arm of ['shadow', 'pooled', 'regime'] as const) {
    const trial = record[arm];
    assert(trial.arm === arm && trial.mode === (arm === 'shadow' ? 'shadow' : 'active'));
    auditQueue(trial.replay, trial.denials);
    auditWatch(trial);
    const used = new Set<number>();
    for (const [index, c] of trial.checks.entries()) {
      const { panel, startMs, state, supported, forecast, advanced } = c;
      assert(
        c.phase === 0 &&
          Number.isInteger(state.moveBps) &&
          Number.isSafeInteger(state.priorSumSquares) &&
          state.priorSumSquares >= 0
      );
      const trend = Math.abs(state.moveBps) > 50 && 7 * state.moveBps ** 2 > state.priorSumSquares;
      assert.equal(state.regime, !trend ? 'range' : state.moveBps > 0 ? 'rising' : 'falling');
      const odds = regimeOdds(labels, panel, startMs, state.regime);
      const advance = advanceRegime(odds, supported, used.has(startMs), arm);
      assert.deepEqual(forecast, { ...odds, advance });
      assert.equal(advanced, advance);
      if (!used.size && arm !== 'shadow') {
        const prior = shadow.checks[index];
        assert.deepEqual(c, { ...prior, advanced, forecast: { ...prior.forecast, advance } });
      }
      if (advanced) used.add(startMs);
    }
    if (!used.size) {
      assert(ledger(trial) === ledger(shadow), 'Unchanged path diverged');
      assert.deepEqual(trial.checks, shadow.checks);
    }
  }
  return shadow.checks.map((c, i) => {
    const { forecast: f, ...original } = baseline.checks[i];
    const { forecast, state, panel, phase, supported, ...quote } = c;
    assert.deepEqual(original, quote);
    const { model, pooled, history, days, matches } = forecast;
    assert.equal(state.regime, actual[i].regime);
    assert(panel === actual[i].panel && phase === 0);
    // Average both sale-depth projections, without selecting the one
    // that corresponds to the evaluation's actual stress scenario.
    const admission = {
      signed: f.signed / f.paths,
      filled: f.filled / f.paths,
      positive: (f.full.later.winBps + f.half.later.winBps) / 20000,
    };
    return { ...actual[i], model, pooled, history, admission, days, matches, supported, scarce: forecast.scarce };
  });
}

/** Keep early orders, newly active wallets and affected peers distinct.
 * Actual return and qualification always include the whole wallet group. */
function compare(records: Result[], arm: 'pooled' | 'regime') {
  const pairs = records.map((r) => ({ control: r.shadow, active: r[arm] }));
  const starts = new Set<number>();
  let earlyChange = 0n,
    otherChange = 0n;
  let advances = 0,
    earlyOpen = 0,
    earlyPaidMiss = 0,
    earlyGain = 0,
    earlyLoss = 0,
    newlyActive = 0,
    newlyIdle = 0,
    newlyProfitable = 0;
  for (const { control, active } of pairs) {
    const advanced = new Map<number, number>();
    for (const c of active.checks)
      if (c.advanced) {
        assert(!advanced.has(c.startMs));
        advanced.set(c.startMs, c.wallet);
        advances++;
        starts.add(c.startMs);
      }
    for (const [i, g] of active.replay.outcomes.entries()) {
      for (const r of g.rows) {
        const b = control.replay.outcomes[i].rows[r.wallet];
        const gain = units(r.cashXor);
        const delta = gain - units(b.cashXor);
        if (advanced.get(g.startMs) === r.wallet) {
          earlyChange += delta;
          earlyOpen += Number(r.open);
          earlyPaidMiss += Number(g.traces.find((t) => t.wallet === r.wallet)?.status === 'failed');
          earlyGain += Number(gain > 0n);
          earlyLoss += Number(gain < 0n);
        } else otherChange += delta;
        const idle = (w: typeof b) => w.accepted && !w.fills && !w.failures && !w.pending;
        if (idle(b) && !idle(r)) {
          newlyActive++;
          if (gain > 0n) newlyProfitable++;
        }
        if (idle(r) && !idle(b)) newlyIdle++;
      }
    }
  }
  const economics = summarizeAdmissions(pairs);
  assert.equal(earlyChange + otherChange, units(economics.after.totalCashXor) - units(economics.before.totalCashXor));
  const byStart = economics.after.starts.map(({ startMs, totalCashXor, paths }, i) => {
    const before = economics.before.starts[i];
    assert(startMs === before.startMs && paths === before.paths);
    return { startMs, paths, deltaXor: xor(units(totalCashXor) - units(before.totalCashXor)) };
  });
  const best = byStart.reduce((a, b) => (units(a.deltaXor) >= units(b.deltaXor) ? a : b));
  return {
    bestStartMs: best.startMs,
    meanDeltaWithoutBestXor: xor(
      (earlyChange + otherChange - units(best.deltaXor)) / BigInt(economics.after.paths - best.paths)
    ),
    byStart,
    advances,
    early: {
      open: earlyOpen,
      paidBuyMiss: earlyPaidMiss,
      gains: earlyGain,
      losses: earlyLoss,
      deltaXor: xor(earlyChange),
    },
    otherDeltaXor: xor(otherChange),
    starts: starts.size,
    newlyActive,
    newlyIdle,
    newlyProfitable,
    economics,
  };
}

/** Apply the prespecified deletion and trading criteria to both books. */
export function oddsReport(source: string) {
  assert.equal(oddsManifest(), readFileSync(folder + 'protocol.sha256', 'utf8'));
  const lines = (bytes: Buffer) =>
    gunzipSync(bytes, { maxOutputLength: 128 * 1024 * 1024 })
      .toString()
      .trimEnd()
      .split('\n');
  const controls = lines(readFileSync('docs/reports/smart-admission/replay.ndjson.gz'));
  const trials = lines(source.endsWith('.ndjson.gz') ? readFileSync(source) : packAdmissions(source));
  const design = immediateCases();
  assert.equal(trials.length, design.length);
  assert.equal(controls.length, design.length);
  const records = design.map((d, i) => {
    const record: Result = JSON.parse(trials[i]);
    const [baseline]: Baseline[] = JSON.parse(controls[i]);
    assert.deepEqual(record.shadow.replay.schedule, d.schedule);
    assert.equal(record.shadow.replay.carry, d.carry);
    return { record, rows: auditOdds(record, baseline) };
  });
  const book = (carry: boolean) => {
    const set = records.filter((r) => r.record.shadow.replay.carry === carry);
    const cases = set.map((r) => r.record);
    const rows = set.flatMap((r) => r.rows);
    const scores = regimeScores(rows);
    const robust = [scores.signed, scores.filled].every((score) =>
      [score.vsHistory, score.vsPooled].every(
        (p) => p.gain > 0 && p.worstLeaveOneOutGain !== null && p.worstLeaveOneOutGain > 0
      )
    );
    const available = rows.filter((r) => r.days >= 14);
    const rolling = (users: 5 | 10) =>
      rollingScores(cases.filter((c) => c.shadow.replay.schedule.users === users).map((c) => c.labels));
    return {
      identicalLedgers: cases.filter(
        (c) =>
          JSON.stringify([c.pooled.replay, c.pooled.denials]) === JSON.stringify([c.regime.replay, c.regime.denials])
      ).length,
      zeroBaselineFailures: cases.filter((c) => c.shadow.replay.outcomes.every((g) => g.rows.every((r) => !r.failures)))
        .length,
      rolling: { five: rolling(5), ten: rolling(10) },
      scores,
      robust,
      withHistory: available.length,
      matched: available.filter((r) => r.matches > 0).length,
      scarce: available.filter((r) => r.scarce).length,
      scarceSupported: available.filter((r) => r.scarce && r.supported).length,
      pooled: compare(cases, 'pooled'),
      regime: compare(cases, 'regime'),
    };
  };
  const ordinary = book(false),
    persistent = book(true);
  return {
    forecastImproved: ordinary.robust && persistent.robust,
    tradingImproved: [ordinary, persistent].every((b) => b.regime.economics.passed === 24),
    ordinary,
    persistent,
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 2 && args[0] === '--pack') process.stdout.write(packAdmissions(args[1]));
  else {
    assert.equal(args.length, 1);
    process.stdout.write(JSON.stringify(oddsReport(args[0]), null, 2) + '\n');
  }
}
