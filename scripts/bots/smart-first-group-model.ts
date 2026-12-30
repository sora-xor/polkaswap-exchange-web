/** Causal first-order decisions for a shared paper grant. The subsequent
 * behavior of an idle group is unknown at the signing quote. */
import assert from 'node:assert/strict';
import type { nextForecast } from './smart-next-model';
import { HOUR, HOURS } from './smart-validation-replay';

export type FirstHistory = { startMs: number; panel: string; phase: number; firstMs?: number };
type Forecast = ReturnType<typeof nextForecast>;
type Evidence = Pick<Forecast['full'], 'now' | 'later'>;

/** A group gets one vote. Condition on reaching the same elapsed time
 * without a signature. Paid misses are signatures, refusals have no vote. */
export function groupChance(rows: readonly FirstHistory[], grant: FirstHistory, at: number) {
  const elapsed = at - grant.startMs;
  const duration = HOUR * HOURS;
  assert(Number.isSafeInteger(elapsed) && elapsed >= 0 && elapsed < duration);
  const starts = new Set<number>();
  let signed = 0,
    groups = 0;
  for (const row of rows) {
    if (row.panel !== grant.panel || row.phase !== grant.phase || row.startMs + duration > grant.startMs) continue;
    assert(!starts.has(row.startMs));
    starts.add(row.startMs);
    if (row.firstMs !== undefined) {
      assert(row.firstMs >= row.startMs && row.firstMs < row.startMs + duration);
      if (row.firstMs - row.startMs < elapsed) {
        continue;
      }
      signed++;
    }
    groups++;
  }
  return { groups, signed, probability: (signed + 1) / (groups + 2) };
}

/** Value the possibility that a later order uses this opportunity. Forecast
 * cash is already net of pool fees, paid misses and recovery attempts. Only
 * the positive part of the later conditional payoff competes with holding.
 * Round the waiting alternative up to one codec unit. */
function depthValue({ now, later }: Evidence, history: ReturnType<typeof groupChance>, fee: bigint) {
  const laterCash = BigInt(later.cash);
  const denominator = BigInt(later.signedBps) * BigInt(history.groups + 2);
  const numerator = laterCash * 10000n * BigInt(history.signed + 1);
  const wait = denominator && numerator > 0n ? (numerator + denominator - 1n) / denominator : 0n;
  const cash = BigInt(now.cash);
  const reason =
    now.winBps <= 5000
      ? 'profit'
      : BigInt(now.trimmed) <= 0n
        ? 'concentration'
        : BigInt(now.debit) > fee
          ? 'inventory'
          : cash <= wait
            ? 'wait'
            : 'enter';
  return {
    winBps: now.winBps,
    missBps: now.missBps,
    openBps: now.openBps,
    failuresPer10000: now.failuresPer10000,
    failedSaleFees: now.failedSaleFees,
    cash: now.cash,
    trimmed: now.trimmed,
    debit: now.debit,
    laterCash: later.cash,
    laterSignedBps: later.signedBps,
    wait: String(wait),
    reason,
  };
}

/** Require positive cash without the strongest matched path, a majority
 * of profitable completions and limited expected unliquidated principal at
 * both sale depths. No live receipt, schedule seed or actual depth enters. */
export function firstForecast(
  next: Pick<Forecast, 'paths' | 'full' | 'half'>,
  history: ReturnType<typeof groupChance>,
  saleFee: bigint
) {
  assert(next.paths > 0 && saleFee > 0n && history.groups >= history.signed && history.signed >= 0);
  const full = depthValue(next.full, history, saleFee),
    half = depthValue(next.half, history, saleFee);
  return { paths: next.paths, history, full, half, enter: full.reason === 'enter' && half.reason === 'enter' };
}
