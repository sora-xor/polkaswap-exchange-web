/**
 * Descriptive post-score forks only. Keep each actual grant's entry and receipt history,
 * then require one extra network fee of net gain on ordinary profitable first-lot exits.
 * node --import tsx scripts/bots/smart-window-premium.ts STUDY > STUDY/premium.json
 */
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { QuantReplay } from '@/features/bot-trading/quant-loop';
import { executionResult } from './smart-execution';
import { GrantHistory } from './smart-latency-history';
import type { OpportunityReplay } from './smart-opportunity-ledger';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { applyStudyPatch } from './smart-sizing-validation';
import {
  boundedMarket,
  calendar,
  HOUR,
  HOURS,
  panelDigest,
  PRIOR,
  units,
  validationCandidate,
  xor,
} from './smart-validation-replay';
import { windowFiles } from './smart-window-attribution';
import { windowSources } from './smart-window-ledger';
import { MODES, type WindowMode } from './smart-window-validation';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

const arms = ['screen', ...MODES] as const;
const clocks = ['delay', 'delayHalf'] as const;
type Arm = (typeof arms)[number];
type Trace = {
  arm: Arm;
  startMs: number;
  scenario: (typeof clocks)[number];
  panel: string;
  phase: number;
  fills: QuantReplay['fills'];
  failed: NonNullable<QuantReplay['failedFills']>;
  history: ReturnType<GrantHistory['open']>['history'];
  events: OpportunityEvent[];
  decisions: { action: string; admitted: boolean; at: number; window?: { mode: WindowMode; add: boolean } }[];
};
type Sale = {
  at: number;
  trades: number;
  input: bigint;
  tokens: bigint;
  fee: bigint;
  minimum: bigint;
  basis: bigint;
  protectedExit: boolean;
  remainingMs: number;
};
type Hook = (s: Sale) => boolean;

/** Only an executable first-lot sale may be delayed. The quoted minimum already includes
 * pool fees and slippage. Basis includes the purchase fee and all prior paid failures.
 */
export function premiumOffer(s: Sale) {
  if (s.protectedExit || s.trades !== 1 || s.input !== s.tokens || s.remainingMs <= 6 * HOUR) return;
  assert(s.fee > 0n && s.input > 0n && s.basis > 0n);
  const net = s.minimum - s.basis - s.fee;
  if (net <= 0n) return;
  return {
    at: s.at,
    minimumXor: xor(s.minimum),
    basisXor: xor(s.basis),
    feeXor: xor(s.fee),
    netXor: xor(net),
    marginal: net < s.fee,
  };
}

/** The sole diagnostic change runs after every existing guard and before any inclusion lookup. */
export function premiumSource(source: string) {
  const anchor = 'const wait = !scenario?.windowMode && !!score && scenario?.auditFlipAt === at;';
  assert.equal(source.split(anchor).length, 2, 'Unexpected Window engine');
  return source.replace(
    anchor,
    `const wait = side === 'sell' && scenario?.premium({
      at, trades, input, tokens, fee, minimum, basis, protectedExit, remainingMs: expiresAt - at
    });`
  );
}

/** Reconstruct exactly the pinned study layers in a private directory, never patch the shared engine. */
function withEngine<T>(work: (run: OpportunityReplay) => T) {
  const pins = windowSources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'window-premium-')));
  try {
    const root = 'src/features/bot-trading';
    for (const file of readdirSync(root)) if (file.endsWith('.ts')) copyFileSync(join(root, file), join(dir, file));
    const study = 'smart-cadence-study.ts';
    copyFileSync(join('scripts/bots', study), join(dir, study));
    const layers = [
      'opportunity-study',
      'opportunity-ledger',
      'continuation-ledger',
      'speed-ledger',
      'opening-ledger',
      'trapped-ledger',
      'trapped-study',
      'recovery-ledger',
      'recovery-study',
      'anchor-ledger',
      'timing-ledger',
      'patience-ledger',
      'resilience-ledger',
      'arrival-ledger',
      'tempo-ledger',
      'latency-ledger',
      'margin-ledger',
      'confirm-ledger',
      'wait-ledger',
      'recheck-ledger',
      'unwind-ledger',
      'sizing-ledger',
      'qualified-ledger',
      'survival-ledger',
      'passage-ledger',
      'window-ledger',
    ];
    for (const layer of layers) applyStudyPatch(dir, layer, pins);
    const file = join(dir, 'quant-loop.ts');
    writeFileSync(file, premiumSource(readFileSync(file, 'utf8')));
    const result = work(createRequire(import.meta.url)(file).replayQuantCandidate);
    assert.deepEqual(windowSources(), pins);
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Count actual receipts, with open spells censored at the exclusive grant expiry.
 * Report the first position separately from later business in the same account.
 */
export function premiumMetrics(startMs: number, replay: QuantReplay) {
  const r = executionResult(replay);
  const end = startMs + HOURS * HOUR;
  const failures = replay.failedFills ?? [];
  const exits = replay.fills.filter((f) => f.side === 'sell' && !f.partial);
  const buys = replay.fills.filter((f) => f.side === 'buy');
  const first = exits[0]?.timestamp ?? end;
  const receipts = [...replay.fills, ...failures];
  const firstReceipts = receipts.filter((f) => f.timestamp <= first);
  const firstFailures = failures.filter((f) => f.timestamp <= first);
  const network = receipts.reduce((sum, f) => sum + units(f.fee), 0n);
  const cost = firstReceipts.reduce(
    (sum, f) => sum + units(f.fee) + ('swapFeeXor' in f ? units(f.swapFeeXor!) : 0n),
    0n
  );
  const firstCash = firstReceipts.reduce(
    (sum, f) => sum - units(f.fee) + ('reason' in f ? 0n : f.side === 'buy' ? -units(f.input) : units(f.output)),
    0n
  );
  if (exits[0]) assert.equal(firstCash, units(exits[0].roundTripNetXor!));
  else assert.equal(firstCash, r.cash);
  assert.equal(buys.length, exits.length + Number(r.unsold));
  return {
    firstBuyAt: buys[0]?.timestamp ?? null,
    firstCloseAt: exits[0]?.timestamp ?? null,
    firstHours: buys.length ? (first - buys[0].timestamp) / HOUR : null,
    firstOpen: !!buys.length && !exits.length,
    firstCashXor: xor(firstCash),
    firstFeesXor: xor(cost),
    firstFailures: firstFailures.length,
    firstFailedSales: firstFailures.filter((f) => f.side === 'sell').length,
    holdingHours: buys.reduce((sum, b, i) => sum + ((exits[i]?.timestamp ?? end) - b.timestamp) / HOUR, 0),
    cashXor: xor(r.cash),
    markedXor: xor(r.marked),
    feesXor: xor(r.fees),
    networkFeesXor: xor(network),
    poolFeesXor: xor(r.fees - network),
    failedFeesXor: replay.failedFeesXor ?? '0',
    fills: r.fills,
    completed: exits.length,
    losing: r.losses,
    failures: r.failures,
    failedSales: failures.filter((f) => f.side === 'sell').length,
    open: r.unsold,
    pending: r.pending,
    drawdownBps: Number(r.drawdown),
  };
}

type Branch = { events: OpportunityEvent[]; replay: QuantReplay };
/** Check the entire original trace and the common prefix of the alternative before taking differences. */
export function premiumPair(trace: Trace, run: (hook: Hook) => Branch) {
  const { arm, startMs, scenario, phase, panel } = trace;
  type Offer = NonNullable<ReturnType<typeof premiumOffer>>;
  const branch = (premium: boolean) => {
    const offers: Offer[] = [];
    const { replay, events } = run((s) => {
      const offer = premiumOffer(s);
      if (offer) offers.push(offer);
      return premium && !!offer?.marginal;
    });
    const waits = events.filter((e) => e.action === 'wait');
    assert.deepEqual(
      waits.map((e) => e.at),
      offers.filter((e) => premium && e.marginal).map((e) => e.at)
    );
    return { replay, events, offers, waits, metrics: premiumMetrics(startMs, replay) };
  };
  const prior = branch(false);
  const archived = (value: unknown) => JSON.parse(JSON.stringify(value));
  assert.deepEqual(archived(prior.events), trace.events, 'Changed original submissions');
  assert.deepEqual(archived(prior.replay.fills), trace.fills, 'Changed original fills');
  assert.deepEqual(archived(prior.replay.failedFills ?? []), trace.failed, 'Changed original failures');
  const marginal = prior.offers.find((s) => s.marginal);
  const next = marginal ? branch(true) : prior;
  if (marginal) {
    const at = marginal.at;
    assert.equal(next.waits[0]?.at, at, 'Wrong first deferral');
    const index = prior.events.findIndex((e) => e.at === at);
    assert(index >= 0);
    assert.deepEqual(next.events.slice(0, index), prior.events.slice(0, index));
    assert.deepEqual(next.events[index], { ...prior.events[index], action: 'wait' });
    assert.equal(next.metrics.firstBuyAt, prior.metrics.firstBuyAt);
    for (const e of next.waits)
      assert(![...next.replay.fills, ...(next.replay.failedFills ?? [])].some((f) => f.quotedAt === e.at));
  }
  const original = prior.metrics,
    premium = next.metrics;
  return {
    arm,
    scenario,
    startMs,
    phase,
    panel,
    firstBidAt: trace.events[0]?.at ?? null,
    firstEligible: prior.offers[0] ?? null,
    firstDeferred: marginal ?? null,
    deferred: next.waits.map((e) => e.at),
    original,
    premium,
    cashDeltaXor: xor(units(premium.cashXor) - units(original.cashXor)),
  };
}
type Pair = ReturnType<typeof premiumPair>;

/** Daily accounts overlap. Totals are descriptive within one policy and one clock only. */
export function premiumSummary(pairs: Pair[]) {
  const totals = (key: 'original' | 'premium') => {
    const rows = pairs.map((p) => p[key]);
    const sum = (k: keyof Pair['original']) => rows.reduce((s, r) => s + Number(r[k]), 0);
    const amount = (
      k:
        | 'cashXor'
        | 'markedXor'
        | 'firstCashXor'
        | 'firstFeesXor'
        | 'feesXor'
        | 'networkFeesXor'
        | 'poolFeesXor'
        | 'failedFeesXor'
    ) => xor(rows.reduce((s, r) => s + units(r[k]), 0n));
    return {
      firstClosed: rows.filter((r) => r.firstCloseAt !== null).length,
      firstOpen: sum('firstOpen'),
      firstHours: sum('firstHours'),
      firstCashXor: amount('firstCashXor'),
      firstFeesXor: amount('firstFeesXor'),
      firstFailures: sum('firstFailures'),
      firstFailedSales: sum('firstFailedSales'),
      cashXor: amount('cashXor'),
      markedXor: amount('markedXor'),
      feesXor: amount('feesXor'),
      networkFeesXor: amount('networkFeesXor'),
      poolFeesXor: amount('poolFeesXor'),
      failedFeesXor: amount('failedFeesXor'),
      holdingHours: sum('holdingHours'),
      fills: sum('fills'),
      completed: sum('completed'),
      losing: sum('losing'),
      failures: sum('failures'),
      failedSales: sum('failedSales'),
      open: sum('open'),
      pending: sum('pending'),
      worstDrawdownBps: Math.max(0, ...rows.map((r) => r.drawdownBps)),
    };
  };
  const original = totals('original'),
    premium = totals('premium');
  return {
    accounts: pairs.length,
    bought: pairs.filter((p) => p.original.firstBuyAt !== null).length,
    eligible: pairs.filter((p) => p.firstEligible).length,
    deferred: pairs.filter((p) => p.firstDeferred).length,
    skippedQuotes: pairs.reduce((n, p) => n + p.deferred.length, 0),
    quoteHours: new Set(pairs.flatMap((p) => p.deferred)).size,
    better: pairs.filter((p) => units(p.cashDeltaXor) > 0n).length,
    worse: pairs.filter((p) => units(p.cashDeltaXor) < 0n).length,
    cashDeltaXor: xor(units(premium.cashXor) - units(original.cashXor)),
    original,
    premium,
  };
}

/** Only Screen and actually added Window bids receive forks. Carry the original arm's own
 * finalized observations through every approval, including orders outside that subset.
 */
export function windowPremium(dir: string) {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const strategy = validationCandidate('smart-v22');
  const pairs = withEngine((run) =>
    arms.flatMap((arm) => {
      const { csv, fills } = windowFiles(dir, arm, readFileSync);
      const traces: Trace[] = JSON.parse(fills);
      const grants = new Set(csv.trimEnd().split('\n').slice(1));
      const histories = new GrantHistory();
      const output: Pair[] = [];
      let n = 0;
      for (const [panel, source] of Object.entries({ older, recent })) {
        for (const { index, phase } of calendar(source)) {
          const check = launchReview(boundedMarket(source, index - PRIOR, index + 1), strategy, rates);
          if (check.rejection !== undefined) continue;
          const market = boundedMarket(source, index - PRIOR, index + HOURS);
          const startMs = source.timestamps[index];
          for (const scenario of clocks) {
            const matching = traces.filter((t) => t.scenario === scenario && t.startMs === startMs);
            assert.equal(matching.length, 1, 'Missing or duplicate approval');
            const [trace] = matching;
            assert(trace.arm === arm && trace.panel === panel && trace.phase === phase);
            n++;
            const state = histories.open(panel, phase, scenario, startMs);
            assert.deepEqual(state.history, trace.history, 'Changed receipt history');
            state.close({ fills: trace.fills, failedFills: trace.failed });
            const added = trace.decisions.find((d) => d.action === 'opening' && d.admitted && d.window?.add);
            if (arm !== 'screen' && !added) continue;
            if (added) assert(added.window?.mode === arm && added.at === trace.events[0]?.at);
            const pair = premiumPair(trace, (premium) => {
              const events: OpportunityEvent[] = [];
              const flags = {
                patience: true,
                entryMode: 'recheck',
                unwindMode: 'screen',
                windowMode: arm === 'screen' ? undefined : arm,
                production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: 60 },
                fillSlippageBps: 50n,
                exitDepthPercent: scenario === 'delayHalf' ? 50n : 100n,
                impactLimit: BigInt(check.impactLimit),
                opportunity: true,
                conservativeMarks: true,
                bidObservations: state.history,
                observeOpportunity: (e: OpportunityEvent) => events.push(e),
                premium,
              } as const;
              const replay = run(market, strategy, PRIOR, PRIOR + HOURS, rates, undefined, flags);
              return { events, replay };
            });
            const r = pair.original;
            const row = [
              new Date(startMs).toISOString(),
              panel,
              phase,
              scenario,
              arm,
              'accepted',
              r.cashXor,
              r.markedXor,
              r.feesXor,
              r.drawdownBps,
              r.fills,
              r.losing,
              r.open,
              r.failures,
              r.pending,
            ].join();
            assert(grants.has(row), 'Original grant changed');
            output.push(pair);
          }
        }
      }
      assert.equal(n, 234);
      assert.equal(traces.filter((t) => clocks.includes(t.scenario)).length, n);
      return output;
    })
  );
  const summary = arms.flatMap((arm) =>
    clocks.flatMap((scenario) =>
      [false, true].map((daily) => {
        const rows = pairs.filter((p) => p.arm === arm && p.scenario === scenario && (daily || !p.phase));
        if (arm === 'screen') assert.equal(rows.length, daily ? 117 : 10);
        return {
          arm,
          scenario,
          daily,
          all: premiumSummary(rows),
          marginalFirst: premiumSummary(rows.filter((p) => p.firstEligible?.marginal)),
          affected: premiumSummary(rows.filter((p) => p.firstDeferred)),
        };
      })
    )
  );
  return { summary, pairs };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored study directory');
  process.stdout.write(JSON.stringify(windowPremium(process.argv[2]), null, 2) + '\n');
}
