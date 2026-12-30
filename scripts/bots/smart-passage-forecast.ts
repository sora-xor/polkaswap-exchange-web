/** Offline calibration. Isolate the effect of skipping one signature on Screen's original opportunities.
 * Run smart-passage-forecast.ts STUDY after replay. These branches are never pooled into a trading history.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { withUnwindLedger } from './smart-unwind-ledger';
import { executionResult } from './smart-execution';
import { launchReview } from './super-smart-forward';
import type { survivalForks } from './smart-survival-forks';
import { forecastMs, settledClock, type ContinuationEvent } from './smart-continuation-rule';
import type { withPassageLedger } from './smart-passage-ledger';
import { passageQuote } from './smart-passage-rule';
import { MODES, type PassageMode } from './smart-passage-validation';
import {
  boundedMarket,
  validationCandidate,
  HOUR,
  HOURS,
  PRIOR,
  panelDigest,
  units,
  xor,
} from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Study = Parameters<Parameters<typeof withPassageLedger>[0]>[1];
type Trace = ReturnType<Study>['traces'][number];
type Order = ContinuationEvent & { passage?: ReturnType<typeof passageQuote> };
type Arm = PassageMode | 'screen';
type Books = ReturnType<typeof comparisonPanels>['older'];
/** Check every recorded forecast against a reconstruction with no access to the inclusion book.
 * For Screen, replay the shadow recommendation on the unchanged opportunity set.
 */
function reconstruct(arm: Arm, t: Trace, e: Order, m: Books, rate: bigint, previousWait: boolean) {
  const i = m.timestamps.indexOf(e.at);
  assert(i >= PRIOR && e.at >= t.startMs && e.at < t.startMs + (HOURS - 6) * HOUR);
  const xs = m.xorReserves.slice(i - 502, i + 1),
    ts = m.tokenReserves.slice(i - 502, i + 1);
  const depth = t.scenario === 'delayHalf' ? 2n : 1n;
  const x = xs[502] / depth,
    y = ts[502] / depth;
  const receipts = [...t.fills, ...t.failed]
    .filter((r) => r.timestamp < e.at)
    .sort((a, b) => a.timestamp - b.timestamp);
  const buy = receipts.findLast((r) => r.side === 'buy' && !('reason' in r));
  assert(buy && 'input' in buy && units(buy.output) === BigInt(e.input));
  const spent = receipts.reduce((s, r) => s + units(r.fee), 0n);
  const basis = receipts
    .filter((r) => r.timestamp >= buy.timestamp)
    .reduce((s, r) => s + units(r.fee), units(buy.input));
  let clock: ReturnType<typeof settledClock> | undefined;
  for (const r of receipts) {
    assert(r.quotedAt !== undefined);
    clock = settledClock(clock, r.quotedAt, r.timestamp);
  }
  assert(clock && clock.count === e.settled && clock.lastMs === e.lagMs && clock.lastMs === HOUR);
  const lagMs = forecastMs(clock, e.at);
  assert.equal(e.forecastMs, lagMs);
  assert(e.originalTarget);
  const q = {
    x,
    t: y,
    held: BigInt(e.input),
    fee: BigInt(e.fee),
    minimum: BigInt(e.minimum),
    target: BigInt(e.originalTarget),
    basis,
    available: units('2') - spent,
    sellRate: rate,
    lagMs,
  };

  const forecast = passageQuote(
    arm === 'screen' ? 'passage' : arm,
    q,
    xs,
    ts,
    t.startMs + HOURS * HOUR - e.at,
    previousWait
  );
  assert(forecast.now && forecast.later);
  if (arm !== 'screen') {
    assert.deepEqual(e.passage, forecast);
    assert.equal(e.action, forecast.wait ? 'wait' : 'submit');
  } else assert.equal(e.action, 'submit');
  return forecast;
}
type Receipt = {
  side: string;
  timestamp: number;
  quotedAt?: number;
  fee: string;
  input?: string;
  output?: string;
  partial?: boolean;
  swapFeeXor?: string;
  reason?: string;
};

/** Value the original lot only. A later purchase cannot improve its realized exit time. */
export function receiptCost(receipts: Receipt[], at: number, end: number, held: bigint, basis: bigint) {
  assert(end > at && held > 0n && basis > 0n);
  let fees = 0n,
    failed = 0n,
    pool = 0n,
    cash = 0n,
    area = 0n,
    remaining = held;
  let closedAt: number | null = null,
    last = at - 1;
  for (const r of receipts) {
    assert(r.quotedAt !== undefined);
    if (r.quotedAt < at) {
      assert(r.timestamp < at);
      continue;
    }
    assert(r.side === 'sell' && r.quotedAt > last && r.timestamp >= r.quotedAt && r.timestamp < end);
    last = r.timestamp;
    const fee = units(r.fee),
      left = BigInt(end - last);
    fees += fee;
    cash -= fee;
    area -= fee * left;
    if (r.reason !== undefined) {
      failed += fee;
      continue;
    }
    assert(r.input && r.output && r.swapFeeXor);
    const credit = units(r.output);
    pool += units(r.swapFeeXor);
    cash += credit;
    area += credit * left;
    remaining -= units(r.input);
    assert(remaining >= 0n && !!r.partial === remaining > 0n);
    if (!remaining) {
      closedAt = last;
      break;
    }
  }
  const profitable = closedAt !== null && cash > basis;
  return {
    profitable,
    closedAt,
    restrictedMs: profitable ? closedAt! - at : end - at,
    fees: xor(fees),
    poolFees: xor(pool),
    failedFees: xor(failed),
    cash: xor(cash),
    averageCash: xor(area / BigInt(end - at)),
    net: xor(cash - basis),
  };
}

type Prediction = NonNullable<ReturnType<typeof passageQuote>['now']>;
type Observation = ReturnType<typeof receiptCost>;
type Sample = {
  at: number;
  forecast: { now: Prediction | null; later: Prediction | null };
  now: Observation;
  later: Observation;
};

/** Report paired errors by decision and with equal weight per quote hour. Amounts stay in indivisible units. */
export function assessPassage(rows: Sample[]) {
  const hours = Map.groupBy(rows, (r) => r.at);
  const assess = (groups: Sample[][], key: 'now' | 'later') => {
    if (!groups.length) return null;
    const average = (fn: (p: Prediction, o: Observation) => bigint) =>
      groups.reduce(
        (s, g) =>
          s +
          g.reduce((v, r) => {
            const p = r.forecast[key];
            assert(p);
            return v + fn(p, r[key]);
          }, 0n) /
            BigInt(g.length),
        0n
      ) / BigInt(groups.length);
    const abs = (n: bigint) => (n < 0n ? -n : n);
    return {
      expectedSaleBps: Number(average((p) => BigInt(p.soldBps))),
      realizedSaleBps: Number(average((_, o) => (o.profitable ? 10000n : 0n))),
      expectedHours: Number(average((p) => BigInt(p.restrictedMs))) / HOUR,
      realizedHours: Number(average((_, o) => BigInt(o.restrictedMs))) / HOUR,
      absoluteErrorHours: Number(average((p, o) => BigInt(Math.abs(o.restrictedMs - p.restrictedMs)))) / HOUR,
      expectedNetworkXor: xor(average((p) => BigInt(p.fees))),
      realizedNetworkXor: xor(average((_, o) => units(o.fees))),
      absoluteNetworkErrorXor: xor(average((p, o) => abs(BigInt(p.fees) - units(o.fees)))),
      expectedFailedXor: xor(average((p) => BigInt(p.failedFees))),
      realizedFailedXor: xor(average((_, o) => units(o.failedFees))),
      expectedCashXor: xor(average((p) => BigInt(p.cash))),
      realizedCashXor: xor(average((_, o) => units(o.cash))),
      expectedAverageCashXor: xor(average((p) => BigInt(p.averageCash))),
      realizedAverageCashXor: xor(average((_, o) => units(o.averageCash))),
    };
  };
  const pair = (groups: Sample[][]) => ({ now: assess(groups, 'now'), later: assess(groups, 'later') });
  return {
    decisions: rows.length,
    quoteHours: hours.size,
    soldNow: rows.filter((r) => r.now.profitable).length,
    soldLater: rows.filter((r) => r.later.profitable).length,
    quicker: rows.filter((r) => r.later.restrictedMs < r.now.restrictedMs).length,
    cheaper: rows.filter((r) => units(r.later.fees) < units(r.now.fees)).length,
    gained: rows.filter((r) => units(r.later.cash) > units(r.now.cash)).length,
    improvedBoth: rows.filter(
      (r) => r.later.restrictedMs < r.now.restrictedMs && units(r.later.fees) < units(r.now.fees)
    ).length,
    perDecision: pair(rows.map((r) => [r])),
    perHour: pair([...hours.values()]),
  };
}

/** Rebuild every delayed policy forecast from past books. Pair all unchanged Screen opportunities with one skip. */
export function passageForecast(dir: string) {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const rate = units(rates.sellSwapFeePercent);
  const strategy = validationCandidate('smart-v22');
  const archive = 'docs/reports/smart-unwind/screen';
  const grants = new Map(
    readFileSync(join(archive, 'grants.csv'), 'utf8')
      .trimEnd()
      .split('\n')
      .map((l) => l.split(','))
      .filter((g) => g[4] === 'screen')
      .map((g) => [[Date.parse(g[0]), g[3]].join(), g])
  );
  const prior: ReturnType<typeof survivalForks> = JSON.parse(
    readFileSync('docs/reports/smart-survival/forks.json', 'utf8')
  );
  const read = (arm: Arm): Trace[] => {
    const bytes = readFileSync(join(arm === 'screen' ? archive : join(dir, arm), 'fills.json'));
    if (arm === 'screen')
      assert.equal(
        createHash('sha256').update(bytes).digest('hex'),
        'b1cfbdacae4588fc257c0de787b09fe20444ab1bbad750ecdb307aaf0ec7218d'
      );
    const traces: Trace[] = JSON.parse(bytes.toString('utf8'));
    assert(traces.length === 441 && traces.every((t) => t.arm === arm));
    return traces.filter((t) => t.scenario === 'delay' || t.scenario === 'delayHalf');
  };
  const checked = MODES.map((arm) => {
    let quotes = 0,
      waits = 0;
    for (const t of read(arm)) {
      assert(t.panel === 'older' || t.panel === 'recent');
      let waited = false;
      for (const e of t.events as Order[]) {
        if (e.side === 'buy') waited = false;
        if (!e.score) {
          assert(!e.passage && e.action === 'submit');
          continue;
        }
        reconstruct(arm, t, e, panels[t.panel], rate, waited);
        quotes++;
        if (e.action === 'wait') {
          assert(!waited);
          waited = true;
          waits++;
        }
      }
    }
    return { arm, quotes, waits };
  });
  const traces = read('screen');
  const samples = withUnwindLedger(
    (run) =>
      prior.map(({ scenario, rows: forks }) => {
        const rows = forks.map((f) => {
          const at = f.at,
            start = Date.parse(f.startUtc);
          const t = traces.find((v) => v.startMs === start && v.scenario === scenario);
          assert(t && (t.panel === 'older' || t.panel === 'recent'));
          const orders = t.events as Order[];
          const order = orders.find((e) => e.at === at);
          assert(order?.score && order.side === 'sell');
          const m = panels[t.panel];
          const forecast = reconstruct('screen', t, order, m, rate, false);
          const i = m.timestamps.indexOf(start);
          assert(i >= PRIOR && i + HOURS <= m.timestamps.length);
          const review = launchReview(boundedMarket(m, i - PRIOR, i + 1), strategy, rates);
          assert.equal(review.rejection, undefined);
          const events: Order[] = [];
          const branch = run(boundedMarket(m, i - PRIOR, i + HOURS), strategy, PRIOR, PRIOR + HOURS, rates, undefined, {
            production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: 60 },
            fillSlippageBps: 50n,
            impactLimit: BigInt(review.impactLimit),
            exitDepthPercent: scenario === 'delay' ? 100n : 50n,
            opportunity: true,
            conservativeMarks: true,
            bidObservations: t.history,
            auditFlipAt: at,
            observeOpportunity: (e) => events.push(e as Order),
          });
          assert.deepEqual(
            JSON.parse(JSON.stringify(events.filter((e) => e.at <= at))),
            orders.filter((e) => e.at <= at).map((e) => (e.at === at ? { ...e, action: 'wait' } : e))
          );
          assert.equal(events.filter((e) => e.action === 'wait').length, 1);
          const result = executionResult(branch);
          const g = grants.get([start, scenario].join())!;
          assert.equal(xor(result.cash - units(g[6])), f.cashDeltaXor);
          assert.equal(xor(result.fees - units(g[8])), f.feesDeltaXor);
          assert.equal(result.failures - Number(g[13]), f.failureDelta);
          const measure = (rs: Receipt[]) =>
            receiptCost(
              rs.sort((a, b) => a.timestamp - b.timestamp),
              at,
              start + HOURS * HOUR,
              BigInt(order.input),
              BigInt(forecast.feeBasis)
            );
          const now = measure([...t.fills, ...t.failed]);
          const later = measure([...branch.fills, ...(branch.failedFills ?? [])]);
          return { at, start, phase: t.phase, forecast, now, later };
        });
        assert.equal(
          rows.length,
          traces.filter((t) => t.scenario === scenario).flatMap((t) => t.events!.filter((e) => e.score)).length
        );
        const group = (set: typeof rows) => ({
          all: assessPassage(set),
          time: assessPassage(set.filter((r) => r.forecast.time)),
          cost: assessPassage(set.filter((r) => r.forecast.cost)),
          combined: assessPassage(set.filter((r) => r.forecast.combined)),
        });
        return { scenario, disjoint: group(rows.filter((r) => !r.phase)), daily: group(rows), rows };
      }),
    'screen'
  );
  return { checked, samples };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2]);
  process.stdout.write(JSON.stringify(passageForecast(process.argv[2]), null, 2) + '\n');
}
