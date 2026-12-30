/** Offline quote rotation. Time is in UTC milliseconds. The clock never receives
 * a future pool, receipt time or an observation from another wallet. */
import assert from 'node:assert/strict';

const HOUR = 3600000,
  WINDOW = 900000;
export type Rotation = 'round' | 'minute';
export type Opening = { at: number; action: string; admitted: boolean; timing?: { action: string; from?: number } };
export type Sale = { at: number; blocked: boolean; partial: boolean };
export type RotationLog = {
  wallet: number;
  startMs: number;
  firstMs: number;
  watched: number[];
  compared: number[];
  confirmed: number[];
  admitted: number[];
  sales: number[];
  missing: number[];
  quotes: number;
};

/** Rotate the initial sorted slots one place later each hour. The local
 * alternative traverses one minute at a time without the other offsets. */
export function rotationSlots(mode: Rotation, initial: readonly number[], wallet: number) {
  assert((mode === 'round' || mode === 'minute') && [1, 5, 10].includes(initial.length));
  assert(Number.isInteger(wallet) && wallet >= 0 && wallet < initial.length);
  assert(initial.every((t) => Number.isSafeInteger(t) && t >= 0 && t < WINDOW && t % 1000 === 0));
  const first = initial[wallet];
  if (mode === 'minute') return Array.from({ length: 15 }, (_, i) => (first + i * 60000) % WINDOW);
  const order = initial.map((offset, w) => ({ offset, w })).sort((a, b) => a.offset - b.offset || a.w - b.w);
  const rank = order.findIndex((x) => x.w === wallet);
  return order.map((_, hour) => order[(hour + rank) % order.length].offset);
}

/** A watch or an unsigned whole-sale comparison reserves exactly the following
 * quote. Resume the absolute rotation after the sequence. Only the wallet's
 * observed policy callbacks can extend a reservation. */
export class RotationClock {
  readonly log: RotationLog;
  private readonly slots: number[];
  private hour = -1;
  private offsetMs = 0;
  private seen = false;
  private hold: 'watch' | 'sale' | undefined;
  private prior: 'watch' | 'sale' | undefined;
  private readonly start: number;
  private readonly last: number;

  /** Allocate one clock for one approved wallet session. */
  constructor(mode: Rotation, initial: readonly number[], wallet: number, start: number, last: number) {
    this.slots = rotationSlots(mode, initial, wallet);
    assert(
      Number.isSafeInteger(start) &&
        start > 0 &&
        start % HOUR === 0 &&
        Number.isSafeInteger(last) &&
        last >= start &&
        last % HOUR === 0
    );
    this.start = start;
    this.last = last;
    this.log = {
      wallet,
      startMs: start,
      firstMs: initial[wallet],
      watched: [],
      compared: [],
      confirmed: [],
      admitted: [],
      sales: [],
      missing: [],
      quotes: 0,
    };
  }

  /** Commit the quote offset once. Re-reading it when signing must be idempotent. */
  offset(close: number) {
    assert(Number.isSafeInteger(close) && close >= this.start && close <= this.last && close % HOUR === 0);
    const hour = (close - this.start) / HOUR;
    if (hour === this.hour) return this.offsetMs;
    assert.equal(hour, this.hour + 1, 'Nonconsecutive close');
    this.verify();
    this.hour = hour;
    this.prior = this.hold;
    this.hold = undefined;
    if (!this.prior) this.offsetMs = this.slots[hour % this.slots.length];
    this.seen = false;
    return this.offsetMs;
  }

  /** Verify a real request from the engine, including after a reservation. */
  quote(at: number) {
    assert(!this.seen && this.hour >= 0 && at <= this.last && at === this.at());
    this.seen = true;
    this.log.quotes++;
  }

  /** Track actual entry watches after overrides and verify every comparison. */
  opening(event: Opening) {
    if (event.action !== 'opening' || !event.timing) return;
    assert(this.seen && event.at === this.at() && !this.hold);
    const { action, from } = event.timing;
    if (from !== undefined) {
      assert(this.prior === 'watch' && event.at - from === HOUR);
      this.log.compared.push(this.hour);
    }
    if (action === 'confirmed') {
      assert(from !== undefined);
      this.log.confirmed.push(this.hour);
      if (event.admitted) this.log.admitted.push(this.hour);
    }
    if (action === 'watch' && !event.admitted) {
      this.hold = 'watch';
      this.log.watched.push(this.hour);
    }
  }

  /** Preserve the timestamp for a possible consecutive whole-lot offer.
   * Some offers remain unsigned even when the stated price hurdle is met. */
  sale(event: Sale) {
    assert(this.seen && event.at === this.at() && !this.hold);
    if (!event.blocked && !event.partial) {
      this.hold = 'sale';
      this.log.sales.push(this.hour);
    }
  }

  /** A signed sale either settles, invalidating the prior offer even on
   * failure, or never resolves before the cutoff. Neither needs a hold. */
  order(at: number, side: 'buy' | 'sell') {
    assert(this.seen && at === this.at() && this.hold !== 'watch');
    if (this.hold === 'sale') {
      assert(side === 'sell' && this.log.sales.pop() === this.hour);
      this.hold = undefined;
    }
  }

  /** Close the final request and check every reserved quote inside the sample. */
  finish() {
    assert.equal(this.start + this.hour * HOUR, this.last);
    this.verify();
    assert.equal(this.log.quotes + this.log.missing.length, this.hour + 1);
    return this.log;
  }

  /** Absolute timestamp decided for this close. */
  private at() {
    return this.start + this.hour * HOUR + this.offsetMs;
  }

  /** A prior unsigned quote has no pending swap that could block its follow-up. */
  private verify() {
    if (this.hour < 0 || this.seen) return;
    assert(!this.prior || this.at() > this.last, 'Missing reserved request');
    this.log.missing.push(this.hour);
  }
}
