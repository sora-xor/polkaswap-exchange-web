/** Smart v11 entry checks. Prices use basis points, amounts use XOR base units. */
import { fitsGuardedBudget, guardedFeesFit, impactBps, type GuardedBudget, type GuardedRegime } from './guarded-order';

const BPS = 10_000n;

/**
 * Test the proposed size again against the actual purchase quote. The caller may
 * only reject that quote. Resizing requires a new decision and a new quote.
 *
 * Write u = net input / XOR reserve = i/(1-i) for quoted impact i. Two equally
 * sized buyers consume 2u/(1+2u) of the tokens. With our order first we can
 * hold up to i*(1+2u) of the remaining reserve. At 5% impact each exit can
 * absorb 1/19 of a reserve. Only an opening can use three partial sales.
 */
export function fitsCrowdedExit(
  order: bigint,
  buyFee: bigint,
  sellFee: bigint,
  budget: GuardedBudget | undefined,
  regime: GuardedRegime | undefined,
  impact: bigint,
  opening: boolean,
  feeReserve?: bigint
): boolean {
  if (
    !budget ||
    !regime ||
    budget.impactBps <= 0n ||
    budget.impactBps >= BPS ||
    impact <= 0n ||
    impact >= BPS ||
    buyFee < 0n ||
    sellFee < 0n ||
    regime.tailBps < 0n ||
    regime.tailBps > BPS ||
    budget.limitBps > 500n ||
    !fitsGuardedBudget(order, buyFee + sellFee, budget, regime, impact)
  )
    return false;
  const { peak, cash, costBps, limitBps } = budget;
  // Keep enough for the exit plan plus one failed sale. A blocked position
  // must leave four fifths of the pre-trade peak in spendable assets.
  if (feeReserve !== undefined && feeReserve < buyFee + (opening ? 4n : 2n) * sellFee) return false;
  if ((cash - order - buyFee) * 5n < 4n * peak) return false;
  if (2n * impact * BPS > limitBps * (BPS + impact)) return false;
  const held = impactBps(impact * (BPS + impact), BPS * (BPS - impact));
  if (19n * held > (opening ? 3n * 1300n : 4000n)) return false;

  // Stress the worse queue position on both sides. On entry the second
  // buyer's average price retains (1-i)^2/(1+i) of the pre-trade rate.
  // At half depth, selling after one equal lot retains 1/((1+2h)(1+4h)).
  const shocked = regime.tailBps > regime.delayBps ? regime.tailBps : regime.delayBps;
  const afterCosts = (order * (BPS - costBps)) / BPS;
  const acquired = (afterCosts * (BPS - impact) * (BPS - impact)) / (BPS * (BPS + impact));
  const value = (acquired * (BPS - shocked)) / BPS;
  const out = (value * BPS * BPS) / ((BPS + 2n * held) * (BPS + 4n * held));
  return (cash - order - buyFee - 2n * sellFee + out) * BPS >= 9200n * peak;
}

/**
 * Search only smaller principals the wallet can verify on restore. The
 * signal knows the sum of the directional fees. Allocate the odd base unit
 * to the sale, then recheck both actual fees before accepting a quote.
 */
export function crowdedOrder(
  preferred: bigint,
  base: bigint,
  maximum: bigint,
  fees: bigint,
  budget: GuardedBudget | undefined,
  regime: GuardedRegime | undefined,
  opening: boolean
): bigint {
  if (
    !budget ||
    !regime ||
    preferred <= 0n ||
    preferred > maximum ||
    base <= 0n ||
    budget.impactBps <= 0n ||
    budget.impactBps >= BPS ||
    fees < 0n
  )
    return 0n;
  const i = budget.impactBps;
  const tiers = opening && preferred > base ? [base] : [preferred, base];
  if (base <= 2n * 10n ** 18n && fees * 100n <= 12n * base) tiers.push((15n * base) / 16n, (8n * base) / 9n);
  tiers.push((3n * base) / 4n, base / 2n);
  for (const order of tiers) {
    if (order > preferred || !guardedFeesFit(order, base, fees)) continue;
    const impact = impactBps(order * i, maximum * (BPS - i) + order * i);
    if (fitsCrowdedExit(order, fees / 2n, (fees + 1n) / 2n, budget, regime, impact, opening)) return order;
  }
  return 0n;
}
