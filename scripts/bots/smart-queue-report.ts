/** Post-score accounting only. Read a complete queue replay directory or
 * its .ndjson.gz archive. Run with --pack DIR to save the ordered archive. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { cohortComparison, type WalletRow } from './smart-cohort-metrics';
import { auditQueue, type Denial } from './smart-queue-audit';
import { queueCases, queueManifest, type queueStudy, type QueueCase } from './smart-queue-study';
import { rotationEquity } from './smart-rotate-equity';
import { spacingCases, type spacingStudy } from './smart-rotate-spacing';
import { units, xor } from './smart-validation-replay';

type Trial = ReturnType<typeof queueStudy>;
type Result = ReturnType<typeof spacingStudy>;
type Trace = Result['outcomes'][number]['traces'][number];
const NETWORK_FEE = 100020612589707326n;

/** Reject an incomplete or reordered evidence set. Archive order is fixed by
 * the design. A single row includes the entire calendar and its history. */
function readTrials(source: string, cases: QueueCase[]) {
  if (source.endsWith('.ndjson.gz')) {
    const lines = gunzipSync(readFileSync(source), { maxOutputLength: 80 * 1024 * 1024 })
      .toString('utf8')
      .trimEnd()
      .split('\n');
    assert.equal(lines.length, cases.length);
    return lines;
  }
  return cases.map(({ policy, carry, mode, schedule }) => {
    const line = readFileSync(
      join(source, policy, carry ? 'carry' : 'ordinary', mode, schedule.name + '.json'),
      'utf8'
    ).trimEnd();
    assert(line && !line.includes('\n'));
    return line;
  });
}

/** Group all cases into one compressed file. Preserve base-unit strings. */
export function packQueue(source: string) {
  return gzipSync(readTrials(source, queueCases()).join('\n') + '\n', { level: 9 });
}

/** Match unsigned decisions only to an identical quote and draft in the
 * unguarded control. Other paths may already have diverged at this point. */
function sameOrder(o: Trace, d: Denial) {
  return (
    o.quotedAt === d.at &&
    o.wallet === d.wallet &&
    o.side === d.side &&
    o.input === d.input &&
    o.fee === d.fee &&
    o.minimum === d.minimum &&
    o.sold === d.sold &&
    o.quoteX === d.quoteX &&
    o.quoteT === d.quoteT
  );
}

/** Evaluate a whole schedule against exactly the same clock and book. */
function compare(trial: Trial, reference: Result) {
  const { replay, policy, denials } = trial;
  assert(policy === 'guard' || policy === 'outsider');
  const audit = auditQueue(replay, denials, policy === 'outsider' ? 0 : undefined);
  const before = reference.outcomes.flatMap((g) => g.rows);
  const after = replay.outcomes.flatMap((g) => g.rows);
  const result = cohortComparison(before, after);
  const equity = rotationEquity(before, after, replay.schedule.seed);
  assert.equal(audit.accepted, result.candidate.accepted);
  assert.equal(audit.deniedBuys + audit.deniedSales, denials.length);
  if (policy === 'guard') assert.equal(result.candidate.collisionMisses, 0, 'Active participants competed for output');
  const matches = { failed: 0, filled: 0, pending: 0, unmatched: 0 };
  const offers = new Map(reference.outcomes.map((g) => [g.startMs, g.traces]));
  for (const d of denials) {
    const match = offers.get(d.startMs)!.find((o) => sameOrder(o, d));
    matches[match?.status ?? 'unmatched']++;
  }
  return { replay, policy, denials, before, after, audit, matches, result, equity };
}
type Compared = ReturnType<typeof compare>;

/** Use one unit of weight per scheduled wallet. All wallets from a start
 * leave together in the best-start sensitivity. No compounding. */
function economics(trials: Compared[], arm: 'before' | 'after') {
  const rows = trials.flatMap((t) => t[arm]);
  const total = (group: WalletRow[], key: 'cashXor' | 'markedXor' | 'feesXor' = 'cashXor') =>
    group.reduce((a, r) => a + units(r[key]), 0n);
  const mean = (group: WalletRow[]) => xor(total(group) / BigInt(group.length));
  const starts = Array.from(Map.groupBy(rows, (r) => r.startMs).values());
  assert.equal(starts.length, 14);
  assert(starts.every((g) => g.length === starts[0].length));
  const best = starts.map((g) => total(g)).reduce((a, b) => (a > b ? a : b));
  const groups = Array.from(Map.groupBy(rows, (r) => r.scenario + '/' + r.wallet).values());
  const ranks = trials.map((t) => t.equity[arm === 'before' ? 'fixed' : 'rotated'].ranks);
  const rank = (i: number) =>
    xor(ranks.reduce((a, r) => a + units(r.at(i)!.totalCashXor), 0n) / BigInt(ranks.length * starts.length));
  const count = (predicate: (r: WalletRow) => boolean) => rows.filter(predicate).length;
  const sum = (key: 'fills' | 'cycles' | 'failures' | 'failedBuys' | 'failedSales' | 'collisionMisses') =>
    rows.reduce((a, r) => a + r[key], 0);
  return {
    paths: rows.length,
    accepted: count((r) => r.accepted),
    idle: count((r) => r.accepted && !r.fills && !r.failures && !r.pending),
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
    totalFailureFeesXor: xor(BigInt(sum('failures')) * NETWORK_FEE),
    meanCashXor: mean(rows),
    meanMarkedXor: xor(total(rows, 'markedXor') / BigInt(rows.length)),
    meanFeesXor: xor(total(rows, 'feesXor') / BigInt(rows.length)),
    withoutBestStartXor: xor((total(rows) - best) / BigInt(rows.length - starts[0].length)),
    earlierMeanXor: mean(rows.filter((r) => r.panel === 'older')),
    recentMeanXor: mean(rows.filter((r) => r.panel === 'recent')),
    earliestMeanXor: rank(0),
    latestMeanXor: rank(-1),
    losingWalletSchedules: groups.filter((g) => total(g) < 0n).length,
  };
}

/** Count changes in useful activity separately from replacement fee losses. */
function transitions(trials: Compared[]) {
  const pairs = trials.flatMap((t) =>
    t.before.map((r, i) => {
      const s = t.after[i];
      assert(r.wallet === s.wallet && r.startMs === s.startMs);
      return { r, s };
    })
  );
  const idle = (r: WalletRow) => r.accepted && !r.fills && !r.failures && !r.pending;
  const count = (test: (before: WalletRow, after: WalletRow) => boolean) =>
    pairs.filter(({ r, s }) => test(r, s)).length;
  return {
    newOpen: count((r, s) => !r.open && s.open),
    closedInstead: count((r, s) => r.open && !s.open),
    newlyFilledOpen: count((r, s) => !r.fills && s.open),
    newlyFilledProfit: count((r, s) => !r.fills && !!s.fills && !s.open && units(s.cashXor) > 0n),
    previouslyIdleProfit: count((r, s) => idle(r) && !s.open && units(s.cashXor) > 0n),
    moreCash: count((r, s) => units(s.cashXor) > units(r.cashXor)),
    lessCash: count((r, s) => units(s.cashXor) < units(r.cashXor)),
    idleToFill: count((r, s) => idle(r) && !!s.fills),
    idleToFees: count((r, s) => idle(r) && !!s.failures && !s.fills),
    fillToIdle: count((r, s) => !!r.fills && idle(s)),
    feesToIdle: count((r, s) => !r.fills && !!r.failures && idle(s)),
    feesToFill: count((r, s) => !r.fills && !!r.failures && !!s.fills),
    fillToFees: count((r, s) => !!r.fills && !s.fills && !!s.failures),
  };
}

/** Characterize the eventual session outcome after an unsigned denial.
 * A future fill is descriptive only. It cannot influence the reservation. */
function deferred(trials: Compared[]) {
  const items = trials.flatMap((t) => {
    const groups = Map.groupBy(t.denials, (d) => d.startMs + '/' + d.wallet);
    return t.after.flatMap((r, i) => {
      const denials = groups.get(r.startMs + '/' + r.wallet);
      if (!denials) return [];
      return [
        {
          after: r,
          before: t.before[i],
          buy: denials.some((d) => d.side === 'buy'),
          sale: denials.some((d) => d.side === 'sell'),
        },
      ];
    });
  });
  return {
    sessions: items.length,
    buyBlocked: items.filter((i) => i.buy).length,
    saleBlocked: items.filter((i) => i.sale).length,
    openAfterSaleBlocked: items.filter((i) => i.sale && i.after.open).length,
    positiveClosed: items.filter((i) => !i.after.open && units(i.after.cashXor) > 0n).length,
    lostCash: items.filter((i) => units(i.after.cashXor) < 0n).length,
    feesOnlyInsteadOfFill: items.filter((i) => i.before.fills && i.after.failures && !i.after.fills).length,
    leftIdle: items.filter((i) => !i.after.fills && !i.after.pending && !i.after.failures).length,
  };
}

/** Distinguish consequences for the nonparticipating wallet and its peers. */
function participants(trials: Compared[], outsider: boolean) {
  const outcome = (arm: 'before' | 'after') => {
    const rows = trials.flatMap((t) => t[arm].filter((r) => (r.wallet === 0) === outsider));
    return {
      paths: rows.length,
      meanCashXor: xor(rows.reduce((v, r) => v + units(r.cashXor), 0n) / BigInt(rows.length)),
      fills: rows.reduce((v, r) => v + r.fills, 0),
      failures: rows.reduce((v, r) => v + r.failures, 0),
      collisionMisses: rows.reduce((v, r) => v + r.collisionMisses, 0),
      open: rows.filter((r) => r.open).length,
    };
  };
  return { before: outcome('before'), after: outcome('after') };
}

/** Separate the exact saving on failed orders from the rest of the change.
 * Group every variation of a start together to expose calendar concentration.
 * The residual still includes fees on fills and capital left in inventory. */
function cashBreakdown(trials: Compared[]) {
  const byStart = new Map<number, bigint>();
  let net = 0n,
    avoided = 0n;
  for (const t of trials) {
    for (const [i, before] of t.before.entries()) {
      const after = t.after[i];
      assert(before.startMs === after.startMs && before.wallet === after.wallet);
      const delta = units(after.cashXor) - units(before.cashXor);
      net += delta;
      avoided += BigInt(before.failures - after.failures) * NETWORK_FEE;
      byStart.set(before.startMs, (byStart.get(before.startMs) ?? 0n) + delta);
    }
  }
  return {
    netChangeXor: xor(net),
    failedFeesSavedXor: xor(avoided),
    remainingChangeXor: xor(net - avoided),
    changesByStart: Array.from(byStart, ([startMs, amount]) => ({ startMs, xor: xor(amount) })),
  };
}

/** No schedule gets extra votes from larger wallet counts or more signals. */
function group(trials: Compared[]) {
  const sample = trials[0];
  const checks = Object.keys(sample.result.criteria) as (keyof typeof sample.result.criteria)[];
  const audit = Object.keys(sample.audit) as (keyof typeof sample.audit)[];
  const matches = Object.keys(sample.matches) as (keyof typeof sample.matches)[];
  return {
    scenarios: trials.length,
    passed: trials.filter((t) => t.result.passed).length,
    criteria: Object.fromEntries(checks.map((k) => [k, trials.filter((t) => t.result.criteria[k]).length])),
    audit: Object.fromEntries(audit.map((k) => [k, trials.reduce((a, t) => a + t.audit[k], 0)])),
    matches: Object.fromEntries(matches.map((k) => [k, trials.reduce((a, t) => a + t.matches[k], 0)])),
    before: economics(trials, 'before'),
    after: economics(trials, 'after'),
    cashBreakdown: cashBreakdown(trials),
    changes: transitions(trials),
    deferred: deferred(trials),
  };
}

/** Phase zero of a daily calendar must reproduce the same nonoverlapping
 * sequence even when additional phases use the pool on overlapping dates. */
function checkCalendars(trials: Compared[]) {
  for (const { replay: r, policy, denials } of trials.filter((t) => t.replay.schedule.calendar === 'daily')) {
    const name = r.schedule.name.replace(/^daily-/, 'primary-');
    const paired = trials.find(
      (t) =>
        t.policy === policy && t.replay.mode === r.mode && t.replay.carry === r.carry && t.replay.schedule.name === name
    )!;
    const expected = paired.replay;
    const part = structuredClone(r.outcomes.filter((g) => !g.rows[0].phase));
    for (const g of part) for (const row of g.rows) row.scenario = name;
    assert.deepEqual(part, expected.outcomes);
    const dates = new Set(part.map((g) => g.startMs));
    assert.deepEqual(
      denials.filter((d) => dates.has(d.startMs)),
      paired.denials
    );
    assert.deepEqual(
      r.logs.filter((l) => dates.has(l.startMs)),
      expected.logs
    );
  }
}

/** Verify every original control and report the outsider stress independently. */
export function queueReport(source: string) {
  assert.equal(queueManifest(), readFileSync('docs/reports/smart-queue/protocol.sha256', 'utf8'));
  const references = readTrials(
    'docs/reports/smart-rotate/spacing.ndjson.gz',
    spacingCases().map((d) => ({ ...d, policy: 'guard' }))
  );
  const cases = queueCases();
  const lines = readTrials(source, cases);
  const trials: Compared[] = [];
  let identical = 0;
  for (const [i, design] of cases.entries()) {
    const { policy, ...basis } = design;
    const trial: Trial = JSON.parse(lines[i]);
    const { mode, carry, schedule } = trial.replay;
    assert.deepEqual({ mode, carry, schedule, policy: trial.policy }, design);
    const j = cases.findIndex(
      (d) => d.policy === 'guard' && d.schedule.name === basis.schedule.name && d.carry === carry && d.mode === mode
    );
    assert(j >= 0 && j < references.length);
    const control: Result = JSON.parse(references[j]);
    assert.deepEqual({ mode: control.mode, carry: control.carry, schedule: control.schedule }, basis);
    if (policy === 'off') {
      assert.equal(trial.denials.length, 0);
      assert.equal(JSON.stringify(trial.replay), references[j], 'Guard-off control mismatch');
      identical++;
    } else trials.push(compare(trial, control));
  }
  assert.equal(identical, 96);
  checkCalendars(trials);
  const primary = trials.filter((t) => t.replay.schedule.primary);
  const book = (carry: boolean, mode: Result['mode']) => {
    const shared = primary.filter((t) => t.replay.carry === carry && t.replay.mode === mode);
    const guarded = shared.filter((t) => t.policy === 'guard'),
      outsider = shared.filter((t) => t.policy === 'outsider');
    assert(guarded.length === 24 && outsider.length === 24);
    const settings = Map.groupBy(guarded, (t) => {
      const s = t.replay.schedule;
      return [s.users, s.depth, s.haircut].join('-');
    });
    return {
      guard: group(guarded),
      outsider: group(outsider),
      incomplete: { participants: participants(outsider, false), outsideWallet: participants(outsider, true) },
      byWalletCount: Object.fromEntries(
        [5, 10].map((n) => [n, group(guarded.filter((t) => t.replay.schedule.users === n))])
      ),
      bySetting: Object.fromEntries(Array.from(settings, ([key, batch]) => [key, group(batch)])),
    };
  };
  const ordinary = { spaced: book(false, 'spaced'), steady: book(false, 'steady') };
  const carry = { spaced: book(true, 'spaced'), steady: book(true, 'steady') };
  const qualifies = (mode: Result['mode']) => ordinary[mode].guard.passed === 24 && carry[mode].guard.passed === 24;
  const verified = {
    schedules: cases.length,
    identical,
    guarded: trials.filter((t) => t.policy === 'guard').length,
    outsider: trials.filter((t) => t.policy === 'outsider').length,
    quotes: trials.reduce((a, t) => a + t.audit.quotes, 0),
    orders: trials.reduce((a, t) => a + t.audit.orders, 0),
    denied: trials.reduce((a, t) => a + t.audit.deniedBuys + t.audit.deniedSales, 0),
  };
  const details = trials.map(({ replay: r, policy, audit, matches, result }) => ({
    name: r.schedule.name,
    carry: r.carry,
    mode: r.mode,
    policy,
    audit,
    matches,
    criteria: result.criteria,
    cash: result.cash,
    delta: result.delta,
    meanCashXor: result.candidate.meanCashXor,
    fills: result.candidate.fills,
    cycles: result.candidate.cycles,
    idle: result.candidate.idle,
    failures: result.candidate.failures,
    open: result.candidate.open,
    worstDrawdownBps: result.candidate.worstDrawdownBps,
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
  if (args[0] === '--pack' && args.length === 2) process.stdout.write(packQueue(args[1]));
  else {
    assert.equal(args.length, 1);
    process.stdout.write(JSON.stringify(queueReport(args[0]), null, 2) + '\n');
  }
}
