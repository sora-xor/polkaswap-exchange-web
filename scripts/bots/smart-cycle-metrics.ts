/** Score paired, completed development replays for one liquidity assumption.
 * Only the scorer sees expiry spots. Repeated clocks belong to the same start. */
import assert from 'node:assert/strict';
import type { WalletRow } from './smart-cohort-metrics';
import { dualOutcomes, type Spot } from './smart-dual-margin-metrics';
import { HOUR, HOURS, units, xor } from './smart-validation-replay';

/** Reuse the settled dual-win test. Attribute each such win to the passive
 * price regime of its grant by comparing the exact DAI-per-XOR ratios. */
function totals(rows: readonly WalletRow[], spots: readonly Spot[]) {
  const { scheduled, approved, active, idle, resolved, unresolved, dual, afterFee, xorOnly, daiOnly, neither, byDate } =
    dualOutcomes(rows, spots);
  const down = new Set(
    spots
      .filter(({ initial, end }) => BigInt(end.t) * BigInt(initial.x) <= BigInt(initial.t) * BigInt(end.x))
      .map((s) => s.startMs)
  );
  const amount = (key: 'cashXor' | 'markedXor' | 'feesXor') => xor(rows.reduce((sum, r) => sum + units(r[key]), 0n));
  const count = (key: 'fills' | 'cycles' | 'failures' | 'failedBuys' | 'failedSales') => {
    const total = rows.reduce((sum, r) => {
      assert(Number.isSafeInteger(r[key]) && r[key] >= 0, 'Invalid order count');
      return sum + r[key];
    }, 0);
    assert(Number.isSafeInteger(total), 'Unsafe order count');
    return total;
  };
  return {
    scheduled,
    approved,
    active,
    idle,
    resolved,
    unfinished: unresolved,
    dual,
    afterFee,
    passiveFlatOrDown: byDate.reduce((n, d) => n + (down.has(d.startMs) ? d.dual : 0), 0),
    xorOnly,
    daiOnly,
    neither,
    fills: count('fills'),
    cycles: count('cycles'),
    failures: count('failures'),
    failedBuys: count('failedBuys'),
    failedSales: count('failedSales'),
    open: rows.filter((r) => r.open).length,
    pending: rows.filter((r) => r.pending).length,
    worstDrawdownBps: rows.reduce((m, r) => {
      assert(Number.isSafeInteger(r.drawdownBps) && r.drawdownBps >= 0 && r.drawdownBps <= 10000, 'Invalid drawdown');
      assert.equal(r.failedBuys + r.failedSales, r.failures, 'Inconsistent failures');
      return Math.max(m, r.drawdownBps);
    }, 0),
    cashXor: amount('cashXor'),
    markedXor: amount('markedXor'),
    feesXor: amount('feesXor'),
  };
}
type Totals = ReturnType<typeof totals>;

/** Candidate minus reference. Drawdown compares the two maxima directly. */
function difference(base: Totals, active: Totals) {
  const { cashXor, markedXor, feesXor, ...counts } = active;
  for (const key of Object.keys(counts) as (keyof typeof counts)[]) counts[key] -= base[key];
  return {
    ...counts,
    cashXor: xor(units(cashXor) - units(base.cashXor)),
    markedXor: xor(units(markedXor) - units(base.markedXor)),
    feesXor: xor(units(feesXor) - units(base.feesXor)),
  };
}

/** Minimize each remaining gain independently. The omissions change attribution
 * only, leaving decisions and carried receipt histories on later dates intact. */
function minima(delta: Totals, omitted: Totals[][]) {
  if (!omitted.length) return null;
  const count = (key: 'dual' | 'afterFee' | 'passiveFlatOrDown') =>
    delta[key] - Math.max(...omitted.map((block) => block.reduce((sum, d) => sum + d[key], 0)));
  const amount = (key: 'cashXor' | 'markedXor') => {
    const losses = omitted.map((block) => block.reduce((sum, d) => sum + units(d[key]), 0n));
    return xor(units(delta[key]) - losses.reduce((a, b) => (a > b ? a : b)));
  };
  return {
    deletions: omitted.length,
    dual: count('dual'),
    afterFee: count('afterFee'),
    passiveFlatOrDown: count('passiveFlatOrDown'),
    cashXor: amount('cashXor'),
    markedXor: amount('markedXor'),
  };
}

/** Supply aligned allocations across all schedules and one spot pair per start.
 * Omit a pair only within the same panel and phase, exactly fourteen days apart.
 * A sensitivity with no eligible deletion or no remaining starts is unavailable. */
export function cycleMetrics(before: readonly WalletRow[], after: readonly WalletRow[], spots: readonly Spot[]) {
  assert.equal(before.length, after.length, 'Different replay sizes');
  for (const [i, row] of before.entries()) {
    const paired = after[i];
    for (const key of ['scenario', 'panel', 'phase', 'startMs', 'wallet', 'accepted'] as const)
      assert.equal(row[key], paired[key], 'Unpaired allocation');
  }
  const prior = Map.groupBy(before, (r) => r.startMs),
    next = Map.groupBy(after, (r) => r.startMs);
  assert.equal(prior.size, spots.length, 'Expected one spot per start');
  const base = totals(before, spots),
    active = totals(after, spots),
    delta = difference(base, active);
  const dates = spots
    .map((spot) => {
      const { startMs } = spot;
      const a = prior.get(startMs),
        b = next.get(startMs);
      assert(a && b, 'Unknown spot');
      const { panel, phase } = a[0];
      assert(
        a.every((r) => r.panel === panel && r.phase === phase),
        'Mixed calendar start'
      );
      return { startMs, panel, phase, ...difference(totals(a, [spot]), totals(b, [spot])) };
    })
    .sort((a, b) => a.startMs - b.startMs);
  const pairs = dates.slice(1).flatMap((d, i) => {
    const prev = dates[i];
    return d.panel === prev.panel && d.phase === prev.phase && d.startMs - prev.startMs === HOURS * HOUR
      ? [[prev, d]]
      : [];
  });
  return {
    base,
    active,
    delta,
    dates,
    withoutOne:
      dates.length > 1
        ? minima(
            delta,
            dates.map((d) => [d])
          )
        : null,
    withoutPair: dates.length > 2 ? minima(delta, pairs) : null,
  };
}
