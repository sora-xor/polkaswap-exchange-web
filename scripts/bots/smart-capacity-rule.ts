/** Historical Smart sizing experiment. All amounts and reserve products use integer codec units. */
import assert from 'node:assert/strict';
import { searchSteps } from '@/features/bot-trading/drawdown-budget';
import type { QuoteReference } from '@/features/bot-trading/quote-target';
import { capacityCeiling, minimumInventory, requiredInvariant, type CapacityCosts } from './smart-execution-capacity';

const UNIT = 10n ** 20n;
const BPS = 10000n;
const HOUR = 3600000;
const WEEK = 168;
const parts = [1, 2, 3] as const;

/** A serializable observation of a sizing decision, before the remaining v22 quote checks. */
export interface CapacityEvent {
  at: number;
  lagMs: number;
  opening: boolean;
  preferred: string;
  principal: string;
  reason: 'unfunded' | 'capacity' | 'price' | 'resize' | 'unchanged';
}

/** The policy receives no execution schedule or future books. */
export interface CapacityInput {
  reference: QuoteReference;
  x: bigint;
  t: bigint;
  base: bigint;
  preferred: bigint;
  opening: boolean;
  costs: CapacityCosts;
  availableFees: bigint;
  remainingMs: number;
  lagMs: number;
  saleProduct?: bigint;
  closes: readonly bigint[];
}

/** Convert a replay rate without dropping fractional basis points. */
export function capacityRate({ numerator, denominator }: { numerator: bigint; denominator: bigint }) {
  assert(denominator > 0n && numerator >= 0n && numerator < denominator && (numerator * UNIT) % denominator === 0n);
  return (numerator * UNIT) / denominator;
}

/** Round up debits and inverse fee charges. */
function ceil(n: bigint, d: bigint) {
  assert(n >= 0n && d > 0n);
  return (n + d - 1n) / d;
}

/**
 * With spot price at most P, the DAI reserve Y must be at least sqrt(K/P).
 * The gross output KQ/[Y(Y+Q)] decreases with Y. Evaluate its maximum by
 * moving the radical to the right and checking the sign before squaring.
 */
export function clearsAtHigh(k: bigint, held: bigint, gross: bigint, highX: bigint, highT: bigint): boolean {
  assert([k, held, gross, highX, highT].every((v) => typeof v === 'bigint' && v > 0n));
  const left = held * highX - gross * highT;
  return left > 0n && k * left ** 2n >= (gross * held) ** 2n * highX * highT;
}

/** Return the highest funded, capacity-safe grid size or veto it at the trailing recovery price. */
export function capacityOrder(input: CapacityInput, at: number, observe?: (event: CapacityEvent) => void): bigint {
  const { x, t, base, preferred, opening, costs, reference, availableFees, lagMs, remainingMs, saleProduct, closes } =
    input;
  const { budget, regime } = reference;
  const { buyFee, sellFee, buyRate, sellRate, slip } = costs;
  const report = (q: bigint, reason: CapacityEvent['reason']) => {
    observe?.({ at, lagMs, opening, preferred: String(preferred), principal: String(q), reason });
    return q;
  };
  assert(Number.isSafeInteger(lagMs) && lagMs >= 0 && Number.isSafeInteger(remainingMs));
  assert(
    x > 0n &&
      t > 0n &&
      base >= 2n &&
      preferred >= 0n &&
      preferred <= base &&
      (saleProduct === undefined || saleProduct >= 0n)
  );
  assert(buyFee >= 0n && sellFee >= 0n && [buyRate, sellRate, slip].every((r) => r >= 0n && r < UNIT));
  if (
    !budget ||
    !regime ||
    budget.peak <= 0n ||
    budget.cash > budget.peak ||
    regime.delayBps < 0n ||
    regime.delayBps >= BPS ||
    closes.length !== WEEK ||
    closes.some((v) => v <= 0n) ||
    !preferred
  )
    return report(0n, 'unfunded');
  const opportunities = Math.ceil(remainingMs / HOUR) - 1;
  const funded = parts.filter(
    (n) => (opening || n === 1) && n + 1 <= opportunities && buyFee + BigInt(n + 1) * sellFee <= availableFees
  );
  if (!funded.length) return report(0n, 'unfunded');

  const lag = BigInt(Math.min(HOUR, lagMs));
  const remainingBps = 5000n - ceil(2500n * lag, BigInt(HOUR));
  const probe = { x, t, base, preferred, costs, remainingBps, opening, retry: true };
  const capacity = capacityCeiling(probe);
  const planned = ((x * remainingBps) / BPS) * ((t * remainingBps) / BPS);
  const k = saleProduct !== undefined && saleProduct < planned ? saleProduct : planned;
  const severe = (x / 8n) * (t / 8n);
  const lagFee = ceil(sellFee * lag, BigInt(HOUR));
  const steps = searchSteps('smart-v22', opening, regime.tailBps, budget.impactBps > budget.limitBps);
  const minimum = 5n * (buyFee + sellFee);

  // Use the full pre-slippage inventory for the capacity test. The required
  // product and fractional shortfall are both nondecreasing along the grid.
  const required = (q: bigint, n: 1 | 2 | 3) => {
    const net = (q * (UNIT - buyRate)) / UNIT;
    const quoted = (net * t) / (x + net);
    return quoted ? requiredInvariant(q, quoted, n, true, costs) : 0n;
  };
  const fits = (q: bigint, n: 1 | 2 | 3) => {
    const need = required(q, n);
    if (need > k) return false;
    const reserve = need > severe ? ceil(sellFee * (need - severe), need) : 0n;
    return (budget.cash - q - buyFee - (lagFee > reserve ? lagFee : reserve)) * BPS >= 8720n * budget.peak;
  };
  let lo = steps / 2n,
    hi = ((capacity + 1n) * steps - 1n) / base,
    best = 0n;
  if (hi > steps) hi = steps;
  while (lo <= hi) {
    const mid = (lo + hi) / 2n,
      q = (mid * base) / steps;
    if (funded.some((n) => fits(q, n))) {
      best = q;
      lo = mid + 1n;
    } else hi = mid - 1n;
  }
  const held = minimumInventory(best, probe);
  if (!held || best < minimum) return report(0n, 'capacity');

  // Fixed costs can make a smaller lot less profitable. This check is a
  // separate veto, outside the monotone search. Keep the same leg count.
  const peak = closes.reduce((a, b) => (a > b ? a : b));
  const discount = ceil(regime.delayBps * lag, BigInt(HOUR));
  const high = peak * (BPS - discount);
  const passes = funded.some((n) => {
    if (!fits(best, n)) return false;
    const net = best + buyFee + (BigInt(n) + (lag ? 1n : 0n)) * sellFee + 1n;
    const gross = ceil(ceil(net * UNIT, UNIT - slip) * UNIT, UNIT - sellRate);
    return clearsAtHigh(k, held, gross, high, BPS * 10n ** 36n);
  });
  if (!passes) return report(0n, 'price');
  return report(best, best === preferred ? 'unchanged' : 'resize');
}

/** The ledger separately adds all failed fees and retains its signed minimum and hard floors. */
export function delayedRetryMinimum(target: bigint, basis: bigint, fee: bigint, paidFailures: bigint, lagMs: number) {
  assert(target >= 0n && basis > 0n && fee >= 0n && paidFailures >= 0n && Number.isSafeInteger(lagMs) && lagMs >= 0);
  const positive = basis + fee + 1n;
  return lagMs && paidFailures && target > positive ? positive : target;
}
