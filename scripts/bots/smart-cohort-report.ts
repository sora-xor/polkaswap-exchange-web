/** Reconcile the archived studies without running a policy or loading market data.
 * Usage: smart-cohort-report.ts ORIGINAL_DIR FIXED_DIR > summary.json
 *    or: smart-cohort-report.ts CARRY_DIR > persistence.json */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { carryStudy } from './smart-cohort-carry';
import { cohortTime } from './smart-cohort-clock';
import { cohortComparison, type WalletRow } from './smart-cohort-metrics';
import type { phaseComparison } from './smart-cohort-phase';
import { checkSolo, cohortSchedules, type cohortStudy } from './smart-cohort-study';
import { HOUR, HOURS, units, xor } from './smart-validation-replay';

type Pair = ReturnType<typeof cohortStudy>;
type Followup = ReturnType<typeof phaseComparison>;
type Arm = 'sync' | 'spread' | 'fixed';
type Trial = {
  pair: Pair;
  extension: Followup;
  sync: WalletRow[];
  spread: WalletRow[];
  fixed: WalletRow[];
};

/** Verify the three schedules, signed times, counts, and all paired comparisons. */
function loadTrial(original: string, fixedDir: string | undefined, s: Pair['schedule']): Trial {
  const file = s.name + '.json';
  let pair: Pair, extension: Followup;
  const source = readFileSync(join(original, file), 'utf8');
  if (fixedDir === undefined) {
    const carried: ReturnType<typeof carryStudy> = JSON.parse(source);
    const { schedule, sync, spread, fixed } = carried;
    pair = { schedule, controls: 0, sync: sync.outcomes, spread: spread.outcomes, summary: carried.spreadVsSync };
    extension = {
      schedule,
      fixed,
      vsSync: { decisions: sync.decisions, summary: carried.fixedVsSync },
      vsSpread: {
        decisions: spread.decisions,
        summary: cohortComparison(
          spread.outcomes.flatMap((g) => g.rows),
          fixed.outcomes.flatMap((g) => g.rows)
        ),
      },
    };
  } else {
    pair = JSON.parse(source);
    extension = JSON.parse(readFileSync(join(fixedDir, file), 'utf8'));
  }
  assert.deepEqual(pair.schedule, s);
  assert.deepEqual(extension.schedule, s);
  const rows = (arm: Arm, grants: Pair['sync']) => {
    assert.equal(grants.length, { primary: 14, daily: 177, quarter: 1 }[s.calendar]);
    for (const { startMs, rows, traces } of grants) {
      assert.equal(rows.length, s.users);
      assert.equal(
        traces.length,
        rows.reduce((a, r) => a + r.fills + r.failures + Number(r.pending), 0)
      );
      const last = startMs + (HOURS - 1) * HOUR;
      const previous = new Map<number, number>();
      for (const r of traces) {
        const close = r.quotedAt - (r.quotedAt % HOUR);
        const clock = cohortTime(s.profile, arm === 'sync' ? 'sync' : 'spread', s.seed, r.wallet, close);
        const offset =
          arm === 'fixed' ? cohortTime(s.profile, 'spread', s.seed, r.wallet, startMs).offsetMs : clock.offsetMs;
        assert.equal(r.quotedAt, close + offset);
        assert.equal(r.due, r.quotedAt + clock.delayMs);
        assert(r.quotedAt > (previous.get(r.wallet) ?? startMs - 1) && r.quotedAt <= last);
        previous.set(r.wallet, r.due);
        assert.equal(r.status === 'pending', r.due > last);
        assert.equal(r.status === 'filled', r.output !== null);
        if (r.output !== null) assert(BigInt(r.output) >= BigInt(r.minimum));
        if (r.collisionMiss) assert(r.collision && r.status === 'failed' && !s.isolated && s.users > 1);
      }
      for (const [i, r] of rows.entries()) {
        assert.equal(r.startMs, startMs);
        assert.equal(r.scenario, s.name);
        assert.equal(r.arm, arm);
        assert.equal(r.wallet, i);
        const orders = traces.filter((o) => o.wallet === i);
        assert.equal(orders.filter((o) => o.status === 'filled').length, r.fills);
        assert.equal(orders.filter((o) => o.status === 'failed').length, r.failures);
        assert.equal(orders.filter((o) => o.collisionMiss).length, r.collisionMisses);
        assert.equal(orders.filter((o) => o.collision).length, r.collisions);
        assert.equal(orders.filter((o) => o.status === 'pending').length, Number(r.pending));
      }
    }
    return grants.flatMap((g) => g.rows);
  };
  const sync = rows('sync', pair.sync),
    spread = rows('spread', pair.spread),
    fixed = rows('fixed', extension.fixed.outcomes);
  assert.equal(checkSolo(s, sync), pair.controls);
  assert.deepEqual(cohortComparison(sync, spread), pair.summary);
  assert.deepEqual(cohortComparison(sync, fixed), extension.vsSync.summary);
  assert.deepEqual(cohortComparison(spread, fixed), extension.vsSpread.summary);
  return { pair, extension, sync, spread, fixed };
}

/** All counts are wallet paths or orders. Means weight each scheduled wallet
 * equally, even when including groups with different numbers of competitors. */
function totals(trials: Trial[], arm: Arm) {
  const rows = trials.flatMap((t) => t[arm]);
  const count = (f: (r: WalletRow) => boolean) => rows.filter(f).length;
  const total = (k: 'cashXor' | 'markedXor' | 'feesXor', sample = rows) => sample.reduce((a, r) => a + units(r[k]), 0n);
  const mean = (sample: WalletRow[]) => xor(total('cashXor', sample) / BigInt(sample.length));
  const decisions = trials.map(
    ({ extension: e }) => (arm === 'sync' ? e.vsSync : arm === 'spread' ? e.vsSpread : e.fixed).decisions!
  );
  const offers = Object.fromEntries(
    (Object.keys(decisions[0]) as (keyof (typeof decisions)[0])[]).map((k) => [
      k,
      decisions.reduce((a, d) => a + d[k], 0),
    ])
  );
  const counts = Object.fromEntries(
    (['fills', 'failures', 'cycles', 'failedBuys', 'failedSales', 'collisions', 'collisionMisses'] as const).map(
      (k) => [k, rows.reduce((a, r) => a + r[k], 0)]
    )
  );
  const walletTotals = Array.from(Map.groupBy(rows, (r) => r.scenario + '/' + r.wallet).values(), (group) =>
    total('cashXor', group)
  );
  const first: WalletRow[] = [],
    last: WalletRow[] = [];
  let newlyIdleAfterFees = 0,
    newlyIdleAfterFill = 0,
    previouslyIdleNowFilled = 0;
  const idle = (r: WalletRow) => r.accepted && !r.fills && !r.failures && !r.pending;
  for (const t of trials) {
    for (const [i, r] of t[arm].entries()) {
      const old = t.sync[i];
      assert(old.startMs === r.startMs && old.wallet === r.wallet);
      if (idle(r) && old.failures && !old.fills) newlyIdleAfterFees++;
      if (idle(r) && old.fills) newlyIdleAfterFill++;
      if (idle(old) && r.fills) previouslyIdleNowFilled++;
    }
    if (arm === 'fixed')
      for (const group of Map.groupBy(t.fixed, (r) => r.startMs).values()) {
        const offset = (r: WalletRow) =>
          cohortTime('mixed', 'spread', t.pair.schedule.seed, r.wallet, r.startMs).offsetMs;
        group.sort((a, b) => offset(a) - offset(b) || a.wallet - b.wallet);
        first.push(group[0]);
        last.push(group.at(-1)!);
      }
  }
  const byStart = Array.from(Map.groupBy(rows, (r) => r.startMs).values(), (group) => total('cashXor', group));
  const best = byStart.reduce((a, b) => (a > b ? a : b));
  return {
    paths: rows.length,
    accepted: count((r) => r.accepted),
    idle: count(idle),
    newlyIdleAfterFees,
    newlyIdleAfterFill,
    previouslyIdleNowFilled,
    fixedTiming: first.length
      ? { pathsPerRank: first.length, earliestMeanXor: mean(first), latestMeanXor: mean(last) }
      : null,
    feeOnly: count((r) => !r.fills && !!r.failures),
    filledWallets: count((r) => !!r.fills),
    open: count((r) => r.open),
    pending: count((r) => r.pending),
    wins: count((r) => units(r.cashXor) > 0n),
    losses: count((r) => units(r.cashXor) < 0n),
    ...counts,
    meanCashXor: mean(rows),
    meanMarkedXor: xor(total('markedXor') / BigInt(rows.length)),
    meanFeesXor: xor(total('feesXor') / BigInt(rows.length)),
    olderMeanCashXor: mean(rows.filter((r) => r.panel === 'older')),
    recentMeanCashXor: mean(rows.filter((r) => r.panel === 'recent')),
    worstDrawdownBps: Math.max(...rows.map((r) => r.drawdownBps)),
    meanCashWithoutBestStartXor: xor((total('cashXor') - best) / BigInt(rows.length - rows.length / byStart.length)),
    walletSchedules: walletTotals.length,
    losingWalletSchedules: walletTotals.filter((x) => x < 0n).length,
    worstWalletMeanXor: xor(walletTotals.reduce((a, b) => (a < b ? a : b)) / BigInt(byStart.length)),
    offers,
  };
}

/** Never use the extension to qualify the original experiment. */
export function cohortReport(original: string, fixed?: string) {
  const carry = fixed === undefined;
  const all = cohortSchedules()
    .filter(
      (s) => !carry || s.primary || s.isolated || s.calendar === 'daily' || (s.calendar === 'quarter' && s.users === 5)
    )
    .map((s) => loadTrial(original, fixed, s));
  assert.equal(all.length, carry ? 60 : 81);
  for (const calendar of all.filter((t) => t.pair.schedule.calendar === 'daily')) {
    const match = all.find((t) => t.pair.schedule.name === calendar.pair.schedule.name.replace(/^daily-/, 'primary-'))!;
    for (const arm of ['sync', 'spread', 'fixed'] as const) {
      const disjoint = calendar[arm].filter((r) => !r.phase).map((r) => ({ ...r, scenario: match.pair.schedule.name }));
      assert.deepEqual(disjoint, match[arm]);
    }
  }
  const primary = all.filter((t) => t.pair.schedule.primary);
  assert.equal(primary.length, 24);
  const score = (rows: Pair['summary'][]) => ({
    passes: rows.filter((r) => r.passed).length,
    checks: Object.fromEntries(
      (Object.keys(rows[0].criteria) as (keyof Pair['summary']['criteria'])[]).map((k) => [
        k,
        rows.filter((r) => r.criteria[k]).length,
      ])
    ),
  });
  const group = (trials: Trial[]) => ({
    sync: totals(trials, 'sync'),
    spread: totals(trials, 'spread'),
    fixed: totals(trials, 'fixed'),
  });
  const originalScore = score(primary.map((t) => t.pair.summary));
  return {
    replenishment: carry ? 'changedReserves' : 'eachObservation',
    scenarios: all.length,
    controls: all.reduce((a, t) => a + t.pair.controls, 0),
    primary: primary.length,
    spread: originalScore,
    qualifies: !carry && originalScore.passes === primary.length,
    exploratory: {
      fixedVsSync: score(primary.map((t) => t.extension.vsSync.summary)),
      fixedVsSpread: score(primary.map((t) => t.extension.vsSpread.summary)),
      eligible: false,
    },
    all: group(primary),
    byUsers: Object.fromEntries(
      Array.from(
        Map.groupBy(primary, (t) => t.pair.schedule.users),
        ([k, v]) => [k, group(v)]
      )
    ),
    bySetting: Object.fromEntries(
      Array.from(
        Map.groupBy(primary, ({ pair: { schedule: s } }) => [s.users, s.depth, s.haircut].join('-')),
        ([k, v]) => [k, group(v)]
      )
    ),
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 || process.argv.length === 4);
  process.stdout.write(JSON.stringify(cohortReport(process.argv[2], process.argv[3]), null, 2) + '\n');
}
