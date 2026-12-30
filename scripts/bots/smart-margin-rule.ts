/** Opening-size comparison on already completed books. No simulated receipt or depth is an input. */
import assert from 'node:assert/strict';
import type { CapacityCosts } from './smart-execution-capacity';
import type { TempoOffer } from './smart-tempo-rule';

const RATE = 10n ** 20n;
type Lot = { q: bigint; held: bigint };
type Terms = { costs: CapacityCosts; limitBps: bigint };
type Opening = TempoOffer & { failedSamples: number };

/** Positive integer ceiling, used separately for each price floor. */
function ceil(n: bigint, d: bigint) {
  assert(n > 0n && d > 0n);
  return (n + d - 1n) / d;
}

/** Minimum XOR pool reserve that leaves at least one spendable base unit of gain.
 * Invert slippage, pool fee and the pool quotient in reverse execution order.
 */
export function profitableReserve({ q, held }: Lot, t: bigint, c: CapacityCosts) {
  assert(q > 0n && held > 0n && t > 0n && c.buyFee > 0n && c.sellFee > 0n);
  assert(c.slip >= 0n && c.slip < RATE && c.sellRate >= 0n && c.sellRate < RATE);
  const net = ceil((q + c.buyFee + c.sellFee + 1n) * RATE, RATE - c.slip);
  const gross = ceil(net * RATE, RATE - c.sellRate);
  return ceil(gross * (t + held), held);
}

/** Guaranteed sale proceeds. Impact is an admission constraint on the quote only. */
function sale(held: bigint, x: bigint, t: bigint, c: CapacityCosts) {
  const gross = (held * x) / (t + held);
  const net = (gross * (RATE - c.sellRate)) / RATE;
  return (net * (RATE - c.slip)) / RATE;
}

/** Count matched opportunities, never allowing gains at other hours to cancel a loss.
 * An unchanged profitable pair can still be more fragile if its break-even reserve rose.
 */
export function compareExits(
  original: Lot,
  smaller: Lot | undefined,
  xs: readonly bigint[],
  ts: readonly bigint[],
  { costs, limitBps }: Terms
) {
  assert(xs.length === ts.length && xs.length >= 2 && xs.every((v) => v > 1n) && ts.every((v) => v > 1n));
  assert(limitBps > 0n && limitBps <= 500n);
  assert(original.q > 0n && original.held > 0n);
  assert(costs.buyFee > 0n && costs.sellFee > 0n && costs.slip >= 0n && costs.slip < RATE);
  assert(costs.sellRate >= 0n && costs.sellRate < RATE);
  if (smaller) assert(smaller.q > 0n && smaller.q < original.q && smaller.held <= original.held && smaller.held > 0n);
  const depth = (d: bigint) => {
    let pairs = 0,
      lost = 0,
      raised = 0,
      first = -1,
      last = -1;
    const credit = (lot: Lot, i: number) => sale(lot.held, xs[i] / d, ts[i] / d, costs);
    const fits = (lot: Lot, t: bigint) => lot.held * 10000n <= limitBps * (t + lot.held);
    for (let i = 0; i + 1 < ts.length; i++) {
      const t = ts[i] / d;
      if (!fits(original, t)) continue;
      const required = profitableReserve(original, t, costs);
      if (xs[i] / d < required) continue;
      const minimum = credit(original, i);
      if (credit(original, i + 1) < minimum) continue;
      pairs++;
      if (minimum > original.q + costs.buyFee + 2n * costs.sellFee) {
        if (first === -1) first = i;
        last = i;
      }
      if (!smaller) continue;
      const threshold = profitableReserve(smaller, t, costs);
      if (threshold > required) raised++;
      if (!fits(smaller, t) || xs[i] / d < threshold || credit(smaller, i + 1) < credit(smaller, i)) lost++;
    }
    return { pairs, lost, raised, extraFeeSpan: last - first };
  };
  return { full: depth(1n), half: depth(2n) };
}

interface Choice {
  offer: Opening;
  margin?: {
    original: string;
    originalHeld: string;
    reduced?: string;
    reducedHeld?: string;
    preferredCap: string;
    reason: 'preserved' | 'lost' | 'raised' | 'restored';
    evidence: ReturnType<typeof compareExits>;
  };
}

/** Compare separately qualified offers. Restore a vetoed opening only when there
 * are two prior profitable settlements a day apart even after an extra sale fee at both depths.
 */
export function selectMargin(
  original: Opening | undefined,
  reduced: Opening | undefined,
  xs: readonly bigint[],
  ts: readonly bigint[],
  terms: Terms,
  preferredCap: bigint
): Choice | undefined {
  assert(preferredCap >= 0n && xs.length === 503 && ts.length === 503);

  const lot = (offer: Opening) => {
    assert(offer.admitted && BigInt(offer.input) > 0n && BigInt(offer.minimum) > 0n);
    assert(BigInt(offer.fee) === terms.costs.buyFee && BigInt(offer.input) <= BigInt(offer.limit!));
    return { q: BigInt(offer.input), held: BigInt(offer.minimum) };
  };
  const smaller = reduced && lot(reduced);
  if (smaller) assert(smaller.q <= preferredCap);
  if (!original || BigInt(original.input) <= preferredCap) return reduced ? { offer: reduced } : undefined;
  if (reduced) assert(reduced.at === original.at);
  const evidence = compareExits(lot(original), smaller, xs, ts, terms);
  const both = [evidence.full, evidence.half];
  if (!reduced && !both.every((s) => s.extraFeeSpan >= 24)) return;
  const reason = !reduced
    ? 'restored'
    : both.some((s) => s.lost)
      ? 'lost'
      : both.some((s) => s.raised)
        ? 'raised'
        : 'preserved';
  const offer = reason === 'preserved' ? reduced! : original;
  return {
    offer,
    margin: {
      original: original.input,
      originalHeld: original.minimum,
      ...(reduced && { reduced: reduced.input, reducedHeld: reduced.minimum }),
      preferredCap: String(preferredCap),
      reason,
      evidence,
    },
  };
}
