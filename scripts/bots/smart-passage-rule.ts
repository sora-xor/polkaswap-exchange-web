/** Development-only decision at the last point before signing an already eligible Screen exit. */
import assert from 'node:assert/strict';
import type { ExitQuote } from './smart-opportunity-rule';
import { firstReceipt, HOUR, passageTracks, type Track } from './smart-passage-model';
import type { PassageMode } from './smart-passage-validation';

/** Marginal cash starts at the decision. The prior investment is common to the two actions. */
function estimates() {
  return { sold: 0n, time: 0n, paid: 0n, failed: 0n, cash: 0n, area: 0n };
}

/** Preserve exact weights for the decision, rounding only the exported diagnostics. */
function describe(s: ReturnType<typeof estimates>, mass: bigint, remainingMs: number) {
  if (!mass) return null;
  return {
    soldBps: Number((10000n * s.sold) / mass),
    restrictedMs: Number(s.time / mass),
    soldMs: s.sold ? Number((s.time - BigInt(remainingMs) * (mass - s.sold)) / s.sold) : null,
    fees: String(s.paid / mass),
    failedFees: String(s.failed / mass),
    cash: String(s.cash / mass),
    averageCash: String(s.area / (mass * BigInt(remainingMs))),
  };
}

/** Pair each path at persistent immediate and one-hour speeds. Remove the best paired path as a stability check. */
export function passageDecision(
  mode: PassageMode,
  q: ExitQuote,
  tracks: readonly Track[],
  remainingMs: number,
  previousWait: boolean
) {
  assert(['passage', 'passageTime', 'passageCost'].includes(mode));
  assert(Number.isSafeInteger(remainingMs) && remainingMs > 6 * HOUR && remainingMs <= 336 * HOUR);
  assert(Number.isSafeInteger(q.lagMs) && q.lagMs > 0 && q.lagMs <= HOUR);
  assert(
    q.basis > 0n &&
      q.fee > 0n &&
      q.available >= 2n * q.fee &&
      q.minimum > q.basis + q.fee &&
      q.minimum >= q.target &&
      q.target > 0n
  );
  const now = estimates(),
    later = estimates();
  let best = 0n;
  for (const { offer } of tracks) {
    assert(offer(0).legal && offer(0).credit === q.minimum);
    const before = later.area - now.area;
    for (const delay of [0, 1] as const) {
      const weight = BigInt(delay ? q.lagMs : HOUR - q.lagMs);
      if (!weight) continue;
      for (const start of [0, 1] as const) {
        const r = firstReceipt(q, offer, remainingMs, start, delay);
        const s = start ? later : now;
        if (r.sold) s.sold += weight;
        s.time += weight * BigInt(r.time);
        s.paid += weight * r.paid;
        s.failed += weight * r.failed;
        s.cash += weight * r.cash;
        s.area += weight * r.area;
      }
    }
    const gain = later.area - now.area - before;
    if (gain > best) best = gain;
  }
  const mass = BigInt(HOUR) * BigInt(tracks.length);
  const time = later.time < now.time && later.sold >= now.sold;
  const cost = later.cash > now.cash && later.failed < now.failed;
  const combined = cost && later.sold >= now.sold && later.area - now.area > best;
  const signal = mode === 'passageTime' ? time : mode === 'passageCost' ? cost : combined;
  return {
    mode,
    remainingMs,
    lagMs: q.lagMs,
    feeBasis: String(q.basis),
    available: String(q.available),
    indices: tracks.map((p) => p.index),
    now: describe(now, mass, remainingMs),
    later: describe(later, mass, remainingMs),
    time,
    cost,
    combined,
    previousWait,
    wait: signal && !previousWait,
  };
}

/** Only signed-quote inputs, remaining authorization and closed reserve books enter the model. */
export function passageQuote(
  mode: PassageMode,
  q: ExitQuote,
  xs: readonly bigint[],
  ts: readonly bigint[],
  remainingMs: number,
  previousWait: boolean
) {
  return passageDecision(mode, q, passageTracks(q, xs, ts, remainingMs), remainingMs, previousWait);
}
