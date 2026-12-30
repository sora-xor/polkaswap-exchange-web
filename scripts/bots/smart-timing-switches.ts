/** Fixed component comparisons for attribution only, with three archived corner policies. */
import assert from 'node:assert/strict';
import { anchorOrder } from './smart-anchor-rule';
import { projectPosition, type RecoveryTerms } from './smart-recovery-model';
import { recoveryDecision } from './smart-recovery-rule';
import { timingPaths } from './smart-timing-model';
import { timingOrder } from './smart-timing-rule';
import { capacityInput, timingCapacity } from './smart-timing-capacity';

export const additions = [
  'nativeNow',
  'nativeBoth',
  'anchorNow',
  'anchorBoth',
  'costNone',
  'costNow',
  'costBoth',
  'ruleNone',
  'ruleNow',
] as const;
export const corners = ['opening', 'anchor', 'timing'] as const;
export const arms = [...corners, ...additions] as const;
export type Arm = (typeof arms)[number];

/** Enforce no additional cap, immediate-purchase coverage, or both purchase clocks. */
export function componentCap(arm: Arm, terms: RecoveryTerms, xs: readonly bigint[], ts: readonly bigint[]) {
  assert(arms.includes(arm));
  if (arm === 'opening' || arm === 'anchor' || arm.endsWith('None')) return terms.ceiling;
  if (arm === 'timing' || arm.endsWith('Both')) return timingCapacity(terms, xs, ts);
  assert(ts.length === 503 && ts.every((t) => t > 0n));
  const {
    x,
    t,
    ceiling,
    costs: { buyRate },
  } = terms;
  let cap = capacityInput(x, t, t / 2n, buyRate, ceiling);
  for (let i = 1; i < ts.length; i++) cap = capacityInput(x, t, (t * ts[i]) / ts[i - 1] / 2n, buyRate, cap);
  return cap;
}

/** Compare identical quotes under the opening policy, anchor, matched economics and the full timing screen. */
export function componentOrder(arm: Arm, ...args: Parameters<typeof timingOrder>) {
  const [terms, sizes, xs, ts, count, totalMs, capital, cap] = args;
  assert(arms.includes(arm) && sizes[0] === terms.ceiling && sizes.every((q, i) => q > 0n && (!i || q < sizes[i - 1])));
  const allowed = sizes.filter((q) => q <= cap);
  if (!allowed.length) return 0n;
  if (arm === 'opening' || arm.startsWith('native')) return allowed[0];
  if (arm.startsWith('anchor'))
    return anchorOrder({ ...terms, ceiling: allowed[0] }, allowed, xs, ts, count, totalMs, capital).amount;
  const { amount, forecast } = timingOrder(...args);
  if (!arm.startsWith('cost') || !forecast.assessments.some((a) => a.capacity && a.supported && a.wait)) return amount;
  // Re-rank only if the wait decision actually excluded an economically supported size.
  const { paths } = timingPaths(terms, xs, ts);
  const scores = sizes
    .filter((_, i) => forecast.assessments[i].capacity && forecast.assessments[i].supported)
    .map((q) => ({
      q,
      paths: paths.map((p) => [
        projectPosition(terms, q, p, 0, 1n),
        projectPosition(terms, q, p, 0, 2n),
        projectPosition(terms, q, p, 1, 1n),
        projectPosition(terms, q, p, 1, 2n),
      ]),
    }));
  return recoveryDecision(scores, BigInt(forecast.lagMass), BigInt(forecast.totalMass), terms.costs.sellFee, capital)
    .amount;
}
