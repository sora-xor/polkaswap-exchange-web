/** Post-score only. Run smart-replacement-forks.ts > forks.json in the pinned replay tree.
 * Reproduce Next without waits, then suppress just one retry on each fresh copy.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import type { BidObservation } from '@/features/bot-trading/latency/observation';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { quotedCredit } from './smart-cadence-audit';
import { targetLabel, type retargetForks } from './smart-retarget-forks';
import { forkOutcome, scoreForks } from './smart-revisit-forks';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { relapseFiles } from './smart-relapse-attribution';
import { withReplacementLedger } from './smart-replacement-ledger';
import type { replacementSale } from './smart-replacement-rule';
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

type Run = Parameters<Parameters<typeof withReplacementLedger>[0]>[0];
type Quote = OpportunityEvent & { calibration?: ReturnType<typeof replacementSale> };
type Account = Parameters<typeof forkOutcome>[0];
type Trace = Account & {
  events: Quote[];
  arm: string;
  panel: 'older' | 'recent';
  phase: number;
  scenario: string;
  history: BidObservation[];
};

type TargetObservation = Parameters<typeof targetLabel>[0];
type FirstOrder = Pick<OpportunityEvent, 'at' | 'input' | 'minimum' | 'fee' | 'side' | 'action'>;
type Receipt = { timestamp: number; fee: string } & ({ reason: string } | { output: string });

/** Follow the first actual submission through expiry independently of the
 * one-day forecast. An absent signature and a pending receipt are distinct.
 */
export function firstReplacementLabel(
  at: number,
  expiry: number,
  held: bigint,
  basis: bigint,
  order: FirstOrder | undefined,
  receipts: readonly Receipt[],
  credit: (hour: number, input: bigint) => bigint
) {
  assert(at < expiry && held > 0n && basis > 0n);
  if (!order) {
    assert.equal(receipts.length, 0);
    return null;
  }
  assert(order.side === 'sell' && order.action === 'submit' && order.at > at && order.at < expiry);
  const hour = (order.at - at) / HOUR,
    input = BigInt(order.input),
    minimum = BigInt(order.minimum),
    fee = BigInt(order.fee);
  assert(Number.isSafeInteger(hour) && input > 0n && input <= held && fee > 0n && minimum > 0n);
  assert.equal(credit(hour, input), minimum);
  const partial = input !== held,
    pending = order.at + HOUR >= expiry;
  assert.equal(receipts.length, Number(!pending));
  const received = pending ? null : credit(hour + 1, input);
  const failed = received !== null && received < minimum;
  const filled = received !== null && !failed;
  if (!pending) {
    const r = receipts[0];
    assert.equal(r.timestamp, order.at + HOUR);
    assert.equal(units(r.fee), fee);
    assert.equal('reason' in r, failed);
    if ('reason' in r) assert.equal(r.reason, 'slippage');
    else assert.equal(units(r.output), received);
  }
  return {
    hour,
    partial,
    pending,
    failed,
    filled,
    profit: filled && !partial && received! > basis + fee,
    minimumXor: xor(minimum),
    inclusionXor: received === null ? null : xor(received),
    feeXor: xor(pending ? 0n : fee),
    shortfallXor: xor(failed ? minimum - received! : 0n),
  };
}

type Label = {
  at: number;
  first: ReturnType<typeof firstReplacementLabel>;
  replacement: ReturnType<typeof replacementSale>['replacement'];
  priorBps: number;
  filled: boolean;
};

/** Grade unconditional events on all supported origins and conditional
 * execution on the same observed signatures for every comparator.
 */
export function scoreReplacements(rows: readonly Label[]) {
  const supported = rows.filter((r) => r.replacement.later.signBps !== null);
  const signed = (r: Label) => !!r.first && r.first.hour <= 24;
  const conditional = (r: Label) => signed(r) && r.replacement.later.fillGivenSignatureBps !== null;
  const blocks = Array.from(Map.groupBy(supported, (r) => r.at).values());
  const grade = (groups: Label[][]) => {
    if (!groups.length) return null;
    const submissions = groups.map((g) => g.filter(conditional)).filter((g) => g.length);
    const score = (get: (r: Label) => number | null, test: (r: Label) => boolean, sample = groups) => {
      if (!sample.length) return null;
      const mean = (f: (r: Label) => number) =>
        sample.reduce((s, g) => s + g.reduce((a, r) => a + f(r), 0) / g.length, 0) / sample.length;
      const p = (r: Label) => {
        const b = get(r);
        assert(b !== null && Number.isSafeInteger(b) && b >= 0 && b <= 10000);
        return b / 10000;
      };
      return {
        observed: mean((r) => Number(test(r))),
        predicted: mean(p),
        brier: mean((r) => (p(r) - Number(test(r))) ** 2),
      };
    };
    const fill = (r: Label) => signed(r) && r.first!.filled;
    return {
      now: score(
        (r) => r.replacement.now.fillBps,
        (r) => r.filled
      ),
      sign: score((r) => r.replacement.later.signBps, signed),
      miss: score(
        (r) => r.replacement.later.missBps,
        (r) => signed(r) && r.first!.failed
      ),
      fill: score((r) => r.replacement.later.fillBps, fill),
      profit: score(
        (r) => r.replacement.later.profitBps,
        (r) => signed(r) && r.first!.profit
      ),
      conditional: score((r) => r.replacement.later.fillGivenSignatureBps, fill, submissions),
      delayed: score((r) => r.replacement.later.lateGivenSignatureBps, fill, submissions),
      carryCurrent: score((r) => r.replacement.now.fillBps, fill, submissions),
      carryRetry: score((r) => r.priorBps, fill, submissions),
    };
  };
  const submitted = supported.filter(signed);
  const counts = (g: Label[]) => ({
    orders: g.length,
    hours: new Set(g.map((r) => r.at)).size,
    filled: g.filter((r) => r.first!.filled).length,
    partial: g.filter((r) => r.first!.partial).length,
    missed: g.filter((r) => r.first!.failed).length,
    pending: g.filter((r) => r.first!.pending).length,
    profitable: g.filter((r) => r.first!.profit).length,
    failedFeesXor: xor(g.reduce((sum, r) => sum + (r.first!.failed ? units(r.first!.feeXor) : 0n), 0n)),
  });
  return {
    quotes: rows.length,
    supported: supported.length,
    hours: blocks.length,
    conditional: submitted.filter(conditional).length,
    day: counts(submitted),
    nextHour: counts(submitted.filter((r) => r.first!.hour === 1)),
    laterInDay: counts(submitted.filter((r) => r.first!.hour > 1)),
    beyondDay: counts(supported.filter((r) => r.first && r.first.hour > 24)),
    never: supported.filter((r) => !r.first).length,
    perOrder: grade(supported.map((r) => [r])),
    perHour: grade(blocks),
    byHour: blocks.map((g) => ({
      utc: new Date(g[0].at).toISOString(),
      orders: g.length,
      scores: grade([g]),
      without: grade(blocks.filter((v) => g !== v)),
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
  const fork = (replacementForkAt: number) => {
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
      replacementForkAt,
      observeReplacement: (v: TargetObservation) => targets.push(v),
    };
    const r = run(market, strategy, PRIOR, PRIOR + HOURS, rates, undefined, options);
    assert.deepEqual(
      events.filter((e) => e.action === 'wait').map((e) => e.at),
      replacementForkAt ? [replacementForkAt] : []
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
    const credit = (k: number, input = held) =>
      quotedCredit(
        'sell',
        input,
        market.xorReserves[j + k] / depth,
        market.tokenReserves[j + k] / depth,
        units(rates.sellSwapFeePercent),
        50n
      );
    assert.equal(credit(0), current.credit);
    const order = alt.events.find((e) => e.at > at);
    const receipts = [...alt.fills, ...alt.failed].filter((f) => (order ? f.quotedAt === order.at : f.timestamp > at));
    const first = firstReplacementLabel(at, t.startMs + HOURS * HOUR, held, basis, order, receipts, credit);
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
        risk: c.value && c.replacement.safer,
        priorBps: c.fillBps,
        replacement: c.replacement,
        first,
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
export function replacementForks() {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const traces: Trace[] = JSON.parse(relapseFiles('', 'next').fills);
  assert(traces.length === 441 && traces.every((t) => t.arm === 'next'));
  const prior = readFileSync('docs/reports/smart-retarget/forks.json');
  assert.equal(
    createHash('sha256').update(prior).digest('hex'),
    '301c9db2a8d4367e9aa47eb82a3c26324d33ebc9777df8871704ad19a5d289d6'
  );
  const fixed: ReturnType<typeof retargetForks> = JSON.parse(prior.toString());
  return withReplacementLedger((run) =>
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
          'obs',
          'forecast',
        ] as const)
          assert.deepEqual(r[key], b[key]);
        return { ...r, priorAllow: b.allow };
      });
      const summarize = (sample: typeof rows) => ({
        all: scoreForks(sample),
        replacement: scoreReplacements(sample),
        wouldWait: scoreReplacements(sample.filter((r) => r.allow)),
        riskOnly: scoreReplacements(sample.filter((r) => r.risk)),
        proposals: scoreForks(sample.filter((r) => r.proposal)),
        vetoes: scoreForks(sample.filter((r) => r.proposal && !r.allow)),
        retained: scoreForks(sample.filter((r) => r.allow)),
        risk: scoreForks(sample.filter((r) => r.risk)),
      });
      return { scenario, primary: summarize(rows.filter((r) => !r.phase)), daily: summarize(rows), rows };
    })
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  console.log(JSON.stringify(replacementForks(), null, 2));
}
