/** Delayed repeat sizing. All balances, credits and provisions are in XOR base units. */
import { searchSteps } from '@/features/bot-trading/drawdown-budget';
import { type cadenceRepeat, type CadenceState, retryCost } from './smart-cadence-rule';
import { requiredInvariant } from './smart-execution-capacity';

const HOUR = 3600000n;
const BPS = 10000n;
const RATE = 10n ** 20n;

/**
 * Maximize principal subject to both the unmodified cash floor and a provision for
 * retries and adverse moves. Only the forecast fast fraction of settled profits can
 * offset the provision. Never use those profits to waive the actual fee budget.
 */
export function continuationRepeat(state: CadenceState, book: Parameters<typeof cadenceRepeat>[1], capital: bigint) {
  const { x, t, preferred, base, available, reference, costs } = book;
  const { budget, regime } = reference;
  if (
    !budget ||
    !regime ||
    !Number.isSafeInteger(state.lagMs) ||
    state.lagMs <= 0 ||
    state.lagMs > Number(HOUR) ||
    capital <= 0n ||
    x <= 0n ||
    t <= 0n ||
    base < 2n ||
    preferred <= 0n ||
    preferred > base ||
    budget.peak <= 0n ||
    budget.cash > budget.peak ||
    regime.tailBps < 0n ||
    regime.tailBps > BPS
  )
    return 0n;
  const { buyFee, sellFee, buyRate, slip } = costs;
  const retries = retryCost(state, 'buy', buyFee) + retryCost(state, 'sell', sellFee);
  if (available < buyFee + sellFee + (retries > sellFee ? retries : sellFee)) return 0n;
  const lag = BigInt(state.lagMs);
  const credit = budget.cash > capital ? ((budget.cash - capital) * (HOUR - lag)) / HOUR : 0n;
  const room = budget.cash - (8720n * budget.peak + BPS - 1n) / BPS - buyFee;
  if (room <= 0n || room + credit <= retries) return 0n;
  const cap = ((room + credit - retries) * (HOUR * BPS)) / (HOUR * BPS + lag * regime.tailBps);
  const grid = searchSteps('smart-v22', false, regime.tailBps, budget.impactBps > budget.limitBps);
  const k = (x / 2n) * (t / 2n);
  let lo = grid / 2n,
    hi = grid,
    best = 0n;
  while (lo <= hi) {
    const mid = (lo + hi) / 2n;
    const q = (base * mid) / grid;
    const net = (q * (RATE - buyRate)) / RATE;
    const held = (net * t) / (x + net);
    // Full quoted inventory dominates the signed lower bound. Zero inventory is a lower bound on size.
    if (q <= preferred && q <= room && q <= cap && (!held || requiredInvariant(q, held, 1, true, costs) <= k)) {
      if ((held * (RATE - slip)) / RATE > 0n) best = q;
      lo = mid + 1n;
    } else hi = mid - 1n;
  }
  return best >= 5n * (buyFee + sellFee) ? best : 0n;
}
