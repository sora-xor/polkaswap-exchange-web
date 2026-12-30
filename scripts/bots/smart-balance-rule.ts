/** Paired development forecasts through the last observable receipt before expiry. */
import assert from 'node:assert/strict';
import { HOUR } from './smart-passage-model';
import { firstLeg } from './smart-remainder-model';
import { balancePath, balancePaths, feeSplit, type BalanceTerms } from './smart-balance-model';
import type { BalanceMode } from './smart-balance-validation';

/** Score the same books with ordinary settlement and a separate forced
 * remainder miss. Never pool the artificial misses with the natural odds. */
export function compareBalances(q: BalanceTerms, paths: ReturnType<typeof balancePaths>) {
  assert(Number.isSafeInteger(q.lagMs) && q.lagMs > 0 && q.lagMs <= HOUR);
  const original = firstLeg(q, q.first),
    proposal = feeSplit(q),
    changed = proposal.input !== q.first;
  const indices = paths.map((p) => p.index),
    span = Math.ceil(q.remainingMs / HOUR);
  for (const [i, j] of indices.entries()) {
    assert(
      Number.isInteger(j) &&
        j >= 24 &&
        j + span <= 501 - Math.ceil(q.ageMs / HOUR) &&
        indices.slice(0, i).every((x) => Math.abs(j - x) >= span)
    );
  }
  const mass = BigInt(paths.length * HOUR);
  const estimate = (force: boolean) => {
    const empty = () => ({
      first: 0n,
      staged: 0n,
      signed: 0n,
      miss: 0n,
      closed: 0n,
      profit: 0n,
      recovered: 0n,
      firstRecovered: 0n,
      held: 0n,
      failed: 0n,
      retry: 0n,
      cash: 0n,
      capped: 0n,
      time: 0n,
    });
    const a = empty(),
      b = empty();
    let best = 0n;
    for (const { path } of paths) {
      const before = b.capped - a.capped;
      for (const delay of [0, 1] as const) {
        const w = BigInt(delay ? q.lagMs : HOUR - q.lagMs);
        if (!w) continue;
        const base = balancePath(q, path, original, delay, force);
        const alternative = changed ? balancePath(q, path, proposal, delay, force) : base;
        for (const [out, m] of [
          [base, a],
          [alternative, b],
        ] as const) {
          if (out.firstFill) m.first += w;
          if (out.staged) m.staged += w;
          if (out.firstBalance !== null) m.signed += w;
          if (out.firstBalanceMiss) m.miss += w;
          if (out.closed) m.closed += w;
          if (out.profit) m.profit += w;
          if (out.recovered) m.recovered += w;
          if (out.recovered && out.firstFill) m.firstRecovered += w;
          m.held += w * out.held;
          m.failed += w * q.fee * out.misses;
          m.retry += w * q.fee * out.balanceMisses;
          m.cash += w * out.cash;
          m.capped += w * out.capped;
          m.time += w * BigInt(out.time);
        }
      }
      const delta = b.capped - a.capped - before;
      if (delta > best) best = delta;
    }
    const summarize = (m: typeof a) => {
      if (!mass) return null;
      const bps = (v: bigint) => Number((v * 10000n) / mass);
      return {
        firstFillBps: bps(m.first),
        stagedBps: bps(m.staged),
        balanceReceiptBps: bps(m.signed),
        balanceMissBps: bps(m.miss),
        closedBps: bps(m.closed),
        profitBps: bps(m.profit),
        recoveredBps: bps(m.recovered),
        recoveryGivenMissBps: m.miss ? Number((m.recovered * 10000n) / m.miss) : null,
        failedFees: String(m.failed / mass),
        balanceFees: String(m.retry / mass),
        meanOpenDai: String(m.held / mass),
        cash: String(m.cash / mass),
        capped: String(m.capped / mass),
        msToCloseOrLimit: Number(m.time / mass),
      };
    };
    const gain = b.capped - a.capped - best;
    const safe =
      b.first >= a.first &&
      b.closed >= a.closed &&
      b.profit >= a.profit &&
      b.held <= a.held &&
      b.failed <= a.failed &&
      b.retry <= a.retry;
    const pass =
      changed &&
      paths.length >= 2 &&
      safe &&
      (force
        ? b.firstRecovered > 0n && b.firstRecovered >= a.firstRecovered && b.cash >= a.cash && gain >= 0n
        : b.cash > a.cash && gain > 0n);
    return {
      base: summarize(a),
      alternative: summarize(b),
      trimmedGain: paths.length > 1 ? String(gain / (mass - BigInt(HOUR))) : null,
      pass,
    };
  };
  const ordinary = estimate(false),
    stress = estimate(true);
  return {
    indices,
    span,
    proposed: String(proposal.input),
    changed,
    ordinary,
    stress,
    robust: ordinary.pass && stress.pass,
  };
}

/** Choose at most one larger first slice. All orders are independently
 * requoted and checked again by the native replay before signing. */
export function balanceSale(mode: BalanceMode, q: BalanceTerms, xs: readonly bigint[], ts: readonly bigint[]) {
  assert(['balance', 'balanceScreen', 'balanceFees'].includes(mode));
  const forecast = compareBalances(q, balancePaths(q, xs, ts));
  const leg = firstLeg(q, mode === 'balanceFees' || forecast.robust ? BigInt(forecast.proposed) : q.first);
  return {
    at: q.at,
    mode,
    held: String(q.held),
    first: String(q.first),
    selected: String(leg.input),
    fee: String(q.fee),
    failed: String(q.failed),
    basis: String(q.basis),
    minimum: String(q.minimum),
    credit: String(q.credit),
    selectedMinimum: String(leg.minimum),
    selectedCredit: String(leg.credit),
    lagMs: q.lagMs,
    remainingMs: q.remainingMs,
    forecast,
  };
}
export type BalanceEvent = ReturnType<typeof balanceSale>;
