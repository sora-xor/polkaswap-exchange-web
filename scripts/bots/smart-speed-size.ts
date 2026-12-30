/** Size delayed repeat buys before committing to a sale. All token quantities are integer base units. */
import { searchSteps } from '@/features/bot-trading/drawdown-budget';
import { type cadenceRepeat, type CadenceState, retryCost } from './smart-cadence-rule';
import { requiredInvariant } from './smart-execution-capacity';

type Book = Parameters<typeof cadenceRepeat>[1];
const RATE = 10n ** 20n;
const BPS = 10000n;
const HOUR = 3600000;

/**
 * Maximize repeat principal under the original cash, liquidity and fee limits.
 * Require realized gains to cover the exposure-weighted cost of an adverse sale plus one failed attempt.
 * No unconfirmed sale value funds a new order.
 */
export function speedRepeat(state: CadenceState, book: Book, capital: bigint): bigint {
  const { x, t, base, preferred, available, costs, reference } = book;
  const { buyFee, sellFee, buyRate, sellRate, slip } = costs;
  const { budget, regime } = reference;
  if (
    !budget ||
    !regime ||
    capital <= 0n ||
    budget.cash <= capital ||
    budget.cash > budget.peak ||
    regime.tailBps < 0n ||
    regime.tailBps > BPS ||
    x < 2n ||
    t < 2n ||
    base < 2n ||
    preferred <= 0n ||
    preferred > base ||
    !Number.isSafeInteger(state.lagMs) ||
    state.lagMs <= 0 ||
    state.lagMs > HOUR ||
    buyFee < 0n ||
    sellFee < 0n ||
    [buyRate, sellRate, slip].some((r) => r < 0n || r >= RATE)
  )
    return 0n;
  const retries = retryCost(state, 'buy', buyFee) + retryCost(state, 'sell', sellFee);
  if (available < buyFee + sellFee + (retries > sellFee ? retries : sellFee)) return 0n;

  const room = budget.cash - (8720n * budget.peak + BPS - 1n) / BPS - buyFee;
  const minimum = 5n * (buyFee + sellFee);
  if (room < minimum || preferred < minimum) return 0n;
  const maxLoss = ((budget.cash - capital) * BigInt(HOUR)) / BigInt(state.lagMs);
  const allowance = maxLoss - buyFee - 2n * sellFee;
  const y = t / 2n;
  const stressedX = ((x / 2n) * (BPS - regime.tailBps)) / BPS;
  const k = (x / 2n) * y;
  const steps = searchSteps('smart-v22', false, regime.tailBps, budget.impactBps > budget.limitBps);
  const retain = (v: bigint, r: bigint) => (v * (RATE - r)) / RATE;
  const inventory = (q: bigint) => {
    const net = retain(q, buyRate);
    return (net * t) / (x + net);
  };
  // These are downward-closed constraints even across rounding jumps. Ignore a blocked sale
  // only if the gain budget would cover zero proceeds at this size.
  let lo = steps / 2n,
    hi = steps,
    index = 0n;
  while (lo <= hi) {
    const mid = (lo + hi) / 2n;
    const q = (base * mid) / steps;
    const held = inventory(q);
    if (
      q <= preferred &&
      q <= room &&
      (19n * held <= y || q <= allowance) &&
      (!held || requiredInvariant(q, held, 1, true, costs) <= k)
    ) {
      index = mid;
      lo = mid + 1n;
    } else hi = mid - 1n;
  }
  while (index >= steps / 2n) {
    const q = (base * index) / steps;
    if (q < minimum) return 0n;
    const full = inventory(q);
    const signed = retain(full, slip);
    if (!signed) return 0n;
    const gross = 19n * full <= y ? (signed * stressedX) / (y + signed) : 0n;
    const proceeds = retain(retain(gross, sellRate), slip);
    const cap = allowance + proceeds;
    if (q <= cap) return q;
    if (cap < minimum) return 0n;
    // Loss is not monotone on the integer grid. Here impact must be legal and every
    // smaller order returns at most these proceeds. Invert floor(base*j/steps) <= cap.
    index = ((cap + 1n) * steps - 1n) / base;
  }
  return 0n;
}
