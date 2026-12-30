/** Offline Smart opening constraint. Use the quote and trailing risk estimates only. */
import { searchSteps } from '@/features/bot-trading/drawdown-budget';
import { requiredInvariant } from './smart-execution-capacity';
import type { speedRepeat } from './smart-speed-size';

const BPS = 10000n;
const RATE = 10n ** 20n;
type OpeningBook = Parameters<typeof speedRepeat>[1];

/**
 * Return the greatest original grid principal that leaves room for a delayed retry.
 * At the 5% limit the DAI reserve must be at least 19 H. A constant-product
 * price reversal by factor r raises that to 19 H / sqrt(r). The calculation
 * bounds the most favorable retry book and never gives permission to sign.
 */
export function openingSize({ x, t, preferred, base, available, reference, costs }: OpeningBook): bigint {
  const { budget, regime } = reference;
  const { buyFee, sellFee, buyRate, sellRate, slip } = costs;
  if (
    !budget ||
    !regime ||
    budget.peak <= 0n ||
    budget.cash > budget.peak ||
    x < 2n ||
    t < 2n ||
    base < 2n ||
    preferred <= 0n ||
    preferred > base ||
    buyFee < 0n ||
    sellFee < 0n ||
    available < buyFee + 4n * sellFee ||
    [buyRate, sellRate, slip].some((r) => r < 0n || r >= RATE) ||
    [regime.tailBps, regime.delayBps].some((b) => b < 0n || b >= BPS)
  )
    return 0n;

  const minimum = 5n * (buyFee + sellFee);
  const room = budget.cash - buyFee - (8720n * budget.peak + BPS - 1n) / BPS;
  if (room < minimum || preferred < minimum) return 0n;
  const { tailBps, delayBps } = regime;
  const retention = BPS - (tailBps > delayBps ? tailBps : delayBps);
  const k = (x / 2n) * (t / 2n);
  const steps = searchSteps('smart-v22', true, tailBps, budget.impactBps > budget.limitBps);

  /** Increasing q can only increase both the gross fee hurdle G and the inventory H. */
  function fits(q: bigint) {
    if (q > room || q > preferred) return false;
    const net = (q * (RATE - buyRate)) / RATE;
    // A favorable price move during the buy may deliver more DAI. Bound the
    // quoted ratio before rounding, using sqrt(r) >= r on the entry leg.
    const held = (net * t * BPS) / ((x + net) * (BPS - delayBps));
    if (!held) return true;
    // The one-sale invariant is exactly 380 H G. Include a one-unit surplus after fees.
    const hg = requiredInvariant(q + 1n, held, 1, true, costs) / 380n;
    // K >= HG (361/r + 19/sqrt(r)). Check the sign before squaring.
    const gap = k * retention - 361n * hg * BPS;
    return gap >= 0n && gap * gap >= 361n * hg * hg * retention * BPS;
  }
  let lo = steps / 2n,
    hi = steps,
    best = 0n;
  while (lo <= hi) {
    const i = (lo + hi) / 2n;
    const q = (base * i) / steps;
    if (fits(q)) {
      best = q;
      lo = i + 1n;
    } else hi = i - 1n;
  }
  // These lower bounds cannot veto a midpoint during the monotone search.
  if (!best || best < minimum) return 0n;
  const net = (best * (RATE - buyRate)) / RATE;
  const full = (net * t) / (x + net);
  return (full * (RATE - slip)) / RATE > 0n ? best : 0n;
}
