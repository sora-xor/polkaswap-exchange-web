/** Rebuild the paired report without loading a market. Run with RESULTS_DIR
 * and optionally SPACING_DIR as a second argument for the exploratory report.
 * Pass --pack DIR [--spacing] to write a compressed NDJSON archive to stdout. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import type { carryStudy } from './smart-cohort-carry';
import { cohortComparison, type WalletRow } from './smart-cohort-metrics';
import type { phaseComparison } from './smart-cohort-phase';
import type { cohortStudy } from './smart-cohort-study';
import { auditRotation } from './smart-rotate-audit';
import { rotationEquity } from './smart-rotate-equity';
import { rotationCases, rotationManifest, type rotateStudy, type RotationCase } from './smart-rotate-study';
import { spacingManifest, spacingCases, type spacingStudy, type SpacingCase } from './smart-rotate-spacing';
import { HOUR, units, xor } from './smart-validation-replay';

type Replay = ReturnType<typeof rotateStudy> | ReturnType<typeof spacingStudy>;
type Arm = 'sync' | 'spread' | 'fixed' | 'current';
type Outcome = Replay['outcomes'];
type Comparison = ReturnType<typeof cohortComparison>;
const previous = 'docs/reports/smart-cohort/';
const here = 'docs/reports/smart-rotate/';

/** Verify each control against the prior evidence seal before using any rows. */
function references(s: RotationCase | SpacingCase, pins: Map<string, string>) {
  const read = (name: string) => {
    const file = previous + name + '/' + s.schedule.name + '.json';
    const data = readFileSync(file);
    assert.equal(createHash('sha256').update(data).digest('hex'), pins.get(file), file);
    const output = JSON.parse(data.toString('utf8'));
    assert.deepEqual(output.schedule, s.schedule);
    return output;
  };
  if (s.carry) {
    const r: ReturnType<typeof carryStudy> = read('carry');
    return { sync: r.sync.outcomes, spread: r.spread.outcomes, fixed: r.fixed.outcomes };
  }
  const base: ReturnType<typeof cohortStudy> = read('paired');
  const extension: ReturnType<typeof phaseComparison> = read('fixed');
  return { sync: base.sync, spread: base.spread, fixed: extension.fixed.outcomes };
}

type Design = RotationCase | SpacingCase;

/** Read a directory or an ordered archive in exactly the declared schedule order.
 * Never substitute another date or arm when a result is missing. */
function resultLines(source: string, designs: Design[]) {
  if (source.endsWith('.ndjson.gz')) {
    const lines = gunzipSync(readFileSync(source), { maxOutputLength: 64 * 1024 * 1024 })
      .toString('utf8')
      .trimEnd()
      .split('\n');
    assert.equal(lines.length, designs.length);
    return lines;
  }
  return designs.map(({ schedule, carry, mode }) => {
    const line = readFileSync(
      join(source, carry ? 'carry' : 'ordinary', mode, schedule.name + '.json'),
      'utf8'
    ).trimEnd();
    assert(line && !line.includes('\n'));
    return line;
  });
}

/** Compact the exact replay rows for distribution without creating hundreds
 * of new files. A decompressed line is one complete schedule. */
export function packRotation(source: string, spacing: boolean) {
  const lines = resultLines(source, spacing ? spacingCases() : rotationCases());
  return gzipSync(lines.join('\n') + '\n', { level: 9 });
}

/** Pair the same starts and recompute all economic criteria independently
 * against each original clock. Record who benefited from an early first slot. */
function compare(line: string, design: Design, pins: Map<string, string>) {
  const { schedule, carry, mode } = design;
  const replay: Replay = JSON.parse(line);
  assert.deepEqual({ schedule: replay.schedule, carry: replay.carry, mode: replay.mode }, design);
  const audit = auditRotation(replay);
  const prior = references(design, pins);
  if (mode === 'round' && schedule.users === 1) {
    const control = structuredClone(prior.fixed);
    for (const g of control) for (const w of g.rows) w.arm = mode;
    assert.deepEqual(replay.outcomes, control, 'Solo rotation must equal the fixed clock');
  }
  const rows = (arm: Outcome) => arm.flatMap((g) => g.rows);
  const current = rows(replay.outcomes);
  const vsFixed = cohortComparison(rows(prior.fixed), current);
  const vsSync = cohortComparison(rows(prior.sync), current);
  const vsSpread = cohortComparison(rows(prior.spread), current);
  const equity = rotationEquity(rows(prior.fixed), current, schedule.seed);
  const controls = { sync: rows(prior.sync), spread: rows(prior.spread), fixed: rows(prior.fixed) };
  return { schedule, mode, carry, audit, vsFixed, vsSync, vsSpread, equity, controls, current, replay };
}
type Compared = ReturnType<typeof compare>;

/** Compare individual wallet outcomes using the same fixed timing as the
 * counterfactual. A failure without a fill never counts as a successful trade. */
function distribution(batch: Compared[], arm: Arm) {
  const all = batch.flatMap((t) => (arm === 'current' ? t.current : t.controls[arm]));
  const fixed = batch.flatMap((t) => t.controls.fixed);
  assert(
    all.every(
      (r, i) => r.scenario === fixed[i].scenario && r.wallet === fixed[i].wallet && r.startMs === fixed[i].startMs
    )
  );
  const grants = Map.groupBy(all, (r) => r.scenario + '/' + r.startMs);
  let gaps = 0n,
    pairs = 0n;
  for (const group of grants.values()) {
    const cash = group.map((r) => units(r.cashXor));
    for (const [i, value] of cash.entries())
      for (let j = 0; j < i; j++) {
        const diff = value - cash[j];
        gaps += diff < 0n ? -diff : diff;
        pairs++;
      }
  }

  const sum = (rows: WalletRow[], key: 'cashXor' | 'markedXor' | 'feesXor' = 'cashXor') =>
    rows.reduce((a, r) => a + units(r[key]), 0n);
  const mean = (rows: WalletRow[]) => xor(sum(rows) / BigInt(rows.length));
  const count = (test: (row: WalletRow, baseline: WalletRow) => boolean) =>
    all.filter((r, i) => test(r, fixed[i])).length;
  const idle = (r: WalletRow) => r.accepted && !r.fills && !r.failures && !r.pending;
  const ranks = batch.map((t) => t.equity[arm === 'fixed' ? 'fixed' : 'rotated'].ranks);
  const rank = (i: number) =>
    xor(
      ranks.reduce((a, l) => a + units(l.at(i)!.totalCashXor), 0n) / BigInt(ranks.reduce((a, l) => a + l[0].paths, 0))
    );
  const starts = Array.from(Map.groupBy(all, (r) => r.startMs).values());
  assert.equal(starts.length, 14);
  assert(starts.every((group) => group.length === starts[0].length));
  const best = starts.map((group) => sum(group)).reduce((a, b) => (a > b ? a : b));
  const walletTotals = Array.from(Map.groupBy(all, (r) => r.scenario + '/' + r.wallet).values(), (group) => sum(group));
  const stats = Object.fromEntries(
    (['fills', 'cycles', 'failures', 'failedBuys', 'failedSales', 'collisionMisses'] as const).map((k) => [
      k,
      all.reduce((a, r) => a + r[k], 0),
    ])
  );
  return {
    paths: all.length,
    meanPairGapXor: xor(gaps / pairs),
    accepted: count((r) => r.accepted),
    idle: count(idle),
    feeOnly: count((r) => !r.fills && !!r.failures),
    filled: count((r) => !!r.fills),
    ...stats,
    open: count((r) => r.open),
    pending: count((r) => r.pending),
    wins: count((r) => units(r.cashXor) > 0n),
    losses: count((r) => units(r.cashXor) < 0n),
    meanCashXor: mean(all),
    meanMarkedXor: xor(sum(all, 'markedXor') / BigInt(all.length)),
    meanFeesXor: xor(sum(all, 'feesXor') / BigInt(all.length)),
    olderMeanXor: mean(all.filter((r) => r.panel === 'older')),
    recentMeanXor: mean(all.filter((r) => r.panel === 'recent')),
    withoutBestStartXor: xor((sum(all) - best) / BigInt(all.length - starts[0].length)),
    worstDrawdownBps: Math.max(...all.map((r) => r.drawdownBps)),
    losingWalletSchedules: walletTotals.filter((v) => v < 0n).length,
    walletSchedules: walletTotals.length,
    ...(arm === 'sync' || arm === 'spread' ? {} : { earliestMeanXor: rank(0), latestMeanXor: rank(-1) }),
    ...(arm === 'current'
      ? {
          vsFixed: {
            moreCash: count((r, b) => units(r.cashXor) > units(b.cashXor)),
            lessCash: count((r, b) => units(r.cashXor) < units(b.cashXor)),
            idleToFill: count((r, b) => idle(b) && !!r.fills),
            idleToFees: count((r, b) => idle(b) && !!r.failures && !r.fills),
            fillToIdle: count((r, b) => idle(r) && !!b.fills),
            feesToIdle: count((r, b) => idle(r) && !!b.failures && !b.fills),
          },
        }
      : {}),
  };
}

/** A schedule contributes one decision regardless of wallet count. */
function gates(items: Comparison[]) {
  const keys = Object.keys(items[0].criteria) as (keyof Comparison['criteria'])[];
  return {
    passed: items.filter((t) => t.passed).length,
    counts: Object.fromEntries(keys.map((k) => [k, items.filter((t) => t.criteria[k]).length])),
  };
}

/** Keep counts across mixed schedules separate from the overlapping calendar. */
function primary(batch: Compared[]) {
  const rows = batch.filter((t) => t.schedule.primary);
  assert.equal(rows.length, 24);
  const arm = rows[0].mode;
  const audit = Object.fromEntries(
    (Object.keys(rows[0].audit) as (keyof Compared['audit'])[]).map((k) => [
      k,
      rows.reduce((a, t) => a + t.audit[k], 0),
    ])
  );
  const paired = rows.filter((t) => t.vsSync.passed && t.vsFixed.passed).length;
  const firstHour = rows.flatMap((t) =>
    t.replay.outcomes.flatMap((g) => g.traces.filter((r) => r.quotedAt < g.startMs + HOUR))
  );
  return {
    arm,
    paired,
    vsFixed: gates(rows.map((t) => t.vsFixed)),
    vsSync: gates(rows.map((t) => t.vsSync)),
    vsSpread: gates(rows.map((t) => t.vsSpread)),
    audit,
    firstHourOrders: firstHour.length,
    firstHourFailed: firstHour.filter((r) => r.status === 'failed').length,
    narrowerRankRange: rows.filter((t) => units(t.equity.delta.rankRangeXor) < 0n).length,
    smallerPairGap: rows.filter((t) => units(t.equity.delta.meanPairGapXor!) < 0n).length,
  };
}

/** Verify phase-zero rows from all overlapping calendars against the disjoint
 * runs, including actual receipts, locks, omissions and confirmation hours. */
function calendars(batch: Compared[]) {
  for (const t of batch.filter((t) => t.schedule.calendar === 'daily')) {
    const name = t.schedule.name.replace(/^daily-/, 'primary-');
    const expected = batch.find((x) => x.schedule.name === name && x.mode === t.mode)!;
    const part = structuredClone(t.replay.outcomes.filter((g) => g.rows[0].phase === 0));
    const times = new Set(part.map((g) => g.startMs));
    for (const g of part) for (const r of g.rows) r.scenario = name;
    assert.deepEqual(part, expected.replay.outcomes);
    assert.deepEqual(
      t.replay.logs.filter((l) => times.has(l.startMs)),
      expected.replay.logs
    );
  }
}

/** Compare a separately scored treatment with an exact matched clock.
 * Never compare different reserve assumptions, start dates or wallet counts. */
function matched(rows: Compared[], prior: Compared[]) {
  const indexed = new Map(prior.map((r) => [r.schedule.name, r]));
  return gates(
    rows
      .filter((r) => r.schedule.primary)
      .map((t) => {
        const reference = indexed.get(t.schedule.name)!;
        assert(reference.carry === t.carry);
        return cohortComparison(reference.current, t.current);
      })
  );
}

/** Apply the predeclared rule on both reserve assumptions. The spacing
 * experiment has its own score and cannot trigger a promotion. */
export function rotationReport(dir: string, spacingDir?: string) {
  assert.equal(rotationManifest(), readFileSync(here + 'protocol.sha256', 'utf8'));
  const pins = new Map(
    readFileSync(previous + 'evidence.sha256', 'utf8')
      .trimEnd()
      .split('\n')
      .map((line) => [line.slice(66), line.slice(0, 64)])
  );
  const load = (path: string, designs: Design[]) =>
    resultLines(path, designs).map((line, i) => compare(line, designs[i], pins));
  const original = load(dir, rotationCases());
  let trials = original;
  if (spacingDir !== undefined) {
    assert.equal(spacingManifest(), readFileSync(here + 'spacing.sha256', 'utf8'));
    trials = load(spacingDir, spacingCases());
  }
  const first = spacingDir === undefined ? 'round' : 'spaced';
  const second = spacingDir === undefined ? 'minute' : 'steady';
  const book = (carry: boolean) => {
    const all = trials.filter((t) => t.carry === carry);
    calendars(all);
    const base = all.filter((t) => t.mode === first),
      alt = all.filter((t) => t.mode === second);
    const metrics = (subset: Compared[]) => {
      const main = subset.filter((t) => t.mode === first);
      return {
        sync: distribution(main, 'sync'),
        spread: distribution(main, 'spread'),
        fixed: distribution(main, 'fixed'),
        [first]: distribution(main, 'current'),
        [second]: distribution(
          subset.filter((t) => t.mode === second),
          'current'
        ),
      };
    };
    const selected = all.filter((t) => t.schedule.primary);
    const group = (key: (s: RotationCase['schedule']) => string) =>
      Object.fromEntries(
        Array.from(
          Map.groupBy(selected, (t) => key(t.schedule)),
          ([k, v]) => [k, metrics(v)]
        )
      );
    const a = primary(base),
      b = primary(alt);
    return {
      count: all.length,
      [first]: a,
      [second]: b,
      totals: metrics(selected),
      byUsers: group((s) => String(s.users)),
      bySetting: group((s) => [s.users, s.depth, s.haircut].join('-')),
      ...(spacingDir === undefined
        ? {}
        : {
            spacedVsSteady: matched(base, alt),
            spacedVsRound: matched(
              base,
              original.filter((t) => t.carry === carry && t.mode === 'round')
            ),
          }),
    };
  };
  const overall = (key: keyof Compared['audit']) => trials.reduce((a, t) => a + t.audit[key], 0);
  const verified = {
    schedules: trials.length,
    quotes: overall('quotes'),
    orders: overall('orders'),
    entryReserved: overall('entryReserved'),
    saleReserved: overall('saleReserved'),
    entryCutoff: overall('entryCutoff'),
    saleCutoff: overall('saleCutoff'),
    soloMatches: trials
      .filter((t) => t.schedule.users === 1 && t.mode === 'round')
      .reduce((a, t) => a + t.current.length, 0),
  };
  const ordinary = book(false),
    carry = book(true);
  const cases = trials.map((t) => ({
    name: t.schedule.name,
    carry: t.carry,
    mode: t.mode,
    audit: t.audit,
    vsFixed: t.vsFixed.criteria,
    vsSync: t.vsSync.criteria,
    vsSpread: t.vsSpread.criteria,
    change: t.vsFixed.cash,
    panels: t.vsFixed.panels,
    meanCashXor: t.vsFixed.candidate.meanCashXor,
    fills: t.vsFixed.candidate.fills,
    idle: t.vsFixed.candidate.idle,
    failures: t.vsFixed.candidate.failures,
    open: t.vsFixed.candidate.open,
    worstDrawdownBps: t.vsFixed.candidate.worstDrawdownBps,
    ...(t.schedule.primary ? { equity: t.equity } : {}),
  }));
  return {
    verified,
    promote:
      spacingDir === undefined &&
      [false, true].every(
        (carry) =>
          trials.filter(
            (t) => t.carry === carry && t.mode === 'round' && t.schedule.primary && t.vsSync.passed && t.vsFixed.passed
          ).length === 24
      ),
    ordinary,
    carry,
    cases,
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args[0] === '--pack') {
    assert(args.length === 2 || (args.length === 3 && args[2] === '--spacing'));
    process.stdout.write(packRotation(args[1], args.length === 3));
  } else {
    assert(args.length === 1 || args.length === 2);
    process.stdout.write(JSON.stringify(rotationReport(args[0], args[1]), null, 2) + '\n');
  }
}
