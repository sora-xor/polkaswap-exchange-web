/** Offline Smart decision points. Only finalized history and contemporaneous quotes enter this module. */
import assert from 'node:assert/strict';
import { searchSteps } from '@/features/bot-trading/drawdown-budget';
import { surpriseCost } from './smart-arrival-rule';
import { bidRecovery, compareFirst, expiryBook, type Liquidation } from './smart-expiry-model';
import { confirmsQuote, trailingBid, type SaleOffer } from './smart-patience-rule';
import type { RecoveryTerms } from './smart-recovery-model';
import { priceTiming } from './smart-tempo-rule';
import { waitOpening, type WaitOpening } from './smart-wait-rule';

const HOUR = 3_600_000;
type Bid = Parameters<typeof waitOpening>[0];
type Clock = Parameters<typeof waitOpening>[3];
type Evidence = ReturnType<typeof bidRecovery>;
export type ExpiryOffer = WaitOpening & {
  supportedToExpiry?: true;
  sizing?: ReturnType<typeof sizeForExpiry>['audit'];
};

/** Use only the guaranteed DAI and the unspent fee balance after this proposed buy. */
function recovery(input: bigint, held: bigint, terms: RecoveryTerms, xs: readonly bigint[], ts: readonly bigint[]) {
  const { costs: c, available, remainingMs } = terms;
  assert(input > 0n && input <= terms.ceiling && held > 0n && held <= terms.lotCap && terms.opening);
  assert(c.buyFee > 0n && c.slip === 5n * 10n ** 17n);
  return bidRecovery(
    {
      held,
      cost: input + c.buyFee,
      available: available - c.buyFee,
      fee: c.sellFee,
      sellRate: c.sellRate,
      remainingMs,
    },
    xs,
    ts
  );
}

/** A stable price above the recovery floor may be supported by repeated cash recovery
 * through expiry. Require a positive cash balance after removing the best origin,
 * even if the very first sale fails. A vetoed or unsteady bid cannot use this path.
 */
export function expiryBid(
  bid: Bid,
  xs: readonly bigint[],
  ts: readonly bigint[],
  clock: Clock,
  terms: RecoveryTerms
): ExpiryOffer | undefined {
  const offer = waitOpening(bid, xs, ts, clock);
  const { held, q, target, floor, ordinary, costs, at, close } = bid;
  if (offer || !ordinary || held >= target || held < floor || held > terms.lotCap || terms.remainingMs < 7 * HOUR)
    return offer;
  const elapsedMs = at - close || HOUR;
  const i = at === close ? 501 : 502;
  const prior = trailingBid(q, xs[i], ts[i], costs),
    earlier = trailingBid(q, xs[i - 1], ts[i - 1], costs);
  if (
    !confirmsQuote(earlier, prior, HOUR, costs.slip) ||
    !confirmsQuote(prior, held, HOUR, (costs.slip * BigInt(elapsedMs)) / BigInt(HOUR))
  )
    return;
  const evidence = recovery(q, held, terms, xs, ts);
  if (
    ![evidence.full, evidence.half].every((d) =>
      [d.ordinary, d.failed].every((s) => s.recovered * 2 > s.paths && BigInt(s.withoutBest) > 0n)
    )
  )
    return;
  const pricing = priceTiming(
    {
      action: 'opening',
      route: 'steady',
      alternative: true,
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
  return { ...pricing, failedSamples: clock.failed, supportedToExpiry: true };
}

/** Target up to one sale fee before grid rounding in proportion to the overdue share
 * under a paid first failure and the opening lag. Round down to the approved grid.
 */
export function reserveBid(
  original: bigint,
  terms: RecoveryTerms,
  base: bigint,
  tail: bigint,
  thin: boolean,
  estimateMs: number,
  evidence: Evidence
) {
  const { buyFee, sellFee } = terms.costs;
  assert(
    Number.isSafeInteger(estimateMs) &&
      estimateMs >= 0 &&
      estimateMs <= HOUR &&
      base > 0n &&
      original > 0n &&
      original <= terms.ceiling
  );
  const { failed } = evidence.half;
  assert(failed.paths > 0 && failed.recovered >= 0 && failed.recovered <= failed.paths);
  const numerator = sellFee * BigInt(failed.paths - failed.recovered) * BigInt(estimateMs);
  const denominator = BigInt(failed.paths) * BigInt(HOUR);
  if (!numerator) return original;
  const cap = original - (numerator + denominator - 1n) / denominator;
  const steps = searchSteps('smart-v22', true, tail, thin);
  const low = 5n * (buyFee + sellFee);
  if (original < low || cap <= 0n) return original;
  const min = (low * steps + base - 1n) / base;
  const index = ((cap + 1n) * steps - 1n) / base;
  const bottom = min > steps / 2n ? min : steps / 2n;
  const value = (base * (index > bottom ? index : bottom)) / steps;
  return value >= low && value < original ? value : original;
}

/** Use one paired alternative. Protect fixed-fee coverage by requiring no fewer
 * recoveries, no extra failures or locked hours, and no lower spendable cash in
 * each of four comparisons. Ties prefer the smaller amount at risk.
 */
export function sizeForExpiry(
  offer: WaitOpening,
  terms: RecoveryTerms,
  xs: readonly bigint[],
  ts: readonly bigint[],
  base: bigint,
  tail: bigint,
  thin: boolean,
  reprice: (input: bigint) => WaitOpening | undefined
) {
  assert(offer.admitted);
  const q = BigInt(offer.input),
    held = BigInt(offer.minimum);
  const original = recovery(q, held, terms, xs, ts);
  const proposed = reserveBid(q, terms, base, tail, thin, offer.estimateMs, original);
  const other = proposed < q ? reprice(proposed) : undefined;
  let smaller: Evidence | undefined;
  if (other?.admitted) {
    assert(
      other.at === offer.at &&
        BigInt(other.input) === proposed &&
        BigInt(other.minimum) <= held &&
        other.fee === offer.fee
    );
    smaller = recovery(proposed, BigInt(other.minimum), terms, xs, ts);
  }
  const beats = (a: Evidence['full'], b: Evidence['full']) =>
    (['ordinary', 'failed'] as const).every((key) => {
      const x = a[key],
        y = b[key];
      return (
        x.paths === y.paths &&
        x.recovered >= y.recovered &&
        x.failures <= y.failures &&
        x.hours <= y.hours &&
        BigInt(x.cash) >= BigInt(y.cash)
      );
    });
  const reduced = !!smaller && beats(smaller.full, original.full) && beats(smaller.half, original.half);
  return {
    choice: reduced ? other! : offer,
    audit: {
      originalInput: String(q),
      originalHeld: String(held),
      proposed: String(proposed),
      remainingMs: terms.remainingMs,
      original,
      smaller,
      reduced,
    },
  };
}

type FirstExit = Liquidation & {
  at: number;
  minimum: bigint;
  hurdle: bigint;
  lastReceipt: number;
  lagMs: number;
  deferred: boolean;
};

/** Evaluate only the first positive-margin whole sale after a slow purchase.
 * Both liquidity assumptions must agree. No decision can change a signed minimum.
 */
export function firstExit(q: FirstExit, previous: SaleOffer | undefined, xs: readonly bigint[], ts: readonly bigint[]) {
  const { at, minimum, hurdle, fee, cost, lastReceipt, lagMs } = q;
  assert(
    [at, lastReceipt].every(Number.isSafeInteger) && at > lastReceipt && lastReceipt >= 0 && q.remainingMs > 6 * HOUR
  );
  assert(minimum > cost + fee && hurdle > 0n);
  const prior =
    previous &&
    previous.at === at - HOUR &&
    previous.at > lastReceipt &&
    previous.held === q.held &&
    previous.cost === cost &&
    previous.fee === fee
      ? previous.minimum
      : undefined;
  const score = (depth: 1n | 2n) => compareFirst(q, expiryBook(q, xs, ts, depth), minimum, prior, lagMs);
  const full = score(1n),
    half = score(2n);
  const both = [full, half];
  const advance =
    prior !== undefined &&
    prior > cost + fee &&
    minimum >= prior &&
    both.every((s) => s.samples > 0 && BigInt(s.submit) > 0n && BigInt(s.robustNow) > 0n);
  const defer =
    !q.deferred &&
    q.available >= 2n * fee &&
    both.every(
      (s) =>
        s.samples > 0 &&
        BigInt(s.bad) * fee >= (BigInt(s.mass) - BigInt(s.bad)) * (minimum - cost - fee) &&
        BigInt(s.robustLater) > 0n &&
        BigInt(s.wait.withoutBest) > 0n &&
        BigInt(s.wait.cash) > BigInt(s.failed.cash)
    );
  const action = minimum >= hurdle ? (defer ? 'defer' : 'submit') : advance ? 'advance' : 'skip';
  return {
    action,
    full,
    half,
    lagMs,
    prior: prior === undefined ? undefined : String(prior),
    hurdle: String(hurdle),
    remainingMs: q.remainingMs,
    alreadyDeferred: q.deferred,
  };
}
