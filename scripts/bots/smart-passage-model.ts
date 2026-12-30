/** First profitable whole-sale receipt under a fixed execution speed. All amounts are codec units. */
import assert from 'node:assert/strict';
import type { ExitQuote } from './smart-opportunity-rule';

const RATE = 10n ** 20n;
const BPS = 10000n;
const END = 502;
const DAY = 24;
export const HOUR = 3_600_000;
export type Offer = { credit: bigint; legal: boolean };
export type Track = { index: number; offer: (hours: number) => Offer };

/** Reprice the held lot at a projected reserve pair. Only signatures have an impact limit. */
function sale(q: ExitQuote, x: bigint, t: bigint): Offer {
  const net = (((q.held * x) / (q.held + t)) * (RATE - q.sellRate)) / RATE;
  return { credit: (net * 9950n) / BPS, legal: t >= q.held * 19n };
}

/** Choose similar past moves with complete follow-up strictly before this close. Cache shared quotes lazily. */
export function passageTracks(
  q: ExitQuote,
  xs: readonly bigint[],
  ts: readonly bigint[],
  remainingMs: number
): Track[] {
  assert(Number.isSafeInteger(remainingMs) && remainingMs > 6 * HOUR && remainingMs <= 336 * HOUR);
  assert(xs.length === END + 1 && ts.length === END + 1 && xs.every((x) => x > 0n) && ts.every((t) => t > 0n));
  assert(q.held > 0n && q.x > 0n && q.t >= 19n * q.held && q.sellRate >= 0n && q.sellRate < RATE);
  assert(sale(q, q.x, q.t).credit === q.minimum && q.minimum > 0n, 'Wrong signed quote');
  const last = Math.floor((remainingMs - 1) / HOUR);
  const value = xs.map((x, i) => sale(q, (q.x * x) / xs[END], (q.t * ts[i]) / ts[END]).credit);
  if (value.some((v) => !v)) return [];
  const move = (i: number, n: number) => ((value[i] - value[i - n]) * BPS) / value[i - n];
  const abs = (n: bigint) => (n < 0n ? -n : n);
  const hour = move(END, 1),
    day = move(END, DAY);
  const origins: { index: number; distance: bigint }[] = [];
  for (let i = DAY; i + last < END; i++) {
    origins.push({ index: i, distance: abs(move(i, 1) - hour) + abs(move(i, DAY) - day) });
  }
  origins.sort((a, b) => (a.distance === b.distance ? b.index - a.index : a.distance < b.distance ? -1 : 1));
  const count = Math.ceil(Math.sqrt(origins.length));
  const tracks: Track[] = [];
  for (const { index } of origins) {
    if (tracks.some((p) => Math.abs(p.index - index) <= 2)) continue;
    const cache: Offer[] = [];
    const offer = (hours: number) => {
      assert(Number.isInteger(hours) && hours >= 0 && hours <= last);
      return (cache[hours] ??= sale(q, (q.x * xs[index + hours]) / xs[index], (q.t * ts[index + hours]) / ts[index]));
    };
    tracks.push({ index, offer });
    if (tracks.length === count) break;
  }
  assert.equal(tracks.length, count);
  return tracks;
}

/** Compare signing now or skipping once. Clock, inventory and paid retries advance only on actual modeled receipts. */
export function firstReceipt(q: ExitQuote, offer: Track['offer'], remainingMs: number, start: 0 | 1, delay: 0 | 1) {
  let paid = 0n,
    area = 0n;
  for (let h: number = start; (h + delay) * HOUR < remainingMs && paid + q.fee <= q.available; h++) {
    const quote = offer(h);
    if (!quote.legal || quote.credit < q.target + paid || quote.credit <= q.basis + paid + q.fee) continue;
    h += delay;
    const receipt = offer(h).credit;
    const time = h * HOUR;
    const left = BigInt(remainingMs - time);
    area -= q.fee * left;
    paid += q.fee;
    if (receipt >= quote.credit) {
      return { sold: true, time, paid, failed: paid - q.fee, cash: receipt - paid, area: area + receipt * left };
    }
    // The next attempt must be strictly after this failed receipt.
  }
  return { sold: false, time: remainingMs, paid, failed: paid, cash: -paid, area };
}
