/** Post-replay accounting for the second early purchase in a shared grant. */
import assert from 'node:assert/strict';
import type { oddsTrial } from './smart-regime-odds-study';
import { HOUR, units, xor } from './smart-validation-replay';

type Trial = ReturnType<typeof oddsTrial>;
type Grant = Trial['replay']['outcomes'][number];
type Watch = Trial['checks'][number];

/** Use the watch's gross XOR debit. The rounded net input alone cannot
 * identify it. Stop at the first failed buy or completed liquidation. */
function firstCycle(g: Grant, watch: Watch) {
  const [buy, ...sales] = g.traces.filter((o) => o.wallet === watch.wallet);
  const principal = BigInt(watch.input);
  assert(buy?.side === 'buy' && buy.quotedAt === watch.at && buy.fee === watch.fee);
  assert.equal((principal * 994n) / 1000n, BigInt(buy.input));
  const filled = buy.status === 'filled';
  const lagMs = buy.status === 'pending' ? null : buy.due - buy.quotedAt;
  let fees = lagMs === null ? 0n : BigInt(buy.fee);
  let cash = -fees - (filled ? principal : 0n);
  let held = filled ? BigInt(buy.output!) : 0n;
  let failedSales = 0;
  let pendingSale = false;
  let closed: Grant['traces'][number] | undefined;
  for (const sale of sales) {
    if (!held) break;
    assert.equal(sale.side, 'sell');
    if (sale.status === 'pending') {
      pendingSale = true;
      break;
    }
    fees += BigInt(sale.fee);
    cash -= BigInt(sale.fee);
    if (sale.status === 'failed') {
      failedSales++;
      continue;
    }
    cash += BigInt(sale.output!);
    held -= BigInt(sale.input);
    assert(held >= 0n);
    if (!held) closed = sale;
  }
  return { buy, lagMs, filled, closed, cash, fees, pendingSale, failedSales };
}

/** Older receipts settle before a quote batch. A sale signed in that
 * same batch cannot reduce the first wallet's inventory at the quote. */
function secondWatch(g: Grant, control: Grant, first: Watch, second: Watch) {
  assert(first.wallet !== second.wallet && first.at < second.at);
  const prior = firstCycle(g, first);
  const before = control.rows[second.wallet];
  const firstStillHeld =
    prior.filled &&
    prior.buy.due <= second.at &&
    (!prior.closed || prior.closed.due > second.at || prior.closed.quotedAt >= second.at);
  return {
    ...firstCycle(g, second),
    firstStillHeld,
    gapMs: second.at - first.at,
    sameQuoteHour: Math.floor(first.at / HOUR) === Math.floor(second.at / HOUR),
    controlIdle: !before.fills && !before.failures && !before.pending,
  };
}

/** Attribute all session cash changes, including later cycles and groups
 * without a second signature. Only second buyers enter first-cycle counts. */
export function secondOutcomes(pairs: readonly { control: Trial; active: Trial }[]) {
  const groups = pairs.flatMap(({ control, active }) => {
    const checks = Map.groupBy(
      active.checks.filter((c) => c.advanced),
      (c) => c.startMs
    );
    const baseline = new Map(control.replay.outcomes.map((g) => [g.startMs, g]));
    return active.replay.outcomes.map((g) => {
      const before = baseline.get(g.startMs)!;
      const [first, second] = checks.get(g.startMs) ?? [];
      const watch = second && secondWatch(g, before, first, second);
      let buyer = 0n,
        others = 0n;
      for (const w of g.rows) {
        const delta = units(w.cashXor) - units(before.rows[w.wallet].cashXor);
        if (w.wallet === second?.wallet) buyer += delta;
        else others += delta;
      }
      return { startMs: g.startMs, buyer, others, watch };
    });
  });
  const summarize = (rows: typeof groups) => {
    const watches = rows.flatMap((r) => (r.watch ? [r.watch] : []));
    const count = (accept: (w: (typeof watches)[number]) => boolean) => watches.filter(accept).length;
    const included = count((w) => w.lagMs !== null);
    const controlIdle = count((w) => w.controlIdle);
    return {
      seconds: watches.length,
      included,
      filled: count((w) => w.filled),
      failed: count((w) => w.buy.status === 'failed'),
      pendingBuy: watches.length - included,
      pendingSale: count((w) => w.pendingSale),
      open: count((w) => w.filled && !w.closed && !w.pendingSale),
      positive: count((w) => !!w.closed && w.cash > 0n),
      nonpositive: count((w) => !!w.closed && w.cash <= 0n),
      failedSales: watches.reduce((s, w) => s + w.failedSales, 0),
      networkFeesXor: xor(watches.reduce((s, w) => s + w.fees, 0n)),
      firstCycleCashXor: xor(watches.reduce((s, w) => s + w.cash, 0n)),
      sameQuoteHour: count((w) => w.sameQuoteHour),
      firstStillHeld: count((w) => w.firstStillHeld),
      meanGapMs: watches.length ? watches.reduce((s, w) => s + w.gapMs, 0) / watches.length : null,
      meanReceiptLagMs: included ? watches.reduce((s, w) => s + (w.lagMs ?? 0), 0) / included : null,
      controlIdle,
      controlTrading: watches.length - controlIdle,
      secondWalletDeltaXor: xor(rows.reduce((s, r) => s + r.buyer, 0n)),
      otherWalletDeltaXor: xor(rows.reduce((s, r) => s + r.others, 0n)),
    };
  };
  return {
    ...summarize(groups),
    byStart: Array.from(
      Map.groupBy(groups, (g) => g.startMs),
      ([startMs, rows]) => ({ startMs, ...summarize(rows) })
    ),
  };
}
