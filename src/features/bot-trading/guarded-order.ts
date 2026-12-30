/** Risk admission for Super Smart paper orders. All percentages below use integer basis points. */
const BPS = 10_000n;

/** Frozen at the decision hour. The adverse move is measured on two-hour intervals. */
export interface GuardedRegime {
  tailBps: bigint;
  trendBps: bigint;
  delayBps: bigint;
}

/** Balances and network fees are XOR base units. The signal quote is for the reviewed maximum. */
export interface GuardedBudget {
  cash: bigint;
  peak: bigint;
  limitBps: bigint;
  impactBps: bigint;
  costBps: bigint;
}

/** Round up every cost, including a positive fractional basis point. */
export function impactBps(numerator: bigint, denominator: bigint): bigint {
  if (numerator < 0n || denominator <= 0n || numerator > denominator) throw new Error('bots.errors.quote');
  return (numerator * BPS + denominator - 1n) / denominator;
}

/** Average the five worst two-hour drops over two days, counting gains as zero. */
export function guardedRegime(prices: readonly bigint[]): GuardedRegime {
  const recent = prices.slice(-50);
  if (recent.length !== 50 || recent.some((price) => price <= 0n)) throw new Error('bots.errors.history');
  const drops = recent.slice(2).map((end, index) => {
    const start = recent[index];
    return start > end ? impactBps(start - end, start) : 0n;
  });
  drops.sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
  const tailBps = (drops.slice(0, 5).reduce((total, drop) => total + drop, 0n) + 4n) / 5n;
  // The expected downside of a delayed order, including intervals with no decline.
  const delayBps = (drops.reduce((sum, drop) => sum + drop, 0n) + 47n) / 48n;
  // A one-hour jump can unwind before a sale. Include its full reversal in the delay scenario.
  const reversal = recent[49] > recent[48] ? impactBps(recent[49] - recent[48], recent[49]) : 0n;
  return {
    tailBps,
    delayBps: reversal > delayBps ? reversal : delayBps,
    trendBps: ((recent[49] - recent[25]) * BPS) / recent[25],
  };
}

/** Resist a falling market or suddenly thin book. In orderly markets allow extra bids. */
export function guardedRoute(regime: GuardedRegime, impact: bigint): 'defensive' | 'rebound' | 'range' {
  if (
    (regime.tailBps >= 1000n && regime.trendBps < 0n) ||
    regime.trendBps <= -1000n ||
    regime.tailBps >= 1500n ||
    impact > 500n
  )
    return 'defensive';
  return regime.trendBps > 0n && regime.tailBps <= 500n ? 'rebound' : 'range';
}

/** A reduced principal is always an exact quarter-step of the original base, rounded down. */
export function reducedPrincipal(order: bigint, base: bigint): boolean {
  return order > 0n && (order === (base * 3n) / 4n || order === base / 2n);
}

/**
 * Use only the unspent part of an 8% peak-to-equity risk budget. Charge both network fees,
 * both pool fees, both slippage allowances, one entry impact and twice that impact on exit
 * (half depth), plus the adverse delay estimate. Reserve at least the expiry loss allowance.
 * This is an entry stress test. A discontinuous market or an unavailable exit can lose more.
 */
export function fitsGuardedBudget(
  order: bigint,
  fees: bigint,
  budget: GuardedBudget,
  regime: GuardedRegime,
  orderImpact: bigint
): boolean {
  const { cash, peak, costBps } = budget;
  if (
    order <= 0n ||
    fees < 0n ||
    cash <= 0n ||
    cash > peak ||
    orderImpact < 0n ||
    costBps < 0n ||
    costBps >= BPS ||
    regime.delayBps < 0n ||
    regime.delayBps > BPS ||
    budget.limitBps <= 0n ||
    budget.limitBps > BPS
  )
    return false;
  // Reserve room for the whole lot to appreciate before the reverse swap.
  if (budget.impactBps > budget.limitBps && orderImpact * 4n > budget.limitBps * 3n) return false;
  if (orderImpact * 100n > budget.limitBps * 85n || orderImpact > 1499n) return false;
  const room = cash * BPS - peak * 9200n;
  if (order * 2500n > room || order > cash - fees) return false;
  // Each adverse move applies to the proceeds left by the previous one. Keep
  // fixed network fees outside the product and round every payout down.
  const afterCosts = (order * (BPS - costBps)) / BPS;
  const acquired = (afterCosts * (BPS - orderImpact)) / BPS;
  const repriced = (acquired * (BPS - regime.delayBps)) / BPS;
  const proceeds = (repriced * (BPS - 2n * orderImpact)) / BPS;
  return (order + fees - proceeds) * BPS <= room;
}

/** Require both fixed fees to fit the same principal at signal and fill. */
export function guardedFeesFit(order: bigint, base: bigint, fees: bigint): boolean {
  return fees >= 0n && order > 0n && (order < base ? 100n * fees <= 15n * order : 4n * fees <= order);
}

/**
 * Restrict expansion when reversing the proposed order at unchanged reserves would
 * consume over 4.5% of cash. For entry impact i, two equal-depth XYK legs retain
 * (1 - i)/(1 + i) before rate deductions. The full stress check still applies.
 */
export function curveExpansionFits(order: bigint, maximum: bigint, fees: bigint, budget: GuardedBudget): boolean {
  const { impactBps: impact, costBps, cash } = budget;
  if (order <= 0n || order > maximum || impact <= 0n || impact >= BPS || costBps < 0n || costBps >= BPS || fees < 0n)
    return false;
  const i = impactBps(order * impact, maximum * (BPS - impact) + order * impact);
  const proceeds = (order * (BPS - costBps) * (BPS - i)) / (BPS * (BPS + i));
  return (order + fees - proceeds) * BPS <= 450n * cash;
}

/**
 * Convert maximum-order impact to smaller-order impact by scaling XYK odds i / (1 − i).
 * Test a fixed ladder so a restored position has a verifiable principal. No fee-driven upsizing.
 */
export function guardedOrder(
  desired: bigint,
  base: bigint,
  maximum: bigint,
  fees: bigint,
  budget?: GuardedBudget,
  regime?: GuardedRegime
): bigint {
  if (!budget || !regime || budget.impactBps <= 0n || budget.impactBps >= BPS || desired > maximum) return 0n;
  const { impactBps: impact } = budget;
  for (const order of [desired, base, (base * 3n) / 4n, base / 2n]) {
    // Smaller trades must still fit the 15% network cost ceiling for additional bids.
    if (order > desired || !guardedFeesFit(order, base, fees)) continue;
    const estimate = impactBps(order * impact, maximum * (BPS - impact) + order * impact);
    if (fitsGuardedBudget(order, fees, budget, regime, estimate)) return order;
  }
  return 0n;
}
