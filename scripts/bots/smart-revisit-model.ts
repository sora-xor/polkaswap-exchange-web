/** Development only. Pair signing a paid sale retry with skipping it once.
 * Keep both reserve paths, the signed lot, fees and the deadline fixed.
 */
import assert from 'node:assert/strict';
import type { ExitQuote } from './smart-opportunity-rule';
import { firstReceipt, HOUR, type Offer, type Track } from './smart-passage-model';
import { retryBook } from './smart-relapse-model';

const END = 502,
  DAY = 24,
  BPS = 10000n;
const abs = (n: bigint) => (n < 0n ? -n : n);

/** Match by the last hour and day of whole-lot credit. Each path has full
 * follow-up strictly before the first failed signature. Origins are at least
 * a day apart, though their later observations can overlap.
 */
export function revisitTracks(
  q: ExitQuote,
  xs: readonly bigint[],
  ts: readonly bigint[],
  cutoff: number,
  remainingMs: number
): Track[] {
  assert(Number.isSafeInteger(remainingMs) && remainingMs > 6 * HOUR && remainingMs <= 336 * HOUR);
  assert(Number.isSafeInteger(cutoff) && cutoff > 0 && cutoff < END);
  assert(xs.length === END + 1 && ts.length === END + 1 && xs.every((x) => x > 0n) && ts.every((t) => t > 0n));
  const last = Math.floor((remainingMs - 1) / HOUR);
  const book = (base: number, i: number) => retryBook(q, (q.x * xs[i]) / xs[base], (q.t * ts[i]) / ts[base]);
  const current = book(END, END);
  assert(current.legal && current.credit === q.minimum);
  const prices = xs.map((_, i) => book(END, i).credit);
  const move = (i: number, n: number) => (BPS * (prices[i] - prices[i - n])) / prices[i - n];
  if (!prices[END - 1] || !prices[END - DAY]) return [];
  const hour = move(END, 1),
    day = move(END, DAY);
  const choices: { index: number; distance: bigint }[] = [];
  for (let i = DAY; i + last < cutoff; i++) {
    if (!prices[i] || !prices[i - 1] || !prices[i - DAY]) continue;
    choices.push({ index: i, distance: abs(move(i, 1) - hour) + abs(move(i, DAY) - day) });
  }
  choices.sort((a, b) => (a.distance === b.distance ? b.index - a.index : a.distance < b.distance ? -1 : 1));
  const tracks: Track[] = [];
  for (const { index } of choices) {
    if (tracks.some((p) => Math.abs(index - p.index) < DAY)) continue;
    const cache: Offer[] = [];
    const offer = (hours: number) => {
      assert(Number.isSafeInteger(hours) && hours >= 0 && hours <= last);
      return (cache[hours] ??= book(index, index + hours));
    };
    tracks.push({ index, offer });
  }
  return tracks;
}

/** Time is capped at expiry. A failure pays a fee and increases the target.
 * Count proceeds only on profitable receipts, with no salvage credit for inventory.
 */
function totals() {
  return { sold: 0n, time: 0n, failed: 0n, cash: 0n, capped: 0n };
}

/** Publish rounded diagnostics only after making all decisions at codec precision. */
function describe(s: ReturnType<typeof totals>, mass: bigint) {
  if (!mass) return null;
  return {
    profitableBps: Number((BPS * s.sold) / mass),
    msToProfitOrExpiry: Number(s.time / mass),
    failedFees: String(s.failed / mass),
    netCash: String(s.cash / mass),
    cappedCash: String(s.capped / mass),
  };
}

/** Stress the decision at two persistent execution speeds weighted by the
 * settled delay estimate. Cap gross proceeds at the current signed credit
 * to prevent a lucky later price spike from paying for a missed exit.
 */
export function revisitForecast(q: ExitQuote, tracks: readonly Track[], remainingMs: number) {
  assert(Number.isSafeInteger(remainingMs) && remainingMs > 6 * HOUR && remainingMs <= 336 * HOUR);
  assert(Number.isSafeInteger(q.lagMs) && q.lagMs > 0 && q.lagMs <= HOUR);
  assert(q.fee > 0n && q.available >= 2n * q.fee && q.basis > 0n && q.minimum > q.basis + q.fee);
  assert(q.target > 0n && q.target <= q.minimum);
  const now = totals(),
    later = totals();
  let best = 0n,
    lost = 0n,
    rescued = 0n;
  const indices: number[] = [];
  for (const { index, offer } of tracks) {
    assert(
      Number.isSafeInteger(index) && index >= DAY && index < END && indices.every((i) => Math.abs(i - index) >= DAY)
    );
    indices.push(index);
    assert(offer(0).legal && offer(0).credit === q.minimum);
    const before = later.capped - now.capped;
    for (const lag of [0, 1] as const) {
      const weight = BigInt(lag ? q.lagMs : HOUR - q.lagMs);
      if (!weight) continue;
      const sign = firstReceipt(q, offer, remainingMs, 0, lag);
      const skip = firstReceipt(q, offer, remainingMs, 1, lag);
      if (sign.sold && !skip.sold) lost += weight;
      if (skip.sold && !sign.sold) rescued += weight;
      for (const [r, s] of [
        [sign, now],
        [skip, later],
      ] as const) {
        const gross = r.cash + r.paid;
        assert(r.sold ? r.cash > q.basis : !gross);
        if (r.sold) s.sold += weight;
        s.time += weight * BigInt(r.time);
        s.failed += weight * r.failed;
        s.cash += weight * (r.cash - q.basis);
        s.capped += weight * ((gross < q.minimum ? gross : q.minimum) - r.paid - q.basis);
      }
    }
    const gain = later.capped - now.capped - before;
    if (gain > best) best = gain;
  }
  const mass = BigInt(HOUR * tracks.length);
  const majority = 2n * later.sold > mass;
  const trimmed = later.capped - now.capped - best;
  return {
    remainingMs,
    indices,
    now: describe(now, mass),
    later: describe(later, mass),
    lostBps: mass ? Number((lost * BPS) / mass) : null,
    rescuedBps: mass ? Number((rescued * BPS) / mass) : null,
    trimmedGain: tracks.length > 1 ? String(trimmed / (mass - BigInt(HOUR))) : null,
    majority,
    robust: majority && later.sold >= now.sold && later.failed < now.failed && trimmed > 0n,
  };
}
