/** Offline paired accounting. No historical prices enter the scorer.
 * Pass a replay directory or archive. Use --pack DIRECTORY for ordered NDJSON. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { auditRequote } from './smart-requote-audit';
import { earlierSessions } from './smart-requote-history';
import { immediateCases, immediateManifest, type immediateStudy } from './smart-requote-immediate';
import { waitOutcomes } from './smart-requote-outcomes';
import { requoteManifest, type requoteStudy, type RequoteCheck } from './smart-requote-study';
import { backlogCases } from './smart-backlog-study';
import { cohortComparison, type WalletRow } from './smart-cohort-metrics';
import { auditQueue } from './smart-queue-audit';
import { queueCases, type queueStudy } from './smart-queue-study';
import { units, xor } from './smart-validation-replay';

type Trial = ReturnType<typeof requoteStudy> | ReturnType<typeof immediateStudy>;
type Reference = ReturnType<typeof queueStudy>;

const archive = 'docs/reports/smart-queue/replay.ndjson.gz';

/** Require the entire study, including sensitivity cases and shadow predictions. */
function lines(source: string, count: number) {
  if (!source.endsWith('.ndjson.gz')) {
    return Array.from({ length: count }, (_, i) => {
      const line = readFileSync(join(source, i + '.json'), 'utf8').trimEnd();
      assert(line && !line.includes('\n'));
      return line;
    });
  }
  const records = gunzipSync(readFileSync(source), { maxOutputLength: 256 * 1024 * 1024 })
    .toString()
    .trimEnd()
    .split('\n');
  assert.equal(records.length, count);
  return records;
}

/** Keep the exact receipt, prediction and base-unit strings in design order. */
export function packRequote(source: string, immediate = false) {
  return gzipSync(lines(source, immediate ? immediateCases().length : backlogCases().length).join('\n') + '\n', {
    level: 9,
  });
}

/** Require the same control through the initial decision. In shadow mode
 * and in the absence of advances, every byte of the original trial must match. */
function match(trial: Trial, reference: string) {
  const { replay, policy, mode, denials, checks } = trial;
  const prior: Reference = JSON.parse(reference);
  assert.equal(policy, prior.policy);
  assert.deepEqual(replay.schedule, prior.replay.schedule);
  assert.equal(replay.mode, prior.replay.mode);
  assert.equal(replay.carry, prior.replay.carry);
  const audit = auditQueue(replay, denials, policy === 'outsider' ? 0 : undefined);
  auditRequote(trial);
  if (trial.mode !== 'immediate') {
    for (const { forecast: f, input } of trial.checks) {
      assert(Number.isSafeInteger(f.paths) && f.paths > 0);
      for (const { sizes: s } of [f.fixed, f.variable]) {
        const bins = [s.smaller, s.same, s.larger, s.unsigned];
        assert(bins.every((n) => Number.isSafeInteger(n) && n >= 0));
        assert.equal(
          bins.reduce((a, b) => a + b, 0),
          f.paths,
          'Incomplete replacement paths'
        );
        assert.equal(s.meanInput === null, s.unsigned === f.paths);
        assert.equal(s.meanSignMs === null, s.unsigned === f.paths);
      }
      assert(!f.fixed.sizes.smaller && !f.fixed.sizes.larger);
      assert(!f.fixed.sizes.same || f.fixed.sizes.meanInput === input);
      for (const depth of ['full', 'half'] as const) assert.deepEqual(f.fixed[depth].now, f.variable[depth].now);
      assert.equal(
        f.advance,
        [f.variable.full, f.variable.half].every((d) => d.enter && d.now.openBps <= d.later.openBps)
      );
    }
  }
  const changes = checks.filter((c) => c.advanced);
  if (!changes.length || mode === 'shadow')
    assert(JSON.stringify({ policy, replay, denials }) === reference, 'Unchanged path diverged');
  const before = prior.replay.outcomes.flatMap((g) => g.rows),
    after = replay.outcomes.flatMap((g) => g.rows);
  const comparison = cohortComparison(before, after);
  if (policy === 'guard') assert.equal(comparison.candidate.collisionMisses, 0);
  const byStart = new Map(replay.outcomes.map((g) => [g.startMs, g]));
  const starts = new Set(changes.map((c) => c.startMs));
  const advances = changes.map((c) => {
    const grant = byStart.get(c.startMs)!;
    const order = grant.traces.find((o) => o.wallet === c.wallet && o.quotedAt === c.at)!;
    const r = grant.rows[c.wallet];
    const b = prior.replay.outcomes.find((g) => g.startMs === c.startMs)!.rows[c.wallet];
    return {
      status: order.status,
      newlyActive: idle(b),
      open: r.open,
      profitable: units(r.cashXor) > 0n,
      delta: units(r.cashXor) - units(b.cashXor),
    };
  });
  return { trial, policy, mode, replay, audit, checks, before, after, comparison, advances, starts };
}
type Pair = ReturnType<typeof match>;

/** Average wallet returns over scheduled capital including refusals at zero.
 * Means are truncated only after all codec amounts have been added. */
function economics(rows: WalletRow[]) {
  const count = (predicate: (r: WalletRow) => boolean) => rows.filter(predicate).length;
  const sum = (key: 'fills' | 'failures' | 'cycles' | 'failedBuys' | 'failedSales' | 'collisionMisses') =>
    rows.reduce((n, r) => n + r[key], 0);
  const total = (items: WalletRow[], key: 'cashXor' | 'markedXor' | 'feesXor' = 'cashXor') =>
    items.reduce((s, r) => s + units(r[key]), 0n);
  const mean = (items: WalletRow[]) => xor(total(items) / BigInt(items.length));
  const n = BigInt(rows.length);
  const starts = Array.from(
    Map.groupBy(rows, (r) => r.startMs),
    ([startMs, group]) => ({ startMs, totalCashXor: xor(total(group)) })
  );
  assert.equal(starts.length, 14);
  const best = starts.map((s) => units(s.totalCashXor)).reduce((a, b) => (a > b ? a : b));
  return {
    paths: rows.length,
    accepted: count((r) => r.accepted),
    idle: count(idle),
    feeOnly: count((r) => !r.fills && !!r.failures),
    filled: count((r) => !!r.fills),
    wins: count((r) => units(r.cashXor) > 0n),
    losses: count((r) => units(r.cashXor) < 0n),
    fills: sum('fills'),
    cycles: sum('cycles'),
    failures: sum('failures'),
    failedBuys: sum('failedBuys'),
    failedSales: sum('failedSales'),
    collisionMisses: sum('collisionMisses'),
    open: count((r) => r.open),
    pending: count((r) => r.pending),
    worstDrawdownBps: Math.max(...rows.map((r) => r.drawdownBps)),
    totalCashXor: xor(total(rows)),
    meanCashXor: mean(rows),
    meanMarkedXor: xor(total(rows, 'markedXor') / n),
    meanFeesXor: xor(total(rows, 'feesXor') / n),
    withoutBestStartXor: xor((total(rows) - best) / (n - n / 14n)),
    earlierMeanXor: mean(rows.filter((r) => r.panel === 'older')),
    recentMeanXor: mean(rows.filter((r) => r.panel === 'recent')),
    starts,
  };
}

/** Approvals with no fill, paid failure or unresolved order. */
function idle(r: WalletRow) {
  return r.accepted && !r.fills && !r.failures && !r.pending;
}

/** Preserve each paired wallet identity when counting idle and open transitions. */
function group(pairs: Pair[]) {
  const before = pairs.flatMap((p) => p.before),
    after = pairs.flatMap((p) => p.after);
  for (const [i, r] of before.entries()) assert(r.startMs === after[i].startMs && r.wallet === after[i].wallet);
  const count = (f: (a: WalletRow, b: WalletRow) => boolean) => before.filter((a, i) => f(a, after[i])).length;
  const total = (f: (r: Pair) => number) => pairs.reduce((s, p) => s + f(p), 0);

  const changes = pairs.flatMap((p) => p.advances);
  const net = changes.reduce((s, c) => s + c.delta, 0n);
  const overall = pairs.reduce((s, p) => s + units(p.comparison.delta.totalCashXor), 0n);
  const keys = Object.keys(pairs[0].comparison.criteria) as (keyof Pair['comparison']['criteria'])[];
  return {
    scenarios: pairs.length,
    passed: total((p) => Number(p.comparison.passed)),
    criteria: Object.fromEntries(keys.map((k) => [k, total((p) => Number(p.comparison.criteria[k]))])),
    checks: total((p) => p.checks.length),

    advances: changes.length,
    changedStarts: new Set(pairs.flatMap((p) => Array.from(p.starts))).size,
    earlier: {
      filled: changes.filter((c) => c.status === 'filled').length,
      failed: changes.filter((c) => c.status === 'failed').length,
      open: changes.filter((c) => c.open).length,
      profitable: changes.filter((c) => c.profitable).length,
      previouslyIdle: changes.filter((c) => c.newlyActive).length,
      ownCashChangeXor: xor(net),
      otherCashChangeXor: xor(overall - net),
      totalCashChangeXor: xor(overall),
    },
    deniedBuys: total((p) => p.audit.deniedBuys),
    deniedSales: total((p) => p.audit.deniedSales),
    before: economics(before),
    after: economics(after),
    transitions: {
      cashUp: count((a, b) => units(b.cashXor) > units(a.cashXor)),
      cashDown: count((a, b) => units(b.cashXor) < units(a.cashXor)),
      idleToFill: count((a, b) => idle(a) && !!b.fills),
      fillToIdle: count((a, b) => !!a.fills && idle(b)),
      newOpen: count((a, b) => !a.open && b.open),
      avoidedOpen: count((a, b) => a.open && !b.open),
      profitToIdle: count((a, b) => units(a.cashXor) > 0n && idle(b)),
      idleToProfit: count((a, b) => idle(a) && units(b.cashXor) > 0n),
    },
  };
}

/** Describe each successive screen on the unmodified watch opportunities.
 * The decision itself compares exact integer totals before normalization. */
function requirements(checks: RequoteCheck[], key: 'variable' | 'fixed') {
  const all = checks.map((c) => [c.forecast[key].full, c.forecast[key].half]);
  const better = all.filter((pair) => pair.every((d) => BigInt(d.delta) > 0n));
  const robust = better.filter((pair) => pair.every((d) => BigInt(d.now.trimmed) > 0n && BigInt(d.robustNow) > 0n));
  const wins = robust.filter((pair) => pair.every((d) => d.now.winBps >= d.later.winBps && d.now.winBps > 5000));
  const safe = all.filter((pair) => pair.every((d) => d.enter));
  return {
    checks: checks.length,
    positiveAdvantage: better.length,
    robustCash: robust.length,
    profitableMajority: wins.length,
    pairedEntry: safe.length,
    advance: safe.filter((pair) => pair.every((d) => d.now.openBps <= d.later.openBps)).length,
  };
}

/** Labels come from the unchanged control. Events after an intervention
 * may diverge and must never supply a waiting label for the active arm. */
function shadowReview(active: Pair[], shadow: Pair[]) {
  assert.equal(shadow.length, 24);
  const trials = shadow.map((p) => {
    assert(p.trial.mode === 'shadow');
    const paired = active.find((a) => a.replay.schedule.name === p.replay.schedule.name)!;
    const i = p.trial.checks.findIndex((c) => c.forecast.advance);
    if (i < 0) assert.deepEqual(paired.checks, p.checks);
    else {
      assert.deepEqual(paired.checks.slice(0, i), p.checks.slice(0, i));
      assert.deepEqual(paired.checks[i], { ...p.checks[i], advanced: true });
    }
    return p.trial;
  });
  const checks = trials.flatMap((t) => t.checks);
  return {
    ...waitOutcomes(trials),
    earlierSessions: earlierSessions(trials),
    requirements: { variable: requirements(checks, 'variable'), fixed: requirements(checks, 'fixed') },
    changedEstimate: checks.filter((c) => c.forecast.variable.sizes.meanInput !== c.forecast.fixed.sizes.meanInput)
      .length,
  };
}

/** Daily calendars contain the original non-overlapping phase. The added
 * starts must not change any of its decisions, receipt histories or charges. */
function checkPhase(active: Pair[]) {
  for (const p of active.filter((t) => t.replay.schedule.calendar === 'daily')) {
    const name = p.replay.schedule.name.replace(/^daily-/, 'primary-');
    const paired = active.find(
      (t) =>
        t.replay.mode === p.replay.mode &&
        t.replay.carry === p.replay.carry &&
        t.policy === p.policy &&
        t.replay.schedule.name === name
    )!;
    const grants = structuredClone(p.replay.outcomes.filter((g) => !g.rows[0].phase));
    for (const g of grants) for (const r of g.rows) r.scenario = name;
    const starts = new Set(grants.map((g) => g.startMs));
    assert.deepEqual(grants, paired.replay.outcomes);
    assert.deepEqual(
      p.checks.filter((c) => starts.has(c.startMs)),
      paired.checks
    );
    assert.deepEqual(
      p.replay.logs.filter((c) => starts.has(c.startMs)),
      paired.replay.logs
    );
  }
}

/** Validate and score the independently sealed immediate-entry sensitivity
 * separately. Its results cannot affect qualification of the forecast rule. */
export function requoteReport(source: string, immediate?: string) {
  assert.equal(requoteManifest(), readFileSync('docs/reports/smart-requote/protocol.sha256', 'utf8'));
  const prior = queueCases(),
    references = lines(archive, prior.length);
  const compare = (line: string, basis: (typeof prior)[number], expected: Trial['mode']) => {
    const trial: Trial = JSON.parse(line);
    const { mode, carry, schedule } = trial.replay;
    assert.equal(trial.mode, expected);
    assert.deepEqual({ policy: trial.policy, mode, carry, schedule }, basis);
    const j = prior.findIndex(
      (d) => d.mode === mode && d.carry === carry && d.schedule.name === schedule.name && d.policy === trial.policy
    );
    assert(j >= 0);
    return match(trial, references[j]);
  };
  const cases = backlogCases(),
    records = lines(source, cases.length);
  const trials = cases.map(({ modeScreen, ...basis }, i) => compare(records[i], basis, modeScreen));
  const stress = () => {
    if (!immediate) return null;
    assert.equal(immediateManifest(), readFileSync('docs/reports/smart-requote/immediate.sha256', 'utf8'));
    const designs = immediateCases(),
      files = lines(immediate, designs.length);
    const pairs = designs.map((basis, i) => compare(files[i], basis, 'immediate'));
    assert.equal(pairs.length, 48);
    return { ordinary: group(pairs.filter((p) => !p.replay.carry)), carry: group(pairs.filter((p) => p.replay.carry)) };
  };
  const active = trials.filter((t) => t.mode === 'active');
  checkPhase(active);
  const main = (carry: boolean, mode: Trial['replay']['mode']) => {
    const primary = trials.filter(
      (t) => t.replay.schedule.primary && t.replay.mode === mode && t.replay.carry === carry
    );
    const guard = primary.filter((t) => t.policy === 'guard' && t.mode === 'active');
    const outsider = primary.filter((t) => t.policy === 'outsider');
    assert.equal(guard.length, 24);
    assert.equal(outsider.length, 24);
    const settings = Map.groupBy(guard, (t) => {
      const s = t.replay.schedule;
      return [s.users, s.depth, s.haircut].join('-');
    });
    return {
      guard: group(guard),
      outsider: group(outsider),
      shadow: shadowReview(
        guard,
        primary.filter((t) => t.mode === 'shadow')
      ),
      bySetting: Object.fromEntries(Array.from(settings, ([k, v]) => [k, group(v)])),
    };
  };
  const ordinary = { spaced: main(false, 'spaced'), steady: main(false, 'steady') };
  const carry = { spaced: main(true, 'spaced'), steady: main(true, 'steady') };
  const qualifies = (mode: 'spaced' | 'steady') =>
    ordinary[mode].guard.passed === 24 && carry[mode].guard.passed === 24;
  const verified = {
    schedules: trials.length,
    shadowIdentical: trials.length - active.length,
    guarded: active.filter((p) => p.policy === 'guard').length,
    outsider: active.filter((p) => p.policy === 'outsider').length,
    activeChecks: active.reduce((s, p) => s + p.checks.length, 0),
    shadowChecks: trials.filter((p) => p.mode === 'shadow').reduce((s, p) => s + p.checks.length, 0),
    activeOrders: active.reduce((s, p) => s + p.audit.orders, 0),
    activeQuotes: active.reduce((s, p) => s + p.audit.quotes, 0),

    advances: active.reduce((s, p) => s + p.advances.length, 0),
    activeIdentical: active.filter((p) => !p.advances.length).length,
  };
  const details = active.map(({ replay: r, policy, checks, advances, comparison: c }) => ({
    name: r.schedule.name,
    carry: r.carry,
    mode: r.mode,
    policy,
    checks: checks.length,
    advances: advances.length,
    criteria: c.criteria,
    cash: c.cash,
    delta: c.delta,
    meanCashXor: c.candidate.meanCashXor,
    fills: c.candidate.fills,
    cycles: c.candidate.cycles,
    idle: c.candidate.idle,
    failures: c.candidate.failures,
    open: c.candidate.open,
    pending: c.candidate.pending,
    worstDrawdownBps: c.candidate.worstDrawdownBps,
  }));
  return {
    verified,
    qualifies: { spaced: qualifies('spaced'), steady: qualifies('steady') },
    ordinary,
    carry,
    immediate: stress(),
    details,
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if ((args[0] === '--pack' || args[0] === '--pack-immediate') && args.length === 2)
    process.stdout.write(packRequote(args[1], args[0] === '--pack-immediate'));
  else {
    assert(args.length === 1 || args.length === 2);
    process.stdout.write(JSON.stringify(requoteReport(args[0], args[1]), null, 2) + '\n');
  }
}
