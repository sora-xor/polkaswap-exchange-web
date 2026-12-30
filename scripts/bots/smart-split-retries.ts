/** Post-score only. Run node --import tsx scripts/bots/smart-split-retries.ts STUDY > retries.json.
 * Use Next's first-lot timeline for every accepted delayed start. Separate signed, failed and filled bids.
 * Phase zero is the disjoint subset. Durations use confirmed receipts and the exclusive grant end.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { retryAccount, retryTotals, retryChanges } from './smart-defer-retries';
import { nextFirstLot } from './smart-next-retries';
import { splitFiles } from './smart-split-attribution';

const references = ['screen', 'next'] as const;
const modes = ['splitEntry', 'splitRisk', 'splitBoth'] as const;
const arms = [...references, ...modes] as const;
const scenarios = ['direct', 'delay', 'delayHalf'];
type Trace = Parameters<typeof retryAccount>[0];
type Timing = ReturnType<typeof nextFirstLot>;

/** Keep first-order execution distinct from later retries. The denominator for
 * a fill conditional on signing includes pending orders. A second rate reports
 * only settled bids so any end-of-session censoring is visible.
 */
export function splitAccessRates(rows: readonly Timing[]) {
  const signed = rows.filter((r) => r.firstBidHour !== null);
  const count = (status: string) => signed.filter((r) => r.firstBid === status).length;
  const firstFilled = count('filled'),
    firstFailed = count('failed'),
    firstPending = count('pending'),
    settled = firstFilled + firstFailed;
  const bps = (n: number, d: number) => (d ? Math.floor((10000 * n) / d) : null);
  assert.equal(signed.length, settled + firstPending, 'Invalid first bid status');
  assert.equal(rows.filter((r) => r.firstBid === 'idle').length + signed.length, rows.length, 'Missing first bid time');
  assert.equal(
    rows.filter((r) => r.fillHoursLeft !== null).length,
    firstFilled + signed.filter((r) => r.laterFill).length,
    'Unmatched first fill'
  );
  return {
    signed: signed.length,
    firstFilled,
    firstFailed,
    firstPending,
    signBps: bps(signed.length, rows.length),
    fillGivenSignBps: bps(firstFilled, signed.length),
    failureGivenSignBps: bps(firstFailed, signed.length),
    fillGivenSettlementBps: bps(firstFilled, settled),
    firstFillBps: bps(firstFilled, rows.length),
    meanHoursToSignOrExpiry: rows.length ? rows.reduce((s, r) => s + (r.firstBidHour ?? 336), 0) / rows.length : null,
    meanHoursToSign: signed.length ? signed.reduce((s, r) => s + r.firstBidHour!, 0) / signed.length : null,
    byHour: [1, 2, 24, 168].map((hours) => ({
      hours,
      signed: signed.filter((r) => r.firstBidHour! <= hours).length,
      firstFilled: signed.filter((r) => r.firstBid === 'filled' && r.hoursToFillOrExpiry <= hours).length,
      filled: signed.filter((r) => r.hoursToFillOrExpiry <= hours).length,
    })),
  };
}

/** The capped mean includes all accepted starts. Conditional means omit starts without a fill. */
function timing(rows: Timing[]) {
  const filled = rows.filter((r) => r.fillHoursLeft !== null);
  const mean = (sample: Timing[], key: 'hoursToFillOrExpiry' | 'holdingHours') =>
    sample.length ? sample.reduce((s, r) => s + r[key], 0) / sample.length : null;
  const count = (status: string) => rows.filter((r) => r.status === status).length;
  return {
    starts: rows.length,
    access: splitAccessRates(rows),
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
  const { csv, fills } = splitFiles(root, arm);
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
export function splitRetries(root: string) {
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
  console.log(JSON.stringify(splitRetries(process.argv[2]), null, 2));
}
