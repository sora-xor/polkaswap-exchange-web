/** Paper study. Prior finalized buy delays and paid failures can affect only the opening quote. */
import assert from 'node:assert/strict';
import { observedBid, type BidObservation } from '@/features/bot-trading/latency/observation';
import { openingArrival } from './smart-arrival-rule';
import { priceTiming } from './smart-tempo-rule';

const HOUR = 3_600_000;
const WINDOW = 336 * HOUR;

/**
 * Keep one adverse observation per hour. Empty history retains the full delay stress.
 * Failure forfeits the benefit of a fast inclusion without rewriting the measured lag.
 */
export function bidRisk(at: number, history: readonly BidObservation[] = []) {
  assert(Number.isSafeInteger(at) && at > 0);
  const exposure = (b: BidObservation) => (b.failed ? HOUR : Math.min(HOUR, b.includedAt - b.headAt));
  const hours = new Map<number, BidObservation>();
  for (const r of history) {
    if (!Number.isSafeInteger(r.knownAt) || r.knownAt >= at) continue;
    const b = observedBid(r.headAt, r.includedAt, r.knownAt, r.failed);
    if (!b || at - b.includedAt >= WINDOW) continue;
    const key = Math.floor(b.headAt / HOUR);
    const old = hours.get(key);
    if (
      !old ||
      (b.failed !== old.failed
        ? b.failed
        : exposure(b) > exposure(old) || (exposure(b) === exposure(old) && b.includedAt > old.includedAt))
    )
      hours.set(key, b);
  }
  const hour = BigInt(HOUR);
  let weight = BigInt(WINDOW),
    risk = 0n,
    failed = 0;
  for (const b of hours.values()) {
    const w = BigInt(WINDOW - (at - b.includedAt));
    risk += w * BigInt(exposure(b));
    weight += w;
    if (b.failed) failed++;
  }
  return {
    samples: hours.size,
    failed,
    estimateMs: Number((risk + BigInt(WINDOW) * hour + weight - 1n) / weight),
    risk,
    denominator: weight * hour,
  };
}

/** Withhold at most one additional bid fee from the optional principal above the economic floor. */
export function riskCap(cap: bigint, amount: bigint, buy: bigint, sell: bigint, r: ReturnType<typeof bidRisk>) {
  assert(cap >= 0n && amount > 0n && buy > 0n && sell > 0n && r.risk >= 0n && r.denominator > r.risk);
  const high = cap < amount ? cap : amount;
  const floor = 5n * (buy + sell);
  if (high <= floor || !r.risk) return cap;
  const reduced = high - (buy * r.risk + r.denominator - 1n) / r.denominator;
  return reduced < floor ? floor : reduced;
}

/** Reprice every size. Preserve the recovery floor and all signed protections. */
export function latencyOpening(
  bid: Parameters<typeof openingArrival>[0],
  xs: readonly bigint[],
  ts: readonly bigint[],
  clock: ReturnType<typeof bidRisk>
) {
  if (bid.held < bid.floor) return;
  const offer = openingArrival(bid, xs, ts);
  if (!offer) return;
  return { ...priceTiming(offer, clock), failedSamples: clock.failed };
}
