/** Development only. Observe current and earlier books without looking at the pending receipt. */
import assert from 'node:assert/strict';
import { surpriseCost } from './smart-arrival-rule';
import type { CapacityCosts } from './smart-execution-capacity';
import { bidRisk, latencyOpening } from './smart-latency-rule';
import type { selectMargin } from './smart-margin-rule';
import { confirmsQuote, trailingBid } from './smart-patience-rule';
import { stressedSale } from './smart-resilience-rule';
import { priceTiming } from './smart-tempo-rule';

const HOUR = 3_600_000;
const RATE = 10n ** 20n;
type Bid = Parameters<typeof latencyOpening>[0];
type Risk = ReturnType<typeof bidRisk>;
type Legacy = NonNullable<ReturnType<typeof latencyOpening>>;
export type ConfirmOpening = Legacy & {
  stableEntry?: true;
  fastHistory?: true;
  fastCredit?: string;
  margin?: NonNullable<ReturnType<typeof selectMargin>>['margin'];
  confirm?: { reason: 'stable' | 'fast' | 'unconfirmed' | 'supported' | 'reversal'; cleared: number; stale: number };
};

/** Two steady readings can qualify an otherwise unsupported discretionary bid.
 * Stress the sale at half depth with one extra network fee and require two observations a day apart.
 */
function stableOpening(
  bid: Bid,
  xs: readonly bigint[],
  ts: readonly bigint[],
  clock: Risk
): ConfirmOpening | undefined {
  const { q, held, floor, target, at, close, costs, delayBps, limitBps } = bid;
  if (!bid.ordinary || held >= target || held < floor) return;
  const elapsedMs = at - close || HOUR;
  const i = at === close ? 501 : 502;
  const prior = trailingBid(q, xs[i], ts[i], costs);
  const earlier = trailingBid(q, xs[i - 1], ts[i - 1], costs);
  if (!confirmsQuote(earlier, prior, HOUR, costs.slip) || !steady(prior, held, HOUR, elapsedMs, costs.slip)) return;
  const hurdle = q + costs.buyFee + 2n * costs.sellFee;
  let first = -1,
    last = -1,
    confirmed = 0;
  let quote = stressedSale(held, xs[0], ts[0], costs, limitBps);
  for (let j = 0; j < 502; j++) {
    const next = stressedSale(held, xs[j + 1], ts[j + 1], costs, limitBps);
    if ((quote * (10000n - delayBps)) / 10000n > hurdle && next >= quote) {
      if (first < 0) first = j;
      last = j;
      confirmed++;
    }
    quote = next;
  }
  if (last - first < 24) return;
  const offer = priceTiming(
    {
      action: 'opening',
      at,
      lagMs: 0,
      admitted: false,
      alternative: true,
      route: 'steady',
      input: String(q),
      minimum: String(held),
      floor: String(floor),
      target: String(target),
      limit: String(bid.cap),
      fee: String(costs.buyFee),
      earlier: String(earlier),
      prior: String(prior),
      elapsedMs,
      span: last - first,
      confirmed,
      surprise: String(surpriseCost(q, earlier, prior, held, elapsedMs)),
    },
    clock
  );
  return { ...offer, failedSamples: clock.failed, stableEntry: true };
}

/** Use the actual interval between independent observations, including partial-hour quotes. */
function steady(a: bigint, b: bigint, delay: number, elapsed: number, slip: bigint) {
  const low = a < b ? a : b;
  return low > 0n && (a + b - 2n * low) * BigInt(delay) * RATE <= low * BigInt(elapsed) * slip;
}

/** Only observed fast successes can unlock uncapped discretionary target headroom.
 * Neither headroom nor support from earlier books is credited to the ledger.
 */
export function confirmOpening(
  bid: Bid,
  xs: readonly bigint[],
  ts: readonly bigint[],
  clock: Risk
): ConfirmOpening | undefined {
  assert(xs.length === 503 && ts.length === 503 && bid.delayBps >= 0n && bid.delayBps < 10000n);
  const offer = latencyOpening(bid, xs, ts, clock);
  if (!offer) return stableOpening(bid, xs, ts, clock);
  // Subtract the one-hour prior mass to test only measured lags against the five-minute recovery boundary.
  const observed = clock.denominator - 336n * BigInt(HOUR) ** 2n;
  if (
    !bid.ordinary ||
    offer.alternative ||
    clock.samples === 0 ||
    clock.failed ||
    observed <= 0n ||
    clock.risk * 12n > observed
  )
    return offer;
  if (offer.admitted) return { ...offer, fastHistory: true };
  const credit = (bid.q * (bid.held - bid.target)) / bid.held;
  const allowed = bid.costs.buyFee * BigInt(HOUR) + credit * BigInt(HOUR - clock.estimateMs);
  if (BigInt(offer.surprise) * BigInt(clock.estimateMs) > allowed) return offer;
  return { ...offer, admitted: true, fastHistory: true, fastCredit: String(credit) };
}

/** Count moves in the same direction at least as fast as the current one.
 * A trial requires the next book to be known. Reprice the identical principal and signed haircut.
 */
export function survivalCounts(
  q: bigint,
  prior: bigint,
  now: bigint,
  elapsed: number,
  xs: readonly bigint[],
  ts: readonly bigint[],
  costs: CapacityCosts
) {
  assert(
    q > 0n && prior > 0n && now > 0n && prior !== now && Number.isSafeInteger(elapsed) && elapsed > 0 && elapsed <= HOUR
  );
  assert(xs.length === ts.length && xs.length >= 3);
  const rising = now > prior;
  const change = (rising ? now - prior : prior - now) * BigInt(HOUR);
  let cleared = 0,
    stale = 0;
  const quotes = xs.map((x, i) => trailingBid(q, x, ts[i], costs));
  for (let i = 1; i + 1 < quotes.length; i++) {
    const a = quotes[i - 1],
      b = quotes[i];
    if (!a || !b) continue;
    const move = rising ? b - a : a - b;
    if (move * prior * BigInt(elapsed) < change * a) continue;
    if (quotes[i + 1] >= b) cleared++;
    else stale++;
  }
  return { cleared, stale };
}

/** Decide only after final size selection. A deferral cannot cascade down the grid or create an order. */
export function confirmTiming(
  offer: ConfirmOpening,
  xs: readonly bigint[],
  ts: readonly bigint[],
  costs: CapacityCosts
): ConfirmOpening {
  const { elapsedMs, estimateMs } = offer;
  assert(offer.admitted && xs.length === 503 && ts.length === 503);
  assert([elapsedMs, estimateMs].every((t) => Number.isSafeInteger(t) && t > 0 && t <= HOUR));
  const current = BigInt(offer.minimum),
    prior = BigInt(offer.prior),
    earlier = BigInt(offer.earlier);
  assert(current > 0n && prior > 0n && earlier > 0n && BigInt(offer.input) > 0n && BigInt(offer.fee) === costs.buyFee);
  const finish = (reason: NonNullable<ConfirmOpening['confirm']>['reason'], counts = { cleared: 0, stale: 0 }) => ({
    ...offer,
    admitted: reason !== 'reversal' && reason !== 'unconfirmed',
    confirm: { reason, ...counts },
  });
  if (offer.samples > 0 && estimateMs < HOUR && offer.failedSamples === 0 && !offer.alternative && offer.fastHistory)
    return finish('fast');
  const quiet = steady(prior, current, estimateMs, elapsedMs, costs.slip);
  if (offer.alternative && (!quiet || !confirmsQuote(earlier, prior, estimateMs, costs.slip)))
    return finish('unconfirmed');
  if (quiet) return finish('stable');
  const counts = survivalCounts(BigInt(offer.input), prior, current, elapsedMs, xs, ts, costs);
  const enough = counts.cleared * HOUR > (counts.stale + 1) * estimateMs;
  return finish(enough ? 'supported' : 'reversal', counts);
}
