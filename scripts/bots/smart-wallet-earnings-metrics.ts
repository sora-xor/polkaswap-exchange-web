/** Net earnings per simulated wallet session. Pool schedules from one
 * liquidity assumption only. Historical wallets are repeated allocations. */
import assert from 'node:assert/strict';
import type { WalletRow } from './smart-cohort-metrics';
import { units, xor } from './smart-validation-replay';

// Fixed network fee on each included order in the sealed development ledger.
const FEE = 100020612589707326n;

/** Index by scenario so the same wallet number on different clocks stays
 * distinct. A pending order has no receipt and incurs no network fee. */
function sessions(rows: readonly WalletRow[]) {
  const seen = new Set<string>();
  return rows.map((r) => {
    assert([r.panel, r.scenario].every((v) => typeof v === 'string' && v.trim()));
    assert([r.accepted, r.open, r.pending].every((v) => typeof v === 'boolean'));
    assert([r.startMs, r.phase, r.wallet, r.fills, r.failures].every((v) => Number.isSafeInteger(v) && v >= 0));
    const id = JSON.stringify([r.scenario, r.startMs, r.wallet]);
    assert(!seen.has(id), 'Duplicate wallet session');
    seen.add(id);
    const cash = units(r.cashXor),
      marked = units(r.markedXor),
      fees = units(r.feesXor);
    const network = FEE * (BigInt(r.fills) + BigInt(r.failures));
    const active = !!network || r.pending;
    assert(fees >= network, 'Fees below receipt costs');
    assert(!active || r.accepted, 'Submission in a refused session');
    assert(active || (!r.open && !fees && !cash && !marked), 'Changed inactive wallet');
    return { id, r, active, cash, marked, fees, network };
  });
}
type Session = ReturnType<typeof sessions>[number];

/** Round the midpoint of two central amounts toward zero at one base unit. */
function median(rows: Session[]) {
  const cash = rows.map((w) => w.cash).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (!cash.length) return null;
  return xor((cash[Math.floor((cash.length - 1) / 2)] + cash[Math.floor(cash.length / 2)]) / 2n);
}

/** Describe approved allocations, including idle approvals in the zero count.
 * Losses are signed spendable changes. Unsold DAI may retain marked value.
 * Vulnerability is a static one-extra-fee sensitivity on profitable wallets.
 * Omit whole starts across all scenarios, without re-running the policy. */
export function earnings(rows: readonly WalletRow[]) {
  const all = sessions(rows);
  const approved = all.filter((w) => w.r.accepted);
  const active = approved.filter((w) => w.active);
  const resolved = active.filter(({ r }) => !r.open && !r.pending);
  const losses = active.filter((w) => w.cash < 0n);
  const total = (group: Session[], key: 'cash' | 'marked' | 'fees' | 'network' = 'cash') =>
    group.reduce((sum, w) => sum + w[key], 0n);
  const worst = (group: Session[], key: 'cash' | 'marked') =>
    group.length ? xor(group.reduce((a, b) => (a[key] <= b[key] ? a : b))[key]) : null;
  const cash = total(active),
    fees = total(active, 'fees'),
    network = total(active, 'network');
  const dates = Array.from(
    Map.groupBy(all, (w) => w.r.startMs),
    ([startMs, group]) => ({ startMs, cash: total(group) })
  ).sort((a, b) => (a.cash === b.cash ? a.startMs - b.startMs : a.cash > b.cash ? -1 : 1));
  return {
    scheduled: all.length,
    approved: approved.length,
    active: active.length,
    idle: approved.length - active.length,
    positive: active.filter((w) => w.cash > 0n).length,
    negative: losses.length,
    zero: approved.filter((w) => !w.cash).length,
    markedPositive: active.filter((w) => w.marked > 0n).length,
    markedNegative: active.filter((w) => w.marked < 0n).length,
    resolved: resolved.length,
    resolvedPositive: resolved.filter((w) => w.cash > 0n).length,
    resolvedNegative: resolved.filter((w) => w.cash < 0n).length,
    open: active.filter((w) => w.r.open).length,
    pending: active.filter((w) => w.r.pending).length,
    totalCashXor: xor(cash),
    totalMarkedXor: xor(total(active, 'marked')),
    medianActiveXor: median(active),
    medianApprovedXor: median(approved),
    worstCashXor: worst(approved, 'cash'),
    worstMarkedXor: worst(approved, 'marked'),
    worstActiveXor: worst(active, 'cash'),
    totalFeesXor: xor(fees),
    networkFeesXor: xor(network),
    poolFeesXor: xor(fees - network),
    vulnerable: active.filter((w) => w.cash > 0n && w.cash <= FEE).length,
    totalLossXor: xor(total(losses)),
    openLossXor: xor(total(losses.filter((w) => w.r.open))),
    pendingOnlyLossXor: xor(total(losses.filter((w) => !w.r.open && w.r.pending))),
    resolvedLossXor: xor(total(losses.filter((w) => !w.r.open && !w.r.pending))),
    dates: dates.length,
    bestDates: dates.slice(0, 2).map((d) => ({ startMs: d.startMs, cashXor: xor(d.cash) })),
    withoutBestXor: dates.length > 1 ? xor(cash - dates[0].cash) : null,
    withoutBestTwoXor: dates.length > 2 ? xor(cash - dates[0].cash - dates[1].cash) : null,
  };
}

/** Compare candidate minus reference in each approved session. A rescue
 * returns a previously negative wallet to breakeven or better. */
export function walletChanges(before: readonly WalletRow[], after: readonly WalletRow[]) {
  assert.equal(before.length, after.length, 'Different calendar sizes');
  const prior = new Map(sessions(before).map((w) => [w.id, w]));
  const paired = sessions(after).flatMap(({ id, r, cash }) => {
    const base = prior.get(id);
    assert(
      base && r.panel === base.r.panel && r.phase === base.r.phase && r.accepted === base.r.accepted,
      'Unpaired wallet session'
    );
    return r.accepted ? [{ before: base.cash, after: cash, change: cash - base.cash }] : [];
  });
  const gains = paired.filter((w) => w.change > 0n),
    losses = paired.filter((w) => w.change < 0n);
  const up = gains.reduce((n, w) => n + w.change, 0n),
    down = losses.reduce((n, w) => n + w.change, 0n);
  return {
    approved: paired.length,
    better: gains.length,
    worse: losses.length,
    unchanged: paired.length - gains.length - losses.length,
    gainsXor: xor(up),
    lossesXor: xor(down),
    deltaXor: xor(up + down),
    baselineNegative: paired.filter((w) => w.before < 0n).length,
    improvedNegative: gains.filter((w) => w.before < 0n).length,
    rescued: gains.filter((w) => w.before < 0n && w.after >= 0n).length,
    newNegative: losses.filter((w) => w.before >= 0n && w.after < 0n).length,
  };
}
