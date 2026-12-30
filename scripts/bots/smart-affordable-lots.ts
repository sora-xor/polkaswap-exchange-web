/** Attribute every buy to its own receipts. No outcome in this file is an
 * input to the entry rule. Earlier losses stay charged to the wallet. */
import assert from 'node:assert/strict';
import type { Arm, Offer } from './smart-affordable-study';
import type { Spot } from './smart-dual-margin-metrics';
import { NETWORK } from './smart-dual-margin-model';
import { feeCeiling, hurdle } from './smart-execution-research';
import { CAPITAL, units, xor } from './smart-validation-replay';

type Group = Arm['trial']['replay']['outcomes'][number];

/** Follow one lot through all its partial sales and failed receipts. Stop
 * before the next buy and value the resulting balance at session expiry.
 * Reprice only this lot's charges within the remaining fee allowance. */
export function realizedLot(d: Offer, g: Group, spot: Spot) {
  assert(d.signed && spot.startMs === d.startMs && g.startMs === d.startMs);
  const orders = g.traces.filter((o) => o.wallet === d.wallet);
  const index = orders.findIndex((o) => o.quotedAt === d.at && o.side === 'buy');
  assert(index >= 0 && orders[index].input === String((BigInt(d.gross) * 994n) / 1000n));
  const buy = orders[index];
  let paid = 0,
    failures = 0,
    cash = 0n,
    held = 0n;
  for (const o of orders.slice(index)) {
    if (o !== buy && o.side === 'buy') break;
    assert(o === buy || held > 0n);
    if (o.status === 'pending') break;
    assert.equal(BigInt(o.fee), NETWORK);
    paid++;
    cash -= NETWORK;
    if (o.status === 'failed') {
      failures++;
      continue;
    }
    if (o === buy) {
      held = BigInt(o.output!);
      cash -= BigInt(d.gross);
    } else {
      held -= BigInt(o.input);
      cash += BigInt(o.output!);
    }
    assert(held >= 0n);
  }
  const closed = buy.status === 'filled' && !held;
  const minimum = CAPITAL + hurdle(spot) - BigInt(d.cash);
  const ceiling = (extra: 0 | 1) => {
    if (!closed) return null;
    const cap = feeCeiling(cash, minimum > 0n ? minimum : 1n, paid, extra);
    if (cap === null) return null;
    const budget = BigInt(d.available) / BigInt(paid + extra);
    return cap < budget ? cap : budget;
  };
  const base = ceiling(0),
    retry = ceiling(1);
  const f = d.forecast;
  return {
    first: index === 0,
    extra: d.source === 'extra',
    closed,
    failed: buy.status === 'failed',
    paid,
    failures,
    cash,
    predicted: f.base == null ? null : BigInt(f.base),
    predictedRetry: f.retry == null ? null : BigInt(f.retry),
    base,
    retry,
  };
}
type Lot = ReturnType<typeof realizedLot>;
const covers = (cap: bigint | null) => cap !== null && cap >= NETWORK;

/** Include failures and unfinished purchases in coverage. Feasible medians
 * are reported separately from ceilings covering at least half of all lots. */
export function lotSummary(lots: readonly Lot[]) {
  const amounts = (key: 'base' | 'retry', predicted: 'predicted' | 'predictedRetry') => {
    const sorted = lots
      .map((l) => l[key])
      .filter((c): c is bigint => c !== null)
      .sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
    const half = sorted[Math.ceil(lots.length / 2) - 1];
    const flagged = lots.filter((l) => covers(l[predicted]));
    return {
      impossible: lots.length - sorted.length,
      atHalf: sorted.filter((v) => v >= NETWORK / 2n).length,
      atActual: sorted.filter(covers).length,
      coverHalfXor: half === undefined ? null : xor(half),
      coverAllXor: sorted.length && sorted.length === lots.length ? xor(sorted.at(-1)!) : null,
      medianFeasibleXor: sorted.length
        ? xor((sorted[Math.floor(sorted.length / 2)] + sorted[Math.ceil(sorted.length / 2) - 1]) / 2n)
        : null,
      maxXor: sorted.length ? xor(sorted[0]) : null,
      forecastPass: flagged.length,
      passedAndWon: flagged.filter((l) => covers(l[key])).length,
      reachedForecastCeiling: flagged.filter((l) => l[key] !== null && l[key]! >= l[predicted]!).length,
    };
  };
  return {
    orders: lots.length,
    closed: lots.filter((l) => l.closed).length,
    failedBuys: lots.filter((l) => l.failed).length,
    failures: lots.reduce((sum, l) => sum + l.failures, 0),
    cashXor: xor(lots.reduce((sum, l) => sum + l.cash, 0n)),
    base: amounts('base', 'predicted'),
    retry: amounts('retry', 'predictedRetry'),
  };
}

/** Reconcile lot attribution against the complete ledger, including closed
 * first lots followed by unfinished purchases. */
export function feeLots(runs: readonly Arm[], rates: ReadonlyMap<number, Spot>) {
  const lots: Lot[] = [];
  for (const { trial, decisions } of runs) {
    const byStart = Map.groupBy(
      decisions.filter((d) => d.signed),
      (d) => d.startMs
    );
    for (const g of trial.replay.outcomes) {
      const batch = (byStart.get(g.startMs) ?? []).map((d) => realizedLot(d, g, rates.get(g.startMs)!));
      assert.equal(batch.length, g.traces.filter((o) => o.side === 'buy').length);
      assert.equal(
        batch.reduce((sum, l) => sum + l.cash, 0n),
        g.rows.reduce((sum, r) => sum + units(r.cashXor), 0n)
      );
      assert.equal(
        batch.filter((l) => l.closed).length,
        g.rows.reduce((sum, r) => sum + r.cycles, 0)
      );
      assert.equal(
        batch.reduce((sum, l) => sum + l.paid, 0),
        g.traces.filter((t) => t.status !== 'pending').length
      );
      lots.push(...batch);
    }
  }
  return {
    all: lotSummary(lots),
    first: lotSummary(lots.filter((l) => l.first)),
    extra: lotSummary(lots.filter((l) => l.extra)),
  };
}
