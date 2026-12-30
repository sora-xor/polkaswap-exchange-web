/** Offline Smart timing policy. No inclusion schedule, stress label or future book is an input. */
import assert from 'node:assert/strict';
import { searchSteps } from '@/features/bot-trading/drawdown-budget';
import type { QuoteReference } from '@/features/bot-trading/quote-target';
import { capacityCeiling, requiredInvariant, type CapacityCosts } from './smart-execution-capacity';

const HOUR = 3_600_000;
const UNIT = 10n ** 20n;
const PRICE = 10n ** 36n;
const BPS = 10000n;
const BAND = 50n;

/** Emitted before looking up the inclusion book. All monetary fields are base unit strings. */
export interface CadenceEvent {
  at: number;
  lagMs: number;
  side: 'buy' | 'sell';
  action: 'submit' | 'wait';
  input: string;
  fee: string;
  minimum: string;
  preferred?: string;
  originalTarget?: string;
}

export interface CadenceState {
  lagMs: number;
  steady: boolean;
  close: bigint;
  samples: bigint;
  rises: bigint;
  falls: bigint;
}

/** Ignore small clock discrepancies. A faster confirmed purchase clears an older slow observation. */
export function purchaseLag(createdAt: number, includedAt: number) {
  assert(Number.isSafeInteger(createdAt) && createdAt >= 0 && Number.isSafeInteger(includedAt) && includedAt >= 0);
  const elapsed = includedAt - createdAt;
  assert(elapsed >= -300_000);
  return elapsed <= 300_000 ? 0 : Math.min(elapsed, HOUR);
}

/** Does the observed change, scaled to an exposure interval, fit the signed band? */
function within(previous: bigint, current: bigint, elapsed: number) {
  const change = current > previous ? current - previous : previous - current;
  return change * BPS * BigInt(elapsed) <= previous * BAND * BigInt(HOUR);
}

/**
 * Condition a one-step sign count on a completed, steady preceding move.
 * The latest change can be a response or a decision input. Its successor cannot be counted.
 */
export function cadenceState(closes: readonly bigint[], lagMs: number): CadenceState {
  assert(Number.isSafeInteger(lagMs) && lagMs > 300_000 && lagMs <= HOUR);
  assert(closes.length === 168 && closes.every((p) => typeof p === 'bigint' && p > 0n));
  let samples = 0n,
    rises = 0n,
    falls = 0n;
  for (let j = 1; j + 1 < closes.length; j++) {
    if (!within(closes[j - 1], closes[j], lagMs)) continue;
    samples++;
    if (closes[j + 1] > closes[j]) rises++;
    if (closes[j + 1] < closes[j]) falls++;
  }
  const close = closes[167];
  return { lagMs, steady: within(closes[166], close, lagMs), close, samples, rises, falls };
}

/** Require the fresh spot to stay inside the unscaled signed band since the close. */
export function steadyQuote(state: CadenceState, x: bigint, t: bigint) {
  return state.steady && x > 0n && t > 0n && within(state.close * t, x * PRICE, HOUR);
}

/** Posterior-mean adverse odds times the fee, rounded up. A provision, never a ledger payment. */
export function retryCost(state: CadenceState, side: 'buy' | 'sell', fee: bigint) {
  const { lagMs, samples } = state;
  const adverse = side === 'buy' ? state.rises : state.falls;
  assert(fee >= 0n && adverse >= 0n && adverse <= samples && lagMs > 0 && lagMs <= HOUR);
  const numerator = (2n * adverse + 1n) * BigInt(lagMs);
  const complement = (2n * samples + 2n) * BigInt(HOUR) - numerator;
  return (fee * numerator + complement - 1n) / complement;
}

/** Only for ordinary, unsplit sales. The caller adds all previously paid sale failures separately. */
export function cadenceTarget(state: CadenceState, original: bigint, basis: bigint, fee: bigint) {
  assert(original >= 0n && basis > 0n);
  const needed = basis + fee + (retryCost(state, 'sell', fee) || 1n);
  return original < needed ? original : needed;
}

interface RepeatBook {
  x: bigint;
  t: bigint;
  preferred: bigint;
  base: bigint;
  available: bigint;
  reference: QuoteReference;
  costs: CapacityCosts;
}

/**
 * Largest repeat that can fund delays and clear a single 5% sale at half liquidity
 * under the common-book bound. V22 independently rechecks the entire proposal.
 */
export function cadenceRepeat(state: CadenceState, book: RepeatBook) {
  const { x, t, preferred, base, available, reference, costs } = book;
  const { buyFee, sellFee, buyRate } = costs;
  const { budget, regime } = reference;
  if (!preferred || !budget || !regime || budget.peak <= 0n || budget.cash > budget.peak) return 0n;
  const extra = retryCost(state, 'buy', buyFee) + retryCost(state, 'sell', sellFee);
  if (available < buyFee + sellFee + (extra > sellFee ? extra : sellFee)) return 0n;
  const capacity = capacityCeiling({ x, t, preferred, base, costs, remainingBps: 5000n, opening: false, retry: true });
  if (!capacity) return 0n;
  const steps = searchSteps('smart-v22', false, regime.tailBps, budget.impactBps > budget.limitBps);
  const k = (x / 2n) * (t / 2n);
  let lo = steps / 2n,
    hi = steps,
    best = 0n;
  while (lo <= hi) {
    const mid = (lo + hi) / 2n;
    const q = (base * mid) / steps;
    const net = (q * (UNIT - buyRate)) / UNIT;
    const held = (net * t) / (x + net);
    // Dust is a lower bound. Do not let a zero-output midpoint discard larger orders.
    if (
      q <= capacity &&
      (budget.cash - q - buyFee - extra) * BPS >= 8720n * budget.peak &&
      (!held || requiredInvariant(q, held, 1, true, costs) <= k)
    ) {
      if ((held * (UNIT - costs.slip)) / UNIT > 0n) best = q;
      lo = mid + 1n;
    } else hi = mid - 1n;
  }
  return best >= 5n * (buyFee + sellFee) ? best : 0n;
}
