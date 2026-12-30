/** Second offline experiment. Preserve the opening proposal and react only to observed execution problems. */
import assert from 'node:assert/strict';
import { searchSteps } from '@/features/bot-trading/drawdown-budget';
import type { QuoteReference } from '@/features/bot-trading/quote-target';

const HOUR = 3600000;

/** Require settled gain to cover the elapsed fraction of two fees and a 25% concession on a repeat. */
export function fundedAfterDelay(
  reference: QuoteReference,
  preferred: bigint,
  base: bigint,
  fees: bigint,
  gain: bigint | undefined,
  elapsed: number
) {
  assert(Number.isSafeInteger(elapsed) && elapsed >= 0 && base > 0n && preferred >= 0n && fees >= 0n);
  if (!elapsed || gain === undefined || !preferred) return preferred;
  if (gain <= 0n || !reference.regime || !reference.budget) return 0n;
  const room = (gain * BigInt(HOUR)) / BigInt(Math.min(HOUR, elapsed)) - fees;
  if (room <= 0n) return 0n;
  const maximum = 4n * room < preferred ? 4n * room : preferred;
  const steps = searchSteps(
    'smart-v22',
    false,
    reference.regime.tailBps,
    reference.budget.impactBps > reference.budget.limitBps
  );
  // Largest j with floor(j * base / steps) <= maximum.
  const j = ((maximum + 1n) * steps - 1n) / base;
  const q = (j * base) / steps;
  return j >= steps / 2n && j <= steps && q >= 5n * fees ? q : 0n;
}

/** Equalize the fee per token on the last two slices when each would fit a depleted 5% book. */
export function balancedSlice(planned: bigint, held: bigint, reserve: bigint, first: boolean) {
  assert(planned >= 0n && planned < held && reserve > 0n);
  if (!planned || (first && planned < held / 2n)) return planned;
  const half = held / 2n;
  return half > 0n && 19n * half <= reserve && 19n * (held - half) <= reserve + half ? half : planned;
}

/**
 * Return the whole-sale threshold before adding the failed fees. A paid retry cannot change
 * the signed minimum of an earlier order. The ledger still charges every failed transaction.
 */
export function retryMinimum(minimum: bigint, order: bigint, buyFee: bigint, fee: bigint, failed: bigint) {
  assert(minimum >= 0n && order > 0n && buyFee >= 0n && fee >= 0n && failed >= 0n);
  if (!failed) return minimum;
  const sunk = failed < fee ? failed : fee;
  const floor = (3n * order + 3n) / 4n + buyFee + fee;
  const basis = order + buyFee + fee - sunk;
  const target = floor > basis ? floor : basis;
  return minimum < target ? minimum : target;
}
