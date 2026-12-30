/** Audit the 48 paired rotating replays and score replacements only on
 * unchanged paths. Accepts an output directory or its sealed NDJSON archive. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';
import { summarizeAdmissions } from './smart-admission-economics';
import { admissionScores } from './smart-admission-scores';
import { admissionManifest, type admissionStudy, type AdmissionCheck } from './smart-admission-study';
import { backlogCases } from './smart-backlog-study';
import { auditQueue } from './smart-queue-audit';
import { auditRequote } from './smart-requote-audit';
import { immediateCases } from './smart-requote-immediate';
import { afterWait } from './smart-requote-outcomes';
import type { requoteStudy } from './smart-requote-study';
import { HOUR, xor } from './smart-validation-replay';

type Trial = ReturnType<typeof admissionStudy>;
type Control = ReturnType<typeof requoteStudy>;
const folder = 'docs/reports/smart-admission/';

/** Stable design order independent of shard count. Reject missing pairs. */
export function packAdmissions(source: string) {
  const lines = immediateCases().map((_, i) => {
    const line = readFileSync(join(source, i + '.json'), 'utf8').trimEnd();
    assert(line && !line.includes('\n'));
    return line;
  });
  return gzipSync(lines.join('\n') + '\n', { level: 9 });
}

/** The previous audit uses only the advance flag on the forecast object.
 * Expose precisely that common view without changing the frozen verifier. */
const auditWatch = auditRequote as (
  t: Omit<Trial, 'checks'> & {
    checks: (Omit<AdmissionCheck, 'forecast'> & { forecast: { advance: boolean } })[];
  }
) => void;

/** Reconstruct decisions from the independent count and cost summaries. */
export function verifyAdmission(c: AdmissionCheck) {
  const { paths, signed, filled, blocked, nextHour, full, half, advance, scarce, meanSignMs, meanInput } = c.forecast;
  assert([paths, signed, filled, blocked, nextHour].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= paths));
  assert(paths > 0 && filled <= signed && nextHour <= signed);
  assert.equal(scarce, 2 * signed < paths);
  for (const depth of [full, half]) {
    assert.equal(depth.later.signedBps, Math.floor((10000 * signed) / paths));
    assert.equal(depth.later.missBps, Math.floor((10000 * (signed - filled)) / paths));
  }
  assert.equal(advance, scarce && [full, half].every((d) => d.enter && d.now.openBps <= d.later.openBps));
  if (signed) assert(meanSignMs !== null && meanSignMs >= HOUR && meanInput !== null && BigInt(meanInput) > 0n);
  else assert(meanSignMs === null && meanInput === null);
}

/** Join the earlier probabilities to the same untouched wallet decision.
 * A later failure counts as signed, never as a fill or a free expiry. */
function label(control: Control, shadow: Trial) {
  assert.equal(shadow.checks.length, control.checks.length);
  const grants = new Map(control.replay.outcomes.map((g) => [g.startMs, g]));
  return shadow.checks.map(({ forecast: f, ...c }, i) => {
    const { forecast: old, ...prior } = control.checks[i];
    assert.deepEqual(c, prior);
    const { startMs, wallet, at } = c;
    const grant = grants.get(startMs)!;
    const actual = afterWait(grant, { startMs, wallet, at, net: (BigInt(c.input) * 994n) / 1000n });
    assert(actual.clean && actual.outcome !== 'pending');
    const { paths, signed, filled, blocked, nextHour } = f;
    const before = old.variable.full.later;
    const { signMs, fillMs } = actual;
    const denied = control.denials.some(
      (d) =>
        d.wallet === wallet &&
        d.startMs === startMs &&
        d.side === 'buy' &&
        d.at > at &&
        (signMs === null || d.at < at + signMs)
    );

    return {
      startMs,
      paths,
      signed,
      filled,
      blocked,
      nextHour,
      signMs,
      fillMs,
      schedule: control.replay.schedule.name,
      panel: grant.rows[wallet].panel,
      oldPaths: old.paths,
      oldSigned: old.paths - old.variable.sizes.unsigned,
      oldFillBps: before.signedBps - before.missBps,
      scarce: f.scarce,
      advance: f.advance,
      robust: [f.full, f.half].every((d) => BigInt(d.now.trimmed) > 0n && BigInt(d.robustNow) > 0n),
      fullGain: BigInt(f.full.now.cash) > 0n,
      halfGain: BigInt(f.half.now.cash) > 0n,
      fullTrimmedGain: BigInt(f.full.now.trimmed) > 0n,
      halfTrimmedGain: BigInt(f.half.now.trimmed) > 0n,
      denied,
      cash: actual.cash,
      outcome: actual.outcome,
    };
  });
}

/** Split unchanged decisions at the predeclared majority threshold. Cash
 * covers the first actual purchase and its sales only, including all fees. */
function replacements(rows: ReturnType<typeof label>) {
  const count = (p: (r: (typeof rows)[number]) => boolean) => rows.filter(p).length;
  const signed = count((r) => r.signMs !== null);
  const predicted = rows.reduce((s, r) => s + r.signed / r.paths, 0);
  return {
    watches: rows.length,
    starts: new Set(rows.map((r) => r.startMs)).size,
    predictedRate: rows.length ? predicted / rows.length : null,
    projectedImmediateGains: {
      full: count((r) => r.fullGain),
      half: count((r) => r.halfGain),
      fullWithoutBest: count((r) => r.fullTrimmedGain),
      halfWithoutBest: count((r) => r.halfTrimmedGain),
    },
    noEligibleQuote: count((r) => r.signMs === null && !r.denied),
    deniedWithoutRetrySignature: count((r) => r.signMs === null && r.denied),
    signedAfterDenial: count((r) => r.signMs !== null && r.denied),
    signed,
    filled: count((r) => r.fillMs !== null),
    profitable: count((r) => r.outcome === 'positive'),
    meanFirstAttemptXor: rows.length ? xor(rows.reduce((s, r) => s + r.cash, 0n) / BigInt(rows.length)) : null,
  };
}

/** Verify exact shadow equality, unchanged pre-intervention checks and
 * the transaction accounting for every participating wallet in both arms. */
function compare(control: Control, pair: Trial[]) {
  assert.equal(pair.length, 2);
  const [shadow, active] = pair;
  assert(control.mode === 'shadow' && shadow.mode === 'shadow' && active.mode === 'active');
  // The paired case builder emits mode before schedule. Preserve all
  // remaining fields and require exact ordered wallet and receipt bytes.
  const ledger = ({ policy, replay: { schedule, mode, ...rest }, denials }: Trial | Control) =>
    JSON.stringify({ policy, replay: { schedule, mode, ...rest }, denials });
  const changes = active.checks.filter((c) => c.advanced);
  assert(ledger(shadow) === ledger(control), 'Shadow ledger changed');
  if (!changes.length) assert(ledger(active) === ledger(control), 'Unchanged candidate diverged');
  for (const trial of pair) {
    auditWatch(trial);
    auditQueue(trial.replay, trial.denials);
    trial.checks.forEach(verifyAdmission);
  }
  const first = active.checks.findIndex((c) => c.advanced);
  if (first < 0) assert.deepEqual(active.checks, shadow.checks);
  else {
    assert.deepEqual(active.checks.slice(0, first), shadow.checks.slice(0, first));
    assert.deepEqual(active.checks[first], { ...shadow.checks[first], advanced: true });
  }
  return { control, active, changes: changes.length, labels: label(control, shadow) };
}

/** Require the complete baseline and both books before reporting scores. */
export function admissionReport(source: string) {
  assert.equal(admissionManifest(), readFileSync(folder + 'protocol.sha256', 'utf8'));
  const unpack = (bytes: Buffer) =>
    gunzipSync(bytes, { maxOutputLength: 256 * 1024 * 1024 })
      .toString()
      .trimEnd()
      .split('\n');
  const before = unpack(readFileSync('docs/reports/smart-requote/replay.ndjson.gz'));
  const after = unpack(source.endsWith('.ndjson.gz') ? readFileSync(source) : packAdmissions(source));
  const prior = backlogCases(),
    cases = immediateCases();
  assert.equal(before.length, prior.length);
  assert.equal(after.length, cases.length);
  const pairs = cases.map((d, i) => {
    const index = prior.findIndex(
      (s) =>
        s.modeScreen === 'shadow' &&
        s.mode === d.mode &&
        s.policy === d.policy &&
        s.carry === d.carry &&
        s.schedule.name === d.schedule.name
    );
    assert(index >= 0);
    return compare(JSON.parse(before[index]), JSON.parse(after[i]));
  });
  const book = (carry: boolean) => {
    const selected = pairs.filter((p) => p.control.replay.carry === carry);
    const rows = selected.flatMap((p) => p.labels);
    const mean = (f: (r: (typeof rows)[number]) => number) => rows.reduce((s, r) => s + f(r), 0) / rows.length;
    return {
      advances: selected.reduce((s, p) => s + p.changes, 0),
      watchRecommendations: rows.filter((r) => r.advance).length,
      scarce: rows.filter((r) => r.scarce).length,
      robust: rows.filter((r) => r.robust).length,
      blockedRate: mean((r) => r.blocked / r.paths),
      nextHourRate: mean((r) => r.nextHour / r.paths),
      actualNextHourRate: mean((r) => Number(r.signMs === HOUR)),
      outcomes: Object.fromEntries(
        Array.from(
          Map.groupBy(rows, (r) => r.outcome),
          ([k, v]) => [k, v.length]
        )
      ),
      replacements: {
        all: replacements(rows),
        scarce: replacements(rows.filter((r) => r.scarce)),
        other: replacements(rows.filter((r) => !r.scarce)),
        byStart: Array.from(
          Map.groupBy(rows, (r) => r.startMs),
          ([startMs, group]) => ({ startMs, ...replacements(group) })
        ),
      },
      scores: admissionScores(rows),
      economics: summarizeAdmissions(selected),
    };
  };
  const ordinary = book(false),
    persistent = book(true);
  return { passed: [ordinary, persistent].every((b) => b.economics.passed === 24), ordinary, persistent };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 2 && args[0] === '--pack') process.stdout.write(packAdmissions(args[1]));
  else {
    assert.equal(args.length, 1);
    process.stdout.write(JSON.stringify(admissionReport(args[0]), null, 2) + '\n');
  }
}
