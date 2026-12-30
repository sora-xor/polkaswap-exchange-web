/** Post-score only. Run node --import tsx scripts/bots/smart-relapse-retries.ts STUDY > retries.json.
 * Use Next's first-lot timeline for every accepted delayed start. Separate signed, failed and filled bids.
 * Phase zero is the disjoint subset. Durations use confirmed receipts and the exclusive grant end.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { units, xor } from './smart-validation-replay';
import { retryAccount, retryTotals, retryChanges } from './smart-defer-retries';
import { nextFirstLot } from './smart-next-retries';
import { splitAccessRates } from './smart-split-retries';
import { calibrateWaitTotals } from './smart-calibrate-attribution';
import { relapseFiles, relapseOrders } from './smart-relapse-attribution';

const references = ['screen', 'next'] as const;
const modes = ['relapseScreen', 'relapseRisk', 'relapse'] as const;
const arms = [...references, ...modes] as const;
const scenarios = ['direct', 'delay', 'delayHalf'];
type Trace = Omit<Parameters<typeof retryAccount>[0], 'events'> & Pick<Parameters<typeof relapseOrders>[0], 'events'>;
type Account = ReturnType<typeof retryAccount> & Pick<Trace, 'events' | 'startMs' | 'history'>;
type Timing = ReturnType<typeof nextFirstLot>;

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
  const { csv, fills } = relapseFiles(root, arm);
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
  const waits: ReturnType<typeof relapseOrders>['waits'] = [];
  const accounts = new Map<string, Account>(),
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
    const orders = relapseOrders(t);
    waits.push(...orders.waits);
    const account = retryAccount({ ...t, events: orders.events }, row[7]),
      g = account.grant;
    assert.equal(row[6], g.cashXor, 'Incorrect cash');
    assert.equal(row[8], g.feesXor, 'Incorrect fees');
    assert.deepEqual(row.slice(10), [t.fills.length, g.losses, g.unsold, t.failed.length, g.pending].map(String));
    accounts.set(id, { ...account, startMs: t.startMs, history: t.history, events: t.events });
    if (scenario !== 'direct') firstLots.push(nextFirstLot(t));
  }
  assert.equal(indexed.size, 0);
  return { accounts, controls, firstLots, waits };
}

type Pair = { before: Account; after: Account };

/** Match the first changed submission on each grant. A retry intervention
 * requires the original signed sale, identical earlier orders, the exact
 * unsigned terms and the same known delay history. Count a grant only once.
 */
export function relapseDifferences(pairs: readonly Pair[]) {
  const changes = pairs.flatMap(({ before: a, after: b }) => {
    assert(a.startMs === b.startMs && a.scenario === b.scenario && a.phase === b.phase, 'Different calendars');
    let i = 0;
    while (a.orders[i] && a.orders[i] === b.orders[i]) i++;
    if (!a.orders[i] && !b.orders[i]) return [];
    const x = a.events.filter((e) => e.action === 'submit')[i];
    const y = b.events.filter((e) => e.action === 'submit')[i];
    const at = Math.min(x?.at ?? Infinity, y?.at ?? Infinity);
    assert(Number.isSafeInteger(at));
    const skipped = b.events.find((e) => e.action === 'wait' && e.at === at);
    const matchedWait = !!(
      skipped &&
      x?.side === 'sell' &&
      x.at === at &&
      skipped.input === x.input &&
      skipped.minimum === x.minimum &&
      skipped.fee === x.fee &&
      isDeepStrictEqual(a.history, b.history)
    );
    return [
      {
        startUtc: new Date(b.startMs).toISOString(),
        firstChangeUtc: new Date(at).toISOString(),
        sameOpening: i > 0,
        matchedWait,
        baselineSide: x?.side ?? null,
        candidateSide: y?.side ?? null,
        cashDeltaXor: xor(units(b.grant.cashXor) - units(a.grant.cashXor)),
        feesDeltaXor: xor(units(b.grant.feesXor) - units(a.grant.feesXor)),
        failedSales: b.grant.failedSales - a.grant.failedSales,
        unsold: Number(b.grant.unsold) - Number(a.grant.unsold),
      },
    ];
  });
  const sum = (rows: typeof changes) => rows.reduce((s, r) => s + units(r.cashDeltaXor), 0n);
  const total = sum(changes);
  const byHour = Array.from(
    Map.groupBy(changes, (r) => r.firstChangeUtc),
    ([hourUtc, rows]) => ({
      hourUtc,
      starts: rows.length,
      matchedWaits: rows.filter((r) => r.matchedWait).length,
      cashDeltaXor: xor(sum(rows)),
      withoutHourXor: xor(total - sum(rows)),
    })
  );
  return { changes, byHour };
}

/** Daily sensitivities include the disjoint subset. Every comparison is candidate minus baseline. */
export function relapseRetries(root: string) {
  const data = new Map(arms.map((arm) => [arm, ledger(root, arm)]));
  const cohorts = scenarios.flatMap((scenario) => [false, true].map((daily) => ({ scenario, daily })));
  const summary = arms.flatMap((arm) => {
    const { accounts, controls, firstLots, waits } = data.get(arm)!;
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
        ...calibrateWaitTotals(waits.filter((r) => r.scenario === scenario && (daily || !r.phase))),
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
        return { baseline, candidate, scenario, daily, byChange: retryChanges(pairs), ...relapseDifferences(pairs) };
      })
    )
  );
  return {
    summary,
    comparisons,
    waits: arms.flatMap((arm) => data.get(arm)!.waits),
    firstLots: arms.flatMap((arm) => data.get(arm)!.firstLots),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored directory');
  console.log(JSON.stringify(relapseRetries(process.argv[2]), null, 2));
}
