/** Post-replay only. Attribute the change in spendable XOR to the first
 * added lot, the remaining orders and grants with no direct addition. */
import assert from 'node:assert/strict';
import { firstGroups } from './smart-first-group-metrics';
import { firstCycle } from './smart-first-group-scores';
import type { FirstProbe, firstTrial } from './smart-first-group-study';
import { HOUR, HOURS, units, xor } from './smart-validation-replay';

type Arm = ReturnType<typeof firstTrial>;
type Pair = { control: Arm['trial']; action: Arm };
type Grant = Arm['trial']['replay']['outcomes'][number];

/** Follow only this purchase through its last sale. The final observed
 * book is one hour before nominal expiry. A pending receipt costs no fee.
 * Recovery requires complete liquidation, including every retry fee. */
function addedLot(p: FirstProbe, g: Grant) {
  const cycle = firstCycle(p, g);
  const orders = g.traces.filter((o) => o.wallet === p.wallet);
  const next = orders.findIndex((o, i) => i > 0 && o.side === 'buy');
  const lot = next < 0 ? orders : orders.slice(0, next);
  const cutoff = g.startMs + (HOURS - 1) * HOUR;
  let network = 0n;
  for (const o of lot) {
    assert(o.due >= o.quotedAt && o.quotedAt <= cutoff && (o.status === 'pending') === o.due > cutoff);
    if (o.status !== 'pending') network += BigInt(o.fee);
  }
  const closed = cycle.positive || cycle.nonpositive;
  const last = lot.at(-1)!;
  if (closed) assert(last.status === 'filled' && last.side === 'sell');
  return {
    ...cycle,
    closed,
    network,
    principalRecovered: closed && cycle.cash + network >= 0n,
    recoveryMs: closed && cycle.cash >= 0n ? last.due - p.at : null,
  };
}

/** Match by grant and wallet identity. The extra order's owner may lose
 * ordinary trades too. Preserve both gains and losses in the residual. */
function changes({ control, action }: Pair) {
  const additions = action.probes.filter((p) => p.added);
  const quotes = new Map(additions.map((p) => [p.startMs, p]));
  assert.equal(quotes.size, additions.length);
  const outcomes = new Map(action.trial.replay.outcomes.map((g) => [g.startMs, g]));
  const rows = control.replay.outcomes.flatMap((base) => {
    if (!base.rows[0].accepted) return [];
    const { startMs } = base;
    const g = outcomes.get(startMs)!;
    const p = quotes.get(startMs);
    const lot = p ? addedLot(p, g) : null;
    if (p) assert(quotes.delete(startMs) && g.rows.some((w) => w.wallet === p.wallet));
    const prior = new Map(base.rows.map((w) => [w.wallet, w]));
    let delta = 0n,
      own = 0n,
      cycles = 0,
      failures = 0;
    for (const w of g.rows) {
      const b = prior.get(w.wallet)!;
      const cash = units(w.cashXor) - units(b.cashXor);
      if (w.wallet === p?.wallet) own = cash;
      delta += cash;
      cycles += w.cycles - b.cycles;
      failures += w.failures - b.failures;
    }
    if (lot) {
      cycles -= Number(lot.closed);
      failures -= Number(lot.failed) + lot.failedSales;
    }
    return [{ startMs, idle: !base.traces.length, lot, delta, own, cycles, failures }];
  });
  assert.equal(quotes.size, 0, 'Addition outside approved grants');
  return rows;
}
type Change = ReturnType<typeof changes>[number];

/** Changes in untouched grants can reflect earlier altered receipt history.
 * Lost cycles count shortfalls in other round trips per treated group,
 * before offsetting any increases elsewhere. No order identities are inferred. */
function summarize(rows: Change[]) {
  const direct = rows.filter((r) => r.lot);
  const lots = rows.flatMap((r) => r.lot ?? []);
  const spill = rows.filter((r) => !r.lot);
  const sum = (group: Change[], key: 'cycles' | 'failures') => group.reduce((n, r) => n + r[key], 0);
  const cash = (group: Change[]) => group.reduce((n, r) => n + r.delta, 0n);
  const count = (key: 'closed' | 'open' | 'failed' | 'pending' | 'positive' | 'principalRecovered') =>
    lots.filter((lot) => lot[key]).length;
  const recovery = lots.flatMap((lot) => lot.recoveryMs ?? []);
  const first = lots.reduce((n, lot) => n + lot.cash, 0n);
  const fees = lots.reduce((n, lot) => n + lot.network, 0n);
  const own = direct.reduce((n, r) => n + r.own, 0n);
  return {
    groups: rows.length,
    orders: lots.length,
    closed: count('closed'),
    open: count('open'),
    failedBuys: count('failed'),
    pendingBuys: count('pending'),
    failedSales: lots.reduce((n, lot) => n + lot.failedSales, 0),
    principalRecovered: count('principalRecovered'),
    feesRecovered: recovery.length,
    positive: count('positive'),
    positiveLotAndGroup: direct.filter((r) => r.lot?.positive && r.delta > 0n).length,
    meanRecoveryMs: recovery.length ? recovery.reduce((a, b) => a + b, 0) / recovery.length : null,
    beforeNetworkXor: xor(first + fees),
    networkFeesXor: xor(fees),
    lotXor: xor(first),
    sameWalletOtherXor: xor(own - first),
    peersXor: xor(cash(direct) - own),
    otherXor: xor(cash(direct) - first),
    lostCycles: direct.reduce((n, r) => n + Math.max(0, -r.cycles), 0),
    otherCyclesDelta: sum(direct, 'cycles'),
    otherFailuresDelta: sum(direct, 'failures'),
    spilloverXor: xor(cash(spill)),
    spilloverCyclesDelta: sum(spill, 'cycles'),
    spilloverFailuresDelta: sum(spill, 'failures'),
    deltaXor: xor(cash(rows)),
  };
}

/** Split only after replay by whether any control order was signed.
 * All four cash components are signed differences in exact XOR units. */
export function displacementAttribution(pairs: readonly Pair[]) {
  const groups = firstGroups(pairs.map(({ control, action }) => ({ control, active: action.trial })));
  const rows = pairs.flatMap(changes);
  const idle = summarize(rows.filter((r) => r.idle));
  const trading = summarize(rows.filter((r) => !r.idle));
  assert.equal(idle.deltaXor, groups.idle.deltaXor);
  assert.equal(trading.deltaXor, groups.trading.deltaXor);
  const byStart = Array.from(
    Map.groupBy(rows, (r) => r.startMs),
    ([startMs, group]) => {
      const { orders, closed, feesRecovered, lotXor, otherXor, spilloverXor, deltaXor, lostCycles } = summarize(group);
      return { startMs, orders, closed, feesRecovered, lotXor, otherXor, spilloverXor, deltaXor, lostCycles };
    }
  ).sort((a, b) => a.startMs - b.startMs);
  return { all: summarize(rows), idle, trading, byStart };
}
