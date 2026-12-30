/** Score the guarded rotating schedules of one reserve model at a time.
 * This module consumes completed replays and never participates in decisions. */
import assert from 'node:assert/strict';
import { cohortComparison, type WalletRow } from './smart-cohort-metrics';
import { cohortSchedules } from './smart-cohort-study';
import type { queueStudy } from './smart-queue-study';
import { units, xor } from './smart-validation-replay';

type Trial = ReturnType<typeof queueStudy>;
type Pair = { control: Trial; active: Trial };

/** Weight by wallet allocation. Keep refused wallets in the scheduled mean,
 * and remove a complete start across all schedules for the concentration check. */
function economics(rows: WalletRow[]) {
  const count = (f: (r: WalletRow) => boolean) => rows.filter(f).length;
  const sum = (k: 'fills' | 'cycles' | 'failures' | 'failedBuys' | 'failedSales') => rows.reduce((s, r) => s + r[k], 0);
  const total = (group: WalletRow[], k: 'cashXor' | 'markedXor' | 'feesXor') =>
    group.reduce((s, r) => s + units(r[k]), 0n);
  const n = BigInt(rows.length);
  const accepted = count((r) => r.accepted);
  const cash = total(rows, 'cashXor');
  const starts = Array.from(
    Map.groupBy(rows, (r) => r.startMs),
    ([startMs, group]) => ({
      startMs,
      totalCashXor: xor(total(group, 'cashXor')),
      paths: group.length,
    })
  );
  const best = starts.reduce((a, b) => (units(a.totalCashXor) >= units(b.totalCashXor) ? a : b));
  return {
    paths: rows.length,
    accepted,
    idle: count((r) => r.accepted && !r.fills && !r.failures && !r.pending),
    fills: sum('fills'),
    cycles: sum('cycles'),
    failures: sum('failures'),
    failedBuys: sum('failedBuys'),
    failedSales: sum('failedSales'),
    open: count((r) => r.open),
    pending: count((r) => r.pending),
    worstDrawdownBps: Math.max(...rows.map((r) => r.drawdownBps)),
    totalCashXor: xor(cash),
    meanCashXor: xor(cash / n),
    meanApprovedCashXor: xor(cash / BigInt(accepted)),
    meanMarkedXor: xor(total(rows, 'markedXor') / n),
    meanFeesXor: xor(total(rows, 'feesXor') / n),
    withoutBestStartXor: xor((cash - units(best.totalCashXor)) / (n - BigInt(best.paths))),
    starts,
  };
}

/** Apply every original criterion independently in each of the 24 comparisons.
 * Refuse incomplete, duplicated, or mismatched schedules before pooling. */
export function summarizeAdmissions(pairs: readonly Pair[]) {
  const remaining = new Map(
    cohortSchedules()
      .filter((s) => s.primary)
      .map((s) => [s.name, s])
  );
  assert.equal(pairs.length, remaining.size);
  const { carry, outcomes } = pairs[0].control.replay;
  const calendar = outcomes.map((g) => [g.startMs, g.rows[0].panel, g.rows[0].accepted]);
  const before: WalletRow[] = [],
    after: WalletRow[] = [];
  const details = pairs.map(({ control, active }) => {
    const { name } = control.replay.schedule;
    const expected = remaining.get(name);
    assert(expected, 'Unknown or repeated schedule');
    remaining.delete(name);
    const rows = ({ policy, replay: r }: Trial) => {
      assert(policy === 'guard' && r.mode === 'spaced' && r.carry === carry);
      assert.deepEqual(r.schedule, expected);
      assert.deepEqual(
        r.outcomes.map((g) => [g.startMs, g.rows[0].panel, g.rows[0].accepted]),
        calendar
      );
      return r.outcomes.flatMap((g) => {
        assert.equal(g.rows.length, expected.users);
        assert(
          g.rows.every((w, i) => w.startMs === g.startMs && w.wallet === i && w.scenario === name && w.phase === 0)
        );
        return g.rows;
      });
    };
    const b = rows(control),
      a = rows(active);
    const { candidate, passed, criteria, cash, delta } = cohortComparison(b, a);
    assert.equal(candidate.grants, 14);
    assert.equal(candidate.acceptedGrants, 10);
    assert.equal(candidate.collisionMisses, 0);
    before.push(...b);
    after.push(...a);
    return { name, passed, criteria, cash, delta };
  });
  const keys = Object.keys(details[0].criteria) as (keyof (typeof details)[number]['criteria'])[];
  return {
    scenarios: details.length,
    passed: details.filter((d) => d.passed).length,
    criteria: Object.fromEntries(keys.map((key) => [key, details.filter((d) => d.criteria[key]).length])),
    before: economics(before),
    after: economics(after),
    details,
  };
}
