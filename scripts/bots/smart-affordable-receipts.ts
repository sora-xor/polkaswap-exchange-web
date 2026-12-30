/** Offline fee ceilings for one liquidity model and one policy, using audited receipts only. */
import assert from 'node:assert/strict';
import type { CycleArm } from './smart-cycle-study';
import type { Spot } from './smart-dual-margin-metrics';
import { NETWORK } from './smart-dual-margin-model';
import { feeCeiling, hurdle } from './smart-execution-research';
import { units, xor } from './smart-validation-replay';
import { earnings } from './smart-wallet-earnings-metrics';

type Group = CycleArm['trial']['replay']['outcomes'][number];
type Settled = { cash: bigint; paid: number; expiry: bigint; bothMarks: bigint };
const budget = units('2');

/** The largest fee covering half of settled wallets uses an order statistic.
 * The descriptive median instead averages the central feasible caps, rounding down. */
function distribution(rows: Settled[], mark: 'expiry' | 'bothMarks', extra: 0 | 1) {
  const caps: bigint[] = [];
  let budgetLimited = 0;
  for (const r of rows) {
    const cap = feeCeiling(r.cash, r[mark], r.paid, extra);
    if (cap === null) continue;
    const limit = budget / BigInt(r.paid + extra);
    if (cap > limit) budgetLimited++;
    caps.push(cap > limit ? limit : cap);
  }
  caps.sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
  const halfway = caps[Math.ceil(rows.length / 2) - 1];
  const mid = Math.floor(caps.length / 2);
  return {
    impossible: rows.length - caps.length,
    // Descriptive counts only. Solve the ceiling on exact integers above.
    atFivePercentSteps: Array.from({ length: 21 }, (_, i) => {
      const fee = (NETWORK * BigInt(i)) / 20n;
      return caps.filter((cap) => cap >= fee).length;
    }),
    zeroOnly: caps.filter((v) => v === 0n).length,
    atHalf: caps.filter((v) => v >= NETWORK / 2n).length,
    atActual: caps.filter((v) => v >= NETWORK).length,
    budgetLimited,
    coverHalfResolvedXor: halfway === undefined ? null : xor(halfway),
    medianFeasibleXor: caps.length ? xor((caps[mid] + caps[Math.ceil(caps.length / 2) - 1]) / 2n) : null,
    maxXor: caps.length ? xor(caps[0]) : null,
  };
}

/** Keep pool fees and execution outcomes fixed. Replace every included network
 * charge, even on failures. Retry adds one more charge per settled session.
 * Both marks value the same final cash at expiry and just before the last sale.
 * Network cost per completed cycle includes misses and unfinished activity. */
export function feeReceipts(groups: readonly Group[], rates: ReadonlyMap<number, Spot>) {
  const wallets = groups.flatMap((g) => g.rows);
  const { scheduled, approved, idle, active, open, pending, resolved, networkFeesXor } = earnings(wallets);
  const settled: Settled[] = [];
  let paid = 0,
    failures = 0,
    cycles = 0;
  for (const { startMs, rows, traces } of groups) {
    const spot = rates.get(startMs);
    assert(spot && spot.startMs === startMs, 'Missing session prices');
    const expiry = hurdle(spot);
    const receipts = Map.groupBy(traces, (t) => t.wallet);
    for (const w of rows) {
      assert.equal(w.startMs, startMs);
      const orders = receipts.get(w.wallet) ?? [];
      receipts.delete(w.wallet);
      const n = w.fills + w.failures;
      assert.equal(orders.length, n + Number(w.pending));
      assert.equal(orders.filter((r) => r.status === 'filled').length, w.fills);
      assert.equal(orders.filter((r) => r.status === 'failed').length, w.failures);
      assert(
        orders.every((r) => r.fee === String(NETWORK)),
        'Unexpected network fee'
      );
      assert(BigInt(n) * NETWORK <= budget, 'Network budget exceeded');
      assert(Number.isSafeInteger(w.cycles) && w.cycles >= 0 && w.cycles <= w.fills);
      paid += n;
      failures += w.failures;
      cycles += w.cycles;
      if (w.open || w.pending || !n) continue;
      const cash = units(w.cashXor);
      assert.equal(cash, units(w.markedXor));
      const sale = orders.findLast((r) => r.side === 'sell' && r.status === 'filled');
      // A settled session with only buy misses cannot win even with free inclusion.
      if (!sale) assert(!w.fills && cash === -BigInt(n) * NETWORK, 'Missing final sale');
      const then = sale ? hurdle({ initial: spot.initial, end: { x: sale.inclusionX, t: sale.inclusionT } }) : expiry;
      settled.push({ cash, paid: n, expiry, bothMarks: expiry > then ? expiry : then });
    }
    assert.equal(receipts.size, 0, 'Unmatched receipt');
  }
  assert.equal(settled.length, resolved);
  assert.equal(BigInt(paid) * NETWORK, units(networkFeesXor));
  return {
    scheduled,
    approved,
    idle,
    active,
    open,
    pending,
    unresolved: active - resolved,
    resolved,
    paid,
    failures,
    cycles,
    networkFeesXor,
    networkPerCycleXor: cycles ? xor(units(networkFeesXor) / BigInt(cycles)) : null,
    expiry: distribution(settled, 'expiry', 0),
    expiryRetry: distribution(settled, 'expiry', 1),
    bothMarks: distribution(settled, 'bothMarks', 0),
    bothMarksRetry: distribution(settled, 'bothMarks', 1),
  };
}
