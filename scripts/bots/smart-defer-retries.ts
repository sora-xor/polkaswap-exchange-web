/** Post-score only. Run node --import tsx scripts/bots/smart-defer-retries.ts STUDY > retries.json.
 * Classify observed lots, holding executed prices fixed when adding back failed sale fees.
 * The add-back is an accounting test only. It does not simulate a different sale.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { deferFiles } from './smart-defer-attribution';
import { horizonAccount } from './smart-horizon-outcomes';

const references = ['screen', 'shock'] as const;
const modes = ['deferEntry', 'deferRisk', 'defer'] as const;
const arms = [...references, ...modes] as const;
const scenarios = ['direct', 'delay', 'delayHalf'];
const units = (s: string): bigint => (s.startsWith('-') ? -BigInt(toCodec(s.slice(1), 18)) : BigInt(toCodec(s, 18)));
const xor = (n: bigint) => (n < 0n ? '-' : '') + fromCodec(String(n < 0n ? -n : n), 18);
type Trace = Parameters<typeof horizonAccount>[0];
type Sale = { at: number; fee: bigint; pool: bigint; miss: boolean; pending: boolean; retry: boolean };

/** Reuse full receipt, lot and mark reconciliation, excluding only unsigned events. A paid miss
 * creates a retry until the next fill, including a partial fill; later legs remain part of the lot.
 */
export function retryAccount(t: Trace, marked: string) {
  const events = t.events.filter((e) => e.action === 'submit');
  const { grant, risks } = horizonAccount({ ...t, events }, marked);
  const receipts = [...t.fills, ...t.failed].sort((a, b) => a.timestamp - b.timestamp);
  const lots: { sales: Sale[]; net: bigint | null; failed: bigint }[] = [];
  for (const [i, e] of events.entries()) {
    const r = receipts[i];
    if (e.side === 'buy') {
      if (r && !('reason' in r)) lots.push({ sales: [], net: null, failed: 0n });
      continue;
    }
    const lot = lots.at(-1)!;
    const miss = !!r && 'reason' in r;
    const fee = r ? units(r.fee) : 0n;
    const pool = r && !('reason' in r) ? units(r.swapFeeXor!) : 0n;
    lot.sales.push({ at: e.at, fee, pool, miss, pending: !r, retry: !!lot.sales.at(-1)?.miss });
    if (miss) lot.failed += fee;
    if (r && !('reason' in r) && !r.partial) lot.net = units(r.roundTripNetXor!);
  }
  assert.equal(lots.filter((l) => l.net !== null).length, grant.completed);
  assert.equal(lots.flatMap((l) => l.sales).filter((s) => s.miss).length, grant.failedSales);
  const open = risks.find((l) => l.status === 'unsold');
  const orders = events.map((e) => [e.side, e.at, e.input, e.minimum, e.fee].join());
  return { orders, grant, lots, open, held: units(t.heldDai), phase: t.phase, scenario: t.scenario };
}
type Account = ReturnType<typeof retryAccount>;

/** Include failed bids in the verified lot net and preserve unresolved DAI at the recorded mark. */
export function retryTotals(accounts: Account[]) {
  const lots = accounts.flatMap((a) => a.lots);
  const sales = lots.flatMap((l) => l.sales),
    misses = sales.filter((s) => s.miss),
    retries = sales.filter((s) => s.retry);
  const first = lots.flatMap((l) => l.sales.slice(0, 1)),
    subsequent = lots.flatMap((l) => l.sales.slice(1));
  const closed = lots.filter((l) => l.net !== null);
  const recovered = closed.filter((l) => l.failed && l.net! > 0n);
  const losses = closed.filter((l) => l.net! < 0n);
  const flipped = losses.filter((l) => l.net! + l.failed > 0n);
  const open = accounts.flatMap((a) => (a.open ? [a.open] : []));
  const failedLots = lots.filter((l) => l.failed);
  const sum = <T>(rows: T[], value: (r: T) => bigint) => xor(rows.reduce((n, r) => n + value(r), 0n));
  const hours = (rows: Sale[]) => new Set(rows.map((r) => r.at)).size;
  const closedCash = sum(closed, (l) => l.net!);
  const openCash = sum(open, (l) => units(l.cashXor));
  const cash = sum(accounts, (a) => units(a.grant.cashXor));
  const detached = sum(accounts, (a) => units(a.grant.unattachedFeesXor));
  assert.equal(units(cash), units(closedCash) + units(openCash) - units(detached));
  return {
    accepted: accounts.length,
    idle: accounts.filter((a) => a.grant.idle).length,
    feeOnly: accounts.filter((a) => a.grant.feeOnly).length,
    filledStarts: accounts.filter((a) => a.lots.length).length,
    completed: closed.length,
    losses: losses.length,
    cashXor: cash,
    closedCashXor: closedCash,
    unattachedFeesXor: detached,
    feesXor: sum(accounts, (a) => units(a.grant.feesXor)),
    submittedSales: sales.length,
    pendingSales: sales.filter((s) => s.pending).length,
    firstAttempts: first.length,
    firstMisses: first.filter((s) => s.miss).length,
    firstMissFeesXor: sum(first, (s) => (s.miss ? s.fee : 0n)),
    subsequentAttempts: subsequent.length,
    subsequentMisses: subsequent.filter((s) => s.miss).length,
    subsequentMissFeesXor: sum(subsequent, (s) => (s.miss ? s.fee : 0n)),
    failedSales: misses.length,
    failedSaleHours: hours(misses),
    failedSaleFeesXor: sum(misses, (s) => s.fee),
    retryAttempts: retries.length,
    retryHours: hours(retries),
    pendingRetries: retries.filter((s) => s.pending).length,
    retryMisses: retries.filter((s) => s.miss).length,
    retryMissFeesXor: sum(
      retries.filter((s) => s.miss),
      (s) => s.fee
    ),
    retryNetworkFeesXor: sum(retries, (s) => s.fee),
    retryPoolFeesXor: sum(retries, (s) => s.pool),
    retryFeesXor: sum(retries, (s) => s.fee + s.pool),
    lotsWithMiss: failedLots.length,
    repeatMisses: misses.length - failedLots.length,
    repeatedMissLots: failedLots.filter((l) => l.sales.filter((s) => s.miss).length > 1).length,
    recoveredWinners: recovered.length,
    recoveredNetXor: sum(recovered, (l) => l.net!),
    recoveredMissFeesXor: sum(recovered, (l) => l.failed),
    flatAfterMiss: closed.filter((l) => l.failed && l.net === 0n).length,
    lossesAfterMiss: losses.filter((l) => l.failed).length,
    winnerToLoss: flipped.length,
    winnerToLossNetXor: sum(flipped, (l) => l.net!),
    winnerToLossFeesXor: sum(flipped, (l) => l.failed),
    winnerToLossBeforeFeesXor: sum(flipped, (l) => l.net! + l.failed),
    flatToLoss: losses.filter((l) => l.net! + l.failed === 0n).length,
    unsold: open.length,
    unsoldAfterMiss: open.filter((l) => l.failedSales).length,
    unsoldWithoutSale: open.filter((l) => !l.saleAttempts).length,
    heldDai: sum(accounts, (a) => a.held),
    heldAfterMissDai: sum(open, (l) => (l.failedSales ? units(l.heldDai) : 0n)),
    openCashXor: openCash,
    openMarkCreditXor: sum(open, (l) => units(l.inventoryMarkXor)),
    openMarkedXor: sum(open, (l) => units(l.markedXor)),
    openMissFeesXor: sum(open, (l) => units(l.failedSaleFeesXor)),
  };
}

/** Compare signed terms only. Separate a newly active account from a replacement first order. */
export function retryChanges(pairs: { before: Account; after: Account }[]) {
  const buckets = Map.groupBy(pairs, ({ before: a, after: b }) => {
    if (!a.orders.length && b.orders.length) return 'activated';
    if (a.orders.length && !b.orders.length) return 'newlyIdle';
    if (a.orders[0] !== b.orders[0]) return 'displaced';
    if (!isDeepStrictEqual(a.orders, b.orders)) return 'laterOrders';
    assert.deepEqual(a.grant, b.grant, 'Same orders but different grant results');
    return 'unchanged';
  });
  return Object.fromEntries(
    [...buckets].map(([kind, sample]) => {
      const a = retryTotals(sample.map((p) => p.before)),
        b = retryTotals(sample.map((p) => p.after));
      const delta = (k: 'cashXor' | 'feesXor' | 'failedSaleFeesXor' | 'retryFeesXor' | 'heldDai') =>
        xor(units(b[k]) - units(a[k]));
      return [
        kind,
        {
          starts: sample.length,
          filledStarts: b.filledStarts - a.filledStarts,
          completed: b.completed - a.completed,
          failedSales: b.failedSales - a.failedSales,
          firstMisses: b.firstMisses - a.firstMisses,
          retryMisses: b.retryMisses - a.retryMisses,
          recoveredWinners: b.recoveredWinners - a.recoveredWinners,
          winnerToLoss: b.winnerToLoss - a.winnerToLoss,
          unsold: b.unsold - a.unsold,
          heldDai: delta('heldDai'),
          cashXor: delta('cashXor'),
          feesXor: delta('feesXor'),
          failedSaleFeesXor: delta('failedSaleFeesXor'),
          retryFeesXor: delta('retryFeesXor'),
        },
      ];
    })
  );
}

/** Require all accepted traces and the same controls in every arm. */
function ledger(root: string, arm: (typeof arms)[number]) {
  const { csv, fills } = deferFiles(root, arm);
  const traces: Trace[] = JSON.parse(fills);
  const key = (at: number, scenario: string) => [new Date(at).toISOString(), scenario].join();
  const indexed = new Map<string, Trace>();
  for (const t of traces) {
    if (!scenarios.includes(t.scenario)) continue;
    const id = key(t.startMs, t.scenario);
    assert(t.arm === arm && !indexed.has(id), 'Duplicate or wrong arm');
    indexed.set(id, t);
  }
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
    const account = retryAccount(t, row[7]),
      g = account.grant;
    assert.equal(row[6], g.cashXor, 'Incorrect cash');
    assert.equal(row[8], g.feesXor, 'Incorrect fees');
    assert.deepEqual(row.slice(10), [t.fills.length, g.losses, g.unsold, t.failed.length, g.pending].map(String));
    accounts.set(id, account);
  }
  assert.equal(indexed.size, 0);
  return { accounts, controls };
}

/** Daily sensitivities include the disjoint subset. Every comparison is candidate minus baseline. */
export function deferRetries(root: string) {
  const data = new Map(arms.map((arm) => [arm, ledger(root, arm)]));
  const cohorts = scenarios.flatMap((scenario) => [false, true].map((daily) => ({ scenario, daily })));
  const summary = arms.flatMap((arm) => {
    const { accounts, controls } = data.get(arm)!;
    assert.deepEqual(controls, data.get('screen')!.controls);
    return cohorts.map(({ scenario, daily }) => {
      const selected = [...accounts.values()].filter((a) => a.scenario === scenario && (daily || !a.phase));
      const scheduled = [...controls.values()].filter((line) => {
        const fields = line.split(',');
        return fields[3] === scenario && (daily || fields[2] === '0');
      }).length;
      assert.equal(scheduled, daily ? 177 : 14);
      assert.equal(selected.length, daily ? 117 : 10);
      return { arm, scenario, daily, scheduled, ...retryTotals(selected) };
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
  return { summary, comparisons };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored directory');
  console.log(JSON.stringify(deferRetries(process.argv[2]), null, 2));
}
