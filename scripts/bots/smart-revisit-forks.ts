/** Post-score only. Run smart-revisit-forks.ts > forks.json in the pinned replay tree.
 * Reproduce Next without waits, then suppress just one retry on each fresh copy.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import type { BidObservation } from '@/features/bot-trading/latency/observation';
import { saleAfterWait } from './smart-calibrate-exits';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { relapseFiles } from './smart-relapse-attribution';
import { withRevisitLedger } from './smart-revisit-ledger';
import type { revisitSale } from './smart-revisit-rule';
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

type Run = Parameters<Parameters<typeof withRevisitLedger>[0]>[0];
type Quote = OpportunityEvent & { calibration?: ReturnType<typeof revisitSale> };
type Account = Parameters<typeof saleAfterWait>[0];
type Trace = Account & {
  events: Quote[];
  arm: string;
  panel: 'older' | 'recent';
  phase: number;
  scenario: string;
  history: BidObservation[];
};

/** Include the order signed now in the first branch. On this fixed one-hour
 * schedule the prior hour is the last possible earlier receipt. Cash is for
 * this lot only, including all paid misses through its final disposition.
 */
export function forkOutcome(t: Account, at: number, basis: bigint, held: bigint, wait: boolean) {
  const receipts = [...t.fills, ...t.failed].filter((r) => r.quotedAt === at);
  assert.equal(receipts.length, Number(!wait));
  if (!wait) assert(receipts[0].side === 'sell' && receipts[0].timestamp === at + HOUR);
  const result = saleAfterWait(t, wait ? at : at - HOUR, basis, held);
  const hours = ((result.close ?? t.startMs + HOURS * HOUR) - at) / HOUR;
  assert(hours > 0 && hours === result.hoursToCloseOrExpiry - Number(!wait));
  const cash = units(result.cashXor);
  const outcome = result.close === null ? 'open' : cash > 0n ? 'profit' : cash < 0n ? 'loss' : 'flat';
  return { ...result, hoursToCloseOrExpiry: hours, outcome };
}

type Outcome = ReturnType<typeof forkOutcome>;
type Row = {
  at: number;
  sign: Outcome;
  skip: Outcome;
  nowBps: number | null;
  laterBps: number | null;
  proposal: boolean;
  allow: boolean;
  filled: boolean;
};

/** Give each quote hour a single vote, with an order-weighted comparison.
 * The common forecast comparator uses the predicted chance of eventual profit
 * if submitted now, evaluated against the same skipped-sale labels.
 */
export function scoreForks(rows: readonly Row[]) {
  const groups = Array.from(Map.groupBy(rows, (r) => r.at).values());
  const supported = rows.filter((r) => r.laterBps !== null);
  for (const r of rows) {
    assert((r.laterBps === null) === (r.nowBps === null));
    for (const b of [r.laterBps, r.nowBps]) assert(b === null || (Number.isSafeInteger(b) && b >= 0 && b <= 10000));
    assert(!r.allow || r.proposal);
  }
  const score = (blocks: Row[][]) => {
    if (!blocks.length) return null;
    const mean = (f: (r: Row) => number) =>
      blocks.reduce((s, g) => s + g.reduce((n, r) => n + f(r), 0) / g.length, 0) / blocks.length;
    const profit = (o: Outcome) => Number(o.outcome === 'profit');
    return {
      sign: mean((r) => profit(r.sign)),
      skip: mean((r) => profit(r.skip)),
      predictedSign: mean((r) => r.nowBps! / 10000),
      predictedSkip: mean((r) => r.laterBps! / 10000),
      signBrier: mean((r) => (r.nowBps! / 10000 - profit(r.sign)) ** 2),
      skipBrier: mean((r) => (r.laterBps! / 10000 - profit(r.skip)) ** 2),
      sameAsSignBrier: mean((r) => (r.nowBps! / 10000 - profit(r.skip)) ** 2),
      certainRecoveryBrier: mean((r) => 1 - profit(r.skip)),
      lost: mean((r) => profit(r.sign) * (1 - profit(r.skip))),
      rescued: mean((r) => profit(r.skip) * (1 - profit(r.sign))),
    };
  };
  const describe = (side: 'sign' | 'skip') => {
    const all = rows.map((r) => r[side]);
    const count = (v: string) => all.filter((o) => o.outcome === v).length;
    return {
      profit: count('profit'),
      loss: count('loss'),
      flat: count('flat'),
      open: count('open'),
      failed: all.reduce((s, r) => s + r.failures, 0),
      failedFeesXor: xor(all.reduce((s, r) => s + units(r.failedFeesXor), 0n)),
      cashXor: xor(all.reduce((s, r) => s + units(r.cashXor), 0n)),
      meanHoursToCloseOrExpiry: all.length ? all.reduce((s, r) => s + r.hoursToCloseOrExpiry, 0) / all.length : null,
    };
  };
  const gain = (sample: readonly Row[]) =>
    sample.reduce((s, r) => s + units(r.skip.cashXor) - units(r.sign.cashXor), 0n);
  const total = gain(rows);
  return {
    quotes: rows.length,
    hours: groups.length,
    unsupported: rows.length - supported.length,
    wouldFill: rows.filter((r) => r.filled).length,
    sign: describe('sign'),
    skip: describe('skip'),
    skipMinusSignXor: xor(total),
    perOrder: score(supported.map((r) => [r])),
    perHour: score([...Map.groupBy(supported, (r) => r.at).values()]),
    byHour: groups.map((g) => ({
      hour: new Date(g[0].at).toISOString(),
      orders: g.length,
      skipMinusSignXor: xor(gain(g)),
      withoutHourXor: xor(total - gain(g)),
      probabilities: score([g.filter((r) => r.laterBps !== null)].filter((b) => b.length)),
    })),
  };
}

/** The fork flag changes the unsigned decision only. Check all original
 * receipts, prior decisions, signed terms and the unmodified forecast.
 */
function replayForks(run: Run, t: Trace, panel: Parameters<Run>[0], rates: Parameters<Run>[4]) {
  const strategy = validationCandidate('smart-v22');
  const index = panel.timestamps.indexOf(t.startMs);
  assert(index >= PRIOR && index + HOURS <= panel.timestamps.length);
  const market = boundedMarket(panel, index - PRIOR, index + HOURS);
  const review = launchReview(boundedMarket(panel, index - PRIOR, index + 1), strategy, rates);
  assert.equal(review.rejection, undefined);
  const fork = (revisitForkAt: number) => {
    const events: Quote[] = [];
    const options = {
      production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: 60 } as const,
      fillSlippageBps: 50n,
      exitDepthPercent: t.scenario === 'delayHalf' ? 50n : 100n,
      impactLimit: BigInt(review.impactLimit),
      opportunity: true,
      conservativeMarks: true,
      bidObservations: t.history,
      observeOpportunity: (e: OpportunityEvent) => events.push(e),
      revisitForkAt,
    };
    const r = run(market, strategy, PRIOR, PRIOR + HOURS, rates, undefined, options);
    assert.deepEqual(
      events.filter((e) => e.action === 'wait').map((e) => e.at),
      revisitForkAt ? [revisitForkAt] : []
    );
    return { startMs: t.startMs, events, fills: r.fills, failed: r.failedFills ?? [] };
  };
  const baseline = fork(0);
  const serial = (v: unknown) => JSON.parse(JSON.stringify(v));
  assert.deepEqual(serial(baseline.fills), t.fills);
  assert.deepEqual(serial(baseline.failed), t.failed);
  assert.deepEqual(serial(baseline.events.map((e) => ({ ...e, calibration: undefined }))), t.events);
  return baseline.events.flatMap((event, i) => {
    const c = event.calibration;
    if (!c) return [];
    const { at } = event;
    assert(!c.previousWait && event.side === 'sell' && event.action === 'submit');
    const alt = fork(at);
    assert.deepEqual(alt.events.slice(0, i), baseline.events.slice(0, i));
    assert.deepEqual(alt.events[i], { ...event, action: 'wait' });
    for (const field of ['fills', 'failed'] as const) {
      assert.deepEqual(
        alt[field].filter((r) => r.timestamp <= at),
        baseline[field].filter((r) => r.timestamp <= at)
      );
    }
    const held = BigInt(event.input),
      basis = BigInt(c.feeBasis);
    const sign = forkOutcome(baseline, at, basis, held, false),
      skip = forkOutcome(alt, at, basis, held, true);
    const { now, later } = c.forecast;
    return [
      {
        startMs: t.startMs,
        phase: t.phase,
        at,
        quoteUtc: new Date(at).toISOString(),
        misses: c.misses,
        filled: baseline.fills.some((f) => f.quotedAt === at),
        proposal: c.value,
        allow: c.wait,
        odds: c.value && c.forecast.majority,
        paths: c.forecast.indices.length,
        remainingHours: c.forecast.remainingMs / HOUR,
        nowBps: now?.profitableBps ?? null,
        laterBps: later?.profitableBps ?? null,
        forecast: c.forecast,
        sign,
        skip,
        deltaXor: xor(units(skip.cashXor) - units(sign.cashXor)),
      },
    ];
  });
}

/** Filter only after generating all labels. Alternative forks of one lot
 * are mutually exclusive. Their sums are diagnostics, never portfolio results.
 */
export function revisitForks() {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const traces: Trace[] = JSON.parse(relapseFiles('', 'next').fills);
  assert(traces.length === 441 && traces.every((t) => t.arm === 'next'));
  return withRevisitLedger((run) =>
    ['delay', 'delayHalf'].map((scenario) => {
      const selected = traces.filter((t) => t.scenario === scenario);
      assert(selected.length === 117 && new Set(selected.map((t) => t.startMs)).size === 117);
      assert.equal(selected.filter((t) => !t.phase).length, 10);
      const rows = selected.flatMap((t) => replayForks(run, t, panels[t.panel], rates));
      const summarize = (sample: typeof rows) => ({
        all: scoreForks(sample),
        proposals: scoreForks(sample.filter((r) => r.proposal)),
        vetoes: scoreForks(sample.filter((r) => r.proposal && !r.allow)),
        retained: scoreForks(sample.filter((r) => r.allow)),
        odds: scoreForks(sample.filter((r) => r.odds)),
      });
      return { scenario, primary: summarize(rows.filter((r) => !r.phase)), daily: summarize(rows), rows };
    })
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  console.log(JSON.stringify(revisitForks(), null, 2));
}
