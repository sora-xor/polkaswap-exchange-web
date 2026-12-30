/** Integer exit-capacity limit for research only. No receipt or forecast about a future quote is an input. */
import assert from 'node:assert/strict';
import { searchSteps } from '@/features/bot-trading/drawdown-budget';
import type { RecoveryTerms } from './smart-recovery-model';
import { anchorSizes } from './smart-anchor-rule';

const RATE = 10n ** 20n;

/**
 * Invert both integer floors in H(q) = floor(T n / (X+n)), n = floor(q keep/RATE).
 * Enforce 19 H <= reserve at the widest approved 5% impact. Treat a safe result
 * as an upper bound only. The entry must also pass the actual quote checks.
 */
export function capacityInput(x: bigint, t: bigint, reserve: bigint, buyRate: bigint, ceiling: bigint) {
  assert(x > 0n && t > 0n && reserve >= 0n && buyRate >= 0n && buyRate < RATE && ceiling >= 0n);
  const next = reserve / 19n + 1n;
  if (next >= t) return ceiling;
  const maxNet = (x * next - 1n) / (t - next);
  const maxInput = ((maxNet + 1n) * RATE - 1n) / (RATE - buyRate);
  return maxInput < ceiling ? maxInput : ceiling;
}

/**
 * Stress every consecutive historical pair and triple. Require room for the
 * pre-haircut buy inventory at half sale liquidity on receipt and on the next
 * observation, including when a delayed purchase delivers more than expected.
 */
export function timingCapacity(terms: RecoveryTerms, xs: readonly bigint[], ts: readonly bigint[]) {
  const {
    x,
    t,
    ceiling,
    costs: { buyRate },
  } = terms;
  assert(xs.length === 503 && ts.length === 503 && xs.every((v) => v > 0n) && ts.every((v) => v > 0n));
  assert(x > 0n && t > 0n && ceiling > 0n);
  let cap = capacityInput(x, t, t / 2n, buyRate, ceiling);
  for (let i = 0; i < 502; i++) {
    const t1 = (t * ts[i + 1]) / ts[i],
      x1 = (x * xs[i + 1]) / xs[i];
    if (!t1 || !x1) return 0n;
    cap = capacityInput(x, t, t1 / 2n, buyRate, cap);
    const t2 = i + 2 < ts.length ? (t * ts[i + 2]) / ts[i] : t1;
    if (!t2) return 0n;
    cap = capacityInput(x1, t1, (t1 < t2 ? t1 : t2) / 2n, buyRate, cap);
  }
  return cap;
}

/** Add the last stress-feasible grid amount. Preserve the old ceiling for audit even if the hard limit rejects it. */
export function timingSizes(
  terms: RecoveryTerms,
  base: bigint,
  tail: bigint,
  thin: boolean,
  cash: bigint,
  peak: bigint,
  ts: readonly bigint[],
  cap: bigint
) {
  const sizes = anchorSizes(terms, base, tail, thin, cash, peak, ts);
  const steps = searchSteps('smart-v22', terms.opening, tail, thin);
  assert(cap >= 0n && cap <= terms.ceiling);
  const index = ((cap + 1n) * steps - 1n) / base;
  const q = (base * (index < steps ? index : steps)) / steps;
  if (index >= steps / 2n && q >= 5n * (terms.costs.buyFee + terms.costs.sellFee) && !sizes.includes(q)) sizes.push(q);
  return sizes.sort((a, b) => (a === b ? 0 : a > b ? -1 : 1));
}
