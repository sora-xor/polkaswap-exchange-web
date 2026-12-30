/** Post-score only. Run node --import tsx scripts/bots/smart-next-retries.ts STUDY > retries.json.
 * Defer's signed-order accounting plus a single first-lot timeline per accepted delayed start.
 * Phase zero is the disjoint subset. Durations use confirmed receipts and the exclusive grant end.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { retryAccount, retryTotals, retryChanges } from './smart-defer-retries';
import { firstRound } from './smart-joint-outcomes';
import { nextFiles } from './smart-next-attribution';

const references = ['screen', 'defer'] as const;
const modes = ['nextEntry', 'nextRisk', 'next'] as const;
const arms = [...references, ...modes] as const;
const scenarios = ['direct', 'delay', 'delayHalf'];
const hour = 3600000,
  term = 336;
type Trace = Parameters<typeof retryAccount>[0];

/** A stale bid can precede a successful acquisition. A partial sale does not complete the cycle. */
export function nextFirstLot(t: Trace) {
  assert(t.scenario === 'delay' || t.scenario === 'delayHalf');
  const events = t.events.filter((e) => e.action === 'submit');
  const r = firstRound({ ...t, events });
  const end = t.startMs + term * hour;
  const elapsed = (at: number | null) => ((at ?? end) - t.startMs) / hour;
  const misses = t.failed.filter((f) => f.side === 'buy' && f.timestamp < (r.buyAt ?? end));
  const staleBuys = misses.filter((f) => f.reason === 'slippage').length;
  assert.equal(misses.length, r.failedBuys);
  const hoursToFillOrExpiry = elapsed(r.buyAt);
  const hoursToCloseOrExpiry = elapsed(r.closeAt);
  assert.equal(hoursToCloseOrExpiry - hoursToFillOrExpiry, r.holdingHours);
  const status =
    r.closeAt !== null
      ? 'sold'
      : r.buyAt !== null
        ? 'open'
        : staleBuys
          ? 'staleBuy'
          : r.failedBuys
            ? 'failedBuy'
            : events.length
              ? 'pendingBuy'
              : 'noOrder';
  return {
    arm: t.arm,
    scenario: t.scenario,
    panel: t.panel,
    phase: t.phase,
    startUtc: new Date(t.startMs).toISOString(),
    status,
    firstBid: r.firstBid,
    staleBuys,
    failedBuys: r.failedBuys,
    failedBuyFeesXor: r.failedBuyFeesXor,
    laterFill: r.failedBidThenBought,
    pending: r.pending,
    firstBidHour: r.bidAt === null ? null : elapsed(r.bidAt),
    hoursToFillOrExpiry,
    hoursToCloseOrExpiry,
    holdingHours: r.holdingHours,
    fillHoursLeft: r.buyAt === null ? null : term - hoursToFillOrExpiry,
    closeHoursLeft: r.closeAt === null ? null : term - hoursToCloseOrExpiry,
    failedSales: r.failedSales,
    cashXor: r.cashXor,
    feesXor: r.feesXor,
  };
}
type Timing = ReturnType<typeof nextFirstLot>;

/** The capped mean includes all accepted starts. Conditional means omit starts without a fill. */
function timing(rows: Timing[]) {
  const filled = rows.filter((r) => r.fillHoursLeft !== null);
  const mean = (sample: Timing[], key: 'hoursToFillOrExpiry' | 'holdingHours') =>
    sample.length ? sample.reduce((s, r) => s + r[key], 0) / sample.length : null;
  const count = (status: string) => rows.filter((r) => r.status === status).length;
  return {
    starts: rows.length,
    noOrder: count('noOrder'),
    pendingBuy: count('pendingBuy'),
    staleBuy: count('staleBuy'),
    failedBuy: count('failedBuy'),
    paidStaleStarts: rows.filter((r) => r.staleBuys).length,
    staleThenFilled: filled.filter((r) => r.staleBuys).length,
    laterFill: filled.filter((r) => r.laterFill).length,
    filled: filled.length,
    open: count('open'),
    sold: count('sold'),
    meanHoursToFillOrExpiry: mean(rows, 'hoursToFillOrExpiry'),
    meanHoursToFill: mean(filled, 'hoursToFillOrExpiry'),
    meanHoldingHours: mean(filled, 'holdingHours'),
  };
}

/** Require all accepted traces and the same controls in every arm. */
function ledger(root: string, arm: (typeof arms)[number]) {
  const { csv, fills } = nextFiles(root, arm);
  const traces: Trace[] = JSON.parse(fills);
  const key = (at: number, scenario: string) => [new Date(at).toISOString(), scenario].join();
  const indexed = new Map<string, Trace>();
  for (const t of traces) {
    if (!scenarios.includes(t.scenario)) continue;
    const id = key(t.startMs, t.scenario);
    assert(t.arm === arm && !indexed.has(id), 'Duplicate or wrong arm');
    indexed.set(id, t);
  }
  const firstLots: Timing[] = [];
  const accounts = new Map<string, ReturnType<typeof retryAccount>>(),
    controls = new Map<string, string>();
  const lines = csv.trimEnd().split('\n').slice(1);
  assert.equal(lines.length % 2, 0);
  for (let i = 0; i < lines.length; i += 2) {
    const [start, panel, phase, scenario, label, review] = lines[i].split(',');
    if (!scenarios.includes(scenario)) continue;
    const row = lines[i + 1].split(','),
      id = [start, scenario].join();
    assert(label === 'control' && !controls.has(id));
    assert.deepEqual(row.slice(0, 6), [start, panel, phase, scenario, arm, review]);
    controls.set(id, lines[i]);
    if (review !== 'accepted') {
      assert.equal(row.slice(6).join(), '0,0,0,0,0,0,false,0,false');
      continue;
    }
    const t = indexed.get(id);
    assert(t && t.panel === panel && String(t.phase) === phase, 'Missing trace');
    indexed.delete(id);
    const account = retryAccount(t, row[7]),
      g = account.grant;
    assert.equal(row[6], g.cashXor, 'Incorrect cash');
    assert.equal(row[8], g.feesXor, 'Incorrect fees');
    assert.deepEqual(row.slice(10), [t.fills.length, g.losses, g.unsold, t.failed.length, g.pending].map(String));
    accounts.set(id, account);
    if (scenario !== 'direct') firstLots.push(nextFirstLot(t));
  }
  assert.equal(indexed.size, 0);
  return { accounts, controls, firstLots };
}

/** Daily sensitivities include the disjoint subset. Every comparison is candidate minus baseline. */
export function nextRetries(root: string) {
  const data = new Map(arms.map((arm) => [arm, ledger(root, arm)]));
  const cohorts = scenarios.flatMap((scenario) => [false, true].map((daily) => ({ scenario, daily })));
  const summary = arms.flatMap((arm) => {
    const { accounts, controls, firstLots } = data.get(arm)!;
    assert.deepEqual(controls, data.get('screen')!.controls);
    return cohorts.map(({ scenario, daily }) => {
      const selected = [...accounts.values()].filter((a) => a.scenario === scenario && (daily || !a.phase));
      const scheduled = [...controls.values()].filter((line) => {
        const fields = line.split(',');
        return fields[3] === scenario && (daily || fields[2] === '0');
      }).length;
      assert.equal(scheduled, daily ? 177 : 14);
      assert.equal(selected.length, daily ? 117 : 10);
      const times = firstLots.filter((r) => r.scenario === scenario && (daily || !r.phase));
      return {
        arm,
        scenario,
        daily,
        scheduled,
        ...retryTotals(selected),
        timing: scenario === 'direct' ? null : timing(times),
      };
    });
  });
  const comparisons = references.flatMap((baseline) =>
    modes.flatMap((candidate) =>
      cohorts.map(({ scenario, daily }) => {
        const pairs = [...data.get(candidate)!.accounts]
          .filter(([, a]) => a.scenario === scenario && (daily || !a.phase))
          .map(([id, after]) => ({ before: data.get(baseline)!.accounts.get(id)!, after }));
        return { baseline, candidate, scenario, daily, byChange: retryChanges(pairs) };
      })
    )
  );
  return { summary, comparisons, firstLots: arms.flatMap((arm) => data.get(arm)!.firstLots) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored directory');
  console.log(JSON.stringify(nextRetries(process.argv[2]), null, 2));
}
