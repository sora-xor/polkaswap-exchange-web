/**
 * Compare completed development ledgers with patienceComparison(csv). This module never
 * imports a market loader, changes a decision or admits a new test panel.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { pairedGrantBootstrap } from './smart-validation-bootstrap';

const scenarios = ['direct', 'delay', 'delayHalf'] as const;
const header =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';
const capital = 10n ** 19n;
type Scenario = (typeof scenarios)[number];
type Archive = Record<'nativeNow' | 'anchorNow' | 'timing', string>;
type Side = 'baseline' | 'candidate';
const units = (s: string) => (s.startsWith('-') ? -BigInt(toCodec(s.slice(1), 18)) : BigInt(toCodec(s, 18)));
const xor = (n: bigint) => (n < 0n ? '-' : '') + fromCodec(String(n < 0n ? -n : n), 18);

/** Only dimensionless returns and drawdown fractions enter the resampling calculation. */
const fraction = (v: bigint, scale: bigint) => Number((v * 10n ** 15n) / scale) / 1e15;

/** Validate signed changes and keep paid failures separate from both fills and idle starts. */
function outcome(fields: string[]) {
  assert.equal(fields.length, 15);
  for (const i of [9, 10, 11, 13]) assert.match(fields[i], /^(0|[1-9]\d{0,4})$/);
  for (const i of [12, 14]) assert.match(fields[i], /^(true|false)$/);
  const cash = units(fields[6]),
    marked = units(fields[7]),
    fees = BigInt(toCodec(fields[8], 18));
  const drawdownBps = Number(fields[9]),
    fills = Number(fields[10]),
    losingTrips = Number(fields[11]),
    failures = Number(fields[13]);
  const open = fields[12] === 'true',
    pending = fields[14] === 'true';
  assert(cash >= -capital && marked >= cash && drawdownBps <= 10000 && fills + failures <= 336 && losingTrips <= fills);
  if (fields[5] !== 'accepted')
    assert.deepEqual(fields.slice(6), ['0', '0', '0', '0', '0', '0', 'false', '0', 'false']);
  if (!fills) assert(!open && marked === cash && cash === -fees);
  return { cash, marked, fees, drawdownBps, fills, losingTrips, open, failures, pending };
}

type Outcome = ReturnType<typeof outcome>;
interface Pair {
  startMs: number;
  panel: string;
  phase: number;
  accepted: boolean;
  baseline: Outcome;
  candidate: Outcome;
}

/** Parse the same three clocks from short component ledgers and full study ledgers. */
function parse(csv: string, arm: keyof Archive | 'patience') {
  const [columns, ...lines] = csv.trimEnd().split('\n');
  assert.equal(columns, header);
  assert.equal(lines.length % 2, 0);
  const groups: Record<Scenario, Pair[]> = { direct: [], delay: [], delayHalf: [] };
  const controls: string[] = [];
  for (let i = 0; i < lines.length; i += 2) {
    const control = lines[i].split(',');
    const [utc, panel, phase, name, label, review] = control;
    if (!scenarios.some((s) => s === name)) continue;
    const rows = groups[name as Scenario];
    assert.equal(label, 'control');
    assert(panel && review && /^(?:[0-9]|1[0-3])$/.test(phase));
    const startMs = Date.parse(utc);
    assert(
      new Date(startMs).toISOString() === utc && startMs > (rows.at(-1)?.startMs ?? -1),
      'Unordered or duplicate grant'
    );
    const next = lines[i + 1].split(',');
    assert.deepEqual(next.slice(0, 6), [utc, panel, phase, name, arm, review]);
    controls.push(lines[i]);
    rows.push({
      panel,
      startMs,
      phase: Number(phase),
      accepted: review === 'accepted',
      baseline: outcome(control),
      candidate: outcome(next),
    });
  }
  for (const name of scenarios) {
    const rows = groups[name];
    assert.equal(rows.length, 177);
    assert.equal(rows.filter((r) => r.phase === 0).length, 14);
    assert(
      rows.every(
        (r, i) =>
          r.startMs === groups.direct[i].startMs &&
          r.phase === groups.direct[i].phase &&
          r.accepted === groups.direct[i].accepted &&
          r.panel === groups.direct[i].panel
      )
    );
  }
  return { controls, groups };
}

/** Aggregate attempts from settled orders. An outstanding receipt contributes neither a fill nor a failure. */
function totals(rows: Pair[], side: Side) {
  const settled = rows.map((r) => r[side]);
  const sum = (metric: 'cash' | 'marked' | 'fees') => settled.reduce((s, r) => s + r[metric], 0n);
  const count = (metric: 'fills' | 'failures' | 'losingTrips') => settled.reduce((s, r) => s + r[metric], 0);
  const cash = sum('cash'),
    marked = sum('marked'),
    fills = count('fills'),
    failures = count('failures');
  const attempts = fills + failures;
  return {
    filledStarts: settled.filter((r) => r.fills).length,
    idle: rows.filter((r) => r.accepted && !r[side].fills && !r[side].failures && !r[side].pending).length,
    feeOnly: settled.filter((r) => !r.fills && r.failures).length,
    fills,
    failures,
    attempts,
    failureRate: attempts ? failures / attempts : null,
    pending: settled.filter((r) => r.pending).length,
    open: settled.filter((r) => r.open).length,
    losingTrips: count('losingTrips'),
    cashLosses: settled.filter((r) => r.cash < 0n).length,
    markedLosses: settled.filter((r) => r.marked < 0n).length,
    worstBps: Math.max(0, ...settled.map((r) => r.drawdownBps)),
    totalCashXor: xor(cash),
    totalMarkedXor: xor(marked),
    totalFeesXor: xor(sum('fees')),
    meanCashXor: rows.length ? xor(cash / BigInt(rows.length)) : null,
    meanMarkedXor: rows.length ? xor(marked / BigInt(rows.length)) : null,
  };
}

/** These four mutually exclusive contributions sum exactly to the full change, including fees without fills. */
function contribution(rows: Pair[]) {
  const baseline = totals(rows, 'baseline'),
    candidate = totals(rows, 'candidate');
  const change = (key: 'totalCashXor' | 'totalMarkedXor' | 'totalFeesXor') =>
    xor(units(candidate[key]) - units(baseline[key]));
  return {
    starts: rows.length,
    baselineFills: baseline.fills,
    candidateFills: candidate.fills,
    baselineFailures: baseline.failures,
    candidateFailures: candidate.failures,
    cashXor: change('totalCashXor'),
    markedXor: change('totalMarkedXor'),
    feesXor: change('totalFeesXor'),
  };
}

/** Quantify how the paired mean changes if any one start is omitted. */
function difference(rows: Pair[], field: 'cash' | 'marked') {
  const changes = rows.map((r) => r.candidate[field] - r.baseline[field]);
  const total = changes.reduce((a, b) => a + b, 0n),
    n = BigInt(rows.length);
  const max = changes.reduce((a, b) => (a > b ? a : b)),
    min = changes.reduce((a, b) => (a < b ? a : b));
  return {
    meanXor: xor(total / n),
    wins: changes.filter((v) => v > 0n).length,
    ties: changes.filter((v) => v === 0n).length,
    losses: changes.filter((v) => v < 0n).length,
    leaveOneOutMinXor: xor((total - max) / (n - 1n)),
    leaveOneOutMaxXor: xor((total - min) / (n - 1n)),
  };
}

/** Recompute both worst drawdowns on each reduced calendar before taking the difference. */
function omitted(rows: Pair[]) {
  const removal = rows.map((_, i) => {
    const remaining = rows.filter((_, j) => i !== j);
    const worst = (side: Side) => Math.max(...remaining.map((other) => other[side].drawdownBps));
    return {
      fills: remaining.reduce((sum, other) => sum + other.candidate.fills - other.baseline.fills, 0),
      failures: remaining.reduce((sum, other) => sum + other.candidate.failures - other.baseline.failures, 0),
      worstBps: worst('candidate') - worst('baseline'),
    };
  });
  const range = (key: keyof (typeof removal)[number]) => {
    const values = removal.map((r) => r[key]);
    return { min: Math.min(...values), max: Math.max(...values) };
  };
  return { fills: range('fills'), failures: range('failures'), worstBps: range('worstBps') };
}

/** Preserve 14-day blocks and panel breaks. Positive signs favor patience, including a drop in worst drawdown. */
function bootstrap(rows: Pair[]) {
  const sample = (key: 'cash' | 'marked') => {
    const metric = (r: Outcome) => ({ netReturn: fraction(r[key], capital), maxDrawdown: r.drawdownBps / 10000 });
    return pairedGrantBootstrap(
      rows.map(({ panel, startMs, phase, baseline, candidate }) => {
        assert.equal(phase, 0);
        return { panel, startMs, baseline: metric(baseline), candidate: metric(candidate) };
      })
    ).sensitivity;
  };
  const marked = sample('marked');
  return sample('cash').map(({ blockLength, draws, fixedGrants, improvement }, i) => ({
    blockLength,
    draws,
    fixedGrants,
    meanCashReturn: improvement.meanNetReturn,
    meanMarkedReturn: marked[i].improvement.meanNetReturn,
    worstDrawdown: improvement.maxDrawdown,
  }));
}

/** Phase shifts are correlated launch-time sensitivities. Never resample them as independent starts. */
function shifts(rows: Pair[]) {
  return Array.from({ length: 14 }, (_, phase) => {
    const group = rows.filter((r) => r.phase === phase);
    const baseline = totals(group, 'baseline'),
      candidate = totals(group, 'candidate');
    return {
      phase,
      starts: group.length,
      meanCashXor: difference(group, 'cash').meanXor,
      meanMarkedXor: difference(group, 'marked').meanXor,
      fills: candidate.fills - baseline.fills,
      failures: candidate.failures - baseline.failures,
      idle: candidate.idle - baseline.idle,
      worstBps: candidate.worstBps - baseline.worstBps,
      open: candidate.open - baseline.open,
    };
  });
}

/** Pool only identical starts, changing the reference outcome without altering the selected calendar. */
function compare(current: ReturnType<typeof parse>, prior?: ReturnType<typeof parse>, resample = false) {
  if (prior) assert.deepEqual(current.controls, prior.controls, 'Different paired controls');
  const rows = scenarios.flatMap((scenario) =>
    [false, true].map((daily) => {
      const paired = current.groups[scenario]
        .map((r, i) => ({ ...r, baseline: prior?.groups[scenario][i].candidate ?? r.baseline }))
        .filter((r) => daily || !r.phase);
      const accepted = paired.filter((r) => r.accepted);
      return {
        scenario,
        daily,
        scheduled: paired.length,
        accepted: accepted.length,
        baseline: totals(paired, 'baseline'),
        candidate: totals(paired, 'candidate'),
        delta: { cash: difference(paired, 'cash'), marked: difference(paired, 'marked'), leaveOneOut: omitted(paired) },
        cohorts: {
          sharedFills: contribution(accepted.filter((r) => r.baseline.fills && r.candidate.fills)),
          gainedFills: contribution(accepted.filter((r) => !r.baseline.fills && r.candidate.fills)),
          lostFills: contribution(accepted.filter((r) => r.baseline.fills && !r.candidate.fills)),
          neitherFilled: contribution(accepted.filter((r) => !r.baseline.fills && !r.candidate.fills)),
        },
        ...(daily && { phases: shifts(paired) }),
        ...(!daily && resample && { bootstrap: bootstrap(paired) }),
      };
    })
  );
  // Compare exact sums over matched starts. Two distinct sums can round to the same displayed mean.
  const direct = rows.filter((r) => r.scenario === 'direct'),
    delayed = rows.filter((r) => r.scenario !== 'direct');
  const criteria = {
    directFills: direct.every(({ baseline: b, candidate: c }) => c.fills >= b.fills),
    directCash: direct.every(({ baseline: b, candidate: c }) => units(c.totalCashXor) >= units(b.totalCashXor)),
    directIdle: direct.every(({ baseline: b, candidate: c }) => c.idle <= b.idle),
    moreFills: delayed.every(({ baseline: b, candidate: c }) => c.fills > b.fills),
    moreCash: delayed.every(({ baseline: b, candidate: c }) => units(c.totalCashXor) > units(b.totalCashXor)),
    moreMarked: delayed.every(({ baseline: b, candidate: c }) => units(c.totalMarkedXor) > units(b.totalMarkedXor)),
    fewerFailures: delayed.every(({ baseline: b, candidate: c }) => c.failures < b.failures),
    feeOnly: delayed.every(({ baseline: b, candidate: c }) => c.feeOnly <= b.feeOnly),
    drawdown: delayed.every(({ baseline: b, candidate: c }) => c.worstBps <= b.worstBps),
    unsold: delayed.every(({ baseline: b, candidate: c }) => c.open <= b.open),
  };
  return { criteria, passed: Object.values(criteria).every(Boolean), rows };
}

/** Keep the comparator files fixed. Supplied archives support in-memory synthetic testing. */
function archives(): Archive {
  const read = (path: string, expected: string) => {
    const csv = readFileSync('docs/reports/smart-timing/' + path, 'utf8');
    assert.equal(createHash('sha256').update(csv).digest('hex'), expected, 'Changed comparison ledger ' + path);
    return csv;
  };
  return {
    nativeNow: read('components/nativeNow.csv', 'f8f6f7854beac156acecf90ee4990271a881ecf901f36d9490729f5aa5b262d2'),
    anchorNow: read('components/anchorNow.csv', '0adaa38741e4b1e5595b37ebf45a3f1a6f470a8e0f0a9f6a301e88112610a1fb'),
    timing: read('grants.csv', 'bdf76c1f4d46cac3f4590921d93258aefbc1f1e54d76bbd0c91dd6c851a5baa0'),
  };
}

/** Compare the frozen strategy with the size-only primary reference and three additional controls. */
export function patienceComparison(csv: string, archive: Archive = archives()) {
  const current = parse(csv, 'patience');
  return {
    nativeNow: compare(current, parse(archive.nativeNow, 'nativeNow'), true),
    anchorNow: compare(current, parse(archive.anchorNow, 'anchorNow'), true),
    timing: compare(current, parse(archive.timing, 'timing')),
    v22: compare(current),
  };
}
