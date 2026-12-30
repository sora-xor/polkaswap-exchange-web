/** Offline rule for opening risk. Do not use grant outcomes, future delays or replay stress labels. */
import assert from 'node:assert/strict';
import { searchSteps } from '@/features/bot-trading/drawdown-budget';
import { surpriseCost } from './smart-arrival-rule';
import { confirmsQuote, trailingBid } from './smart-patience-rule';
import type { RecoveryTerms } from './smart-recovery-model';
import { entryForecast } from './smart-regime-model';
import { priceTiming } from './smart-tempo-rule';
import { waitOpening, waitTiming, type WaitOpening } from './smart-wait-rule';

const HOUR = 3_600_000;
type Bid = Parameters<typeof waitOpening>[0];
type Clock = Parameters<typeof waitOpening>[3];
type Forecast = ReturnType<typeof entryForecast>;
type Offer = WaitOpening & {
  forecast?: Forecast;
  matchedEntry?: boolean;
  staleVeto?: boolean;
  sizing?: { original: string; proposed: string; reduced: boolean; before: Forecast };
};

/** A new opening must earn cash at both depths after deleting the best outcome,
 * and a majority of matched bids must complete a profitable round trip.
 */
export function earnsCash(f: Forecast) {
  const count = f.offsets.length;
  return count >= 3 && [f.full, f.half].every((s) => 2 * s.sold > count && BigInt(s.robust) > 0n);
}

/** Seek additional opportunities only after two quiet readings above the hard floor.
 * Never revive a veto or apply the fallback to the uncapped comparison quote.
 */
export function regimeBid(
  bid: Bid,
  xs: readonly bigint[],
  ts: readonly bigint[],
  clock: Clock,
  terms: RecoveryTerms,
  cap: bigint
): Offer | undefined {
  const incumbent = waitOpening(bid, xs, ts, clock);
  const { ordinary, at, close, q, held, floor, target, costs } = bid;
  if (incumbent || !ordinary || q > cap || held < floor || held > terms.lotCap || terms.remainingMs <= 24 * HOUR)
    return incumbent;
  assert(q <= bid.cap && floor > 0n && floor <= target && bid.limitBps === 500n);
  const elapsedMs = at - close || HOUR;
  const i = at === close ? 501 : 502;
  const prior = trailingBid(q, xs[i], ts[i], costs);
  const earlier = trailingBid(q, xs[i - 1], ts[i - 1], costs);
  if (
    !confirmsQuote(earlier, prior, HOUR, costs.slip) ||
    !confirmsQuote(prior, held, HOUR, (costs.slip * BigInt(elapsedMs)) / BigInt(HOUR))
  )
    return;
  assert(held === trailingBid(q, terms.x, terms.t, terms.costs));
  const forecast = entryForecast(q, xs, ts, terms, elapsedMs);
  const pricing = priceTiming(
    {
      action: 'opening',
      route: 'steady',
      alternative: held < target,
      admitted: false,
      lagMs: 0,
      at,
      elapsedMs,
      span: 0,
      confirmed: 0,
      prior: String(prior),
      earlier: String(earlier),
      surprise: String(surpriseCost(q, earlier, prior, held, elapsedMs)),
      input: String(q),
      fee: String(costs.buyFee),
      minimum: String(held),
      target: String(target),
      floor: String(floor),
      limit: String(bid.cap),
    },
    clock
  );
  return {
    ...pricing,
    admitted: pricing.admitted && earnsCash(forecast),
    failedSamples: clock.failed,
    forecast,
    matchedEntry: true,
  };
}

/** Withhold a fraction of one extra sale fee for a purchase that could remain
 * trapped. A stale purchase is a paid failure but has no stranded inventory.
 */
export function regimeSize(
  q: bigint,
  f: Forecast,
  terms: RecoveryTerms,
  base: bigint,
  steps: bigint,
  estimateMs: number
) {
  const { buyFee, sellFee } = terms.costs;
  assert(q > 0n && q <= terms.ceiling && base > 0n && steps >= 2n && buyFee > 0n && sellFee > 0n);
  assert(Number.isSafeInteger(estimateMs) && estimateMs > 0 && estimateMs <= HOUR);
  const count = f.offsets.length,
    trapped = count - f.half.stale - f.half.sold;
  assert(count > 0 && Number.isSafeInteger(trapped) && trapped >= 0 && trapped <= count);
  if (!trapped) return q;
  const denominator = BigInt(count) * BigInt(HOUR);
  const reserve = (sellFee * BigInt(trapped) * BigInt(estimateMs) + denominator - 1n) / denominator;
  const min = 5n * (buyFee + sellFee);
  if (q <= min || q <= reserve) return q;
  const low = (min * steps + base - 1n) / base;
  const index = ((q - reserve + 1n) * steps - 1n) / base;
  const bottom = low > steps / 2n ? low : steps / 2n;
  const value = (base * (index > bottom ? index : bottom)) / steps;
  return value >= min && value < q ? value : q;
}

/** Apply the timing veto once on the selected size. A smaller alternative must
 * still satisfy every admission test and preserve both ordinary and trimmed cash.
 */
export function regimeChoice(
  offer: Offer,
  xs: readonly bigint[],
  ts: readonly bigint[],
  terms: RecoveryTerms,
  base: bigint,
  tail: bigint,
  thin: boolean,
  reprice: (q: bigint) => Offer | undefined
): Offer {
  const evaluate = (bid: Offer): Offer => {
    const timed = waitTiming(bid, xs, ts, terms);
    if (!timed.admitted) return timed;
    const q = BigInt(timed.input);
    assert(BigInt(timed.minimum) === trailingBid(q, terms.x, terms.t, terms.costs));
    const forecast = bid.forecast ?? entryForecast(q, xs, ts, terms, timed.elapsedMs);
    const staleVeto =
      2 * forecast.full.stale * timed.estimateMs > HOUR * forecast.offsets.length &&
      BigInt(forecast.full.cash) <= 0n &&
      BigInt(forecast.half.cash) <= 0n;
    return { ...timed, forecast, staleVeto, admitted: !staleVeto };
  };
  const first = evaluate(offer),
    before = first.forecast;
  if (!first.admitted || !before || first.margin) return first;
  const q = BigInt(first.input);
  const proposed = regimeSize(q, before, terms, base, searchSteps('smart-v22', true, tail, thin), first.estimateMs);
  if (proposed === q) return first;
  const second = reprice(proposed);
  const other = second?.admitted ? evaluate(second) : undefined;
  if (other) assert(BigInt(other.input) === proposed && other.at === first.at && other.fee === first.fee);
  const after = other?.forecast;
  const reduced = !!(
    other?.admitted &&
    after &&
    (['full', 'half'] as const).every((depth) => {
      const a = after[depth],
        b = before[depth];
      return (
        a.sold >= b.sold &&
        a.stale <= b.stale &&
        a.failures <= b.failures &&
        a.hours <= b.hours &&
        BigInt(a.cash) >= BigInt(b.cash) &&
        BigInt(a.robust) >= BigInt(b.robust)
      );
    })
  );
  return {
    ...(reduced ? other! : first),
    sizing: { original: first.input, proposed: String(proposed), reduced, before },
  };
}
