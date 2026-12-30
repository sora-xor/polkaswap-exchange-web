/** Offline Smart candidate. Inputs are completed observations or current quotes. Amounts are integer base units. */
import assert from 'node:assert/strict';
import { searchSteps } from '@/features/bot-trading/drawdown-budget';
import { impactBps } from '@/features/bot-trading/guarded-order';
import type { QuoteReference } from '@/features/bot-trading/quote-target';

export type ExecutionArm = 'control' | 'reserve' | 'exit' | 'combined';
const BPS = 10000n;
const HOUR = 3600000;

/** Round every positive cost up to a whole base unit. */
function ceil(n: bigint, d: bigint) {
  assert(n >= 0n && d > 0n);
  return (n + d - 1n) / d;
}

/** Only finalized receipts can contribute a nonzero observed delay. */
function elapsedBps(milliseconds: number) {
  assert(Number.isSafeInteger(milliseconds) && milliseconds >= 0);
  return ceil(BigInt(Math.min(HOUR, milliseconds)) * BPS, BigInt(HOUR));
}

/**
 * With impact i, halving XYK depth changes retention by 1/(1+i).
 * Combine that with the two-hour delay haircut d. Use the larger of
 * q(i+d)/(1+i) and the elapsed fraction of a retry fee, capped at one fee.
 */
export function executionReserve(order: bigint, impact: bigint, delay: bigint, fee: bigint, elapsed: number) {
  assert(order > 0n && impact > 0n && impact < BPS && delay >= 0n && delay <= BPS && fee >= 0n);
  const priceRisk = ceil(order * (impact + delay), BPS + impact);
  const spentTime = ceil(fee * elapsedBps(elapsed), BPS);
  return priceRisk >= fee ? fee : priceRisk > spentTime ? priceRisk : spentTime;
}

/** Keep v22's cash floor independently of its other entry risk and affordability checks. */
export function reserveFits(
  reference: QuoteReference | undefined,
  order: bigint,
  impact: bigint,
  buyFee: bigint,
  sellFee: bigint,
  elapsed: number
) {
  const budget = reference?.budget,
    regime = reference?.regime;
  if (
    !budget ||
    !regime ||
    budget.peak <= 0n ||
    budget.cash > budget.peak ||
    buyFee < 0n ||
    sellFee < 0n ||
    order <= 0n ||
    impact <= 0n ||
    impact >= BPS
  )
    return false;
  const extra = executionReserve(order, impact, regime.delayBps, sellFee, elapsed);
  return (budget.cash - order - buyFee - extra) * BPS >= 8720n * budget.peak;
}

/** Largest economic step below the original proposal. Reserve usage is nondecreasing in principal. */
export function executionPrincipal(
  reference: QuoteReference,
  preferred: bigint,
  base: bigint,
  maximum: bigint,
  buyFee: bigint,
  sellFee: bigint,
  opening: boolean,
  elapsed: number
) {
  const { budget, regime } = reference;
  if (
    !budget ||
    !regime ||
    !preferred ||
    base < 2n ||
    maximum < base ||
    preferred > base ||
    preferred < base / 2n ||
    buyFee < 0n ||
    sellFee < 0n
  )
    return 0n;
  const impact = budget.impactBps;
  if (impact <= 0n || impact >= BPS) return 0n;
  const steps = searchSteps('smart-v22', opening, regime.tailBps, impact > budget.limitBps);
  let low = steps / 2n,
    high = steps,
    best = 0n;
  while (low <= high) {
    const mid = (low + high) / 2n;
    const q = (base * mid) / steps;
    const estimate = impactBps(q * impact, maximum * (BPS - impact) + q * impact);
    if (q <= preferred && reserveFits(reference, q, estimate, buyFee, sellFee, elapsed)) {
      best = q;
      low = mid + 1n;
    } else high = mid - 1n;
  }
  return best >= 5n * (buyFee + sellFee) ? best : 0n;
}

/** Liquidity is proportional to sqrt(XT). Half of the entry liquidity leaves one quarter of XT. */
export function executionPressure(entryProduct: bigint, currentProduct: bigint, elapsed: number, failed: bigint) {
  assert(entryProduct > 0n && currentProduct > 0n && failed >= 0n);
  const lag = elapsedBps(elapsed);
  if (failed > 0n || 4n * currentProduct <= entryProduct) return BPS;
  const depth =
    currentProduct >= entryProduct ? 0n : ceil(4n * (entryProduct - currentProduct) * BPS, 3n * entryProduct);
  return lag > depth ? lag : depth;
}

/** A sale proposal on the actual quote. Past split proceeds are net of fees already paid. */
export interface ExitProposal {
  minimum: bigint;
  order: bigint;
  buyFee: bigint;
  sellFee: bigint;
  original: bigint;
  held: bigint;
  lot: bigint;
  proceeds: bigint;
  parts: number;
  pressure: bigint;
}

/**
 * Compress only the discretionary target. At full pressure the total fee concession is bounded
 * by both the number of additional exits and 25% of principal. The caller separately enforces
 * the per-leg stress floor, previously failed fees, available fee reserve, impact and signed minimum.
 */
export function executionExit(p: ExitProposal) {
  const { minimum, order, buyFee, sellFee, original, held, lot, proceeds, parts, pressure } = p;
  assert(order > 0n && minimum >= 0n && buyFee >= 0n && sellFee >= 0n && proceeds >= 0n);
  assert(0n < lot && lot <= held && held <= original && (held < original || proceeds === 0n));
  assert(Number.isInteger(parts) && parts > 0 && parts <= 3 && (parts === 1) === (held === original && lot === held));
  assert(held === original || lot === held || parts === 3);
  assert(pressure >= 0n && pressure <= BPS);
  if (!pressure) return minimum;
  const overhead = BigInt(parts - 1) * sellFee;
  const allowance = overhead < order / 4n ? overhead : order / 4n;
  const due = ceil((order + buyFee - allowance) * (original - held + lot), original);
  const target = (due > proceeds ? due - proceeds : 0n) + sellFee;
  return target >= minimum ? minimum : minimum - ((minimum - target) * pressure) / BPS;
}
