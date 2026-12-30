/** Entry size on a fixed-point grid for Smart v12 through v22. All amounts are in XOR base units. */
import {
  usesFineGrid,
  usesTightRecovery,
  usesReboundRoom,
  usesWideRange,
  coveredPullback,
  openingRecovery,
  lowRecoveryShock,
  usesImpactBudget,
  orderSteps,
  searchSteps,
} from './drawdown-budget';
import { impactRecovery, usesLiquidityBudget } from './impact-budget';
import { backedPullback, usesAdaptiveRules } from './liquidity-budget';
import { liquidOpening } from './adaptive-entry';
import { fitsFrontier, usesFrontierRules } from './frontier-order';
import { fitsCrowdedExit } from './crowd-risk';
import type { QuotePolicy, QuoteReference } from './quote-target';
import { impactBps, type GuardedBudget, type GuardedRegime } from './guarded-order';
const HOUR = 3_600_000;
const BPS = 10000n;

/** Validate the exact step on restore. Market conditions can have changed since the fill. */
export function resilientPrincipal(order: bigint, base: bigint, fees?: bigint, policy?: QuotePolicy): boolean {
  if (base <= 0n || order <= 0n || order > base || order < base / 2n) return false;
  const steps = orderSteps(policy);
  const index = (steps * order + base - 1n) / base;
  return (
    index >= steps / 2n &&
    (index * base) / steps === order &&
    (fees === undefined || (fees >= 0n && fees * 100n <= (usesFrontierRules(policy) ? 20n : 15n) * order))
  );
}

/** Recheck the peak cash constraint with the fee on the actual purchase quote. */
export function retainsCash(order: bigint, fee: bigint, budget?: GuardedBudget): boolean {
  return (
    !!budget &&
    order > 0n &&
    fee >= 0n &&
    budget.peak > 0n &&
    budget.cash <= budget.peak &&
    (budget.cash - order - fee) * BPS >= 8250n * budget.peak
  );
}

/**
 * Solve for the largest affordable grid step. For increasing principal the
 * constant-product impact, stressed loss and reserve consumption only increase.
 * Check the opposite (minimum economic size) constraint on the winner.
 */
export function resilientOrder(
  base: bigint,
  maximum: bigint,
  fees: bigint,
  budget: GuardedBudget | undefined,
  regime: GuardedRegime | undefined,
  opening: boolean,
  policy?: QuotePolicy,
  reviewedBuyFee?: bigint
): bigint {
  if (
    !budget ||
    !regime ||
    base <= 0n ||
    maximum < base ||
    fees < 0n ||
    budget.impactBps <= 0n ||
    budget.impactBps >= BPS
  )
    return 0n;
  // Preserve the symmetric estimate on legacy grants. The buy side
  // consumes cash immediately and can bind even at an unchanged total fee.
  const buyFee = usesFrontierRules(policy) && reviewedBuyFee !== undefined ? reviewedBuyFee : fees / 2n;
  const sellFee = fees - buyFee;
  if (buyFee < 0n || sellFee < 0n) return 0n;
  const i = budget.impactBps;
  // A small lot can fit the equity budget even if the entire purchase
  // is lost. Never propose one whose recovery bid has no positive rate.
  const adverse = regime.tailBps > regime.delayBps ? regime.tailBps : regime.delayBps;
  const shock = budget.costBps > adverse ? budget.costBps : adverse;
  const steps = searchSteps(policy, opening, regime.tailBps, i > budget.limitBps);
  let lo = steps / 2n,
    hi = steps,
    best = 0n;
  while (lo <= hi) {
    const mid = (lo + hi) / 2n;
    const order = (base * mid) / steps;
    const impact = impactBps(order * i, maximum * (BPS - i) + order * i);
    if (
      impact + (budget.costBps + 1n) / 2n + shock < BPS &&
      (usesFrontierRules(policy)
        ? fitsFrontier(order, buyFee, sellFee, budget, regime, impact, policy, opening)
        : retainsCash(order, fees / 2n, budget)) &&
      fitsCrowdedExit(order, buyFee, sellFee, budget, regime, impact, opening)
    ) {
      best = order;
      lo = mid + 1n;
    } else hi = mid - 1n;
  }
  if (usesAdaptiveRules(policy) && opening)
    best = liquidOpening(
      best,
      base,
      maximum,
      fees,
      i,
      regime.tailBps,
      usesImpactBudget(policy) ? regime.trendBps : undefined
    );
  return resilientPrincipal(best, base, fees, policy) ? best : 0n;
}

/**
 * Translate the base order's price signal onto the pool curve for the
 * smaller size. The additional recovery bid and sell targets charge the
 * full fixed fees. No projected proceeds enter the spendable balance.
 */
export function resilientBid(
  reference: QuoteReference,
  remainingMs: number,
  decimals: number,
  order: bigint,
  base: bigint,
  maximum: bigint,
  fees: bigint,
  signal: { minimum: bigint; recovery: bigint },
  gain?: bigint
) {
  const { smart, momentum, budget, regime } = reference;
  const support = smart?.support;
  const history = momentum?.recovery;
  if (
    !support ||
    !history ||
    !budget ||
    !regime ||
    !resilientPrincipal(order, base, undefined, momentum.rebound) ||
    fees < 0n ||
    budget.impactBps <= 0n ||
    budget.impactBps >= BPS ||
    maximum < base ||
    budget.costBps < 0n ||
    budget.costBps >= BPS ||
    !Number.isSafeInteger(remainingMs) ||
    remainingMs <= 0 ||
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 36
  )
    throw new Error('bots.errors.quote');
  // Output(z) is proportional to z / (R + z). Recover R from maximum impact odds.
  const i = budget.impactBps;
  const reserve = maximum * (BPS - i);
  const numerator = order * (reserve + base * i);
  const denominator = base * (reserve + order * i);
  const scaleSignal = (value: bigint) => (value * numerator + denominator - 1n) / denominator;
  let minimum = scaleSignal(signal.minimum);
  let recovery = scaleSignal(signal.recovery);
  const { sustained, events, close } = support;
  const quartile = events && events.quartile < history.quartile ? events.quartile : history.quartile;
  const level = quartile < sustained.second ? quartile : sustained.second;
  const impact = impactBps(order * i, reserve + order * i);
  const charge = impact + (budget.costBps + 1n) / 2n;
  // Require the estimated reverse swap to pay principal and both network
  // fees. Round the output hurdle up, including a partial last base unit.
  const required = (price: bigint, shock: bigint) => {
    const rate = price * (BPS - charge - shock);
    if (price <= 0n || rate <= 0n || shock < 0n) throw new Error('bots.errors.quote');
    return ((order + fees) * BPS * 10n ** BigInt(18 + decimals) + rate - 1n) / rate;
  };
  if (!sustained.crash && history.high < 2n * close && remainingMs > 96 * HOUR && charge + regime.delayBps < BPS) {
    const joint = required(sustained.day < level ? sustained.day : level, regime.delayBps);
    if (joint < minimum) minimum = joint;
    if (joint < recovery) recovery = joint;
  }
  // Even in a quiet market a full recovery to the weekly high must
  // cover both fees. With enough distinct runs, stress the principal
  // exposed to price changes. Fixed XOR fees are paid in full either way.
  const tail = (regime.tailBps * order + order + fees - 1n) / (order + fees);
  const premium = tail > budget.costBps ? tail : budget.costBps;
  let floor = required(history.high, events ? premium : 0n);
  if (events) {
    const upper = sustained.day > sustained.second ? sustained.day : sustained.second;
    if (5n * history.high > 6n * upper) {
      const backed = required(level, regime.delayBps);
      if (backed > floor) floor = backed;
    }
    if (remainingMs <= 120 * HOUR) {
      const lower = sustained.day < sustained.second ? sustained.day : sustained.second;
      const late = required(lower, 0n);
      if (late > floor) floor = late;
    }
  }
  // When the close has fallen below the lower quartile and is still down
  // over two days, price the excess tail beyond the 5% sale impact limit.
  if (
    close < support.lowerQuartile &&
    events?.falling &&
    (gain === undefined || 4n * gain < order || remainingMs <= 168 * HOUR)
  ) {
    const excess = regime.tailBps - 500n;
    const shock = excess > regime.delayBps ? excess : regime.delayBps;
    const adverse = required(level, shock);
    if (adverse > floor) floor = adverse;
  }
  if (usesFrontierRules(momentum.rebound)) {
    // A second route requires support from the lower of both days or
    // both upper quartiles, plus a stress test at the weekly high.
    if (remainingMs > 96 * HOUR) {
      const lower = sustained.day < sustained.second ? sustained.day : sustained.second;
      const backed = required(
        quartile > lower ? quartile : lower,
        budget.costBps > regime.delayBps ? budget.costBps : regime.delayBps
      );
      const stressed = required(history.high, premium);
      const limit = backed > stressed ? backed : stressed;
      if (limit < floor) floor = limit;
    }
    // An opening that stopped falling in the low quartile can instead
    // use the 48-hour upper decile, paying a second variable-cost margin.
    const anchor = support.frontier?.recovery;
    if (gain === undefined && anchor && anchor > close && remainingMs > 120 * HOUR) {
      const bid = required(anchor, budget.costBps);
      if (bid < minimum) minimum = bid;
      if (bid < floor) floor = bid;
    }
  }
  if (
    usesAdaptiveRules(momentum.rebound) &&
    gain === undefined &&
    support.expansion &&
    regime.tailBps <= 500n &&
    remainingMs > 72 * HOUR
  ) {
    // Price the smaller opening independently, including both fixed fees.
    const bid = required(support.expansion, 0n);
    if (bid < minimum) minimum = bid;
    if (bid < floor) floor = bid;
  }
  if (usesLiquidityBudget(momentum.rebound)) {
    if (
      gain !== undefined &&
      remainingMs > 24 * HOUR &&
      remainingMs <= 72 * HOUR &&
      backedPullback(reference, order, fees, gain) &&
      charge + 300n < BPS
    ) {
      // A repeat can improve the ordinary bid, never the recovery floor.
      const bid = required(sustained.day, 300n);
      if (bid < minimum) minimum = bid;
    }
    const range = support.pullback;
    if (gain === undefined && range && range.high > close && range.low > 0n) {
      const quiet =
        remainingMs > 168 * HOUR &&
        range.quiet &&
        100n * close <= 102n * range.low &&
        100n * range.high >= 130n * close &&
        regime.tailBps >= 500n &&
        regime.tailBps <= 1000n;
      const thin =
        remainingMs > 144 * HOUR &&
        budget.impactBps > budget.limitBps &&
        budget.impactBps <= 550n &&
        regime.tailBps >= 1500n &&
        close <= support.lowerQuartile &&
        100n * close <= 105n * range.low;
      const shock = regime.delayBps + (quiet ? regime.tailBps / 2n : 0n);
      if ((quiet || thin) && charge + shock < BPS) {
        const bid = required(range.high, shock);
        if (bid < minimum) minimum = bid;
        if (bid < floor) floor = bid;
      }
    }
  }
  if (usesImpactBudget(momentum.rebound)) {
    if (gain === undefined) {
      const anchor = impactRecovery(
        support.context,
        support.pullback,
        close,
        history.high,
        sustained.day,
        regime.tailBps,
        remainingMs
      );
      if (anchor && charge + regime.delayBps < BPS) {
        const bid = required(anchor, regime.delayBps);
        if (bid < minimum) minimum = bid;
        if (bid < floor) floor = bid;
      }
    }
    if (
      (momentum.rebound === 'smart-v17' || usesFineGrid(momentum.rebound)) &&
      gain === undefined &&
      close === support.pullback?.low
    ) {
      const shock = lowRecoveryShock(remainingMs, i, budget.limitBps, regime.tailBps, regime.delayBps);
      if (shock !== undefined && charge + shock < BPS) {
        const bid = required(history.high, shock);
        if (bid < minimum) minimum = bid;
        if (bid < floor) floor = bid;
      }
    }
    if (usesFineGrid(momentum.rebound)) {
      if (gain === undefined) {
        const anchor = openingRecovery(reference, remainingMs);
        if (anchor && charge + anchor.shock < BPS) {
          const bid = required(anchor.price, anchor.shock);
          if (bid < minimum) minimum = bid;
          if (bid < floor) floor = bid;
        }
      } else if (remainingMs > 72 * HOUR && coveredPullback(reference, order, fees, gain)) {
        const adverse = regime.tailBps > regime.delayBps ? regime.tailBps : regime.delayBps;
        if (charge + adverse < BPS) {
          const bid = required(history.high, adverse);
          if (bid < minimum) minimum = bid;
          if (bid < floor) floor = bid;
        }
      } else if (
        remainingMs > 48 * HOUR &&
        events &&
        close === support.pullback?.low &&
        gain >= fees &&
        5n * gain < order &&
        regime.trendBps < 0n &&
        regime.tailBps >= 1000n &&
        charge + regime.delayBps < BPS
      ) {
        // Without 20% cover the original floor and both quartile vetoes bind.
        const bid = required(history.high, regime.delayBps);
        if (bid < minimum) minimum = bid;
      }
    }
    // Low pool impact can hide an uneconomic small lot. Require both
    // fixed fees at the sustained daily high under the full downside.
    const covered =
      usesTightRecovery(momentum.rebound) &&
      gain !== undefined &&
      remainingMs > 168 * HOUR &&
      coveredPullback(reference, order, fees, gain);
    if (i <= 300n && 1000n * fees > (covered ? 165n : 160n) * order && regime.tailBps >= 500n) {
      const stressed = required(sustained.day, regime.tailBps);
      if (stressed > floor) floor = stressed;
    }
  }
  if (gain === undefined && usesTightRecovery(momentum.rebound) && support.pullback) {
    const { high, low } = support.pullback;
    const adverse = regime.tailBps > regime.delayBps ? regime.tailBps : regime.delayBps;
    if (events?.falling && close === low && regime.tailBps <= 500n && (history.high - close) * order < fees * close) {
      // Avoid relying entirely on an extrapolation when a full weekly rebound cannot pay both fees.
      const bid = required(history.high, regime.delayBps);
      if (bid > floor) floor = bid;
    }
    if (
      events?.falling &&
      close === low &&
      support.expansion &&
      support.context &&
      close > support.context.low &&
      regime.tailBps > 500n &&
      regime.tailBps <= 1000n &&
      regime.trendBps < 0n &&
      i > 300n &&
      high === history.high &&
      high * 100n >= 120n * close &&
      remainingMs > 168 * HOUR &&
      remainingMs <= 288 * HOUR &&
      charge + adverse < BPS
    ) {
      // Wait out the initial two days. Price only half of a full range extension.
      const bid = required((high + support.expansion) / 2n, adverse);
      if (bid < minimum) minimum = bid;
      if (bid < floor) floor = bid;
    }
    if (!events && close !== low && regime.trendBps <= -1000n && regime.tailBps <= 1000n) {
      const bid = required(sustained.day, regime.delayBps);
      if (bid > floor) floor = bid;
    }
  }
  if (
    usesTightRecovery(momentum.rebound) &&
    gain !== undefined &&
    3n * gain >= order &&
    remainingMs > 168 * HOUR &&
    events &&
    regime.trendBps < 0n &&
    regime.tailBps >= 1000n &&
    regime.tailBps <= 1500n &&
    regime.delayBps <= 250n
  ) {
    // Test two scenarios. Only the lower quartile can draw on one third of
    // realized gains. The stressed weekly high must repay the lot on its own.
    const half = (regime.tailBps + 1n) / 2n;
    if (charge + half < BPS) {
      const peak = required(history.high, half);
      const anchor = required(quartile, regime.delayBps);
      const backed = anchor - (anchor * (gain / 3n)) / (order + fees);
      const bid = peak > backed ? peak : backed;
      if (bid < minimum) minimum = bid;
      if (bid < floor) floor = bid;
    }
  }
  const repeat = repeatRecoveryBid(reference, remainingMs, order, fees, gain, premium, required);
  if (repeat !== undefined) {
    if (repeat < minimum) minimum = repeat;
    if (repeat < floor) floor = repeat;
  }
  return { minimum: minimum > floor ? minimum : floor, recovery: recovery > floor ? recovery : floor };
}

/**
 * Compare repeat bids. Every scenario within a bid must
 * clear its own hurdle. Only settled gains may offset a delayed sale.
 */
function repeatRecoveryBid(
  reference: QuoteReference,
  remainingMs: number,
  order: bigint,
  fees: bigint,
  gain: bigint | undefined,
  premium: bigint,
  required: (price: bigint, shock: bigint) => bigint
): bigint | undefined {
  const { smart, momentum, regime, budget } = reference;
  const support = smart?.support;
  const history = momentum?.recovery;
  if (
    !usesReboundRoom(momentum?.rebound) ||
    smart?.firstPurchase !== false ||
    gain === undefined ||
    gain <= 0n ||
    5n * fees > order ||
    !regime ||
    regime.tailBps < 0n ||
    regime.delayBps < 0n ||
    !budget ||
    !history ||
    !support?.events ||
    support.close <= 0n
  )
    return;
  const { tailBps: tail, delayBps: delay } = regime;
  const impact = budget.impactBps;
  const atLow = support.close === support.pullback?.low;
  const { day, second } = support.sustained;
  const lower = day < second ? day : second;
  const events = support.events.quartile;
  const quartile = events < history.quartile ? events : history.quartile;
  const upper = events > history.quartile ? events : history.quartile;
  const aligned = quartile > 0n && 100n * quartile >= 99n * upper;
  const supportPrice = quartile < lower ? quartile : lower;
  const available = gain < fees ? gain : fees;
  /** Round the settled XOR credit down in DAI and never project a negative cost. */
  const backed = (price: bigint, credit: bigint) => {
    const full = required(price, delay);
    return credit >= order + fees ? 0n : full - (full * credit) / (order + fees);
  };
  let best: bigint | undefined;
  /** Compare complete alternatives so one scenario cannot subsidize another. */
  const consider = (...hurdles: bigint[]) => {
    const bid = hurdles.reduce((a, b) => (a > b ? a : b));
    if (best === undefined || bid < best) best = bid;
  };
  if (
    momentum.rebound === 'smart-v22' &&
    remainingMs > 96 * HOUR &&
    // Cover two thirds of principal in addition to the full estimated downside.
    3n * gain * BPS >= order * (2n * BPS + 3n * tail) &&
    regime.trendBps >= -500n &&
    regime.trendBps <= 500n &&
    impact <= 400n &&
    tail <= 1000n &&
    delay <= 150n &&
    aligned
  ) {
    // Charge the full delay at every level. The weekly high must cover
    // principal and fees without drawing on any of the realized gain.
    consider(required(history.high, delay), backed(supportPrice, gain / 3n));
  }
  if (regime.trendBps >= 0n) return best;
  if (
    momentum.rebound === 'smart-v22' &&
    remainingMs > 60 * HOUR &&
    atLow &&
    impact <= 450n &&
    tail <= 2000n &&
    delay <= 400n &&
    gain * BPS >= order * delay &&
    4n * gain >= fees
  ) {
    // Gains qualify this repeat but cannot reduce either stressed cost.
    consider(required(history.high, tail), required(supportPrice, (tail + 1n) / 2n));
  }
  const current = usesWideRange(momentum.rebound);
  const shorter = current && 4n * gain >= order && delay <= 200n;
  const covered = gain * BPS >= order * tail;
  if (
    atLow &&
    covered &&
    remainingMs > (shorter ? 72 : 96) * HOUR &&
    impact <= 450n &&
    tail <= 1500n &&
    delay <= 300n
  ) {
    consider(required(history.high, (tail + 1n) / 2n), backed(quartile, available / 4n), backed(lower, available / 8n));
  }
  if (!current || remainingMs <= 120 * HOUR) return best;
  if (atLow && covered && 2n * gain >= fees && impact <= 400n && tail <= 500n && delay <= 150n) {
    // Only the weaker high may use credit. Stress every other price in full.
    consider(
      required(history.high, tail),
      required(quartile, tail),
      required(day > second ? day : second, tail),
      backed(lower, available)
    );
  }
  if (
    impact <= 350n &&
    tail <= 1750n &&
    delay <= 400n &&
    aligned &&
    4n * gain < order &&
    gain * BPS >= 2n * order * delay
  ) {
    // Both quartiles must still pass the live quote test in acceptsRecoveryBid.
    consider(required(history.high, premium), backed(lower, available / 8n));
  }
  return best;
}
