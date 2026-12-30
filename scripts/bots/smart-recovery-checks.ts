/** Independent activity and recovery comparisons, measured only after all orders have settled or expired. */
import assert from 'node:assert/strict';
import type { inventoryMetrics } from './smart-recovery-inventory';
import { units } from './smart-validation-replay';

export type InventoryRow = {
  startUtc: string;
  phase: number;
  scenario: string;
  arm: string;
  metrics: ReturnType<typeof inventoryMetrics>;
};
const names = [
  'direct',
  'delay',
  'delayHalf',
  'mixed',
  'half',
  'thin',
  'quarter',
  'failure',
  'delayHeadroom',
  'fees',
] as const;

/** Sum time and fees on the original calendar, and keep the longest exposure as a maximum. */
export function recoveryChecks(inventory: InventoryRow[], csv: string, openingCsv: string) {
  const read = (text: string, arm: string) =>
    new Map(
      text
        .trimEnd()
        .split('\n')
        .slice(1)
        .map((l) => l.split(','))
        .filter((r) => r[4] === arm && r[5] === 'accepted')
        .map((r) => [[r[0], r[2], r[3]].join(), r])
    );
  const compare = (scenario: string, daily: boolean, arm: string, grants: Map<string, string[]>) => {
    const group = inventory.filter((r) => r.scenario === scenario && r.arm === arm && (daily || !r.phase));
    assert.equal(group.length, daily ? 117 : 10);
    const totals = { ...group[0].metrics };
    let filled = 0,
      fees = 0n,
      cash = 0n,
      worst = 0;
    for (const [i, row] of group.entries()) {
      const g = grants.get([row.startUtc, row.phase, scenario].join());
      assert(g);
      const m = row.metrics;
      assert.equal(m.open, Number(g[12] === 'true'));
      assert.equal(m.pending, Number(g[14] === 'true'));
      assert.equal(m.failedBuys + m.failedSells, Number(g[13]));
      assert.equal(m.positions, m.open + m.recovered + m.soldAtLoss);
      assert.equal(Number(m.positions > 0), Number(Number(g[10]) > 0));
      if (m.positions) filled++;
      fees += units(g[8]);
      cash += units(g[6]);
      worst = Math.max(worst, Number(g[9]));
      if (i)
        for (const k of Object.keys(m) as (keyof typeof m)[]) {
          if (k === 'longestMs' || k === 'postFailureLongestMs') totals[k] = Math.max(totals[k], m[k]);
          else totals[k] += m[k];
        }
    }
    return { ...totals, filled, feesCodec: String(fees), cashCodec: String(cash), worst };
  };
  const previous = read(openingCsv, 'opening'),
    now = read(csv, 'recovery');
  const results = names.flatMap((scenario) =>
    [false, true].map((daily) => {
      const opening = compare(scenario, daily, 'opening', previous),
        recovery = compare(scenario, daily, 'recovery', now);
      const measures = ['feeOnly', 'idle', 'open', 'unresolved', 'holdingMs', 'blockedMs'] as const;
      const improvement =
        measures.every((k) => recovery[k] <= opening[k]) &&
        recovery.filled >= opening.filled &&
        (measures.some((k) => recovery[k] < opening[k]) || recovery.filled > opening.filled);
      const common = inventory.filter(
        (r) => r.scenario === scenario && r.arm === 'recovery' && (daily || !r.phase) && r.metrics.positions > 0
      );
      let shared = 0,
        cash = 0n,
        marked = 0n,
        fees = 0n,
        failures = 0,
        fills = 0;
      for (const r of common) {
        const key = [r.startUtc, r.phase, r.scenario].join();
        const a = previous.get(key)!,
          b = now.get(key)!;
        if (!Number(a[10])) continue;
        shared++;
        cash += units(b[6]) - units(a[6]);
        marked += units(b[7]) - units(a[7]);
        fees += units(b[8]) - units(a[8]);
        failures += Number(b[13]) - Number(a[13]);
        fills += Number(b[10]) - Number(a[10]);
      }
      return {
        scenario,
        daily,
        opening,
        recovery,
        improvement,
        shared,
        commonDelta: {
          cashCodec: String(cash),
          markedCodec: String(marked),
          feesCodec: String(fees),
          failures,
          fills,
        },
      };
    })
  );
  const result = (name: string, daily = false) => results.find((r) => r.scenario === name && r.daily === daily)!;
  const { opening: old, recovery: current } = result('direct', true);
  const criteria = {
    timelyRecovery: result('delay').improvement,
    thinRecovery: result('delayHalf').improvement,
    activity: result('direct').recovery.filled >= result('direct').opening.filled && current.filled >= old.filled,
    dailyCash: BigInt(current.cashCodec) >= BigInt(old.cashCodec),
    dailyWorst: current.worst <= old.worst,
    dailyLoss: current.soldAtLoss <= old.soldAtLoss,
  };
  return { criteria, results };
}
