/** Pair the ten named economic stresses with the frozen recovery study after scoring. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { toCodec } from '@/features/bot-trading/amounts';
import type { InventoryRow } from './smart-recovery-checks';

const scenarios = [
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
];
const header =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';
type Arm = 'recovery' | 'anchor';

/** Read signed XOR changes exactly, including the last base unit. */
const units = (x: string) => (x.startsWith('-') ? -BigInt(toCodec(x.slice(1), 18)) : BigInt(toCodec(x, 18)));

/** Verify every accepted start has matching receipts, keeping refused reviews in cash. */
function sessions(csv: string, inventory: InventoryRow[], arm: Arm) {
  const metrics = new Map<string, InventoryRow['metrics']>();
  for (const r of inventory) {
    if (r.arm !== arm || !scenarios.includes(r.scenario)) continue;
    const key = [r.startUtc, r.phase, r.scenario].join();
    assert(!metrics.has(key), 'Duplicate inventory');
    metrics.set(key, r.metrics);
  }
  const [first, ...lines] = csv.trimEnd().split('\n');
  assert.equal(first, header);
  const seen = new Set<string>();
  const rows = lines.flatMap((line) => {
    const values = line.split(',');
    const [start, panel, phase, scenario, label, review, net, mark, fee, dd, trades, losses, unsold, failed, pending] =
      values;
    if (label !== arm || !scenarios.includes(scenario)) return [];
    const key = [start, phase, scenario].join();
    assert.equal(values.length, 15);
    assert(!seen.has(key), 'Duplicate grant');
    seen.add(key);
    const m = metrics.get(key);
    const accepted = review === 'accepted';
    assert.equal(!!m, accepted, 'Unmatched inventory');
    metrics.delete(key);
    const cash = units(net),
      marked = units(mark),
      fees = BigInt(toCodec(fee, 18));
    const fills = Number(trades),
      failures = Number(failed),
      drawdown = Number(dd);
    for (const field of [phase, trades, failed, dd, losses]) {
      assert.match(field, /^(0|[1-9]\d*)$/);
      assert(Number.isSafeInteger(Number(field)));
    }
    assert(['false', 'true'].includes(unsold) && ['false', 'true'].includes(pending));
    if (!m) {
      assert.deepEqual(values.slice(6), ['0', '0', '0', '0', '0', '0', 'false', '0', 'false'], 'Nonzero refused grant');
    } else {
      assert.equal(m.open, Number(unsold === 'true'));
      assert.equal(m.pending, Number(pending === 'true'));
      assert.equal(m.positions, m.recovered + m.soldAtLoss + m.open);
      assert.equal(m.positions > 0, fills > 0);
      assert.equal(m.failedBuys + m.failedSells, failures);
      assert.equal(m.feeOnly, Number(!fills && m.failedBuys > 0));
      assert.equal(m.idle, Number(!fills && !m.pending && !m.feeOnly));
      if (!fills) {
        assert.equal(cash, -fees);
        assert.equal(marked, cash);
      }
    }
    return [{ key, start, phase, scenario, panel, review, m, cash, marked, fees, fills, failures, drawdown }];
  });
  assert.equal(metrics.size, 0, 'Inventory without a grant');
  return rows;
}

type Session = ReturnType<typeof sessions>[number];
type Pair = Record<Arm, Session>;

/** Sum after-fee changes over separate replays. Peak drawdown remains a maximum. */
function totals(pairs: Pair[], arm: Arm) {
  const counts = {
    idle: 0,
    feeOnly: 0,
    filled: 0,
    fills: 0,
    failures: 0,
    failedBuys: 0,
    failedSells: 0,
    pending: 0,
    open: 0,
    positions: 0,
    recovered: 0,
    soldAtLoss: 0,
    losingCash: 0,
    worstBps: 0,
  };
  let cash = 0n,
    marked = 0n,
    fees = 0n;
  for (const pair of pairs) {
    const row = pair[arm];
    const { m } = row;
    assert(m);
    counts.filled += Number(row.fills > 0);
    counts.fills += row.fills;
    counts.failures += row.failures;
    counts.losingCash += Number(row.cash < 0n);
    counts.worstBps = Math.max(counts.worstBps, row.drawdown);
    for (const field of [
      'idle',
      'feeOnly',
      'failedBuys',
      'failedSells',
      'pending',
      'open',
      'positions',
      'recovered',
      'soldAtLoss',
    ] as const)
      counts[field] += m[field];
    cash += row.cash;
    marked += row.marked;
    fees += row.fees;
  }
  return { ...counts, cashCodec: String(cash), markedCodec: String(marked), feesCodec: String(fees) };
}

/** Both legs use exactly the same starts. A paid failure alone never restores participation. */
function cohort(pairs: Pair[]) {
  return { count: pairs.length, recovery: totals(pairs, 'recovery'), anchor: totals(pairs, 'anchor') };
}

/**
 * Compare identical primary and overlapping daily schedules separately. Conditional cohorts
 * overlap and must not be summed. Refusals contribute zero to calendar returns and no idle count.
 */
export function anchorParticipation(
  csv: string,
  inventory: InventoryRow[],
  recoveryCsv = readFileSync('docs/reports/smart-recovery/grants.csv', 'utf8')
) {
  const previous = sessions(recoveryCsv, inventory, 'recovery');
  const current = new Map(sessions(csv, inventory, 'anchor').map((r) => [r.key, r]));
  assert.equal(previous.length, current.size, 'Calendar length changed');
  const all = previous.map((recovery) => {
    const anchor = current.get(recovery.key);
    assert(anchor, 'Missing counterpart');
    assert.equal(anchor.panel, recovery.panel);
    assert.equal(anchor.review, recovery.review, 'Review changed');
    return { recovery, anchor };
  });
  return scenarios.flatMap((scenario) =>
    [false, true].map((daily) => {
      const scheduled = all.filter(({ anchor: r }) => r.scenario === scenario && (daily || r.phase === '0'));
      assert(scheduled.length, 'Missing primary scenario');
      const pairs = scheduled.filter(({ anchor }) => anchor.m);
      const formerlyIdle = pairs.filter(({ recovery }) => recovery.m?.idle);
      const regained = formerlyIdle.filter(({ anchor }) => anchor.fills > 0);
      const newlyIdle = pairs.filter(({ anchor, recovery }) => anchor.m?.idle && !recovery.m?.idle);
      const { count: accepted, ...summary } = cohort(pairs);
      return {
        scenario,
        daily,
        scheduled: scheduled.length,
        refused: scheduled.length - accepted,
        accepted,
        ...summary,
        formerlyIdle: cohort(formerlyIdle),
        regained: { ...cohort(regained), starts: regained.map(({ anchor }) => anchor.start) },
        newlyIdle: { ...cohort(newlyIdle), starts: newlyIdle.map(({ anchor }) => anchor.start) },
        sharedFills: cohort(pairs.filter(({ anchor, recovery }) => anchor.fills && recovery.fills)),
      };
    })
  );
}
