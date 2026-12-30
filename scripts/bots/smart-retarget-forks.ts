/** Post-score only. Run smart-retarget-forks.ts > forks.json in the pinned replay tree.
 * Reproduce Next without waits, then suppress just one retry on each fresh copy.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import type { BidObservation } from '@/features/bot-trading/latency/observation';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { quotedCredit } from './smart-cadence-audit';
import { forkOutcome, scoreForks, type revisitForks } from './smart-revisit-forks';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { relapseFiles } from './smart-relapse-attribution';
import { withRetargetLedger } from './smart-retarget-ledger';
import type { retargetSale } from './smart-retarget-rule';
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

type Run = Parameters<Parameters<typeof withRetargetLedger>[0]>[0];
type Quote = OpportunityEvent & { calibration?: ReturnType<typeof retargetSale> };
type Account = Parameters<typeof forkOutcome>[0];
type Trace = Account & {
  events: Quote[];
  arm: string;
  panel: 'older' | 'recent';
  phase: number;
  scenario: string;
  history: BidObservation[];
};

type TargetObservation = {
  at: number;
  raw: bigint;
  hurdle: bigint;
  credit: bigint;
  blocked: boolean;
  partial: boolean;
};

/** Reference labels are recorded by the original whole-lot policy, including
 * rejected quotes. Reprice settlement independently of the signing decision.
 */
export function targetLabel(
  current: TargetObservation,
  next: TargetObservation | undefined,
  credit: bigint,
  receipt: bigint,
  sign: boolean,
  fill: boolean
) {
  assert(current.raw >= current.hurdle && current.credit >= current.hurdle && !current.partial && !current.blocked);
  assert(credit >= 0n && receipt >= 0n);
  if (next) assert(next.at === current.at + HOUR && next.raw >= next.hurdle);
  const full = next && !next.partial ? next : undefined;
  if (full) assert.equal(full.credit, credit);
  assert.equal(sign, !!full && !full.blocked && credit >= full.hurdle);
  assert.equal(fill, sign && receipt >= credit);
  return {
    raw: full ? String(full.raw) : null,
    hurdle: full ? String(full.hurdle) : null,
    currentCredit: String(current.credit),
    credit: String(credit),
    receipt: String(receipt),
    rawUp: full ? full.raw > current.raw : null,
    rawDown: full ? full.raw < current.raw : null,
    up: full ? full.hurdle > current.hurdle : null,
    down: full ? full.hurdle < current.hurdle : null,
    sign,
    fill,
    partial: !!next?.partial,
    blocked: !!next?.blocked,
    clearedOld: !!full && !full.blocked && credit >= current.hurdle,
  };
}

type Label = { at: number; obs: ReturnType<typeof targetLabel>; forecast: ReturnType<typeof retargetSale>['forecast'] };

/** Compute mean absolute errors as exact XOR amounts. Average over each
 * hour before averaging across hours. Only probability scores use floats.
 */
export function scoreTargets(rows: readonly Label[]) {
  const eligible = rows.filter((r) => r.forecast.next);
  const grade = (groups: Label[][]) => {
    if (!groups.length) return null;
    const targets = groups.map((g) => g.filter((r) => r.obs.raw !== null)).filter((g) => g.length);
    const avg = (f: (r: Label) => number, blocks = groups) =>
      blocks.length ? blocks.reduce((s, g) => s + g.reduce((v, r) => v + f(r), 0) / g.length, 0) / blocks.length : null;
    const mae = (get: (r: Label) => bigint, blocks: Label[][]) => {
      const abs = (v: bigint) => (v < 0n ? -v : v);
      return blocks.length
        ? xor(
            blocks.reduce((s, g) => s + g.reduce((v, r) => v + abs(get(r)), 0n) / BigInt(g.length), 0n) /
              BigInt(blocks.length)
          )
        : null;
    };
    const score = (
      key: 'sign' | 'fill' | 'up' | 'down' | 'rawUp' | 'rawDown',
      p:
        | 'signBps'
        | 'fillBps'
        | 'fixedSignBps'
        | 'fixedFillBps'
        | 'delayedFillBps'
        | 'upBps'
        | 'downBps'
        | 'rawUpBps'
        | 'rawDownBps'
    ) => {
      const blocks = key === 'sign' || key === 'fill' ? groups : targets;
      return {
        observed: avg((r) => Number(r.obs[key]), blocks),
        predicted: avg((r) => r.forecast.next![p] / 10000, blocks),
        brier: avg((r) => (r.forecast.next![p] / 10000 - Number(r.obs[key])) ** 2, blocks),
      };
    };
    return {
      rawUp: score('rawUp', 'rawUpBps'),
      rawDown: score('rawDown', 'rawDownBps'),
      up: score('up', 'upBps'),
      down: score('down', 'downBps'),
      sign: score('sign', 'signBps'),
      fixedSign: score('sign', 'fixedSignBps'),
      fill: score('fill', 'fillBps'),
      fixedFill: score('fill', 'fixedFillBps'),
      oneHourFill: score('fill', 'delayedFillBps'),
      maeXor: {
        raw: mae((r) => BigInt(r.forecast.next!.meanRaw) - BigInt(r.obs.raw!), targets),
        unchangedRaw: mae((r) => BigInt(r.forecast.scheduled) - BigInt(r.obs.raw!), targets),
        hurdle: mae((r) => BigInt(r.forecast.next!.meanHurdle) - BigInt(r.obs.hurdle!), targets),
        unchangedHurdle: mae((r) => BigInt(r.forecast.current) - BigInt(r.obs.hurdle!), targets),
        credit: mae((r) => BigInt(r.forecast.next!.meanCredit) - BigInt(r.obs.credit), groups),
        delayedCredit: mae((r) => BigInt(r.forecast.next!.meanDelayedCredit) - BigInt(r.obs.receipt), groups),
        // Post-score persistence checks. Both horizons start at the retry, before the replacement is known.
        unchangedCredit: mae((r) => BigInt(r.obs.currentCredit) - BigInt(r.obs.credit), groups),
        unchangedDelayedCredit: mae((r) => BigInt(r.obs.currentCredit) - BigInt(r.obs.receipt), groups),
        settlementMove: mae(
          (r) =>
            BigInt(r.forecast.next!.meanDelayedCredit) -
            BigInt(r.forecast.next!.meanCredit) -
            (BigInt(r.obs.receipt) - BigInt(r.obs.credit)),
          groups
        ),
        zeroSettlementMove: mae((r) => BigInt(r.obs.receipt) - BigInt(r.obs.credit), groups),
      },
    };
  };
  const groups = Array.from(Map.groupBy(eligible, (r) => r.at).values());
  return {
    quotes: rows.length,
    supported: eligible.length,
    hours: groups.length,
    whole: eligible.filter((r) => r.obs.raw !== null).length,
    raised: eligible.filter((r) => r.obs.up).length,
    lowered: eligible.filter((r) => r.obs.down).length,
    blockedByRise: eligible.filter((r) => r.obs.clearedOld && !r.obs.sign).length,
    signed: eligible.filter((r) => r.obs.sign).length,
    filled: eligible.filter((r) => r.obs.fill).length,
    perOrder: grade(eligible.map((r) => [r])),
    perHour: grade(groups),
    byHour: groups.map((g) => ({
      utc: new Date(g[0].at).toISOString(),
      orders: g.length,
      scores: grade([g]),
      without: grade(groups.filter((b) => b !== g)),
    })),
  };
}

/** The fork flag changes the unsigned decision only. Check all original
 * receipts, prior decisions, signed terms and the unmodified forecast.
 */
function replayForks(
  run: Run,
  t: Trace,
  panel: Parameters<Run>[0],
  rates: Parameters<Run>[4] & { sellSwapFeePercent: string }
) {
  const strategy = validationCandidate('smart-v22');
  const index = panel.timestamps.indexOf(t.startMs);
  assert(index >= PRIOR && index + HOURS <= panel.timestamps.length);
  const market = boundedMarket(panel, index - PRIOR, index + HOURS);
  const review = launchReview(boundedMarket(panel, index - PRIOR, index + 1), strategy, rates);
  assert.equal(review.rejection, undefined);
  const fork = (retargetForkAt: number) => {
    const targets: TargetObservation[] = [];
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
      retargetForkAt,
      observeRetarget: (v: TargetObservation) => targets.push(v),
    };
    const r = run(market, strategy, PRIOR, PRIOR + HOURS, rates, undefined, options);
    assert.deepEqual(
      events.filter((e) => e.action === 'wait').map((e) => e.at),
      retargetForkAt ? [retargetForkAt] : []
    );
    return { startMs: t.startMs, events, targets, fills: r.fills, failed: r.failedFills ?? [] };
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
    const current = baseline.targets.find((x) => x.at === at);
    assert(current && !current.partial && !current.blocked);
    assert.equal(String(current.raw), c.forecast.scheduled);
    assert.equal(String(current.hurdle), c.forecast.current);
    assert.equal(String(current.credit), event.minimum);
    assert.deepEqual(
      alt.targets.filter((x) => x.at <= at),
      baseline.targets.filter((x) => x.at <= at)
    );
    const j = market.timestamps.indexOf(at);
    assert(j >= PRIOR && market.timestamps[j + 2] === at + 2 * HOUR);
    const depth = t.scenario === 'delayHalf' ? 2n : 1n;
    const credit = (k: number) =>
      quotedCredit(
        'sell',
        held,
        market.xorReserves[j + k] / depth,
        market.tokenReserves[j + k] / depth,
        units(rates.sellSwapFeePercent),
        50n
      );
    assert.equal(credit(0), current.credit);
    const next = alt.targets.find((x) => x.at === at + HOUR);
    const signed = alt.events.find((e) => e.at === at + HOUR);
    const whole = signed?.side === 'sell' && BigInt(signed.input) === held;
    const filled = alt.fills.some((f) => f.quotedAt === at + HOUR && units(f.input) === held);
    const obs = targetLabel(current, next, credit(1), credit(2), whole, filled);
    assert.equal(
      baseline.fills.some((r) => r.quotedAt === at),
      credit(1) >= current.credit
    );
    if (whole) assert.equal(signed!.minimum, String(credit(1)));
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
        obs,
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
export function retargetForks() {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const traces: Trace[] = JSON.parse(relapseFiles('', 'next').fills);
  assert(traces.length === 441 && traces.every((t) => t.arm === 'next'));
  const prior = readFileSync('docs/reports/smart-revisit/forks.json');
  assert.equal(
    createHash('sha256').update(prior).digest('hex'),
    '1bda0d03a00adf14a477f6510ee10b15e0e0d50891d8c737f6d3756308391398'
  );
  const fixed: ReturnType<typeof revisitForks> = JSON.parse(prior.toString());
  return withRetargetLedger((run) =>
    ['delay', 'delayHalf'].map((scenario) => {
      const selected = traces.filter((t) => t.scenario === scenario);
      assert(selected.length === 117 && new Set(selected.map((t) => t.startMs)).size === 117);
      assert.equal(selected.filter((t) => !t.phase).length, 10);
      const original = fixed.find((x) => x.scenario === scenario)!.rows;
      const branches = selected.flatMap((t) => replayForks(run, t, panels[t.panel], rates));
      assert.equal(branches.length, original.length);
      const rows = branches.map((r, i) => {
        const b = original[i];
        for (const key of [
          'startMs',
          'at',
          'phase',
          'filled',
          'proposal',
          'sign',
          'skip',
          'remainingHours',
          'deltaXor',
        ] as const)
          assert.deepEqual(r[key], b[key]);
        assert.deepEqual(r.forecast.indices, b.forecast.indices);
        return { ...r, priorNowBps: b.nowBps, priorLaterBps: b.laterBps, priorAllow: b.allow };
      });
      const summarize = (sample: typeof rows) => ({
        all: scoreForks(sample),
        fixed: scoreForks(sample.map((r) => ({ ...r, nowBps: r.priorNowBps, laterBps: r.priorLaterBps }))),
        targets: scoreTargets(sample),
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
  console.log(JSON.stringify(retargetForks(), null, 2));
}
