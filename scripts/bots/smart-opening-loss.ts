/** Separate post-score sensitivity. Charge a failed exit to v22's existing opening shock budget. */
import { searchSteps } from '@/features/bot-trading/drawdown-budget';
import { openingSize } from './smart-opening-size';

const BPS = 10000n;
const RATE = 10n ** 20n;

/**
 * Bound the marked loss at half liquidity after a failed sale and a fresh quote.
 * The smaller signed buy inventory determines proceeds. The full quote determines impact.
 */
export function lossLimitedOpening(book: Parameters<typeof openingSize>[0]): bigint {
  const bound = openingSize(book);
  const { x, t, base, costs, reference } = book;
  const { regime, budget } = reference;
  if (!bound || !regime || !budget) return 0n;
  const { buyFee, sellFee, buyRate, sellRate, slip } = costs;
  const adverse = regime.tailBps > regime.delayBps ? regime.tailBps : regime.delayBps;
  const stressedX = ((x / 2n) * (BPS - adverse)) / BPS;
  const y = t / 2n;
  const allowance = budget.cash - (9522n * budget.peak + BPS - 1n) / BPS - buyFee - 2n * sellFee;
  const steps = searchSteps('smart-v22', true, regime.tailBps, budget.impactBps > budget.limitBps);
  const minimum = 5n * (buyFee + sellFee);
  const keep = (a: bigint, rate: bigint) => (a * (RATE - rate)) / RATE;
  let q = bound;
  while (q >= minimum && q > 0n) {
    const net = keep(q, buyRate);
    const full = (net * t) / (x + net);
    const signed = keep(full, slip);
    if (!signed) return 0n;
    // The one-sale capacity constraint implies 19 full <= y. Fail closed if that contract changes.
    if (19n * full > y) return 0n;
    const gross = (signed * stressedX) / (y + signed);
    const cap = allowance + keep(keep(gross, sellRate), slip);
    if (q <= cap) return q;
    if (cap < minimum || cap <= 0n) return 0n;
    // Recovery is monotone even when rounded net loss is not. Every smaller
    // feasible principal is at most cap. Invert floor(base * index / steps).
    const index = ((cap + 1n) * steps - 1n) / base;
    if (index < steps / 2n) return 0n;
    q = (base * index) / steps;
  }
  return 0n;
}
