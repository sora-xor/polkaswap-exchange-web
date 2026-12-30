/** Offline Smart Bid. Make at most one discretionary timing decision after the reviewed size search. */
import assert from 'node:assert/strict';
import { surpriseCost } from './smart-arrival-rule';
import { bidPlan } from './smart-bid-model';
import { sizeForExpiry } from './smart-expiry-rule';
import { trailingBid } from './smart-patience-rule';
import type { RecoveryTerms } from './smart-recovery-model';
import { priceTiming } from './smart-tempo-rule';
import { waitOpening, waitTiming, type WaitOpening } from './smart-wait-rule';

const HOUR = 3_600_000;
type Plan = ReturnType<typeof bidPlan>;
type Quote = Parameters<typeof waitOpening>[0];
type Clock = Parameters<typeof waitOpening>[3];
type Order = WaitOpening & {
  plan?: Plan;
  decision?: 'keep' | 'add' | 'defer';
  incumbent?: boolean;
  sizing?: ReturnType<typeof sizeForExpiry>['audit'];
};

/** Construct a probe only for the first independently cleared ordinary size when Wait has no offer.
 * It has no authority to submit until the cash and execution checks have both passed.
 */
export function probeBid(
  bid: Quote,
  xs: readonly bigint[],
  ts: readonly bigint[],
  clock: Clock
): WaitOpening | undefined {
  const { at, close, q, held, target, floor, cap, costs } = bid;
  if (!bid.ordinary || q > cap || held < floor) return;
  assert(q > 0n && floor > 0n && floor <= target && bid.limitBps === 500n && xs.length === 503 && ts.length === 503);
  assert(Number.isSafeInteger(at - close) && at >= close && at - close < HOUR);
  const elapsedMs = at - close || HOUR;
  const i = at === close ? 501 : 502;
  const prior = trailingBid(q, xs[i], ts[i], costs),
    earlier = trailingBid(q, xs[i - 1], ts[i - 1], costs);
  if (!earlier || !prior) return;
  const price = priceTiming(
    {
      at,
      action: 'opening',
      route: held >= target ? 'standard' : 'steady',
      alternative: held < target,
      lagMs: 0,
      confirmed: 0,
      span: 0,
      admitted: false,
      input: String(q),
      minimum: String(held),
      target: String(target),
      floor: String(floor),
      limit: String(cap),
      fee: String(costs.buyFee),
      prior: String(prior),
      earlier: String(earlier),
      elapsedMs,
      surprise: String(surpriseCost(q, earlier, prior, held, elapsedMs)),
    },
    clock
  );
  return { ...price, admitted: false, failedSamples: clock.failed };
}

/** Unknown evidence never changes the prior decision. A new bid needs a majority
 * of likely fills even after removing a success. A veto needs independent evidence
 * that the buy goes stale or that the guaranteed inventory never recovers.
 */
export function bidDecision(plan: Plan, estimateMs: number, incumbent: boolean) {
  assert(Number.isSafeInteger(estimateMs) && estimateMs > 0 && estimateMs <= HOUR);
  if (plan.status === 'unknown') return 'keep';
  const depths = [plan.full, plan.half];
  const n = plan.pairs.length;
  assert(n >= 3);
  const stale = plan.pairs.filter((p) => p.now === 'stale').length;
  const misses = plan.pairs.filter((p) => p.now !== 'fill').length;
  if (incumbent) {
    const staleMajority = 2 * (stale - 1) * estimateMs > (n - 1) * HOUR;
    const none = depths.every((d) => !d.sold);
    if (
      (staleMajority || none) &&
      depths.every((d) => BigInt(d.ordinary.cash) <= 0n && BigInt(d.ordinary.afterWorst) <= 0n)
    )
      return 'defer';
  } else if (
    2 * misses * estimateMs < (n - 1) * HOUR &&
    depths.every((d) => d.episodes >= 2 && BigInt(d.robust.cash) > 0n && BigInt(d.robust.afterBest) >= 0n)
  )
    return 'add';
  return 'keep';
}

/** Preserve the existing discretionary comparison and size when the timing model
 * is inconclusive. Requalify any smaller risk reserve from its own signed quote.
 */
export function chooseBid(
  offer: WaitOpening,
  xs: readonly bigint[],
  ts: readonly bigint[],
  terms: RecoveryTerms,
  base: bigint,
  tail: bigint,
  thin: boolean,
  reprice: (q: bigint) => WaitOpening | undefined
): Order {
  const check = (order: WaitOpening, allowNew: boolean): Order => {
    const prior = order.admitted ? waitTiming(order, xs, ts, terms) : order;
    const { admitted: incumbent, elapsedMs, estimateMs } = prior;
    const q = BigInt(prior.input),
      minimum = BigInt(prior.minimum);
    assert(minimum >= BigInt(prior.floor) && q <= BigInt(prior.limit!) && BigInt(prior.fee) === terms.costs.buyFee);
    const plan = bidPlan(q, minimum, xs, ts, terms, elapsedMs, estimateMs);
    const decision = incumbent || allowNew ? bidDecision(plan, estimateMs, incumbent) : 'keep';
    return { ...prior, plan, incumbent, decision, admitted: incumbent ? decision !== 'defer' : decision === 'add' };
  };
  const original = check(offer, true);
  const plan = original.plan!;
  if (
    !original.admitted ||
    !original.incumbent ||
    original.margin ||
    plan.status !== 'estimated' ||
    BigInt(plan.half.cash) >= 0n
  )
    return original;
  const { choice, audit } = sizeForExpiry(original, terms, xs, ts, base, tail, thin, (q) => {
    const smaller = reprice(q);
    if (!smaller?.admitted) return;
    const checked = check(smaller, false);
    return checked.admitted ? checked : undefined;
  });
  return { ...choice, sizing: audit };
}
