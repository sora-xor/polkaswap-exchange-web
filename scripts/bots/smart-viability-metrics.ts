/** Descriptive metrics for one completed Smart replay ledger. Pure functions only.
 *
 * Usage: turn each schedule into sessions with ledgerSessions(run, spots), then
 * pass any subset from ONE liquidity book to viabilitySummary(), omissions(),
 * singleUser(), distinctHours(), failureEvents(), delayTable(), drawnDelays() or
 * failuresBySchedule(). Challengers use the same functions as the comparator, so
 * every number has one definition.
 *
 * Token amounts are bigint base units (18 decimals). A session is one approved
 * or refused 10 XOR allocation. Spendable change ignores unsold DAI. Marked
 * change adds the ledger's own valuation of unsold DAI and is never a realized
 * profit. DAI returns are spot valuations, not executed conversions. */
import assert from 'node:assert/strict';
import type { WalletRow } from './smart-cohort-metrics';
import type { Spot } from './smart-dual-margin-metrics';
import { NETWORK } from './smart-dual-margin-model';
import { CAPITAL, HOUR, HOURS, units, xor } from './smart-validation-replay';

export type LedgerOrder = {
  wallet: number;
  quotedAt: number;
  due: number;
  side: 'buy' | 'sell';
  input: string;
  fee: string;
  output: string | null;
  status: 'filled' | 'failed' | 'pending';
};
export type LedgerRun = {
  kind: string;
  carry: boolean;
  schedule: { name: string; users: number; profile: string; seed: number; depth: number; haircut: number };
  outcomes: { startMs: number; rows: WalletRow[]; traces: LedgerOrder[] }[];
};
/** One filled purchase and every sale attempted against it. */
export type Lot = {
  net: bigint;
  openedAt: number;
  closedAt: number | null;
  failedSales: number;
  partialSales: number;
  pendingSale: boolean;
};
export type Session = ReturnType<typeof ledgerSessions>[number];

const ONE = 10n ** 18n;
/** Observed span of a session: 336 hourly observations bound 335 hours. */
export const SPAN = (HOURS - 1) * HOUR;

/** Integer division rounded down, including for negative numerators. */
export function floorDiv(n: bigint, d: bigint) {
  assert(d > 0n, 'Nonpositive divisor');
  const q = n / d;
  return n % d < 0n ? q - 1n : q;
}

/** Exact comparison of a final XOR balance with the launch DAI value. P is
 * DAI per XOR, so the ratio of end to launch price is b / a. */
export function valuation({ initial, end }: Pick<Spot, 'initial' | 'end'>) {
  const [x, t, u, v] = [initial.x, initial.t, end.x, end.t].map(BigInt);
  assert(x > 0n && t > 0n && u > 0n && v > 0n, 'Invalid spot');
  const a = t * u,
    b = v * x;
  return {
    /** XOR did not appreciate against DAI between launch and expiry. */
    flatOrDown: b <= a,
    daiGain: (net: bigint) => (CAPITAL + net) * b > CAPITAL * a,
    daiLoss: (net: bigint) => (CAPITAL + net) * b < CAPITAL * a,
    /** Return on the launch DAI value in units of 1e-18, rounded down. */
    daiReturn: (net: bigint) => floorDiv((CAPITAL + net) * b * ONE, CAPITAL * a) - ONE,
  };
}

/** Follow one wallet's receipts in order. A failed purchase opens no lot.
 * Failed sales belong to the lot being sold. Partial sales keep the lot open. */
export function walletLots(orders: readonly LedgerOrder[], endMs: number) {
  const lots: Lot[] = [];
  let held = 0n,
    acquired = 0n,
    credits = 0n,
    nets = 0n,
    weighted = 0n,
    since = 0,
    until = -Infinity;
  const count = { filledBuys: 0, failedBuys: 0, pendingBuys: 0, filledSales: 0, failedSales: 0, pendingSales: 0 };
  // Net XOR still tied up in the lot times the elapsed milliseconds, rounded down per interval.
  const accrue = (at: number) => {
    if (held) weighted += (lots.at(-1)!.net * held * BigInt(at - since)) / acquired;
    since = at;
  };
  for (const o of orders) {
    assert(o.quotedAt > until && o.due >= o.quotedAt, 'Unordered receipts');
    until = o.due;
    assert.equal(BigInt(o.fee), NETWORK, 'Unexpected network fee');
    assert.equal(o.status === 'filled', o.output !== null, 'Inconsistent receipt');
    const buy = o.side === 'buy';
    assert(buy ? !held : held >= BigInt(o.input), 'Order without inventory');
    if (o.status === 'pending') {
      assert(o.due > endMs && o === orders.at(-1), 'Early pending order');
      if (buy) count.pendingBuys++;
      else {
        count.pendingSales++;
        lots.at(-1)!.pendingSale = true;
      }
      continue;
    }
    assert(o.due <= endMs, 'Late receipt');
    if (o.status === 'failed') {
      if (buy) count.failedBuys++;
      else {
        count.failedSales++;
        lots.at(-1)!.failedSales++;
      }
      continue;
    }
    const input = BigInt(o.input),
      output = BigInt(o.output!);
    assert(input > 0n && output > 0n, 'Empty fill');
    accrue(o.due);
    if (buy) {
      count.filledBuys++;
      nets += input;
      held = acquired = output;
      lots.push({
        net: input,
        openedAt: o.due,
        closedAt: null,
        failedSales: 0,
        partialSales: 0,
        pendingSale: false,
      });
    } else {
      count.filledSales++;
      credits += output;
      held -= input;
      if (held) lots.at(-1)!.partialSales++;
      else lots.at(-1)!.closedAt = o.due;
    }
  }
  accrue(endMs);
  const inventoryMs = lots.reduce((s, l) => s + (l.closedAt ?? endMs) - l.openedAt, 0);
  return { lots, ...count, held, credits, nets, inventoryMs, weightedNetMs: weighted };
}

/** Reconcile every wallet row with its own receipts and price it at expiry.
 * The ledger stores total fees only. The purchase share of the pool fee is
 * the cash identity's remainder, checked against the 0.6% charge that
 * produced each net input. No amount is estimated. */
export function ledgerSessions(run: LedgerRun, spots: ReadonlyMap<number, Pick<Spot, 'initial' | 'end'>>) {
  const { kind, carry, schedule } = run;
  return run.outcomes.flatMap(({ startMs, rows, traces }) => {
    const spot = spots.get(startMs);
    assert(spot, 'Missing spot');
    const price = valuation(spot);
    const byWallet = Map.groupBy(traces, (t) => t.wallet);
    assert.equal(rows.length, schedule.users, 'Missing wallet');
    const sessions = rows.map((r, i) => {
      assert(r.wallet === i && r.startMs === startMs && r.scenario === schedule.name, 'Unmatched wallet row');
      const orders = byWallet.get(i) ?? [];
      byWallet.delete(i);
      const w = walletLots(orders, startMs + SPAN);
      const cash = units(r.cashXor),
        marked = units(r.markedXor),
        fees = units(r.feesXor);
      const included = orders.filter((o) => o.status !== 'pending').length;
      const cycles = w.lots.filter((l) => l.closedAt !== null).length;
      const network = BigInt(included) * NETWORK;
      const pool = fees - network;
      const poolBuys = w.credits - w.nets - network - cash;
      // gross satisfies net = floor(gross * 994 / 1000), so each fee is known within one base unit.
      const bounds = orders.reduce(
        ([low, high], o) => {
          if (o.side !== 'buy' || o.status !== 'filled') return [low, high];
          const net = BigInt(o.input);
          return [low + (net * 1000n + 993n) / 994n - net, high + ((net + 1n) * 1000n - 1n) / 994n - net];
        },
        [0n, 0n]
      );
      assert(poolBuys >= bounds[0] && poolBuys <= bounds[1] && poolBuys <= pool, 'Cash does not reconcile');
      assert.deepEqual(
        [r.fills, r.failedBuys, r.failedSales, r.failures, r.cycles, r.open, r.pending],
        [
          w.filledBuys + w.filledSales,
          w.failedBuys,
          w.failedSales,
          w.failedBuys + w.failedSales,
          cycles,
          w.held > 0n,
          w.pendingBuys + w.pendingSales > 0,
        ],
        'Counts do not reconcile'
      );
      assert(r.accepted || (!orders.length && !cash && !marked && !fees), 'Changed refused wallet');
      assert(r.open || cash === marked, 'Unexpected inventory value');
      return {
        ...w,
        id: [carry, schedule.name, startMs, i].join('/'),
        group: [carry, schedule.name, startMs].join('/'),
        kind,
        carry,
        schedule,
        startMs,
        panel: r.panel,
        phase: r.phase,
        wallet: i,
        accepted: r.accepted,
        cash,
        marked,
        fees,
        network,
        pool,
        poolBuys,
        cycles,
        included,
        orders,
        drawdownBps: r.drawdownBps,
        open: r.open,
        pending: r.pending,
        active: orders.length > 0,
        settled: orders.length > 0 && !r.open && !r.pending,
        price,
      };
    });
    assert.equal(byWallet.size, 0, 'Receipt without a wallet');
    return sessions;
  });
}

const order = (a: bigint, b: bigint) => (a < b ? -1 : a > b ? 1 : 0);
const total = (values: readonly bigint[]) => values.reduce((s, v) => s + v, 0n);

/** Midpoint of the two central values, truncated toward zero at one base unit. */
export function medianOf(values: readonly bigint[]) {
  if (!values.length) return null;
  const s = values.toSorted(order);
  return (s[Math.floor((s.length - 1) / 2)] + s[Math.floor(s.length / 2)]) / 2n;
}

/** Nearest-rank percentile: the smallest value with at least p% of the sample at or below it. */
export function percentile(values: readonly bigint[], p: number) {
  assert(Number.isInteger(p) && p > 0 && p <= 100, 'Invalid percentile');
  if (!values.length) return null;
  return values.toSorted(order)[Math.ceil((p * values.length) / 100) - 1];
}

/** Mean of the lowest 5% of outcomes, using ceil(n / 20) sessions, truncated toward zero. */
export function tailMean(values: readonly bigint[]) {
  if (!values.length) return null;
  const n = Math.ceil(values.length / 20);
  return total(values.toSorted(order).slice(0, n)) / BigInt(n);
}

const amount = (v: bigint | null) => (v === null ? null : xor(v));
/** Format a 1e-18 return as a percentage with six decimals, truncated toward zero. */
export function percent(v: bigint | null) {
  if (v === null) return null;
  const n = v / 10n ** 10n,
    s = String(n < 0n ? -n : n).padStart(7, '0');
  return (n < 0n ? '-' : '') + s.slice(0, -6) + '.' + s.slice(-6);
}
/** Dimensionless share for display. Counts and denominators are always reported too. */
export const share = (n: number, d: number) => (d ? Math.round((1e6 * n) / d) / 1e6 : null);

const RANKS = [1, 5, 10, 25, 50, 75, 90, 95, 99] as const;
/** Describe one-session outcomes. Percentiles are nearest rank, the median uses the midpoint. */
function distribution(values: readonly bigint[], format: (v: bigint | null) => string | null) {
  const s = values.toSorted(order);
  return {
    sessions: s.length,
    min: format(s[0] ?? null),
    percentiles: Object.fromEntries(RANKS.map((p) => ['p' + p, format(percentile(s, p))])),
    median: format(medianOf(s)),
    max: format(s.at(-1) ?? null),
    mean: format(s.length ? total(s) / BigInt(s.length) : null),
    worst5PctMean: format(tailMean(s)),
    worst5PctSessions: Math.ceil(s.length / 20),
  };
}

/** Refuse duplicated sessions and any mixture of the two liquidity models. */
function checkSet(all: readonly Session[]) {
  assert(all.length, 'Empty session set');
  assert.equal(new Set(all.map((s) => s.id)).size, all.length, 'Duplicate session');
  assert(
    all.every((s) => s.carry === all[0].carry),
    'Mixed liquidity books'
  );
}

/** Joint gains among settled sessions only, optionally after further network
 * charges on unchanged receipts. Unsold or pending inventory never wins. */
function outcomes(settled: readonly Session[], extra: number) {
  const charge = BigInt(extra) * NETWORK;
  let both = 0,
    xorOnly = 0,
    daiOnly = 0,
    flatOrDown = 0;
  for (const s of settled) {
    const net = s.cash - charge,
      dai = s.price.daiGain(net);
    if (net > 0n && dai) {
      both++;
      if (s.price.flatOrDown) flatOrDown++;
    } else if (net > 0n) xorOnly++;
    else if (dai) daiOnly++;
  }
  return { both, xorOnly, daiOnly, neither: settled.length - both - xorOnly - daiOnly, bothFlatOrDown: flatOrDown };
}

/** Failed attempts per lot or per session: exactly 0, 1, 2 and at least 3. */
function repeats(counts: readonly number[]) {
  const n = (test: (v: number) => boolean) => counts.filter(test).length;
  return { zero: n((v) => v === 0), one: n((v) => v === 1), two: n((v) => v === 2), threePlus: n((v) => v >= 3) };
}

/** All headline metrics for one set of sessions. Shares of sessions use
 * approved allocations, which include wallets that never traded. */
export function viabilitySummary(all: readonly Session[]) {
  checkSet(all);
  const approved = all.filter((s) => s.accepted),
    active = approved.filter((s) => s.active),
    settled = active.filter((s) => s.settled);
  const n = approved.length;
  const count = (test: (s: Session) => boolean) => approved.filter(test).length;
  const add = (key: 'filledBuys' | 'filledSales' | 'failedBuys' | 'failedSales' | 'pendingBuys' | 'pendingSales') =>
    approved.reduce((sum, s) => sum + s[key], 0);
  const money = (key: 'cash' | 'marked' | 'fees' | 'network' | 'pool' | 'poolBuys') =>
    total(approved.map((s) => s[key]));
  const cash = approved.map((s) => s.cash),
    marked = approved.map((s) => s.marked);
  const groups = Map.groupBy(approved, (s) => s.group);
  const lots = approved.flatMap((s) => s.lots),
    closed = lots.filter((l) => l.closedAt !== null);
  const orders = {
    filledBuys: add('filledBuys'),
    filledSales: add('filledSales'),
    failedBuys: add('failedBuys'),
    failedSales: add('failedSales'),
    pendingBuys: add('pendingBuys'),
    pendingSales: add('pendingSales'),
  };
  const cycles = closed.length,
    walletMs = BigInt(n) * BigInt(SPAN);
  const perCycle = (v: bigint) => (cycles ? xor(v / BigInt(cycles)) : null);
  const [actual, one, two] = [0, 1, 2].map((extra) => outcomes(settled, extra));
  const held = BigInt(approved.reduce((s, w) => s + w.inventoryMs, 0));
  return {
    sessions: {
      scheduled: all.length,
      refused: all.length - n,
      approved: n,
      active: active.length,
      idle: n - active.length,
      settled: settled.length,
      unfinished: active.length - settled.length,
      open: count((s) => s.open),
      pending: count((s) => s.pending),
      openWithPendingSale: count((s) => s.open && s.pendingSales > 0),
      idleShare: share(n - active.length, n),
    },
    groups: {
      approved: groups.size,
      idle: Array.from(groups.values()).filter((g) => g.every((s) => !s.active)).length,
    },
    orders: {
      ...orders,
      filled: orders.filledBuys + orders.filledSales,
      failed: orders.failedBuys + orders.failedSales,
      includedBuys: orders.filledBuys + orders.failedBuys,
      includedSales: orders.filledSales + orders.failedSales,
      failedBuyShare: share(orders.failedBuys, orders.filledBuys + orders.failedBuys),
      failedSaleShare: share(orders.failedSales, orders.filledSales + orders.failedSales),
      completedRoundTrips: cycles,
      sessionsWithAnyFailure: count((s) => s.failedBuys + s.failedSales > 0),
      failedBuysPerActiveSession: repeats(active.map((s) => s.failedBuys)),
    },
    lots: {
      opened: lots.length,
      closed: cycles,
      unsold: lots.length - cycles,
      partialSales: lots.reduce((s, l) => s + l.partialSales, 0),
      failedSalesPerLot: {
        all: repeats(lots.map((l) => l.failedSales)),
        closed: repeats(closed.map((l) => l.failedSales)),
        unsold: repeats(lots.filter((l) => l.closedAt === null).map((l) => l.failedSales)),
      },
    },
    spendable: {
      totalXor: xor(money('cash')),
      meanXor: n ? xor(money('cash') / BigInt(n)) : null,
      medianXor: amount(medianOf(cash)),
      medianActiveXor: amount(medianOf(active.map((s) => s.cash))),
      gains: count((s) => s.cash > 0n),
      unchanged: count((s) => s.cash === 0n),
      losses: count((s) => s.cash < 0n),
      worst5PctMeanXor: amount(tailMean(cash)),
      worstXor: amount(cash.toSorted(order)[0] ?? null),
      unfinishedShortfallXor: xor(total(active.filter((s) => !s.settled).map((s) => s.cash))),
      settledTotalXor: xor(total(settled.map((s) => s.cash))),
      settledLosses: settled.filter((s) => s.cash < 0n).length,
      settledWorst5PctMeanXor: amount(tailMean(settled.map((s) => s.cash))),
    },
    marked: {
      totalXor: xor(money('marked')),
      inventoryXor: xor(money('marked') - money('cash')),
      losses: count((s) => s.marked < 0n),
      worst5PctMeanXor: amount(tailMean(marked)),
      worstXor: amount(marked.toSorted(order)[0] ?? null),
    },
    daiReturnPct: {
      marked: distribution(
        approved.map((s) => s.price.daiReturn(s.marked)),
        percent
      ),
      spendableOnly: distribution(
        approved.map((s) => s.price.daiReturn(s.cash)),
        percent
      ),
      holdingXor: distribution(
        approved.map((s) => s.price.daiReturn(0n)),
        percent
      ),
      markedLosses: count((s) => s.price.daiLoss(s.marked)),
      holdingLosses: count((s) => s.price.daiLoss(0n)),
    },
    jointGains: {
      settled: settled.length,
      actual,
      afterOneCharge: one,
      afterTwoCharges: two,
      shareOfApproved: share(actual.both, n),
      shareAfterOneCharge: share(one.both, n),
      shareAfterTwoCharges: share(two.both, n),
    },
    versusHoldingXor: {
      spendableAhead: count((s) => s.cash > 0n),
      spendableEqual: count((s) => s.cash === 0n),
      spendableBehind: count((s) => s.cash < 0n),
      markedAhead: count((s) => s.marked > 0n),
      markedBehind: count((s) => s.marked < 0n),
    },
    fees: {
      totalXor: xor(money('fees')),
      networkXor: xor(money('network')),
      poolXor: xor(money('pool')),
      poolOnPurchasesXor: xor(money('poolBuys')),
      failedOrderNetworkXor: xor(BigInt(orders.failedBuys + orders.failedSales) * NETWORK),
      perRoundTripXor: perCycle(money('fees')),
      networkPerRoundTripXor: perCycle(money('network')),
      poolPerRoundTripXor: perCycle(money('pool')),
    },
    utilization: {
      walletHours: (n * SPAN) / HOUR,
      inventoryShare: percent(walletMs ? (held * ONE) / walletMs : null),
      capitalShare: percent(
        walletMs ? (total(approved.map((s) => s.weightedNetMs)) * ONE) / (walletMs * CAPITAL) : null
      ),
      medianHoldHours: medianHours(closed),
    },
    drawdown: {
      worstBps: approved.reduce((m, s) => Math.max(m, s.drawdownBps), 0),
      meanBps: n
        ? share(
            approved.reduce((sum, s) => sum + s.drawdownBps, 0),
            n
          )
        : null,
      worst5PctMeanBps: percentileMean(approved.map((s) => s.drawdownBps)),
      over500Bps: count((s) => s.drawdownBps > 500),
    },
  };
}

/** Median hours from purchase receipt to the closing sale receipt. */
function medianHours(lots: readonly Lot[]) {
  const ms = medianOf(lots.map((l) => BigInt(l.closedAt! - l.openedAt)));
  return ms === null ? null : share(Number(ms), HOUR);
}

/** Mean of the largest 5% of drawdowns in basis points. */
function percentileMean(bps: readonly number[]) {
  const n = Math.ceil(bps.length / 20);
  return share(
    bps
      .toSorted((a, b) => b - a)
      .slice(0, n)
      .reduce((s, v) => s + v, 0),
    n
  );
}

/** The totals whose dependence on particular calendar starts matters most. */
function headline(all: readonly Session[]) {
  const approved = all.filter((s) => s.accepted),
    settled = approved.filter((s) => s.settled);
  const wins = [0, 1, 2].map((extra) => outcomes(settled, extra));
  return {
    approved: approved.length,
    cash: total(approved.map((s) => s.cash)),
    marked: total(approved.map((s) => s.marked)),
    dual: wins[0].both,
    dualAfterOneCharge: wins[1].both,
    dualAfterTwoCharges: wins[2].both,
    dualFlatOrDown: wins[0].bothFlatOrDown,
    roundTrips: approved.reduce((n, s) => n + s.cycles, 0),
    fills: approved.reduce((n, s) => n + s.filledBuys + s.filledSales, 0),
  };
}
type Headline = ReturnType<typeof headline>;
const print = ({ cash, marked, ...rest }: Headline) => ({ ...rest, cashXor: xor(cash), markedXor: xor(marked) });

/** Remove whole starts, and adjacent 14-day starts of one panel, from the
 * totals. Later decisions stay as recorded, so this is attribution only. */
export function omissions(all: readonly Session[]) {
  checkSet(all);
  const starts = Array.from(Map.groupBy(all, (s) => s.startMs))
    .sort(([a], [b]) => a - b)
    .map(([startMs, rows]) => {
      assert(
        rows.every((r) => r.panel === rows[0].panel && r.phase === rows[0].phase),
        'Mixed start'
      );
      return { startMs, panel: rows[0].panel, phase: rows[0].phase };
    });
  const without = (gone: number[]) => ({
    omitted: gone,
    ...headline(all.filter((s) => !gone.includes(s.startMs))),
  });
  const one = starts.map((s) => without([s.startMs]));
  const pairs = starts.slice(1).flatMap((s, i) => {
    const p = starts[i];
    return s.panel === p.panel && s.phase === p.phase && s.startMs - p.startMs === HOURS * HOUR
      ? [without([p.startMs, s.startMs])]
      : [];
  });
  const least = (rows: (Headline & { omitted: number[] })[]) => {
    if (!rows.length) return null;
    const low = (key: 'cash' | 'marked') => rows.reduce((a, b) => (b[key] < a[key] ? b : a));
    const fewest = (key: Exclude<keyof Headline, 'cash' | 'marked'>) => Math.min(...rows.map((r) => r[key]));
    return {
      cashXor: xor(low('cash').cash),
      cashOmitted: low('cash').omitted,
      markedXor: xor(low('marked').marked),
      dual: fewest('dual'),
      dualAfterOneCharge: fewest('dualAfterOneCharge'),
      dualAfterTwoCharges: fewest('dualAfterTwoCharges'),
      dualFlatOrDown: fewest('dualFlatOrDown'),
      roundTrips: fewest('roundTrips'),
      fills: fewest('fills'),
    };
  };
  const show = ({ omitted, ...rest }: (typeof one)[number]) => ({ omitted, ...print(rest) });
  return {
    total: print(headline(all)),
    withoutOne: one.map(show),
    withoutPair: pairs.map(show),
    leastWithoutOne: least(one),
    leastWithoutPair: least(pairs),
  };
}

/** One user's perspective. The first block treats each approved session as
 * one possible experience. The second gives each calendar start one vote.
 * The third follows a fixed wallet slot through all starts of one schedule,
 * adding fresh 10 XOR sessions without compounding. */
export function singleUser(all: readonly Session[]) {
  checkSet(all);
  const approved = all.filter((s) => s.accepted),
    active = approved.filter((s) => s.active);
  const perStart = Array.from(Map.groupBy(approved, (s) => s.startMs))
    .sort(([a], [b]) => a - b)
    .map(([startMs, rows]) => {
      const cash = rows.map((r) => r.cash);
      return {
        startMs,
        sessions: rows.length,
        active: rows.filter((r) => r.active).length,
        both: outcomes(
          rows.filter((r) => r.settled),
          0
        ).both,
        meanCashXor: xor(total(cash) / BigInt(rows.length)),
        medianCashXor: amount(medianOf(cash)),
        holdingXorDaiPct: percent(rows[0].price.daiReturn(0n)),
        medianDaiPct: percent(medianOf(rows.map((r) => r.price.daiReturn(r.marked)))),
      };
    });
  const paths = Array.from(Map.groupBy(all, (s) => [s.schedule.name, s.wallet].join('/')).values(), (rows) =>
    total(rows.map((r) => r.cash))
  );
  return {
    allApprovedCashXor: distribution(
      approved.map((s) => s.cash),
      amount
    ),
    activeOnlyCashXor: distribution(
      active.map((s) => s.cash),
      amount
    ),
    byStart: perStart,
    startsWithPositiveMean: perStart.filter((s) => units(s.meanCashXor) > 0n).length,
    startsWithPositiveMedian: perStart.filter((s) => units(s.medianCashXor!) > 0n).length,
    repeatedWalletCashXor: {
      starts: new Set(all.map((s) => s.startMs)).size,
      gains: paths.filter((v) => v > 0n).length,
      losses: paths.filter((v) => v < 0n).length,
      ...distribution(paths, amount),
    },
  };
}

/** How few market moments the repeated wallets share. Hours are quote hours
 * counted from launch. Two wallets, seeds or schedules quoting in the same
 * hour of the same start saw the same hourly market. */
export function distinctHours(all: readonly Session[]) {
  checkSet(all);
  return Array.from(Map.groupBy(all, (s) => s.startMs))
    .sort(([a], [b]) => a - b)
    .map(([startMs, rows]) => {
      const hours = (set: readonly Session[], side: LedgerOrder['side'], status: LedgerOrder['status']) =>
        set.flatMap((s) =>
          s.orders
            .filter((o) => o.side === side && o.status === status)
            .map((o) => Math.floor((o.quotedAt - startMs) / HOUR))
        );
      const winners = rows.filter((s) => s.settled && s.cash > 0n && s.price.daiGain(s.cash));
      const buys = hours(rows, 'buy', 'filled');
      const shared = Array.from(Map.groupBy(buys, (h) => h).values(), (h) => h.length);
      return {
        startMs,
        filledBuys: buys.length,
        distinctBuyHours: new Set(buys).size,
        mostBuysInOneHour: Math.max(0, ...shared),
        distinctSaleHours: new Set(hours(rows, 'sell', 'filled')).size,
        dualSessions: winners.length,
        dualDistinctBuyHours: new Set(hours(winners, 'buy', 'filled')).size,
        failures: rows.reduce((n, s) => n + s.failedBuys + s.failedSales, 0),
        distinctFailureHours: new Set([...hours(rows, 'buy', 'failed'), ...hours(rows, 'sell', 'failed')]).size,
      };
    });
}

/** Paid failures collapsed to the market moments that caused them. Repeated
 * wallets, seeds and schedules quoting at one time count as one event. */
export function failureEvents(all: readonly Session[]) {
  checkSet(all);
  const failed = all.flatMap((s) =>
    s.orders
      .filter((o) => o.status === 'failed')
      .map(({ side, quotedAt, due }) => ({
        s,
        side,
        quotedAt,
        delaySeconds: (due - quotedAt) / 1000,
      }))
  );
  return Array.from(Map.groupBy(failed, (f) => [f.quotedAt, f.side, f.delaySeconds].join('/')).values(), (group) => {
    const [{ s, side, quotedAt, delaySeconds }] = group;
    const values = (key: 'users' | 'seed') =>
      Array.from(new Set(group.map((f) => f.s.schedule[key]))).sort((a, b) => a - b);
    return {
      startMs: s.startMs,
      quotedAt: new Date(quotedAt).toISOString(),
      side,
      delaySeconds,
      orders: group.length,
      walletsPerGroup: values('users'),
      seeds: values('seed'),
    };
  }).sort((a, b) => a.startMs - b.startMs || (a.quotedAt < b.quotedAt ? -1 : 1));
}

/** Included orders grouped by their own simulated delay, whatever the profile. */
export function delayTable(all: readonly Session[]) {
  checkSet(all);
  const buckets = [
    ['upTo90s', 0, 90],
    ['180to900s', 180, 900],
    ['1800to3600s', 1800, 3600],
  ] as const;
  const orders = all.flatMap((s) => s.orders);
  const rows = buckets.map(([name, low, high]) => {
    const group = orders.filter((o) => o.due - o.quotedAt >= low * 1000 && o.due - o.quotedAt <= high * 1000);
    const n = (side: string, status: string) => group.filter((o) => o.side === side && o.status === status).length;
    return {
      delay: name,
      orders: group.length,
      filledBuys: n('buy', 'filled'),
      failedBuys: n('buy', 'failed'),
      pendingBuys: n('buy', 'pending'),
      filledSales: n('sell', 'filled'),
      failedSales: n('sell', 'failed'),
      pendingSales: n('sell', 'pending'),
    };
  });
  assert.equal(
    rows.reduce((s, r) => s + r.orders, 0),
    orders.length,
    'Unclassified delay'
  );
  return rows;
}

/** Every exact delay drawn, with the orders exposed to a different book.
 * book(startMs, at) names the historical reserves in force at a time. An order
 * pending at expiry has no inclusion book, so it is never counted as exposed. */
export function drawnDelays(all: readonly Session[], book: (startMs: number, at: number) => string) {
  checkSet(all);
  const orders = all.flatMap((s) => s.orders.map((o) => ({ startMs: s.startMs, ...o })));
  return Array.from(
    Map.groupBy(orders, (o) => (o.due - o.quotedAt) / 1000),
    ([seconds, group]) => {
      const n = (rows: typeof group, status: string) => rows.filter((o) => o.status === status).length;
      const included = group.filter((o) => o.status !== 'pending');
      const crossed = included.filter((o) => Math.floor(o.due / HOUR) > Math.floor(o.quotedAt / HOUR));
      const changed = included.filter((o) => book(o.startMs, o.quotedAt) !== book(o.startMs, o.due));
      return {
        seconds,
        orders: group.length,
        filled: n(group, 'filled'),
        failed: n(group, 'failed'),
        pending: n(group, 'pending'),
        includedInLaterHour: crossed.length,
        metChangedBook: changed.length,
        failedOnChangedBook: n(changed, 'failed'),
      };
    }
  ).sort((a, b) => a.seconds - b.seconds);
}

/** Paid failures in each schedule, and how many schedules had none. A rule
 * cannot show strictly fewer failures where the reference already has zero. */
export function failuresBySchedule(all: readonly Session[]) {
  checkSet(all);
  const schedules = Array.from(
    Map.groupBy(all, (s) => s.schedule.name),
    ([schedule, rows]) => {
      const orders = rows.flatMap((s) => s.orders);
      const n = (side: string) => orders.filter((o) => o.side === side && o.status === 'failed').length;
      return { schedule, orders: orders.length, failedBuys: n('buy'), failedSales: n('sell') };
    }
  );
  return {
    schedules: schedules.length,
    withoutFailure: schedules.filter((r) => !r.failedBuys && !r.failedSales).length,
    counts: schedules,
  };
}
