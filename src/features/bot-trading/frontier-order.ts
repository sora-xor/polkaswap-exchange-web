/** Risk constraints for Smart v13 through v22. Amounts are in XOR base units. */
import { usesWideRange, usesReboundRoom, usesFineGrid, usesImpactBudget } from './drawdown-budget';
import { usesLiquidityBudget } from './impact-budget';
import { usesAdaptiveRules } from './liquidity-budget';
import type { GuardedBudget, GuardedRegime } from './guarded-order';

const BPS = 10000n;
const HOUR = 3600000;

/** Policies that budget the buy fee separately and check the two-hour shock at admission. */
export function usesFrontierRules(
  policy?: string
): policy is
  | 'smart-v13'
  | 'smart-v14'
  | 'smart-v15'
  | 'smart-v16'
  | 'smart-v17'
  | 'smart-v18'
  | 'smart-v19'
  | 'smart-v20'
  | 'smart-v21'
  | 'smart-v22' {
  return policy === 'smart-v13' || usesAdaptiveRules(policy);
}

/**
 * Charge both fixed fees and an additive two-hour loss scenario including
 * costs, both directions of observed impact and the worse of tail or delay.
 * Keep the illiquid cash constraint independent from the marked loss.
 */
export function fitsFrontier(
  order: bigint,
  buyFee: bigint,
  sellFee: bigint,
  budget: GuardedBudget | undefined,
  regime: GuardedRegime | undefined,
  impact: bigint,
  policy?: string,
  opening = true
): boolean {
  if (
    !budget ||
    !regime ||
    order <= 0n ||
    buyFee < 0n ||
    sellFee < 0n ||
    impact <= 0n ||
    impact >= BPS ||
    budget.cash > budget.peak ||
    budget.peak <= 0n ||
    budget.costBps < 0n ||
    regime.tailBps < 0n ||
    regime.delayBps < 0n
  )
    return false;
  const adverse = regime.tailBps > regime.delayBps ? regime.tailBps : regime.delayBps;
  const loss = (buyFee + sellFee) * BPS + order * (budget.costBps + 2n * impact + adverse);
  const cashBps = usesWideRange(policy)
    ? 8720n
    : policy === 'smart-v20'
      ? 8710n
      : policy === 'smart-v19'
        ? 8685n
        : usesFineGrid(policy)
          ? 8667n
          : policy === 'smart-v17'
            ? 8650n
            : policy === 'smart-v16'
              ? 8625n
              : policy === 'smart-v15'
                ? 8600n
                : policy === 'smart-v14'
                  ? 8575n
                  : 8500n;
  const shockLimit = usesFineGrid(policy) ? 478n : policy === 'smart-v17' ? 480n : 500n;
  // For an opening, protect both legs against delay over half of the
  // 5% sale limit. Charge the smaller of that buffer and 5% of principal.
  // Keeping it in the same inequality makes the sizing test monotone.
  const excess = policy === 'smart-v22' && opening && regime.delayBps > 250n ? regime.delayBps - 250n : 0n;
  const buffer = order * (excess > 250n ? 500n : 2n * excess);
  return loss <= budget.peak * shockLimit && (budget.cash - order - buyFee) * BPS >= cashBps * budget.peak + buffer;
}

/** Freeze a short recovery price and an opening veto at the signal, never at the execution close. */
export function frontierSignal(prices: readonly bigint[], day: bigint) {
  const n = prices.length;
  if (n < 49 || day <= 0n) throw new Error('bots.errors.history');
  const close = prices[n - 1];
  const low = prices.slice(-6).reduce((a, b) => (a < b ? a : b));
  const extended = close > prices[n - 25] && close > prices[n - 49] && 101n * close >= day * 100n;
  const sorted = prices.slice(-48).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return {
    chasing: extended || 100n * close >= 105n * low,
    // Empirical quartile and 90th percentile, with zero-based indices floor(p*n).
    recovery: close <= sorted[12] && close >= prices[n - 2] ? sorted[43] : undefined,
  };
}

/** Recheck the additive cap with the quote for this exact lot and retain the 20% fixed fee ceiling. */
export function frontierQuoteFits(
  order: bigint,
  fee: bigint,
  sellFee: bigint,
  budget: GuardedBudget | undefined,
  regime: GuardedRegime | undefined,
  impact: bigint,
  policy?: string,
  opening = true
): boolean {
  return 5n * (fee + sellFee) <= order && fitsFrontier(order, fee, sellFee, budget, regime, impact, policy, opening);
}

/**
 * Compute the allowed concession for a split opening at its current age.
 * Return the cumulative cost target before crediting previous net proceeds.
 */
export function stagedRiskTarget(
  order: bigint,
  buyFee: bigint,
  original: bigint,
  first: bigint,
  ageMs: number | undefined,
  stage: 'first' | 'middle' | 'last',
  policy?: string
): bigint | undefined {
  if (
    order <= 0n ||
    buyFee < 0n ||
    first <= 0n ||
    first >= original ||
    ageMs === undefined ||
    !Number.isSafeInteger(ageMs)
  )
    return;
  if (first >= original / 2n) {
    // Exclude the ordinary 55% split using the same integer rounding as
    // stagedSaleInput. Only a capacity-limited, high-fee pair qualifies.
    if (
      !usesImpactBudget(policy) ||
      stage === 'middle' ||
      first >= (55n * original) / 100n ||
      buyFee * BPS <= 825n * order ||
      ageMs < (stage === 'first' ? 60 : 168) * HOUR
    )
      return;
    return order + buyFee - (order * 5n) / 100n;
  }
  // A third sale carries another fixed fee. Scale the first concession
  // to cumulative cost before rounding up the sold portion. The amount
  // waived on that portion cannot exceed the original purchase fee.
  if (usesLiquidityBudget(policy) && stage === 'first' && ageMs >= 24 * HOUR && ageMs < 48 * HOUR) {
    let rate = 1500n;
    if (buyFee * BPS > order * (usesImpactBudget(policy) ? 825n : 800n)) {
      // In the higher fee band the first slice alone must cover five purchase fees.
      if (!usesReboundRoom(policy) || buyFee * BPS > 850n * order || first * order < 5n * buyFee * original) return;
      // Taper over the outer thirds of the window. Round down to whole
      // basis points and reach the next stage's 5% allowance at hour 48.
      const distance = Math.min(ageMs - 24 * HOUR, 48 * HOUR - ageMs, 8 * HOUR);
      rate = 500n + (900n * BigInt(distance)) / BigInt(8 * HOUR);
    }
    const allowance = (order * rate) / BPS;
    const feeBound = (buyFee * original) / first;
    return order + buyFee - (allowance < feeBound ? allowance : feeBound);
  }
  if (ageMs < (usesAdaptiveRules(policy) && stage === 'last' ? 72 : 48) * HOUR) return;
  const discount = stage === 'first' ? 5n : stage === 'middle' ? 10n : 15n;
  return order + buyFee - (order * discount) / 100n;
}
