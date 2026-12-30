/** Fixed v22 research universe. No forward observations, participant data or wallet access. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import {
  QUANT_CAPITAL_XOR,
  QUANT_FEE_BUDGET_XOR,
  replayQuantCandidate,
  type QuantCandidate,
  type QuantMarket,
  type QuantProductionClock,
  type QuantReplayCosts,
} from '@/features/bot-trading/quant-loop';
import { defaultStudioState, studioCandidate } from '@/features/bot-trading/quant-studio';
import { isDynamicPolicy, usesTimingRules } from '@/features/bot-trading/quote-target';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { higherGrantFees, launchReview, outcome } from './super-smart-forward';

export const HOUR = 3600000;
export const HOURS = 336;
export const PRIOR = 502;
export const CAPITAL = 10n ** 19n;
export const SCENARIOS = ['direct', 'delay', 'half', 'fees', 'thin', 'failure'] as const;
export type Scenario = (typeof SCENARIOS)[number];
export const POLICIES = Array.from({ length: 18 }, (_, i) => 'smart-v' + (i + 5));

/** Retain integer balances and hundredths of a percent until normalizing statistical inputs. */
export interface Result {
  cash: bigint;
  marked: bigint;
  drawdown: bigint;
  fees: bigint;
  fills: number;
  losses: number;
  unsold: boolean;
  pending: boolean;
  failures: number;
}

export interface Review {
  review: string;
  results: Record<Scenario, Result>;
}

export interface Grant {
  panel: string;
  startMs: number;
  phase: number;
  reviews: Review[];
}

/** Same starting wallet for a rejected launch or a deliberate choice to hold. */
export const CASH: Result = Object.freeze({
  cash: 0n,
  marked: 0n,
  drawdown: 0n,
  fees: 0n,
  fills: 0,
  losses: 0,
  unsold: false,
  pending: false,
  failures: 0,
});

/** Allow signed changes but only validated, nonnegative absolute amounts. */
export function units(value: string): bigint {
  return value.startsWith('-') ? -BigInt(toCodec(value.slice(1), 18)) : BigInt(toCodec(value, 18));
}

/** Format exact signed XOR deltas without passing them through a floating-point value. */
export function xor(value: bigint) {
  return (value < 0n ? '-' : '') + fromCodec((value < 0n ? -value : value).toString(), 18);
}

/** Only dimensionless returns enter statistical routines. */
export function fraction(value: bigint, total: bigint = CAPITAL) {
  assert(total > 0n);
  return Number((value * 10n ** 15n) / total) / 1e15;
}

/** Bind the original Studio signal, 2 XOR base order and 3 XOR review ceiling. */
export function validationCandidate(policy: string): QuantCandidate {
  assert(POLICIES.includes(policy) && isDynamicPolicy(policy) && usesTimingRules(policy));
  const state = defaultStudioState('super-smart-flex');
  const value = studioCandidate({ ...state, values: { amount: 2, window: 168, ceiling: 50 } });
  assert.equal(value.amount, '3');
  return { ...value, quotePolicy: policy };
}

/** Prevent the review or replay from receiving even an unused field derived from later reserves. */
export function boundedMarket(market: QuantMarket, first: number, end: number): QuantMarket {
  assert(
    Number.isInteger(first) && Number.isInteger(end) && first >= 0 && first < end && end <= market.timestamps.length
  );
  const xorReserves = market.xorReserves.slice(first, end);
  const sorted = xorReserves.slice().sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return {
    asset: market.asset,
    timestamps: market.timestamps.slice(first, end),
    xorReserves,
    tokenReserves: market.tokenReserves.slice(first, end),
    closeUnits: market.closeUnits.slice(first, end),
    closes: market.closes.slice(first, end),
    medianXorDepth: Number(sorted[Math.floor(sorted.length / 2)] / 10n ** 18n),
  };
}

/** Simulate one reviewed grant. A rejected review stays in the calendar at zero. */
export function replayReview(
  prior: QuantMarket,
  panel: QuantMarket,
  candidate: QuantCandidate,
  rates: QuantReplayCosts
): Review {
  assert.equal(prior.timestamps.length, PRIOR + 1);
  assert.equal(panel.timestamps.length, PRIOR + HOURS);
  assert.equal(prior.timestamps[PRIOR], panel.timestamps[PRIOR]);
  const review = launchReview(prior, candidate, rates);
  if (review.rejection !== undefined) {
    return {
      review: review.rejection,
      results: { direct: CASH, delay: CASH, half: CASH, fees: CASH, thin: CASH, failure: CASH },
    };
  }
  const run = (overrides: Partial<QuantProductionClock> = {}, depth = 100n) =>
    replayQuantCandidate(panel, candidate, PRIOR, PRIOR + HOURS, rates, undefined, {
      conservativeMarks: true,
      impactLimit: BigInt(review.impactLimit),
      exitDepthPercent: depth,
      production: { grantHours: HOURS, quoteMinute: 0, ...overrides },
    });
  const direct = run();
  // Only the first submitted sale can be forced to fail. The path is identical up to it.
  const sell = direct.fills.find((fill) => fill.side === 'sell')?.decisionAt;
  const result = (replay: ReturnType<typeof run>): Result => {
    const data = outcome(replay);
    const drawdown = BigInt(toCodec(data.drawdownPercent, 2));
    assert(drawdown >= 0n && drawdown <= 10000n);
    return {
      cash: units(data.cashChangeXor),
      marked: units(data.markedChangeXor),
      drawdown,
      fees: units(data.networkFeesXor) + units(data.poolFeesXor),
      fills: data.fills,
      losses: data.losingTrips,
      unsold: data.heldDai !== '0',
      pending: !!replay.pendingSwap,
      failures: replay.failedSwaps ?? 0,
    };
  };
  return {
    review: 'accepted',
    results: {
      direct: result(direct),
      delay: result(run({ inclusionMinutes: 60 })),
      half: result(run({}, 50n)),
      fees: result(run({ byClose: higherGrantFees(panel.timestamps.slice(PRIOR), rates) })),
      thin: result(run({}, 14n)),
      failure: result(sell === undefined ? direct : run({ byClose: new Map([[sell, { failed: true }]]) })),
    },
  };
}

/** End-align before reviewing. A day shift changes alignment, never the underlying blocks. */
export function calendar(market: QuantMarket) {
  const dates = market.timestamps;
  assert(
    dates.every((v, i) => Number.isSafeInteger(v) && v % HOUR === 0 && (!i || v - dates[i - 1] === HOUR)),
    'Non-hourly panel'
  );
  const starts: { index: number; phase: number }[] = [];
  for (let day = 0, index = dates.length - HOURS; index >= PRIOR; day++, index -= 24)
    starts.push({ index, phase: day % 14 });
  return starts.reverse();
}

/** Hash the input times and exact reserves independently of formatting and derived values. */
export function panelDigest(market: QuantMarket) {
  const hash = createHash('sha256');
  for (const [i, at] of market.timestamps.entries())
    hash.update([at, market.xorReserves[i], market.tokenReserves[i]].join(',') + '\n');
  return hash.digest('hex');
}

/** Run the complete predeclared historical experiment from the two fixed, disconnected archives. */
export function historicalStudy() {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(QUANT_CAPITAL_XOR, '10');
  assert.equal(QUANT_FEE_BUDGET_XOR, '2');
  assert.equal(older.timestamps.length, 4872);
  assert.equal(recent.timestamps.length, 1008);
  assert(older.timestamps[older.timestamps.length - 1] < recent.timestamps[0]);
  assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const policies = POLICIES.map(validationCandidate);
  const grants: Grant[] = [];
  const panels = Object.entries({ older, recent }).map(([name, market]) => {
    for (const { index, phase } of calendar(market)) {
      const prior = boundedMarket(market, index - PRIOR, index + 1);
      const window = boundedMarket(market, index - PRIOR, index + HOURS);
      const reviews = policies.map((policy) => replayReview(prior, window, policy, rates));
      grants.push({ panel: name, startMs: market.timestamps[index], phase, reviews });
    }
    return {
      name,
      first: new Date(market.timestamps[0]).toISOString(),
      last: new Date(market.timestamps.at(-1)!).toISOString(),
      hours: market.timestamps.length,
      sha256: panelDigest(market),
    };
  });
  return { grants, panels, rates };
}
