/** Post-replay accounting. A group's eventual inactivity is observable only
 * in the completed control. Never use these segments for entry decisions. */
import assert from 'node:assert/strict';
import type { queueStudy } from './smart-queue-study';
import { units, xor } from './smart-validation-replay';

type Trial = ReturnType<typeof queueStudy>;
type Grant = Trial['replay']['outcomes'][number];
type Pair = { control: Trial; active: Trial };

/** Check the wallet set against the control grant. Every signed order is
 * recorded, including pending receipts and failed attempts with no fill. */
function totals(grant: Grant, reference: Grant, replay: Trial['replay']) {
  const { rows, traces } = grant;
  const { schedule, mode } = replay;
  const { panel, phase, accepted } = reference.rows[0];
  const orders = Map.groupBy(traces, (o) => o.wallet);
  assert.equal(rows.length, schedule.users);
  for (const [i, w] of rows.toSorted((a, b) => a.wallet - b.wallet).entries()) {
    assert(
      w.startMs === reference.startMs &&
        w.scenario === schedule.name &&
        w.arm === mode &&
        w.panel === panel &&
        w.phase === phase &&
        w.accepted === accepted &&
        w.wallet === i,
      'Unpaired wallet or approval'
    );
    const signed = orders.get(i) ?? [];
    orders.delete(i);
    assert.equal(signed.length, w.fills + w.failures + Number(w.pending), 'Unreconciled submissions');
    assert(accepted || !signed.length, 'Order in refused grant');
  }
  assert(!orders.size, 'Unknown wallet submission');
  const sum = (f: (w: Grant['rows'][number]) => number) => rows.reduce((n, w) => n + f(w), 0);
  return {
    inactive: !traces.length,
    fills: sum((w) => w.fills),
    cycles: sum((w) => w.cycles),
    idle: sum((w) => Number(!w.fills && !w.failures && !w.pending)),
    failures: sum((w) => w.failures),
    open: sum((w) => Number(w.open)),
    pending: sum((w) => Number(w.pending)),
    worstDrawdownBps: Math.max(...rows.map((w) => w.drawdownBps)),
    drawdown: sum((w) => w.drawdownBps),
    cash: rows.reduce((n, w) => n + units(w.cashXor), 0n),
    fees: rows.reduce((n, w) => n + units(w.feesXor), 0n),
  };
}

type Totals = ReturnType<typeof totals>;
type Group = { startMs: number; wallets: number; before: Totals; after: Totals; delta: bigint };

/** Drawdown means weight each approved wallet equally. Spendable cash
 * already reflects pool and network fees, including paid misses. */
function aggregate(groups: Totals[], wallets: number) {
  const sum = (key: 'fills' | 'cycles' | 'idle' | 'failures' | 'open' | 'pending' | 'drawdown') =>
    groups.reduce((n, g) => n + g[key], 0);
  return {
    fills: sum('fills'),
    cycles: sum('cycles'),
    idle: sum('idle'),
    failures: sum('failures'),
    open: sum('open'),
    pending: sum('pending'),
    worstDrawdownBps: wallets ? Math.max(...groups.map((g) => g.worstDrawdownBps)) : null,
    meanDrawdownBps: wallets ? sum('drawdown') / wallets : null,
    totalCashXor: xor(groups.reduce((n, g) => n + g.cash, 0n)),
    totalFeesXor: xor(groups.reduce((n, g) => n + g.fees, 0n)),
  };
}

/** Drop the date with the largest combined cash gain across all schedules
 * in this segment. Omit its actual wallet count from the denominator. */
function segment(groups: Group[]) {
  const activated = (g: Group) => g.before.inactive && !g.after.inactive;
  const walletCount = (rows: Group[]) => rows.reduce((n, g) => n + g.wallets, 0);
  const change = (rows: Group[]) => rows.reduce((n, g) => n + g.delta, 0n);
  const wallets = walletCount(groups);
  const delta = change(groups);
  const dates = Array.from(
    Map.groupBy(groups, (g) => g.startMs),
    ([startMs, rows]) => ({
      startMs,
      groups: rows.length,
      wallets: walletCount(rows),
      activated: rows.filter(activated).length,
      delta: change(rows),
    })
  ).sort((a, b) => a.startMs - b.startMs);
  const best = dates.length ? dates.reduce((a, b) => (a.delta >= b.delta ? a : b)) : null;
  return {
    groups: groups.length,
    wallets,
    idleAfter: groups.filter((g) => g.after.inactive).length,
    activated: groups.filter(activated).length,
    addedCycles: groups.filter((g) => g.after.cycles > g.before.cycles).length,
    profitable: groups.filter((g) => g.after.cash > 0n).length,
    higherCash: groups.filter((g) => g.delta > 0n).length,
    lowerCash: groups.filter((g) => g.delta < 0n).length,
    before: aggregate(
      groups.map((g) => g.before),
      wallets
    ),
    after: aggregate(
      groups.map((g) => g.after),
      wallets
    ),
    deltaXor: xor(delta),
    meanDeltaXor: wallets ? xor(delta / BigInt(wallets)) : null,
    bestStartMs: best?.startMs ?? null,
    meanDeltaWithoutBestXor:
      best && wallets > best.wallets ? xor((delta - best.delta) / BigInt(wallets - best.wallets)) : null,
    byStart: dates.map(({ delta, ...g }) => ({ ...g, deltaXor: xor(delta) })),
  };
}

/** Compare approved groups by whether the control submitted any order.
 * An unsigned refusal never counts as a submission. */
export function firstGroups(pairs: readonly Pair[]) {
  const idle: Group[] = [],
    trading: Group[] = [];
  for (const { control, active } of pairs) {
    const b = control.replay,
      a = active.replay;
    assert.deepEqual(a.schedule, b.schedule);
    assert(a.carry === b.carry && a.mode === b.mode && a.outcomes.length === b.outcomes.length);
    const byStart = new Map(a.outcomes.map((g) => [g.startMs, g]));
    for (const grant of b.outcomes) {
      const { startMs, rows } = grant;
      const candidate = byStart.get(startMs);
      assert(candidate && byStart.delete(startMs), 'Missing or repeated start');
      const before = totals(grant, grant, b),
        after = totals(candidate, grant, a);
      if (!rows[0].accepted) continue;
      const segment = before.inactive ? idle : trading;
      segment.push({ startMs, wallets: rows.length, before, after, delta: after.cash - before.cash });
    }
  }
  return { idle: segment(idle), trading: segment(trading) };
}
