/** Paper-only opening timing. Prices and fees are integer base units, with no clock from the future. */
import assert from 'node:assert/strict';
import type { CapacityCosts } from './smart-execution-capacity';
import { confirmsQuote, trailingBid, type PatienceEvent } from './smart-patience-rule';
import { exitSupport, stressedSale } from './smart-resilience-rule';

const HOUR = 3_600_000;
const WEEK = 168;
const BPS = 10000n;

export type FirstOffer = Omit<PatienceEvent, 'action'> & {
  action: 'opening';
  route: 'standard' | 'quartile' | 'steady';
  alternative: boolean;
  span: number;
  confirmed: number;
  prior: string;
  earlier: string;
  surprise: string;
  elapsedMs: number;
  floor: string;
};
export type ArrivalEvent = PatienceEvent | FirstOffer;

/**
 * Extrapolate a favorable move by its last proportional change. If the last move
 * was adverse, use the preceding quote unchanged. Value any further jump in XOR
 * at this reference rate, rounding up only once, after the rational comparison.
 */
export function surpriseCost(q: bigint, earlier: bigint, prior: bigint, current: bigint, elapsedMs = HOUR) {
  assert(q > 0n && earlier > 0n && prior > 0n && current > 0n);
  assert(Number.isSafeInteger(elapsedMs) && elapsedMs > 0 && elapsedMs <= HOUR);
  const scale = earlier * BigInt(HOUR);
  const continuation = prior > earlier ? (prior - earlier) * BigInt(elapsedMs) : 0n;
  const denominator = prior * (scale + continuation);
  const difference = current * scale - denominator;
  return difference <= 0n ? 0n : (q * difference + denominator - 1n) / denominator;
}

/**
 * For a steady bid, look for prior sales covering a failed sale fee and the
 * current delay stress. Both legs of a historical pair must already be observed.
 */
export function weeklySupport(
  q: bigint,
  held: bigint,
  costs: CapacityCosts,
  xs: readonly bigint[],
  ts: readonly bigint[],
  delayBps: bigint,
  limitBps: bigint
) {
  assert(q > 0n && held > 0n && costs.buyFee > 0n && costs.sellFee > 0n);
  assert(xs.length === 503 && ts.length === 503 && delayBps >= 0n && delayBps < BPS);
  const needed = q + costs.buyFee + 2n * costs.sellFee;
  let inclusion = stressedSale(held, xs[502], ts[502], costs, limitBps);
  let latest = -1,
    span = 0,
    confirmed = 0;
  for (let i = 501; i >= 502 - WEEK; i--) {
    const offer = stressedSale(held, xs[i], ts[i], costs, limitBps);
    if (inclusion >= offer && (offer * (BPS - delayBps)) / BPS > needed) {
      if (latest < 0) latest = i;
      span = latest - i;
      confirmed++;
    }
    inclusion = offer;
  }
  if (span >= 24) return { span, confirmed };
  return;
}

interface Bid {
  at: number;
  close: number;
  q: bigint;
  held: bigint;
  target: bigint;
  floor: bigint;
  cap: bigint;
  costs: CapacityCosts;
  delayBps: bigint;
  limitBps: bigint;
  ordinary: boolean;
}

/**
 * Return an offer only after economic checks. A surprise can veto this specific size.
 * Reconsider smaller sizes and later fresh books without creating an order or a retry.
 */
export function openingArrival(bid: Bid, xs: readonly bigint[], ts: readonly bigint[]): FirstOffer | undefined {
  const { q, held, cap, costs, delayBps, limitBps, ordinary, target, floor, at } = bid;
  assert(Number.isSafeInteger(at) && at >= 0 && q > 0n && held > 0n && q <= cap && floor > 0n && floor <= target);
  assert(xs.length === 503 && ts.length === 503 && costs.buyFee > 0n && costs.sellFee > 0n);
  const alternative = held < target;
  if (alternative && !ordinary) return;
  const offset = at - bid.close;
  assert(Number.isSafeInteger(offset) && offset >= 0 && offset < HOUR);
  const i = offset ? 502 : 501;
  const elapsedMs = offset || HOUR;
  const earlier = trailingBid(q, xs[i - 1], ts[i - 1], costs);
  const prior = trailingBid(q, xs[i], ts[i], costs);
  if (!earlier || !prior) return;
  const steady = confirmsQuote(prior, held, HOUR, costs.slip);
  if (alternative && !steady) return;
  const existing = held >= floor ? exitSupport(q, held, costs, xs, ts, 0n, alternative, limitBps) : undefined;
  const support =
    existing ?? (alternative && held >= prior ? weeklySupport(q, held, costs, xs, ts, delayBps, limitBps) : undefined);
  if (!support || (!steady && !support.confirmed)) return;
  const surprise = surpriseCost(q, earlier, prior, held, elapsedMs);
  return {
    at,
    action: 'opening',
    admitted: surprise <= costs.buyFee,
    lagMs: 0,
    elapsedMs,
    alternative,
    route: !alternative ? 'standard' : existing ? 'quartile' : 'steady',
    confirmed: support.confirmed,
    span: support.span,
    prior: String(prior),
    earlier: String(earlier),
    surprise: String(surprise),
    input: String(q),
    fee: String(costs.buyFee),
    minimum: String(held),
    target: String(target),
    floor: String(floor),
    limit: String(cap),
  };
}
