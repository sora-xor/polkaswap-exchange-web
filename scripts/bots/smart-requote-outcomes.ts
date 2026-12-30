/** After scoring, label the first actual purchase following an unsigned
 * watch or a refused buy. No realized order is visible to the decision. */
import assert from 'node:assert/strict';
import type { requoteStudy, RequoteCheck } from './smart-requote-study';
import { HOUR, HOURS, xor } from './smart-validation-replay';

type Trial = ReturnType<typeof requoteStudy>;
type Grant = Trial['replay']['outcomes'][number];
type Trace = Grant['traces'][number];
type Event = { startMs: number; wallet: number; at: number; net: bigint };
type Outcome = 'unsigned' | 'failed' | 'pending' | 'open' | 'positive' | 'nonpositive';

/** Use the largest debit compatible with the rounded net input. Attribute
 * only the first attempt and its sales, never proceeds from a later cycle. */
function receipt(orders: Trace[]): { outcome: Outcome; cash: bigint; charges: number } {
  const first = orders[0];
  if (!first) return { outcome: 'unsigned', cash: 0n, charges: 0 };
  assert(first.side === 'buy');
  if (first.status === 'pending') return { outcome: 'pending', cash: 0n, charges: 0 };
  const fee = BigInt(first.fee);
  if (first.status === 'failed') return { outcome: 'failed', cash: -fee, charges: 1 };
  let held = BigInt(first.output!),
    cash = -((BigInt(first.input) + 1n) * 1000n - 1n) / 994n - fee,
    charges = 1;
  for (const sale of orders.slice(1)) {
    assert(sale.side === 'sell');
    if (sale.status === 'pending') break;
    cash -= BigInt(sale.fee);
    charges++;
    if (sale.status === 'failed') continue;
    cash += BigInt(sale.output!);
    held -= BigInt(sale.input);
    assert(held >= 0n);
    if (!held) return { outcome: cash > 0n ? 'positive' : 'nonpositive', cash, charges };
  }
  return { outcome: 'open', cash, charges };
}

/** Measure elapsed time to a signed order separately from paid failure,
 * actual receipt and unsigned expiry. Net inputs are exact pool debits. */
export function afterWait(g: Grant, event: Event) {
  const { startMs, wallet, at, net } = event;
  assert(startMs === g.startMs && g.rows[wallet]?.accepted && net > 0n);
  const deadline = startMs + (HOURS - 1) * HOUR - at;
  assert(deadline > 0 && at >= startMs);
  const orders = g.traces.filter((o) => o.wallet === wallet);
  assert(!orders.some((o) => o.quotedAt === at), 'Expected unsigned quote');
  const later = orders.filter((o) => o.quotedAt > at);
  const buy = later[0];
  const input = buy ? BigInt(buy.input) : null;
  return {
    startMs,
    deadline,
    clean: orders.length === later.length,
    input,
    size: input === null ? 'unsigned' : input === net ? 'same' : input > net ? 'larger' : 'smaller',
    signMs: buy ? buy.quotedAt - at : null,
    fillMs: buy?.status === 'filled' ? buy.due - at : null,
    ...receipt(later),
  };
}
type Label = ReturnType<typeof afterWait>;
type Sample = Label & { check: RequoteCheck };

/** Summarize a wait once per initial decision. No signature is represented
 * by the observation horizon only in the restricted time measure. */
function describe(rows: Label[]) {
  const signed = rows.flatMap((r) => (r.signMs === null ? [] : [r.signMs])).sort((a, b) => a - b);
  const midpoint = Math.floor(signed.length / 2);
  const count = (f: (row: Label) => boolean) => rows.filter(f).length;
  const total = rows.reduce((s, r) => s + r.cash, 0n);
  return {
    sessions: rows.length,
    starts: new Set(rows.map((r) => r.startMs)).size,
    unsigned: count((r) => r.outcome === 'unsigned'),
    signed: signed.length,
    paidMiss: count((r) => r.outcome === 'failed'),
    pending: count((r) => r.outcome === 'pending'),
    filled: count((r) => r.fillMs !== null),
    open: count((r) => r.outcome === 'open'),
    positive: count((r) => r.outcome === 'positive'),
    nonpositive: count((r) => r.outcome === 'nonpositive'),
    charges: rows.reduce((s, r) => s + r.charges, 0),
    meanNetInputXor: signed.length ? xor(rows.reduce((s, r) => s + (r.input ?? 0n), 0n) / BigInt(signed.length)) : null,
    meanCashXor: rows.length ? xor(total / BigInt(rows.length)) : null,
    meanSignHours: signed.length ? signed.reduce((a, b) => a + b, 0) / signed.length / HOUR : null,
    medianSignHours: signed.length
      ? (signed[midpoint] + signed[Math.floor((signed.length - 1) / 2)]) / (2 * HOUR)
      : null,
    fillOrCutoffHours: rows.length ? rows.reduce((s, r) => s + (r.fillMs ?? r.deadline), 0) / rows.length / HOUR : null,
  };
}

/** Conditional size and signing-time errors share exactly the same real
 * purchases. Include every unsigned window in the signing Brier score. */
function calibration(rows: Sample[], key: 'variable' | 'fixed') {
  let error = 0n,
    absolute = 0n,
    signed = 0,
    count = 0,
    delay = 0,
    brier = 0,
    prob = 0;
  let full = 0n,
    half = 0n;
  for (const r of rows) {
    const f = r.check.forecast,
      estimates = f[key],
      s = estimates.sizes;
    assert(s.larger + s.same + s.smaller + s.unsigned === f.paths && f.paths > 0);
    const p = 1 - s.unsigned / f.paths;
    prob += p;
    brier += (Number(r.input !== null) - p) ** 2;
    full += BigInt(estimates.full.delta);
    half += BigInt(estimates.half.delta);
    if (r.input === null) continue;
    signed++;
    if (f.fixed.sizes.meanInput === null || f.variable.sizes.meanInput === null) continue;
    assert(s.meanInput !== null && s.meanSignMs !== null && r.signMs !== null);
    const diff = (BigInt(s.meanInput) * 994n) / 1000n - r.input;
    error += diff;
    absolute += diff < 0n ? -diff : diff;
    delay += Math.abs(s.meanSignMs - r.signMs);
    count++;
  }
  return {
    signed,
    comparable: count,
    meanPredictedSignProbability: rows.length ? prob / rows.length : null,
    signBrier: rows.length ? brier / rows.length : null,
    meanInputErrorXor: count ? xor(error / BigInt(count)) : null,
    meanAbsoluteInputErrorXor: count ? xor(absolute / BigInt(count)) : null,
    meanAbsoluteSignHoursError: count ? delay / count / HOUR : null,
    fullMeanCostOfWaitingXor: rows.length ? xor(full / BigInt(rows.length)) : null,
    halfMeanCostOfWaitingXor: rows.length ? xor(half / BigInt(rows.length)) : null,
  };
}

/** Score unchanged shadow paths only. Busy refusals form a separate
 * population, with just the first busy buy for each wallet and grant. */
export function waitOutcomes(trials: Trial[]) {
  const watches: Sample[] = [],
    busy: Label[] = [];
  for (const t of trials) {
    assert(t.mode === 'shadow' && t.policy === 'guard');
    const grants = new Map(t.replay.outcomes.map((g) => [g.startMs, g]));
    for (const c of t.checks) {
      assert(!c.advanced);
      const result = afterWait(grants.get(c.startMs)!, { ...c, net: (BigInt(c.input) * 994n) / 1000n });
      assert(result.clean);
      watches.push({ ...result, check: c });
    }
    const seen = new Set<string>();
    for (const d of t.denials) {
      if (d.side !== 'buy') continue;
      const key = d.startMs + '/' + d.wallet;
      if (seen.has(key)) continue;
      seen.add(key);
      busy.push(afterWait(grants.get(d.startMs)!, { ...d, net: BigInt(d.input) }));
    }
  }
  const sizes = (rows: Label[]) => ({
    all: describe(rows),
    smaller: describe(rows.filter((r) => r.size === 'smaller')),
    same: describe(rows.filter((r) => r.size === 'same')),
    larger: describe(rows.filter((r) => r.size === 'larger')),
  });
  return {
    watches: sizes(watches),
    busy: sizes(busy),
    busyBeforeFirstOrder: describe(busy.filter((r) => r.clean)),
    advancedControl: describe(watches.filter((r) => r.check.forecast.advance)),
    fixed: calibration(watches, 'fixed'),
    variable: calibration(watches, 'variable'),
  };
}
