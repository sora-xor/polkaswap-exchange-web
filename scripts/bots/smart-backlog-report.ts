/** Offline paired accounting. No historical prices enter the scorer.
 * Pass a replay directory or archive. Use --pack DIRECTORY for ordered NDJSON. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { auditBacklog } from './smart-backlog-audit';
import { backlogCases, backlogManifest, type backlogStudy, type BacklogCheck } from './smart-backlog-study';
import { cohortComparison, type WalletRow } from './smart-cohort-metrics';
import { auditQueue } from './smart-queue-audit';
import { queueCases, type queueStudy } from './smart-queue-study';
import { HOUR, units, xor } from './smart-validation-replay';

type Trial = ReturnType<typeof backlogStudy>;
type Reference = ReturnType<typeof queueStudy>;
type Grant = Reference['replay']['outcomes'][number];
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
  const records = gunzipSync(readFileSync(source), { maxOutputLength: 96 * 1024 * 1024 })
    .toString()
    .trimEnd()
    .split('\n');
  assert.equal(records.length, count);
  return records;
}

/** Keep the exact receipt, prediction and base-unit strings in design order. */
export function packBacklog(source: string) {
  return gzipSync(lines(source, backlogCases().length).join('\n') + '\n', { level: 9 });
}

/** Label a forecast only on the unchanged path. Attribute paid misses since
 * the last cycle to this purchase. The gross debit upper bound is conservative
 * by at most one base unit. A pending sale leaves the remaining DAI unsold. */
function observed(c: BacklogCheck, g: Grant) {
  const all = g.traces.filter((o) => o.wallet === c.wallet);
  const i = all.findIndex((o) => o.side === 'buy' && o.quotedAt === c.at);
  assert(i >= 0);
  const buy = all[i];
  const forecast = c.forecast;
  if (buy.status !== 'filled') return { forecast, status: buy.status };
  let held = BigInt(buy.output!);
  let cash = -((BigInt(buy.input) + 1n) * 1000n - 1n) / 994n - BigInt(buy.fee);
  for (let j = i - 1; j >= 0 && all[j].side === 'buy' && all[j].status === 'failed'; j--) cash -= BigInt(all[j].fee);
  for (const sale of all.slice(i + 1)) {
    assert.equal(sale.side, 'sell');
    if (sale.status === 'pending') break;
    cash -= BigInt(sale.fee);
    if (sale.status === 'failed') continue;
    cash += BigInt(sale.output!);
    held -= BigInt(sale.input);
    assert(held >= 0n);
    if (!held) return { forecast, status: cash > 0n ? 'profit' : 'closedLoss', elapsedMs: sale.due - c.at };
  }
  return { forecast, status: 'open' };
}
type Observation = ReturnType<typeof observed>;

/** Compare the projected profitable exit fraction with conditional outcomes
 * for filled buys. Score each buy once, not once per overlapping window. */
function prediction(rows: Observation[]) {
  const count = (status: string) => rows.filter((r) => r.status === status).length;
  const filled = rows.filter((r) => r.status !== 'failed' && r.status !== 'pending');
  const score = (depth: 'full' | 'half', mode: 'solo' | 'queue') => {
    if (!filled.length) return null;
    let expected = 0,
      square = 0,
      hours = 0,
      absoluteHours = 0;
    for (const row of filled) {
      const r = row.forecast[depth][mode];
      const chance = r.exits / r.paths;
      const actual = row.status === 'profit';
      const time = actual ? Math.min(row.forecast.hours, row.elapsedMs! / HOUR) : row.forecast.hours;
      expected += chance;
      square += (chance - Number(actual)) ** 2;
      hours += r.hours / r.paths;
      absoluteHours += Math.abs(time - r.hours / r.paths);
    }
    const n = filled.length;
    return {
      meanProbability: expected / n,
      brier: square / n,
      meanCappedHours: hours / n,
      meanAbsoluteHoursError: absoluteHours / n,
    };
  };
  return {
    checks: rows.length,
    failed: count('failed'),
    pending: count('pending'),
    filled: filled.length,
    profit: count('profit'),
    closedLoss: count('closedLoss'),
    open: count('open'),
    full: { solo: score('full', 'solo'), queue: score('full', 'queue') },
    half: { solo: score('half', 'solo'), queue: score('half', 'queue') },
  };
}

/** Reconcile an individual schedule, including all shadow signatures, against
 * exactly the same grant calendar, receipt priority, liquidity and wallet count. */
function match(trial: Trial, reference: string) {
  const { policy, replay, denials, checks, mode } = trial;
  const prior: Reference = JSON.parse(reference);
  assert.equal(policy, prior.policy);
  assert.deepEqual(replay.schedule, prior.replay.schedule);
  assert.equal(replay.mode, prior.replay.mode);
  assert.equal(replay.carry, prior.replay.carry);
  if (mode === 'shadow')
    assert.equal(JSON.stringify({ policy, replay, denials }), reference, 'Shadow changed the original replay');
  const audit = auditQueue(replay, denials, policy === 'outsider' ? 0 : undefined);
  auditBacklog(trial);
  const before = prior.replay.outcomes.flatMap((g) => g.rows),
    after = replay.outcomes.flatMap((g) => g.rows);
  const comparison = cohortComparison(before, after);
  if (policy === 'guard') assert.equal(comparison.candidate.collisionMisses, 0);
  const byStart = new Map(replay.outcomes.map((g) => [g.startMs, g]));
  const forecast = mode === 'shadow' ? checks.map((c) => observed(c, byStart.get(c.startMs)!)) : [];
  if (mode === 'shadow') {
    const summary = comparison.baseline;
    assert.equal(forecast.filter((r) => r.status === 'open').length, summary.open);
    assert.equal(forecast.filter((r) => r.status === 'profit' || r.status === 'closedLoss').length, summary.cycles);
    assert.equal(forecast.filter((r) => r.status === 'failed').length, summary.failedBuys);
  }
  const reason = (d: string) => checks.filter((c) => c.forecast.decision === d).length;
  const vetoes = { queue: reason('queue'), expiry: reason('expiry') };
  if (!vetoes.queue && !vetoes.expiry)
    assert.equal(JSON.stringify({ policy, replay, denials }), reference, 'Changed path without veto');
  const blocked = checks.filter((c) => c.forecast.decision !== 'allow');
  const first = new Map<string, BacklogCheck>();
  for (const c of blocked) {
    const key = c.startMs + '/' + c.wallet;
    if (!first.has(key)) first.set(key, c);
  }
  // Each wallet contributes once even if a veto repeats for many hours.
  // Attribute a displaced cycle only to matching control terms on that book.
  const replacements = Array.from(first.values(), (c) => {
    const grant = byStart.get(c.startMs)!;
    const control = prior.replay.outcomes.find((g) => g.startMs === c.startMs)!;
    const matched = control.traces.some(
      (o) =>
        o.wallet === c.wallet &&
        o.quotedAt === c.at &&
        o.side === 'buy' &&
        o.input === c.input &&
        o.minimum === c.minimum &&
        o.fee === c.fee &&
        o.quoteX === c.quoteX &&
        o.quoteT === c.quoteT
    );
    const next = grant.traces.find(
      (o) => o.wallet === c.wallet && o.quotedAt > c.at && o.side === 'buy' && o.status === 'filled'
    );
    return {
      previous: matched ? observed(c, control).status : 'unmatched',
      delay: next ? next.quotedAt - c.at : null,
      newlyOpen: grant.rows[c.wallet].open && !control.rows[c.wallet].open,
    };
  });
  return {
    policy,
    replay,
    mode,
    audit,
    before,
    after,
    comparison,
    checks,
    forecast,
    vetoes,
    affected: first.size,
    replacements,
    laterBuy: replacements.filter((r) => r.delay !== null).length,
  };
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
  const replacements = pairs.flatMap((p) => p.replacements);
  const delays = replacements.flatMap((r) => (r.delay === null ? [] : [r.delay]));
  const keys = Object.keys(pairs[0].comparison.criteria) as (keyof Pair['comparison']['criteria'])[];
  return {
    scenarios: pairs.length,
    passed: total((p) => Number(p.comparison.passed)),
    criteria: Object.fromEntries(keys.map((k) => [k, total((p) => Number(p.comparison.criteria[k]))])),
    checks: total((p) => p.checks.length),
    withPeers: total((p) => p.checks.filter((c) => c.owners.length).length),
    queue: total((p) => p.vetoes.queue),
    expiry: total((p) => p.vetoes.expiry),
    affected: total((p) => p.affected),
    laterBuy: total((p) => p.laterBuy),
    replacement: {
      averageWaitHours: delays.length ? delays.reduce((s, n) => s + n, 0) / delays.length / HOUR : null,
      unmatched: replacements.filter((r) => r.previous === 'unmatched').length,
      previouslyProfitable: replacements.filter((r) => r.previous === 'profit').length,
      previouslyUnsold: replacements.filter((r) => r.previous === 'open').length,
      newlyOpen: replacements.filter((r) => r.newlyOpen).length,
      profitToOpen: replacements.filter((r) => r.newlyOpen && r.previous === 'profit').length,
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

/** Compare the same forecasts through the first intervention. Thereafter
 * inventories, receipts and future proposals can legitimately diverge. */
function shadowReview(active: Pair[], shadow: Pair[]) {
  const rows = shadow.flatMap((p) => p.forecast);
  assert.equal(shadow.length, 24);
  for (const p of shadow) {
    const paired = active.find((a) => a.replay.schedule.name === p.replay.schedule.name)!;
    const i = p.checks.findIndex((c) => c.forecast.decision !== 'allow');
    if (i < 0) assert.deepEqual(paired.checks, p.checks);
    else assert.deepEqual(paired.checks.slice(0, i + 1), p.checks.slice(0, i + 1));
  }
  return {
    all: prediction(rows),
    withPeers: prediction(rows.filter((r) => r.forecast.peers)),
    allowed: prediction(rows.filter((r) => r.forecast.decision === 'allow')),
    queue: prediction(rows.filter((r) => r.forecast.decision === 'queue')),
    expiry: prediction(rows.filter((r) => r.forecast.decision === 'expiry')),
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

/** All materialized schedules receive the independent audit. Count the
 * outsider separately from both the strict gates and the shadow forecast. */
export function backlogReport(source: string) {
  assert.equal(backlogManifest(), readFileSync('docs/reports/smart-backlog/protocol.sha256', 'utf8'));
  const cases = backlogCases(),
    prior = queueCases();
  const references = lines(archive, prior.length),
    records = lines(source, cases.length);
  const trials = cases.map(({ modeScreen, ...basis }, i) => {
    const trial: Trial = JSON.parse(records[i]);
    const { mode, carry, schedule } = trial.replay;
    assert.equal(trial.mode, modeScreen);
    assert.deepEqual({ policy: trial.policy, mode, carry, schedule }, basis);
    const j = prior.findIndex(
      (d) => d.mode === mode && d.carry === carry && d.schedule.name === schedule.name && d.policy === trial.policy
    );
    assert(j >= 0);
    return match(trial, references[j]);
  });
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
    queue: active.reduce((s, p) => s + p.vetoes.queue, 0),
    expiry: active.reduce((s, p) => s + p.vetoes.expiry, 0),
  };
  const details = active.map(({ replay: r, policy, vetoes, checks, comparison: c, affected, laterBuy }) => ({
    name: r.schedule.name,
    carry: r.carry,
    mode: r.mode,
    policy,
    checks: checks.length,
    vetoes,
    affected,
    laterBuy,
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
    details,
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args[0] === '--pack' && args.length === 2) process.stdout.write(packBacklog(args[1]));
  else {
    assert.equal(args.length, 1);
    process.stdout.write(JSON.stringify(backlogReport(args[0]), null, 2) + '\n');
  }
}
