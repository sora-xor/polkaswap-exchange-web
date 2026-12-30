/**
 * Post-score only. Run node --import tsx scripts/bots/smart-rebound-forks.ts STUDY > STUDY/forks.json
 * in the same private sizing snapshot as the ledger. Each fork skips one Screen retry and
 * resumes Screen. Forks can share a lot and must never be added into a strategy return.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import type { BidObservation } from '@/features/bot-trading/latency/observation';
import { forecastMs, settledClock, type ContinuationEvent } from './smart-continuation-rule';
import { executionResult } from './smart-execution';
import { receiptCost } from './smart-passage-forecast';
import { reboundFiles } from './smart-rebound-attribution';
import { visibleState } from './smart-rebound-forecast';
import { reboundRetry } from './smart-rebound-rule';
import { withUnwindLedger } from './smart-unwind-ledger';
import {
  boundedMarket,
  HOUR,
  HOURS,
  panelDigest,
  PRIOR,
  units,
  validationCandidate,
  xor,
} from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

type Trace = Parameters<typeof visibleState>[0] & {
  startMs: number;
  phase: number;
  scenario: string;
  panel: 'older' | 'recent';
  arm: string;
  events: ContinuationEvent[];
  history: BidObservation[];
};
type Books = Pick<ReturnType<typeof comparisonPanels>['older'], 'timestamps' | 'xorReserves' | 'tokenReserves'>;
type Receipt = Trace['fills'][number] | Trace['failed'][number];
type Branch = { events: ContinuationEvent[]; receipts: Receipt[] };
const utc = (at: number) => new Date(at).toISOString();

/** A Screen continuation score certifies a non-protected whole, profitable sale with two
 * attempts funded. Reconstruct prior paid misses, available fees and the exact settled clock.
 */
export function retryForecast(t: Trace, e: ContinuationEvent, m: Books, fee: bigint, sellRate: bigint) {
  if (e.side !== 'sell' || !e.score) return;
  const at = e.at,
    remainingMs = t.startMs + HOURS * HOUR - at;
  const state = visibleState(t, at);
  if (!state.misses) return;
  assert(t.arm === 'screen' && (t.scenario === 'delay' || t.scenario === 'delayHalf') && e.action === 'submit');
  assert(!state.partial && state.held === BigInt(e.input) && fee > 0n && BigInt(e.fee) === fee && e.originalTarget);
  assert(remainingMs > 6 * HOUR && state.available >= 2n * fee && BigInt(e.minimum) > state.basis + fee);
  const prefix = [...t.fills, ...t.failed].filter((r) => r.timestamp < at).sort((a, b) => a.timestamp - b.timestamp);
  let clock: ReturnType<typeof settledClock> | undefined;
  for (const r of prefix) {
    assert(r.quotedAt !== undefined && r.quotedAt + HOUR === r.timestamp);
    clock = settledClock(clock, r.quotedAt, r.timestamp);
  }
  assert(clock && clock.count === e.settled && clock.lastMs === e.lagMs);
  const lagMs = forecastMs(clock, at);
  assert.equal(e.forecastMs, lagMs);
  const i = m.timestamps.indexOf(at),
    depth = t.scenario === 'delay' ? 1n : 2n;
  assert(i >= PRIOR);
  const q = {
    ...state,
    x: m.xorReserves[i] / depth,
    t: m.tokenReserves[i] / depth,
    fee,
    sellRate,
    minimum: BigInt(e.minimum),
    target: BigInt(e.originalTarget),
    lagMs,
  };
  const forecast = reboundRetry(
    'rebound',
    q,
    m.xorReserves.slice(i - 502, i + 1),
    m.tokenReserves.slice(i - 502, i + 1),
    remainingMs,
    state.misses,
    false
  );
  const bought = prefix.findLast((r) => r.side === 'buy' && !('reason' in r));
  assert(bought);
  return {
    at,
    buyAt: bought.timestamp,
    held: e.input,
    minimum: e.minimum,
    fee: e.fee,
    target: e.originalTarget,
    forecast,
  };
}
type Quote = NonNullable<ReturnType<typeof retryForecast>>;

/** Value only the currently held lot. Fees are future receipts, net includes all costs already
 * in the basis. Exposure ends at any full sale. Time to profit remains censored on a loss.
 */
function outcome(branch: Branch, quote: Quote) {
  const { at, held, forecast } = quote;
  const end = at + forecast.remainingMs;
  const result = receiptCost(branch.receipts, at, end, BigInt(held), BigInt(forecast.basis));
  const stop = result.closedAt ?? end;
  const paid = branch.receipts.filter((r) => r.timestamp >= at && r.timestamp <= stop);
  const attempts = branch.events.filter((e) => e.action === 'submit' && e.at >= at && e.at < stop);
  assert(attempts.length === paid.length || (result.closedAt === null && attempts.length === paid.length + 1));
  for (const [i, r] of paid.entries()) {
    const e = attempts[i];
    assert(e.side === 'sell' && e.at === r.quotedAt && r.timestamp === e.at + HOUR && BigInt(e.fee) === units(r.fee));
    if (!('reason' in r)) assert(BigInt(e.input) === units(r.input) && units(r.output) >= BigInt(e.minimum));
  }
  const pending = attempts.length !== paid.length;
  if (pending) assert(attempts.at(-1)!.side === 'sell' && attempts.at(-1)!.at + HOUR === end);
  if (result.closedAt !== null) {
    const last = paid.at(-1);
    assert(last && !('reason' in last) && last.roundTripNetXor === result.net, 'Changed lot basis');
  }
  const failed = paid.filter((r) => 'reason' in r).length;
  return {
    profitable: result.profitable,
    loss: result.closedAt !== null && units(result.net) < 0n,
    flat: result.closedAt !== null && units(result.net) === 0n,
    open: result.closedAt === null,
    pending,
    closedAt: result.closedAt,
    firstSubmission: attempts[0]?.at ?? null,
    firstFailed: paid.length ? 'reason' in paid[0] : null,
    attempts: attempts.length,
    failures: failed,
    partials: paid.filter((r) => !('reason' in r) && r.partial).length,
    exposureHours: (stop - at) / HOUR,
    restrictedHours: result.restrictedMs / HOUR,
    networkFeesXor: result.fees,
    poolFeesXor: result.poolFees,
    failedFeesXor: result.failedFees,
    feesXor: xor(units(result.fees) + units(result.poolFees)),
    netXor: result.net,
  };
}

/** Preserve the entire past and reverse only this signing. A future bid cannot repair the lot. */
export function compareRetry(quote: Quote, submit: Branch, skip: Branch) {
  const { at } = quote;
  const e = submit.events.find((r) => r.at === at);
  assert(e?.side === 'sell' && e.action === 'submit' && e.score);
  assert(
    e.input === quote.held && e.minimum === quote.minimum && e.fee === quote.fee && e.originalTarget === quote.target
  );
  assert(submit.events.every((r) => r.action === 'submit'));
  assert.deepEqual(
    skip.events.filter((r) => r.at < at),
    submit.events.filter((r) => r.at < at)
  );
  assert.deepEqual(
    skip.receipts.filter((r) => r.timestamp < at),
    submit.receipts.filter((r) => r.timestamp < at)
  );
  assert.deepEqual(
    skip.events.filter((r) => r.action === 'wait'),
    [{ ...e, action: 'wait' }]
  );
  assert(
    !skip.receipts.some((r) => r.quotedAt === at) && !skip.events.some((r) => r.at === at && r.action === 'submit')
  );
  const now = outcome(submit, quote),
    later = outcome(skip, quote);
  assert(
    now.firstSubmission === at &&
      now.firstFailed !== null &&
      (later.firstSubmission === null || later.firstSubmission > at)
  );
  return {
    ...quote,
    quoteUtc: utc(at),
    now,
    later,
    netDeltaXor: xor(units(later.netXor) - units(now.netXor)),
    feesDeltaXor: xor(units(later.feesXor) - units(now.feesXor)),
    failedFeesDeltaXor: xor(units(later.failedFeesXor) - units(now.failedFeesXor)),
    failureDelta: later.failures - now.failures,
    exposureDeltaHours: later.exposureHours - now.exposureHours,
  };
}
type Pair = ReturnType<typeof compareRetry> & { start: number };

/** Report paired counts and averages only. Quote-hour weights suppress repeated daily starts. */
export function gradeRetryForks(rows: Pair[]) {
  const byHour = Map.groupBy(rows, (r) => r.at);
  const grade = (groups: Pair[][]) => {
    if (!groups.length) return null;
    const mean = (f: (r: Pair) => bigint) =>
      groups.reduce((s, g) => s + g.reduce((n, r) => n + f(r), 0n) / BigInt(g.length), 0n) / BigInt(groups.length);
    const frequency = (f: (r: Pair) => boolean) => Number(mean((r) => (f(r) ? 10000n : 0n)));
    const action = (k: 'now' | 'later') => ({
      profitableBps: frequency((r) => r[k].profitable),
      lossBps: frequency((r) => r[k].loss),
      openBps: frequency((r) => r[k].open),
      restrictedHours: Number(mean((r) => BigInt(r[k].restrictedHours * HOUR))) / HOUR,
      exposureHours: Number(mean((r) => BigInt(r[k].exposureHours * HOUR))) / HOUR,
      netXor: xor(mean((r) => units(r[k].netXor))),
      feesXor: xor(mean((r) => units(r[k].feesXor))),
      failedFeesXor: xor(mean((r) => units(r[k].failedFeesXor))),
      forecast: groups.every((g) => g.every((r) => r.forecast[k]))
        ? {
            profitableBps: Number(mean((r) => BigInt(r.forecast[k]!.soldBps))),
            restrictedHours: Number(mean((r) => BigInt(r.forecast[k]!.restrictedMs))) / HOUR,
            netXor: xor(mean((r) => BigInt(r.forecast[k]!.cash))),
            failedFeesXor: xor(mean((r) => BigInt(r.forecast[k]!.failedFees))),
          }
        : null,
    });
    return {
      now: action('now'),
      later: action('later'),
      netDeltaXor: xor(mean((r) => units(r.netDeltaXor))),
      feesDeltaXor: xor(mean((r) => units(r.feesDeltaXor))),
    };
  };
  const stale = rows.filter((r) => r.now.firstFailed);
  return {
    decisions: rows.length,
    quoteHours: byHour.size,
    starts: new Set(rows.map((r) => r.start)).size,
    lots: new Set(rows.map((r) => [r.start, r.buyAt].join())).size,
    failedAgain: stale.length,
    recoveredAfterFailure: stale.filter((r) => r.now.profitable).length,
    soldNow: rows.filter((r) => r.now.profitable).length,
    soldLater: rows.filter((r) => r.later.profitable).length,
    higher: rows.filter((r) => units(r.netDeltaXor) > 0n).length,
    lower: rows.filter((r) => units(r.netDeltaXor) < 0n).length,
    fewerFailures: rows.filter((r) => r.failureDelta < 0).length,
    moreFailures: rows.filter((r) => r.failureDelta > 0).length,
    perDecision: grade(rows.map((r) => [r])),
    perHour: grade([...byHour.values()]),
  };
}

/** Reproduce the baseline ledger before testing the single change on the same clock and books. */
export function reboundForks(root: string) {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const fee = units(rates.sellNetworkFeeXor),
    rate = units(rates.sellSwapFeePercent);
  const strategy = validationCandidate('smart-v22');
  const { fills, csv } = reboundFiles(root, 'screen');
  const traces: Trace[] = JSON.parse(fills);
  const grants = new Map(
    csv
      .trimEnd()
      .split('\n')
      .map((l) => l.split(','))
      .filter((r) => r[4] === 'screen' && r[5] === 'accepted')
      .map((r) => [[Date.parse(r[0]), r[3]].join(), r.slice(6)])
  );
  return withUnwindLedger(
    (run) =>
      ['delay', 'delayHalf'].map((scenario) => {
        const active = traces.filter((t) => t.scenario === scenario);
        assert.equal(active.length, 117);
        const rows = active.flatMap((t) => {
          assert(t.arm === 'screen' && (t.panel === 'older' || t.panel === 'recent') && Array.isArray(t.history));
          const m = panels[t.panel];
          const quotes = t.events.flatMap((e) => {
            const q = retryForecast(t, e, m, fee, rate);
            return q ? [q] : [];
          });
          if (!quotes.length) return [];
          const start = t.startMs,
            i = m.timestamps.indexOf(start);
          assert(i >= PRIOR && i + HOURS <= m.timestamps.length);
          const review = launchReview(boundedMarket(m, i - PRIOR, i + 1), strategy, rates);
          assert.equal(review.rejection, undefined);
          const market = boundedMarket(m, i - PRIOR, i + HOURS);
          const branch = (at?: number) => {
            const events: ContinuationEvent[] = [];
            const replay = run(market, strategy, PRIOR, PRIOR + HOURS, rates, undefined, {
              production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: 60 },
              fillSlippageBps: 50n,
              impactLimit: BigInt(review.impactLimit),
              exitDepthPercent: scenario === 'delay' ? 100n : 50n,
              opportunity: true,
              conservativeMarks: true,
              bidObservations: t.history,
              auditFlipAt: at,
              observeOpportunity: (e) => events.push(e as ContinuationEvent),
            });
            const receipts = [...replay.fills, ...(replay.failedFills ?? [])].sort((a, b) => a.timestamp - b.timestamp);
            return { events, receipts, result: executionResult(replay) };
          };
          const original = branch(),
            r = original.result;
          assert.deepEqual(JSON.parse(JSON.stringify(original.events)), t.events);
          assert.deepEqual(
            JSON.parse(JSON.stringify(original.receipts)),
            [...t.fills, ...t.failed].sort((a, b) => a.timestamp - b.timestamp)
          );
          assert.deepEqual(
            [
              xor(r.cash),
              xor(r.marked),
              xor(r.fees),
              String(r.drawdown),
              String(r.fills),
              String(r.losses),
              String(r.unsold),
              String(r.failures),
              String(r.pending),
            ],
            grants.get([start, scenario].join()),
            'Changed Screen result'
          );
          return quotes.map((q) => {
            const changed = branch(q.at),
              s = changed.result;
            return {
              start,
              phase: t.phase,
              panel: t.panel,
              ...compareRetry(q, original, changed),
              grant: {
                cashDeltaXor: xor(s.cash - r.cash),
                markedDeltaXor: xor(s.marked - r.marked),
                feesDeltaXor: xor(s.fees - r.fees),
                drawdownDeltaBps: Number(s.drawdown - r.drawdown),
                failureDelta: s.failures - r.failures,
              },
            };
          });
        });
        const group = (set: typeof rows) => ({
          all: gradeRetryForks(set),
          recommended: gradeRetryForks(set.filter((r) => r.forecast.wait)),
          submit: gradeRetryForks(set.filter((r) => !r.forecast.wait)),
        });
        return { scenario, disjoint: group(rows.filter((r) => !r.phase)), daily: group(rows), rows };
      }),
    'screen'
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored study directory');
  process.stdout.write(JSON.stringify(reboundForks(process.argv[2]), null, 2) + '\n');
}
