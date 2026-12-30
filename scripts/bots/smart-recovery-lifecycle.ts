/**
 * Offline first-order faults for Smart. Isolate signing, transmission and receipt discovery from inclusion price.
 * Each arm has the same clock and intervention rule. The decision never sees the schedule.
 */
import assert from 'node:assert/strict';
import {
  replayQuantCandidate,
  type QuantDecisionStress,
  type QuantFill,
  type QuantReplay,
} from '@/features/bot-trading/quant-loop';
import { executionResult } from './smart-execution';
import type { OpportunityReplay } from './smart-opportunity-ledger';
import {
  boundedMarket,
  calendar,
  CASH,
  HOUR,
  HOURS,
  PRIOR,
  units,
  validationCandidate,
  xor,
} from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview, outcome } from './super-smart-forward';

const timeoutMs = 90_000;
const cases = [
  'normal',
  'feeDrift',
  'quoteDrift',
  'sendError',
  'paidFailure',
  'timeout',
  'lateFill',
  'lateFailure',
  'lateMarket',
] as const;
type Scenario = (typeof cases)[number];
type Side = QuantFill['side'];
type Simulate = (byClose: Map<number, QuantDecisionStress>) => QuantReplay;

interface Boundary {
  feeLimit: bigint;
  signedFee: bigint;
  minimum: bigint;
  refreshed: bigint;
  sendError: boolean;
  /** Time until validated canonical evidence. A null value means no receipt observed. */
  confirmedMs: number | null;
}

/**
 * Mirror live.ts fee/quote checks after signing and the timer before send. At equality the timer wins in this stress.
 * A rejected send is uncertain. Only a provably unsent order can release the reservation without a receipt.
 */
export function lifecycleBoundary({ feeLimit, signedFee, minimum, refreshed, sendError, confirmedMs }: Boundary) {
  assert(feeLimit > 0n && minimum > 0n && signedFee >= 0n && refreshed >= 0n);
  assert(confirmedMs === null || (Number.isSafeInteger(confirmedMs) && confirmedMs >= 0));
  const unbroadcast = !signedFee || signedFee > feeLimit || refreshed < minimum;
  const timedOut = !unbroadcast && !sendError && (confirmedMs === null || confirmedMs >= timeoutMs);
  const pending = !unbroadcast && (sendError || confirmedMs === null);
  return { unbroadcast, timedOut, pending, attention: unbroadcast || timedOut || pending };
}

/** Freeze the original terms. The immediate control uses exactly the signed 50 bp haircut at settlement. */
function schedule(fill: QuantFill, scenario: Scenario) {
  const feeLimit = units(fill.fee);
  const minimum = units(fill.output);
  return lifecycleBoundary({
    feeLimit,
    signedFee: feeLimit + (scenario === 'feeDrift' ? 1n : 0n),
    minimum,
    refreshed: minimum - (scenario === 'quoteDrift' ? 1n : 0n),
    sendError: scenario === 'sendError',
    confirmedMs:
      scenario === 'timeout' || scenario === 'sendError'
        ? null
        : scenario === 'lateFill'
          ? timeoutMs
          : scenario === 'lateMarket' || scenario === 'lateFailure'
            ? HOUR
            : 0,
  });
}

/** Known balances may be reported during reconciliation. Pending outcomes must never enter settled performance. */
function balances(replay: QuantReplay | undefined, pending: boolean) {
  const result = replay ? executionResult(replay) : CASH;
  const confirmedCashXor = xor(result.cash);
  return {
    fills: result.fills,
    failed: result.failures,
    chargedFeesXor: replay ? outcome(replay).networkFeesXor : '0',
    confirmedCashXor,
    cashXor: pending ? null : confirmedCashXor,
    markedXor: pending ? null : xor(result.marked),
    drawdownBps: pending ? null : Number(result.drawdown),
    open: pending ? null : result.unsold,
  };
}

/** Use the unchanged replay up to the target. Skip every later decision on attention, retaining hourly valuations. */
function intervene(
  normal: QuantReplay | undefined,
  closes: readonly number[],
  simulate: Simulate,
  side: Side,
  scenario: Scenario
) {
  const fill = normal?.fills.find((f) => f.side === side);
  if (!normal || !fill)
    return {
      targetMs: null,
      attention: false,
      pending: false,
      timedOut: false,
      unbroadcast: false,
      receipt: 'none' as const,
      ...balances(normal, false),
    };
  const at = fill.quotedAt;
  assert(at !== undefined && at === fill.decisionAt && at === fill.timestamp && closes.includes(at));
  const gate = schedule(fill, scenario);
  const clock = new Map<number, QuantDecisionStress>();
  const omit = gate.unbroadcast || gate.pending;
  const late = scenario === 'lateMarket' || scenario === 'lateFailure';
  if (gate.attention)
    for (const close of closes) if (close > at || (omit && close === at)) clock.set(close, { skip: true });
  if (!omit && (late || scenario === 'paidFailure'))
    clock.set(at, { inclusionMinutes: late ? 60 : 0, failed: scenario !== 'lateMarket' });
  const replay = clock.size ? simulate(clock) : normal;
  const prefix = normal.fills.filter((f) => f.timestamp < at);
  assert.deepEqual(
    replay.fills.filter((f) => f.timestamp < at),
    prefix
  );
  assert.deepEqual(
    replay.equity.filter((e) => e.timestamp < at),
    normal.equity.filter((e) => e.timestamp < at)
  );
  assert(!replay.failedFills?.some((f) => f.timestamp < at));
  const receipts = [...replay.fills, ...(replay.failedFills ?? [])].filter((r) => r.quotedAt === at);
  const pending = gate.pending || !!replay.pendingSwap;
  assert(!replay.pendingSwap || (late && at === closes.at(-1)));
  assert.equal(receipts.length, gate.unbroadcast || pending ? 0 : 1);
  if (gate.attention)
    assert.equal(replay.fills.length + (replay.failedFills?.length ?? 0), prefix.length + receipts.length);
  const target = receipts[0];
  if (target) {
    assert.equal(target.side, side);
    assert.equal(target.timestamp, at + (late ? HOUR : 0));
    assert.equal(target.fee, fill.fee);
    if ('output' in target) {
      assert.equal(target.input, fill.input);
      assert(units(target.output) >= units(fill.output));
      assert(scenario !== 'paidFailure' && scenario !== 'lateFailure');
    } else assert(late || scenario === 'paidFailure');
  }
  const receipt: 'cancelled' | 'pending' | 'filled' | 'failed' = gate.unbroadcast
    ? 'cancelled'
    : pending
      ? 'pending'
      : 'output' in target
        ? 'filled'
        : 'failed';
  return { targetMs: at, ...gate, pending, receipt, ...balances(replay, pending) };
}

/**
 * For each approved (or refused) start, apply each fault separately to the first buy and first sale.
 * Carry refusals and missing targets unchanged. Late fills use the immediate book with delayed evidence.
 * Late market and failed receipts settle on the next hourly book if observed. A late receipt never restores signing.
 * Pending outcomes carry confirmed cash change only. Network fees include the confirmed prefix. Neither is a
 * forecast for unresolved orders. The attention flag records interruption even after a later canonical settlement.
 */
export function stressLifecycle(run: OpportunityReplay) {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  const strategy = validationCandidate('smart-v22');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const grants = [older, recent].flatMap((market) =>
    calendar(market)
      .filter((c) => c.phase === 0)
      .map(({ index }) => ({
        window: boundedMarket(market, index - PRIOR, index + HOURS),
        review: launchReview(boundedMarket(market, index - PRIOR, index + 1), strategy, rates),
      }))
  );
  assert.equal(grants.length, 14);
  return grants.flatMap(({ window, review }) => {
    const closes = window.timestamps.slice(PRIOR);
    const startUtc = new Date(closes[0]).toISOString();
    return (['control', 'recovery'] as const).flatMap((arm) => {
      const simulate: Simulate = (byClose) => {
        assert(review.rejection === undefined && review.impactLimit !== undefined);
        const args = [window, strategy, PRIOR, PRIOR + HOURS, rates, undefined] as const;
        const options = {
          conservativeMarks: true,
          impactLimit: BigInt(review.impactLimit),
          exitDepthPercent: 100n,
          fillSlippageBps: 50n,
          production: { grantHours: HOURS, quoteMinute: 0 as const, byClose },
        };
        return arm === 'control'
          ? replayQuantCandidate(...args, options)
          : run(...args, { ...options, opportunity: true });
      };
      const normal = review.rejection === undefined ? simulate(new Map()) : undefined;
      // A same-book quote at the signed minimum must settle. Any other receipt invalidates our target selection.
      if (normal) assert(!normal.pendingSwap && !normal.failedFills?.length);
      return (['buy', 'sell'] as const).flatMap((side) =>
        cases.map((scenario) => ({
          startUtc,
          arm,
          side,
          scenario,
          review: review.rejection ?? 'accepted',
          ...intervene(normal, closes, simulate, side, scenario),
        }))
      );
    });
  });
}
