/**
 * Post-score only. Run node --import tsx scripts/bots/smart-recheck-forks.ts STUDY_DIRECTORY.
 * For each approved start, change just the first timing commitment. Both forks use the
 * adaptive grant's receipt history and revert to the adaptive rule after the commitment.
 * Differences are hour minus now. Totals include all subsequent trades during that grant.
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { QuantReplay } from '@/features/bot-trading/quant-loop';
import { executionResult } from './smart-execution';
import { GrantHistory } from './smart-latency-history';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { recheckSources, withRecheckLedger } from './smart-recheck-ledger';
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

const clocks = ['direct', 'delay', 'delayHalf'] as const;
type Clock = (typeof clocks)[number];
type Mode = 'now' | 'hour';
type Timing = { state: string; fast: boolean; incumbent: boolean; action: 'now' | 'watch' | 'confirmed' | 'pass' };
type Decision = { at: number; input: string; minimum: string; fee: string; timing?: Timing };
type Observation = { decisions: Decision[]; events: OpportunityEvent[] };
type Trace = Observation & {
  panel: string;
  startMs: number;
  phase: number;
  scenario: Clock;
  arm: string;
  history: ReturnType<GrantHistory['open']>['history'];
  fills: QuantReplay['fills'];
  failed: NonNullable<QuantReplay['failedFills']>;
};
type Branch = Observation & { replay: QuantReplay };

/** A pass does not consume the intervention. Never treat a confirmation as a new decision. */
function first(decisions: Decision[]) {
  const d = decisions.find((o) => o.timing && o.timing.action !== 'pass');
  if (!d) return null;
  const { action, state, fast, incumbent } = d.timing!;
  assert(action === 'now' || action === 'watch', 'Unmatched confirmation');
  assert(state && typeof state === 'string' && typeof fast === 'boolean' && typeof incumbent === 'boolean');
  const { at, input, minimum, fee } = d;
  assert(Number.isSafeInteger(at) && at % HOUR === 0 && BigInt(input) > 0n && BigInt(minimum) > 0n && BigInt(fee) > 0n);
  return { action, terms: { at, input, minimum, fee, state, fast, incumbent } };
}

/** Verify the adaptive fork against the archived signed orders, receipts and full account metrics. */
export function matchFork(trace: Trace, csv: string, now: Branch, hour: Branch) {
  const { startMs, scenario, panel, phase } = trace;
  assert.equal(trace.arm, 'recheck');
  const original = first(trace.decisions);
  const timing = original?.terms ?? null;
  const adaptive: Mode | null = original ? (original.action === 'now' ? 'now' : 'hour') : null;
  const account = (mode: Mode, { decisions, events, replay }: Branch) => {
    const choice = first(decisions);
    assert.deepEqual(choice?.terms ?? null, timing, 'Mismatched initial opportunity');
    const result = executionResult(replay);
    const orders = events.filter((e) => e.action === 'submit');
    assert.equal(orders.length, result.fills + result.failures + Number(result.pending));
    const firstAt = orders[0]?.at ?? null;
    if (timing) {
      assert(timing.at >= startMs && timing.at < startMs + HOURS * HOUR);
      assert.equal(choice?.action, mode === 'now' ? 'now' : 'watch', 'First intervention missing');
      if (orders.length) assert.equal(orders[0].side, 'buy');
      if (mode === 'now') {
        const { at, input, minimum, fee } = timing;
        assert.deepEqual(orders[0] && [firstAt, orders[0].input, orders[0].minimum, orders[0].fee], [
          at,
          input,
          minimum,
          fee,
        ]);
      } else {
        assert(firstAt === null || firstAt >= timing.at + HOUR, 'Deferred quote submitted early');
        if (firstAt === timing.at + HOUR) {
          const fresh = decisions.find((d) => d.at === firstAt && d.timing?.action === 'confirmed');
          assert(
            fresh &&
              fresh.input === orders[0].input &&
              fresh.minimum === orders[0].minimum &&
              fresh.fee === orders[0].fee,
            'No fresh confirmation'
          );
        }
      }
    } else assert.equal(firstAt, null, 'Order without an eligible decision');
    if (!adaptive || mode === adaptive) {
      // Omit optional undefined fields, as when writing the original receipt archive.
      const archived = (items: unknown[]) => JSON.parse(JSON.stringify(items));
      assert.deepEqual(
        archived(orders),
        trace.events.filter((e) => e.action === 'submit'),
        'Submitted orders changed'
      );
      assert.deepEqual(archived(replay.fills), trace.fills, 'Fill mismatch');
      assert.deepEqual(archived(replay.failedFills ?? []), trace.failed, 'Failure mismatch');
      const row = [
        new Date(startMs).toISOString(),
        panel,
        phase,
        scenario,
        'recheck',
        'accepted',
        xor(result.cash),
        xor(result.marked),
        xor(result.fees),
        result.drawdown,
        result.fills,
        result.losses,
        result.unsold,
        result.failures,
        result.pending,
      ];
      assert.equal(row.join(), csv, 'Adaptive economics changed');
    }
    const exits = replay.fills.filter((f) => f.side === 'sell' && !f.partial).map((f) => f.timestamp);
    return {
      firstAt,
      attempts: orders.length,
      fills: result.fills,
      closures: exits.length,
      exitHours: exits,
      failures: result.failures,
      firstFailed: !!replay.failedFills?.some((f) => f.quotedAt === firstAt),
      pending: result.pending,
      unsold: result.unsold,
      idle: !orders.length,
      feeOnly: !result.fills && !!result.failures && !result.pending,
      losses: result.losses,
      cashXor: xor(result.cash),
      markedXor: xor(result.marked),
      feesXor: xor(result.fees),
      drawdownBps: Number(result.drawdown),
    };
  };
  const a = account('now', now),
    b = account('hour', hour);
  return {
    panel,
    phase,
    startMs,
    scenario,
    timing,
    adaptive,
    now: a,
    hour: b,
    cashDeltaXor: xor(units(b.cashXor) - units(a.cashXor)),
  };
}
type Trial = ReturnType<typeof matchFork>;

/** Aggregate the two paired outcomes and the adaptive assignment. Distinct hours are descriptive only. */
function paired(rows: Trial[]) {
  const totals = (mode: Mode | 'adaptive') => {
    const accounts = rows.map((r) => r[mode === 'adaptive' ? (r.adaptive ?? 'now') : mode]);
    const sum = (key: 'cashXor' | 'feesXor' | 'markedXor') => xor(accounts.reduce((s, a) => s + units(a[key]), 0n));
    const count = (key: Exclude<keyof Trial['now'], 'firstAt' | 'exitHours' | 'cashXor' | 'feesXor' | 'markedXor'>) =>
      accounts.reduce((s, a) => s + Number(a[key]), 0);
    return {
      attempts: count('attempts'),
      fills: count('fills'),
      closures: count('closures'),
      losingTrips: count('losses'),
      failures: count('failures'),
      firstFailures: count('firstFailed'),
      idle: count('idle'),
      feeOnly: count('feeOnly'),
      unsold: count('unsold'),
      pending: count('pending'),
      cashXor: sum('cashXor'),
      markedXor: sum('markedXor'),
      feesXor: sum('feesXor'),
      worstDrawdownBps: Math.max(0, ...accounts.map((a) => a.drawdownBps)),
      firstQuoteHours: new Set(accounts.flatMap((a) => (a.firstAt === null ? [] : [a.firstAt]))).size,
      exitHours: new Set(accounts.flatMap((a) => a.exitHours)).size,
    };
  };
  const deltas = rows.map((r) => units(r.cashDeltaXor));
  const now = totals('now'),
    hour = totals('hour');
  return {
    accounts: rows.length,
    decisionHours: new Set(rows.flatMap((r) => (r.timing ? [r.timing.at] : []))).size,
    confirmedInOneHour: rows.filter((r) => r.timing && r.hour.firstAt === r.timing.at + HOUR).length,
    submittedLater: rows.filter((r) => r.timing && r.hour.firstAt !== null && r.hour.firstAt > r.timing.at + HOUR)
      .length,
    choseNow: rows.filter((r) => r.adaptive === 'now').length,
    choseHour: rows.filter((r) => r.adaptive === 'hour').length,
    hourBetter: deltas.filter((x) => x > 0n).length,
    nowBetter: deltas.filter((x) => x < 0n).length,
    tied: deltas.filter((x) => !x).length,
    cashDeltaXor: xor(units(hour.cashXor) - units(now.cashXor)),
    now,
    hour,
    adaptive: totals('adaptive'),
  };
}

/** The daily calendar includes phase zero exactly once. Keep approvals without a commitment in the totals. */
export function forkSummary(trials: Trial[]) {
  return clocks.flatMap((scenario) =>
    [false, true].map((daily) => {
      const rows = trials.filter((r) => r.scenario === scenario && (daily || !r.phase));
      assert.equal(new Set(rows.map((r) => r.startMs)).size, rows.length, 'Duplicate paired grant');
      const eligible = rows.filter((r) => r.timing);
      const groups = (key: 'state' | 'fast' | 'incumbent' | 'adaptive') => {
        const label = (r: Trial) => String(key === 'adaptive' ? r.adaptive : r.timing![key]);
        return Object.fromEntries(
          [...new Set(eligible.map(label))].sort().map((k) => [k, paired(eligible.filter((r) => label(r) === k))])
        );
      };
      return {
        scenario,
        daily,
        all: paired(rows),
        eligible: paired(eligible),
        noCommitment: rows.length - eligible.length,
        byState: groups('state'),
        byFast: groups('fast'),
        byIncumbent: groups('incumbent'),
        byAction: groups('adaptive'),
      };
    })
  );
}

/** Rebuild each approved adaptive history in calendar order. Alternate receipts never cross a grant boundary. */
export function recheckForks(dir: string) {
  const read = (file: string) => readFileSync(join(dir, 'recheck', file), 'utf8');
  const summary = JSON.parse(read('summary.json'));
  assert(summary.recheck);
  assert.deepEqual(summary.files, recheckSources());
  const traces: Trace[] = JSON.parse(read('fills.json'));
  const grants = new Map<string, string>();
  for (const row of read('grants.csv').trimEnd().split('\n').slice(1)) {
    const key = row.split(',').slice(0, 6).join();
    assert(!grants.has(key), 'Duplicate grant');
    grants.set(key, row);
  }
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const strategy = validationCandidate('smart-v22');
  const histories = new GrantHistory();
  const trials = withRecheckLedger((run) => {
    const rows: Trial[] = [];
    for (const [panel, m] of Object.entries({ older, recent })) {
      for (const { index, phase } of calendar(m)) {
        const check = launchReview(boundedMarket(m, index - PRIOR, index + 1), strategy, rates);
        if (check.rejection !== undefined) continue;
        const market = boundedMarket(m, index - PRIOR, index + HOURS);
        const startMs = m.timestamps[index];
        for (const scenario of clocks) {
          const matching = traces.filter((t) => t.startMs === startMs && t.scenario === scenario);
          assert.equal(matching.length, 1, 'Missing or duplicate adaptive trace');
          const [trace] = matching;
          assert(trace.phase === phase && trace.panel === panel);
          const state = histories.open(panel, phase, scenario, startMs);
          assert.deepEqual(state.history, trace.history, 'Pre-grant history mismatch');
          const key = [new Date(startMs).toISOString(), panel, phase, scenario, 'recheck', 'accepted'].join();
          const csv = grants.get(key);
          assert(csv, 'Missing adaptive grant');
          const fork = (firstTiming: Mode): Branch => {
            const decisions: Decision[] = [],
              events: OpportunityEvent[] = [];
            const replay = run(market, strategy, PRIOR, PRIOR + HOURS, rates, undefined, {
              ...{ firstTiming },
              production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: scenario === 'direct' ? 0 : 60 },
              fillSlippageBps: 50n,
              exitDepthPercent: scenario === 'delayHalf' ? 50n : 100n,
              impactLimit: BigInt(check.impactLimit),
              opportunity: true,
              conservativeMarks: true,
              bidObservations: state.history,
              observeOpportunity: (e) => events.push(e),
              observePatience: (d) => decisions.push(d),
            });
            return { replay, decisions, events };
          };
          rows.push(matchFork(trace, csv, fork('now'), fork('hour')));
          state.close({ fills: trace.fills, failedFills: trace.failed });
        }
      }
    }
    return rows;
  }, 'recheck');
  assert.equal(trials.length, 3 * 117);
  assert.equal(traces.filter((t) => clocks.includes(t.scenario)).length, trials.length);
  const result = forkSummary(trials);
  for (const row of result) assert.equal(row.all.accounts, row.daily ? 117 : 10);
  return { summary: result, trials };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected a scored study directory');
  writeFileSync(join(process.argv[2], 'forks.json'), JSON.stringify(recheckForks(process.argv[2]), null, 2) + '\n', {
    flag: 'wx',
  });
}
