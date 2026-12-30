/** Describe completed paired 14-day replays. Each group is one schedule
 * at one start, with one observation for each approved wallet. */
import assert from 'node:assert/strict';
import type { WalletRow } from './smart-cohort-metrics';
import type { queueStudy } from './smart-queue-study';
import { units } from './smart-validation-replay';

type Trial = ReturnType<typeof queueStudy>;
type Pair = { control: Trial; active: Trial };

/** A paid miss or pending order counts as activity even with zero fills. */
function idle(r: WalletRow) {
  return !r.fills && !r.failures && !r.pending;
}

/** Count fills and completed round trips separately. Refusals are excluded
 * before calculating either the wallet or group rates. */
function distribution(groups: WalletRow[][]) {
  const rows = groups.flat();
  const count = (f: (r: WalletRow) => boolean) => rows.filter(f).length;
  const idleGroups = groups.filter((group) => group.every(idle)).length;
  const twoPlus = count((r) => r.cycles >= 2);
  return {
    approved: rows.length,
    idle: count(idle),
    fills: {
      zero: count((r) => r.fills === 0),
      one: count((r) => r.fills === 1),
      two: count((r) => r.fills === 2),
      threePlus: count((r) => r.fills >= 3),
    },
    cycles: { zero: count((r) => r.cycles === 0), one: count((r) => r.cycles === 1), twoPlus },
    meanCycles: rows.length ? rows.reduce((s, r) => s + r.cycles, 0) / rows.length : null,
    completed: { onePlus: count((r) => r.cycles >= 1), twoPlus, threePlus: count((r) => r.cycles >= 3) },
    approvedGroups: groups.length,
    idleGroups,
    idleGroupShare: groups.length ? idleGroups / groups.length : null,
  };
}

/** Match schedule, start, approval and wallet before comparing activity
 * and spendable XOR. Cash already includes fees and excludes unsold DAI. */
export function entryActivity(pairs: readonly Pair[]) {
  const before: WalletRow[][] = [],
    after: WalletRow[][] = [];
  const transitions = {
    idleToActive: 0,
    activeToIdle: 0,
    idleToProfit: 0,
    idleToLoss: 0,
    cashUp: 0,
    cashDown: 0,
    moreFills: 0,
    fewerFills: 0,
  };
  for (const { control, active } of pairs) {
    const { schedule, outcomes, carry, mode } = control.replay;
    const r = active.replay;
    assert.deepEqual(r.schedule, schedule);
    assert(r.carry === carry && r.mode === mode && r.outcomes.length === outcomes.length);
    const byStart = new Map(r.outcomes.map((g) => [g.startMs, g.rows]));
    for (const { startMs, rows } of outcomes) {
      const next = byStart.get(startMs);
      assert(next && byStart.delete(startMs), 'Missing or repeated start');
      const accepted = rows[0].accepted;
      const ordered = (group: WalletRow[]) => {
        assert.equal(group.length, schedule.users);
        const sorted = group.toSorted((a, b) => a.wallet - b.wallet);
        assert(
          sorted.every(
            (w, i) =>
              w.wallet === i &&
              w.startMs === startMs &&
              w.scenario === schedule.name &&
              w.accepted === accepted &&
              w.panel === rows[0].panel &&
              w.phase === rows[0].phase
          ),
          'Unpaired wallet'
        );
        return sorted;
      };
      const b = ordered(rows),
        a = ordered(next);
      if (!accepted) continue;
      before.push(b);
      after.push(a);
      for (const [i, old] of b.entries()) {
        const now = a[i],
          cash = units(now.cashXor),
          previous = units(old.cashXor);
        if (idle(old) && !idle(now)) {
          transitions.idleToActive++;
          if (cash > 0n) transitions.idleToProfit++;
          if (cash < 0n) transitions.idleToLoss++;
        }
        if (!idle(old) && idle(now)) transitions.activeToIdle++;
        if (cash > previous) transitions.cashUp++;
        if (cash < previous) transitions.cashDown++;
        if (now.fills > old.fills) transitions.moreFills++;
        if (now.fills < old.fills) transitions.fewerFills++;
      }
    }
  }
  return { before: distribution(before), after: distribution(after), transitions };
}
