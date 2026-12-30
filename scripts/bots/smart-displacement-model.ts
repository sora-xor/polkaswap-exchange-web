/** Development-only estimates of fee recovery and displaced ordinary trades.
 * Prices and receipts stay in integer base units. Only expired reference
 * grants in the current panel and calendar phase are available to a quote. */
import assert from 'node:assert/strict';
import type { firstTrial } from './smart-first-group-study';
import { HOUR, HOURS, units } from './smart-validation-replay';

type Trial = ReturnType<typeof firstTrial>['trial'];
type Grant = Trial['replay']['outcomes'][number];
type Order = Grant['traces'][number];
type Scope = { startMs: number; panel: string; phase: number };
export type Proposal = {
  elapsedMs: number;
  estimateMs: number;
  input: bigint;
  minimum: bigint;
  x: bigint;
  t: bigint;
  fee: bigint;
};
const LAST = (HOURS - 1) * HOUR;
// One grant's weight can be split exactly across one to ten signing wallets.
const WEIGHT = 2520n;

/** Keep the first lot per signing wallet and the positive part of each
 * wallet's net grant earnings. A paid buy failure is a complete attempt. */
export function pastGroup(g: Grant) {
  const users = g.rows.length;
  assert(users === 5 || users === 10);
  const wallets = g.rows.flatMap((w) => {
    assert(w.accepted && g.startMs === w.startMs);
    const orders = g.traces.filter((o) => o.wallet === w.wallet);
    if (!orders.length) return [];
    const [buy, ...later] = orders;
    assert(buy.side === 'buy');
    const sales: Order[] = [];
    for (const o of later) {
      if (o.side === 'buy') break;
      sales.push(o);
    }
    const cash = units(w.cashXor);
    return [{ buy, sales, at: buy.quotedAt - g.startMs, value: cash > 0n ? cash : 0n }];
  });
  return { startMs: g.startMs, users, wallets };
}
type Past = ReturnType<typeof pastGroup>;

/** Precompute one immutable-by-convention training set per quoted grant.
 * Apply maturity before reading approval, receipts or balances. */
export function displacementHistory(control: Trial, scope: Scope) {
  const history: Past[] = [];
  for (const g of control.replay.outcomes) {
    if (g.startMs + HOURS * HOUR > scope.startMs) continue;
    const { panel, phase, accepted } = g.rows[0];
    if (panel !== scope.panel || phase !== scope.phase || !accepted) continue;
    const prior = history.at(-1);
    assert(!prior || prior.startMs + HOURS * HOUR <= g.startMs);
    history.push(pastGroup(g));
  }
  return history;
}

/** Transfer historical round-trip proceeds per unit of guaranteed DAI
 * valued at the signing spot. Keep execution haircuts and failures from
 * the donor. Stretch each inclusion lag to at least the observed estimate,
 * preserving deliberation time between receipts. Never extend the tape. */
export function replayRecovery(q: Proposal, { buy, sales }: Past['wallets'][number]) {
  const horizon = LAST - q.elapsedMs;
  assert(Number.isSafeInteger(horizon) && horizon > 24 * HOUR && horizon <= LAST);
  assert(Number.isSafeInteger(q.estimateMs) && q.estimateMs > 0 && q.estimateMs <= HOUR);
  assert(q.x > 0n && q.t > 0n && q.input > 0n && q.minimum > 0n && q.fee > 0n);
  const lag = (o: Order) => Math.max(q.estimateMs, o.due - o.quotedAt);
  const buyMs = lag(buy);
  assert(buyMs <= HOUR && buy.status !== 'pending' && BigInt(buy.fee) === q.fee);
  if (buy.status === 'failed')
    return {
      buyMs,
      busyMs: buyMs,
      closed: false,
      failedBuy: true,
      failedSales: 0,
      open: false,
      cash: -q.fee,
      network: q.fee,
    };
  let held = BigInt(buy.output!),
    paid = q.fee,
    credit = 0n,
    previous = buy.due,
    time = buyMs,
    failedSales = 0;
  assert(held > 0n && BigInt(buy.minimum) > 0n && BigInt(buy.quoteX) > 0n && BigInt(buy.quoteT) > 0n);
  for (const sale of sales) {
    assert(held > 0n && sale.quotedAt > previous && BigInt(sale.fee) === q.fee);
    time += sale.quotedAt - previous + lag(sale);
    if (time > horizon || sale.status === 'pending') break;
    previous = sale.due;
    paid += q.fee;
    if (sale.status === 'failed') {
      failedSales++;
      continue;
    }
    credit += BigInt(sale.output!);
    held -= BigInt(sale.input);
    assert(held >= 0n);
  }
  const proceeds = (credit * q.minimum * q.x * BigInt(buy.quoteT)) / (q.t * BigInt(buy.minimum) * BigInt(buy.quoteX));
  const closed = held === 0n;
  return {
    buyMs,
    busyMs: closed ? time : horizon,
    closed,
    failedBuy: false,
    failedSales,
    open: !closed,
    cash: proceeds - q.input - paid,
    network: paid,
  };
}

/** Price the group's lost opportunities. The buy reservation excludes all
 * wallets until inclusion. Afterward charge one rotating wallet's share
 * while its inventory remains open. Same-time receipts release first. */
export function blockedValue(group: Past, elapsedMs: number, buyMs: number, busyMs: number) {
  assert(buyMs > 0 && busyMs >= buyMs && elapsedMs + busyMs <= LAST);
  let cash = 0n;
  for (const { at, value } of group.wallets) {
    assert(at >= elapsedMs);
    const gap = at - elapsedMs;
    if (gap < buyMs) cash += value * BigInt(group.users);
    else if (gap < busyMs) cash += value;
  }
  return cash;
}

/** Cross the empirical occupancy durations with earlier groups still
 * unsigned at the same age. Empty groups are zero-cost observations.
 * Do not round means until after the cash and majority decisions. */
export function displacementForecast(q: Proposal, history: readonly Past[]) {
  const atRisk = history.filter((g) => g.wallets.every((w) => w.at >= q.elapsedMs));
  const users = history[0]?.users ?? 0;
  const costScale = BigInt(atRisk.length * users);
  let mass = 0n,
    positive = 0n,
    open = 0n,
    miss = 0n,
    failures = 0n,
    fees = 0n,
    cash = 0n,
    blocked = 0n,
    busy = 0n;
  for (const group of history) {
    assert(group.users === users);
    if (!group.wallets.length) continue;
    const weight = WEIGHT / BigInt(group.wallets.length);
    assert(weight * BigInt(group.wallets.length) === WEIGHT);
    for (const w of group.wallets) {
      const r = replayRecovery(q, w);
      mass += weight;
      cash += weight * r.cash;
      fees += weight * r.network;
      if (r.closed && r.cash > 0n) positive += weight;
      if (r.open) open += weight;
      if (r.failedBuy) miss += weight;
      failures += weight * BigInt(r.failedSales);
      busy += weight * BigInt(r.busyMs);
      for (const control of atRisk) blocked += weight * blockedValue(control, q.elapsedMs, r.buyMs, r.busyMs);
    }
  }
  const feeReason = mass < 2n * WEIGHT ? 'history' : 2n * positive <= mass ? 'recovery' : cash <= 0n ? 'cash' : 'enter';
  const reason =
    feeReason !== 'enter'
      ? feeReason
      : !costScale
        ? 'unsupported'
        : cash * costScale <= blocked
          ? 'displaced'
          : 'enter';
  const mean = (n: bigint) => (mass ? String(n / mass) : null);
  const bps = (n: bigint) => (mass ? Number((10000n * n) / mass) : null);
  return {
    grants: history.length,
    latestEnd: history.length ? history.at(-1)!.startMs + HOURS * HOUR : null,
    donors: Number(mass / WEIGHT),
    atRisk: atRisk.length,
    recoveryBps: bps(positive),
    openBps: bps(open),
    failedBuyBps: bps(miss),
    saleFailuresPer10000: bps(failures),
    busyMs: mass ? Number(busy / mass) : null,
    cash: mean(cash),
    network: mean(fees),
    displaced: costScale ? mean(blocked / costScale) : null,
    increment: costScale && mass ? String((cash * costScale - blocked) / (costScale * mass)) : null,
    feeReason,
    reason,
  };
}
