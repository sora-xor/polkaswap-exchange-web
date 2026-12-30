/** Offline comparison of the screened size with one risk-scaled, independently repriced lot. */
import assert from 'node:assert/strict';
import { searchSteps } from '@/features/bot-trading/drawdown-budget';
import { recheckEntry, type Watch } from './smart-recheck-rule';
import type { RecoveryTerms } from './smart-recovery-model';
import { exitSupport } from './smart-resilience-rule';
import { liquidityLoad, protectsExits, sizingTarget } from './smart-sizing-model';
import type { SizingMode } from './smart-sizing-validation';
import type { unwindForecast } from './smart-unwind-model';
import { screenOpening } from './smart-unwind-rule';
import type { WaitOpening } from './smart-wait-rule';

type Choice = ReturnType<typeof recheckEntry>;
type Forecast = ReturnType<typeof unwindForecast>;
type Screened = ReturnType<typeof screenOpening>;

/** A previously declined opportunity needs actual repeatable half-depth exits and a recent sale
 * at both depths. Require a fresh one-hour confirmation before releasing a reduced veto.
 */
export function repeatableExit(f: Forecast, supported: boolean) {
  return supported && [f.full, f.half].every((d) => d.recent && d.ordinary.episodes >= 2);
}

/** A declined signature cannot turn into an immediate order simply because a smaller size is available.
 * Keep the original watch immutable until the chosen bid has been rechecked.
 */
export function sizeOpening(
  mode: SizingMode,
  choice: Choice,
  previous: Watch | undefined,
  xs: readonly bigint[],
  ts: readonly bigint[],
  terms: RecoveryTerms,
  clock: Parameters<typeof recheckEntry>[6],
  base: bigint,
  tail: bigint,
  thin: boolean,
  reprice: (input: bigint) => WaitOpening | undefined
) {
  const original = screenOpening(choice.opening, xs, ts, terms);
  const keep = { opening: original, watch: original.admitted ? undefined : choice.watch };
  if (!('unwind' in original) || original.timing.fast || original.margin) return keep;
  const q = BigInt(original.input);
  const low = 5n * (terms.costs.buyFee + terms.costs.sellFee);
  if (q <= low) return keep;
  const load = liquidityLoad(q, terms, xs, ts);
  const steps = searchSteps('smart-v22', true, tail, thin);
  const target = sizingTarget(mode, q, low, base, steps, clock.estimateMs, load, original.unwind);
  const detail = {
    mode,
    ...target,
    base: String(base),
    steps: String(steps),
    originalAdmitted: original.admitted,
    original: original.input,
    originalMinimum: original.minimum,
    originalDecision: original.unwind.decision,
  };
  const audit = (reason: string, selected: Screened = original, watch = keep.watch) => ({
    opening: { ...selected, sizing: { ...detail, reason } },
    watch: selected.admitted ? undefined : watch,
  });
  const amount = BigInt(target.proposed);
  if (amount === q) return audit('floor');
  const quote = reprice(amount);
  if (!quote) return audit('unavailable');
  assert(BigInt(quote.input) === amount && amount < q && quote.at === original.at && quote.fee === original.fee);
  assert(BigInt(quote.minimum) <= BigInt(original.minimum) && BigInt(quote.minimum) >= BigInt(quote.floor));
  const candidate = recheckEntry('recheck', previous, quote, xs, ts, terms, clock);
  const reduced = screenOpening(candidate.opening, xs, ts, terms);
  if (!('unwind' in reduced)) return audit('unsupported');
  if (original.admitted) {
    if (!reduced.admitted || !protectsExits(original.unwind, reduced.unwind)) return audit('preserve');
    return audit('resize', reduced);
  }
  if (
    !repeatableExit(reduced.unwind, !!exitSupport(amount, BigInt(quote.minimum), terms.costs, xs, ts, 0n, false, 500n))
  )
    return audit('weak');
  if (reduced.timing.action === 'confirmed') {
    return audit(reduced.admitted ? 'confirmed' : 'release', { ...reduced, admitted: true });
  }
  if (candidate.watch && choice.watch && !reduced.admitted) return audit('watch', reduced, candidate.watch);
  return audit('timing');
}
