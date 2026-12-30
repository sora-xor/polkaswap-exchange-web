/**
 * Post-score only. One unsigned Screen proposal per independent paper fork. Nothing from a
 * fork is carried into a later grant. Run in the same private snapshot as the scored study.
 * node --import tsx scripts/bots/smart-joint-forks.ts STUDY > STUDY/forks.json
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { QuantReplay } from '@/features/bot-trading/quant-loop';
import { firstCash } from './smart-bid-access';
import { executionResult } from './smart-execution';
import { jointFiles } from './smart-joint-attribution';
import { auditJoint, gradeJoint } from './smart-joint-forecast';
import { jointSources } from './smart-joint-ledger';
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
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

const clocks = ['delay', 'delayHalf'] as const;
type Clock = (typeof clocks)[number];
type Observation = Parameters<typeof gradeJoint>[0][number];
type Offer = Parameters<typeof firstCash>[0] & { action: string; admitted: boolean };
type Trace = Parameters<typeof firstCash>[1] & {
  arm: string;
  panel: string;
  startMs: number;
  phase: number;
  scenario: Clock;
  history: ReturnType<GrantHistory['open']>['history'];
  decisions: Offer[];
  events: OpportunityEvent[];
};
type Branch = Pick<Trace, 'events' | 'decisions'> & { replay: QuantReplay };
const archived = (value: unknown) => JSON.parse(JSON.stringify(value));

/** Only change the admission bit on an existing, untouched quote. The subsequent sizing,
 * checkBuy, signed minimum, inclusion, accounting and exit paths remain in the pinned engine.
 */
export function forkSource(source: string) {
  const anchor = 'watch = opening.admitted ? undefined : choice.watch;';
  assert.equal(source.split(anchor).length, 2, 'Unexpected Joint engine');
  return source.replace(
    anchor,
    `if (scenario?.forceAt === decision.at) {
                if (!screen || scenario.jointMode || decision.admitted || history || fees !== 0n || trades)
                  throw new Error('Not an unsigned Screen opening');
                opening = { ...decision, admitted: true };
              }
              ${anchor}`
  );
}

/** Restore only the pinned TypeScript engine and apply the diagnostic in a disposable copy. */
function withEngine<T>(work: (run: OpportunityReplay) => T) {
  const pins = jointSources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'joint-forks-')));
  try {
    for (const path of Object.keys(pins)) {
      if (dirname(path) === 'src/features/bot-trading' && path.endsWith('.ts'))
        copyFileSync(path, join(dir, basename(path)));
    }
    copyFileSync('scripts/bots/smart-cadence-study.ts', join(dir, 'smart-cadence-study.ts'));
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
      'joint-ledger',
    ];
    for (const layer of layers) applyStudyPatch(dir, layer, pins);
    const file = join(dir, 'quant-loop.ts');
    const original = readFileSync(file, 'utf8');
    assert.equal(
      createHash('sha256').update(original).digest('hex'),
      '426fb70eca6a01625172175217a21c4d35cb3193517093eec5826d03d3c7c865'
    );
    writeFileSync(file, forkSource(original));
    const result = work(createRequire(import.meta.url)(file).replayQuantCandidate);
    assert.deepEqual(jointSources(), pins);
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Verify the unchanged decision prefix and the precise first order before examining receipts.
 * A stale bid already has a deterministic fee loss and does not need a strategy replay.
 */
export function settleFork(prefix: readonly Offer[], forecast: Observation, run: (at: number) => Branch) {
  const d = prefix.at(-1);
  assert(d && d.action === 'opening' && !d.admitted && d.at === forecast.at, 'Wrong unsigned proposal');
  assert(forecast.idle && !forecast.signed && forecast.won === units(forecast.actualXor) > 0n);
  const terms = { input: d.input, minimum: d.minimum, fee: d.fee };
  const buyFee = BigInt(d.fee);
  assert(buyFee > 0n && BigInt(d.input) > 0n && BigInt(d.minimum) > 0n);
  if (!forecast.filled) {
    assert.equal(units(forecast.actualXor), -buyFee, 'Wrong stale fee');
    return {
      ...terms,
      outcome: 'stale' as const,
      actualXor: xor(-buyFee),
      feesXor: xor(buyFee),
      failedSales: 0,
      failedSaleFeesXor: '0',
      closeAt: null,
      pending: false,
    };
  }
  const { replay, events, decisions } = run(d.at);
  assert.deepEqual(
    archived(decisions.slice(0, prefix.length)),
    [...prefix.slice(0, -1), { ...d, admitted: true }],
    'Forced decision changed the prefix or price'
  );
  assert.partialDeepStrictEqual(events[0], { ...terms, action: 'submit', side: 'buy', at: d.at });
  const { fills, failedFills: failed = [] } = replay;
  const label = firstCash(d, { fills, failed });
  assert(!label.stale, 'Unexpected forced bid failure');
  const end = forecast.start + HOURS * HOUR;
  const close = fills.find((f) => f.side === 'sell' && !f.partial);
  const stop = close?.timestamp ?? end;
  assert.equal(!close, label.open);
  if (close) assert.equal(units(close.roundTripNetXor!), label.cash, 'Wrong first lot cash');
  const paid = failed.filter((r) => r.timestamp <= stop);
  const receipts = fills.filter((r) => r.timestamp <= stop);
  assert(paid.every((r) => r.side === 'sell'));
  assert(
    [...paid, ...receipts].every((r) => r.timestamp < end),
    'Receipt past expiry'
  );
  const failureFees = paid.reduce((sum, r) => sum + units(r.fee), 0n);
  const fees = receipts.reduce((sum, r) => sum + units(r.fee) + units(r.swapFeeXor!), failureFees);
  const outcome = label.open ? 'open' : label.profit ? 'won' : label.cash < 0n ? 'lost' : 'flat';
  return {
    ...terms,
    outcome,
    actualXor: xor(label.cash),
    feesXor: xor(fees),
    failedSales: paid.length,
    failedSaleFeesXor: xor(failureFees),
    closeAt: close?.timestamp ?? null,
    pending: !close && !!replay.pendingSwap,
  };
}
type Row = ReturnType<typeof settleFork> & {
  scenario: Clock;
  panel: string;
  phase: number;
  start: number;
  at: number;
  signal: boolean;
  barrier: Observation['barrier'];
  proxyXor: string;
  proxyWin: boolean;
};

/** Match one-to-one to the idle forecasts before grading. Repeated signing hours get a
 * second, equal-hour weighting. Alternative proposals are never accumulated as cash.
 */
export function forkSummary(rows: readonly Row[], forecasts: readonly Observation[]) {
  const key = (r: Pick<Row, 'start' | 'at'>) => [r.start, r.at].join();
  const pool = new Map(forecasts.map((r) => [key(r), r]));
  assert.equal(pool.size, forecasts.length, 'Duplicate forecast');
  const truth = rows.map((r) => {
    const f = pool.get(key(r));
    assert(f && f.idle && !f.signed && pool.delete(key(r)), 'Missing idle forecast');
    assert.deepEqual(
      [r.phase, r.signal, r.barrier, r.proxyXor, r.proxyWin, r.outcome !== 'stale'],
      [f.phase, f.signal, f.barrier, f.actualXor, f.won, f.filled]
    );
    return { ...f, won: r.outcome === 'won', actualXor: r.actualXor };
  });
  assert(!pool.size, 'Unsettled proposal');
  const winners = rows.filter((r) => r.outcome === 'won');
  const signals = winners.filter((r) => r.signal);
  const distinct = (sample: readonly Row[], field: 'start' | 'at') => new Set(sample.map((r) => r[field])).size;
  const rejected = winners.filter((r) => !r.signal);
  const barriers = ['access', 'sale', 'cash', 'concentration', 'qualified'] as const;
  const count = (status: Row['outcome']) => rows.filter((r) => r.outcome === status).length;
  return {
    ...gradeJoint(truth),
    wonStarts: distinct(winners, 'start'),
    wonHours: distinct(winners, 'at'),
    open: count('open'),
    stale: count('stale'),
    lost: count('lost'),
    flat: count('flat'),
    pending: rows.filter((r) => r.pending).length,
    failedSales: rows.reduce((s, r) => s + r.failedSales, 0),
    withFailedSale: rows.filter((r) => r.failedSales).length,
    proxyWins: rows.filter((r) => r.proxyWin).length,
    falsePositive: rows.filter((r) => r.proxyWin && r.outcome !== 'won').length,
    falseNegative: winners.filter((r) => !r.proxyWin).length,
    signals: rows.filter((r) => r.signal).length,
    signalWins: signals.length,
    signalWonStarts: distinct(signals, 'start'),
    signalWonHours: distinct(signals, 'at'),
    rejectedWins: Object.fromEntries(barriers.map((b) => [b, rejected.filter((r) => r.barrier === b).length])),
  };
}

/** Verify the control ledger for every accepted launch, including those with zero proposals. */
function control(trace: Trace, branch: Branch, grants: Set<string>) {
  const { replay, decisions, events } = branch;
  assert.deepEqual(archived(events), trace.events, 'Changed original orders');
  assert.deepEqual(archived(decisions), trace.decisions, 'Changed original decisions');
  assert.deepEqual(archived(replay.fills), trace.fills, 'Changed original receipts');
  assert.deepEqual(archived(replay.failedFills ?? []), trace.failed, 'Changed original failures');
  const r = executionResult(replay);
  const row = [
    new Date(trace.startMs).toISOString(),
    trace.panel,
    trace.phase,
    trace.scenario,
    'screen',
    'accepted',
    xor(r.cash),
    xor(r.marked),
    xor(r.fees),
    r.drawdown,
    r.fills,
    r.losses,
    r.unsold,
    r.failures,
    r.pending,
  ].join();
  assert(grants.delete(row), 'Missing or changed Screen control');
}

/** Use the original Screen receipt history for every branch. Only unforced controls update it. */
export function jointForks(root: string) {
  const forecast: ReturnType<typeof auditJoint> = JSON.parse(readFileSync(join(root, 'forecast.json'), 'utf8'));
  // Reprice the exact unsigned quotes and verify every saved probability, barrier and signal.
  assert.deepEqual(forecast.original, archived(auditJoint(root).original), 'Changed forecast or priceUnsigned proxy');
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const strategy = validationCandidate('smart-v22');
  const { csv, fills } = jointFiles(root, 'screen');
  const traces: Trace[] = JSON.parse(fills);
  const grants = new Set(csv.trimEnd().split('\n').slice(1));
  const histories = new GrantHistory();
  const rows: Row[] = [];
  const controls: Pick<Trace, 'scenario' | 'phase' | 'startMs'>[] = [];
  withEngine((run) => {
    for (const [panel, source] of Object.entries({ older, recent })) {
      for (const { index, phase } of calendar(source)) {
        const check = launchReview(boundedMarket(source, index - PRIOR, index + 1), strategy, rates);
        if (check.rejection !== undefined) continue;
        const market = boundedMarket(source, index - PRIOR, index + HOURS);
        const startMs = source.timestamps[index];
        for (const scenario of clocks) {
          const matching = traces.filter((t) => t.scenario === scenario && t.startMs === startMs);
          assert.equal(matching.length, 1, 'Missing or duplicate approval');
          const [t] = matching;
          assert(t.arm === 'screen' && t.panel === panel && t.phase === phase);
          const state = histories.open(panel, phase, scenario, startMs);
          assert.deepEqual(state.history, t.history, 'Changed receipt history');
          const branch = (forceAt?: number): Branch => {
            const events: OpportunityEvent[] = [],
              decisions: Offer[] = [];
            const flags = {
              patience: true,
              entryMode: 'recheck',
              unwindMode: 'screen',
              production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: 60 },
              fillSlippageBps: 50n,
              exitDepthPercent: scenario === 'delayHalf' ? 50n : 100n,
              impactLimit: BigInt(check.impactLimit),
              opportunity: true,
              conservativeMarks: true,
              bidObservations: state.history,
              observeOpportunity: (e: OpportunityEvent) => events.push(e),
              observePatience: (d: Offer) => decisions.push(d),
              forceAt,
            } as const;
            const replay = run(market, strategy, PRIOR, PRIOR + HOURS, rates, undefined, flags);
            return { replay, decisions, events };
          };
          const baseline = branch();
          control(t, baseline, grants);
          controls.push({ scenario, phase, startMs });
          state.close(baseline.replay);
          if (t.events.length) continue;
          const observations = forecast.original
            .find((s) => s.scenario === scenario)!
            .rows.filter((r) => r.start === startMs);
          const byHour = new Map(observations.map((r) => [r.at, r]));
          for (const [i, d] of t.decisions.entries()) {
            if (d.action !== 'opening') continue;
            const f = byHour.get(d.at);
            assert(f && byHour.delete(d.at) && f.phase === phase, 'Wrong idle proposal');
            rows.push({
              scenario,
              panel,
              phase,
              start: startMs,
              at: d.at,
              signal: f.signal,
              barrier: f.barrier,
              proxyXor: f.actualXor,
              proxyWin: f.won,
              ...settleFork(t.decisions.slice(0, i + 1), f, branch),
            });
          }
          assert(!byHour.size);
        }
      }
    }
  });
  assert.equal(controls.length, 234);
  const summary = clocks.flatMap((scenario) =>
    [false, true].map((daily) => {
      const approvals = controls.filter((r) => r.scenario === scenario && (daily || !r.phase)).length;
      assert.equal(approvals, daily ? 117 : 10);
      const idle = traces.filter((t) => t.scenario === scenario && !t.events.length && (daily || !t.phase)).length;
      const sample = rows.filter((r) => r.scenario === scenario && (daily || !r.phase));
      const forecasts = forecast.original
        .find((s) => s.scenario === scenario)!
        .rows.filter((r) => r.idle && (daily || !r.phase));
      return { scenario, daily, approvals, idle, ...forkSummary(sample, forecasts) };
    })
  );
  return { controls: controls.length, summary, rows };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored study directory');
  process.stdout.write(JSON.stringify(jointForks(process.argv[2]), null, 2) + '\n');
}
