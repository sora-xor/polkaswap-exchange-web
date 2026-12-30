/** The life of one isolated XOR/DAI lot on recorded hourly books. Offline only.
 *
 * Follow a purchase from its signature to a sale or expiry, through every paid
 * failure. An order fails when the book at inclusion pays less than the signed
 * minimum. With no other wallet that is a function of the recorded reserves,
 * the size, the delay and the sale rule, so enumerate it. Token amounts are
 * integers in base units. Only branch probabilities are floating point. */
import assert from 'node:assert/strict';
import {
  hasReboundRoom,
  hasWideDay,
  minimumExitOutput,
  recoveredSmartDip,
  stressedExitFloor,
  superSmartExitTrend,
} from '@/features/bot-trading/quote-target';
import { cadenceState } from './smart-cadence-rule';
import { forecastMs, settledClock, type ClockHistory } from './smart-continuation-rule';
import { ahead, NETWORK, SELL_RATE } from './smart-dual-margin-model';
import type { SaleOffer } from './smart-patience-rule';
import { profitableHurdle } from './smart-resilience-rule';
import { CAPITAL, HOUR, HOURS } from './smart-validation-replay';

const RATE = 10n ** 20n;
const PRICE = 10n ** 36n;
const BPS = 10_000n;
/** The signed haircut, as a rate. Settlement uses its own haircut. */
const SLIP = RATE / 200n;
/** The reviewed order ceiling of the approved strategy, 3 XOR. */
const MAXIMUM = 3n * 10n ** 18n;
/** Quotes are spread over the first quarter of an hour. Use the middle. */
export const QUOTE_OFFSET = 450_000;

export type Rule = 'policy' | 'first';
export type Pool = { x: bigint; t: bigint };
/** Consecutive hourly reserves of one pool. The first pair was read at `start`. */
export type Books = { start: number; xs: readonly bigint[]; ts: readonly bigint[] };
/** The chance that an included order meets the next hourly book. `late` is the part that also misses
 * the next quote. `expires` is the chance that an order is never included and pays nothing. It is
 * zero in the archived simulator, which charges every late order. */
export type Delay = { name: string; next: number; late: number; delayMs: number; expires?: number };
export type Execution = { depth: 50 | 100; haircut: 25 | 50; persistent: boolean };
export type Lot = {
  /** Hour of the purchase quote, as an index into the books. */
  at: number;
  /** The last hour of the session. No order can be quoted at or after it with a positive offset. */
  last: number;
  gross: bigint;
  /** Network allowance left before the purchase. */
  available: bigint;
  /** The approved sale impact in basis points. A larger sale up to 5% is treated as stressed. */
  ordinaryBps: bigint;
  /** The launch reserves, for the comparison in DAI. */
  launch: Pool;
};
export type Attempt = { hour: number; minimum: bigint; missed: boolean };
/** One terminal branch of a lot. `net` counts no DAI as spendable. */
export type Life = {
  p: number;
  state: 'missed' | 'closed' | 'open';
  failures: number;
  /** An order was still unresolved, or the next charge could not be funded. */
  pending: boolean;
  exhausted: boolean;
  /** Hour index of the purchase receipt and of the last sale receipt or of expiry. */
  opened: number;
  ended: number;
  held: bigint;
  proceeds: bigint;
  charges: number;
  /** Sale orders that expired without inclusion. They cost no fee. */
  expired: number;
  net: bigint;
  marked: bigint;
  dual: boolean;
  spare: boolean;
  attempts: Attempt[];
};

/** Delay assumptions fixed in the protocol. They are not user measurements. */
export const GRID = {
  minute: { name: 'minute', next: 0, late: 0, delayMs: 60_000 },
  ten: { name: 'ten', next: 0, late: 0, delayMs: 600_000 },
  mixed: { name: 'mixed', next: 0.025, late: 0.025, delayMs: 60_000 },
  hour: { name: 'hour', next: 1, late: 1, delayMs: HOUR },
} as const satisfies Record<string, Delay>;
export const UPDATE = {
  minute: { ...GRID.minute, next: 60 / 3600 },
  ten: { ...GRID.ten, next: 600 / 3600 },
  mixed: { ...GRID.mixed, next: 357.6 / 3600 },
  hour: GRID.hour,
} as const satisfies Record<string, Delay>;
export type Profile = keyof typeof GRID;
/** The longest quote-to-inclusion time of the shipped app: 30 s to broadcast and a 64-block era. */
export const ORDER_LIFE = 414_000;
const LIFE = { late: 0, delayMs: ORDER_LIFE };
/** Delays the shipped app can produce. A later order expires for free, so its profile has no lots. */
export const SHIPPED = {
  floor: { ...LIFE, name: 'floor', next: 0 },
  minute: { ...UPDATE.minute, name: 'shipped-minute' },
  mixed: { name: 'shipped-mixed', next: 72 / 3600, late: 0, delayMs: 72_000, expires: 0.2 },
  half: { name: 'shipped-half', next: 72 / 3600, late: 0, delayMs: 72_000, expires: 0.5 },
  limit: { ...LIFE, name: 'limit', next: ORDER_LIFE / HOUR },
  ceiling: { ...LIFE, name: 'ceiling', next: 1 },
} as const satisfies Record<string, Delay>;

/** Whole-lot sale proceeds after the pool fee and a haircut, with the engine's rounding. */
export function salePrice({ x, t }: Pool, held: bigint, depth: 50 | 100, haircut: 25 | 50) {
  const factor = depth === 100 ? 1n : 2n;
  const u = x / factor,
    v = t / factor;
  const gross = (held * u) / (v + held);
  return (((gross * (RATE - SELL_RATE)) / RATE) * (BPS - BigInt(haircut))) / BPS;
}

/** DAI credited for a net XOR input after a haircut. */
export function buyPrice({ x, t }: Pool, net: bigint, haircut: 25 | 50) {
  return (((net * t) / (x + net)) * (BPS - BigInt(haircut))) / BPS;
}

/** XOR that reaches the pool after the 0.6% purchase fee. */
export const netInput = (gross: bigint) => (gross * 994n) / 1000n;

/** A sale may move the quoted book by at most 5%. */
export const saleFits = ({ t }: Pool, held: bigint, depth: 50 | 100) => 19n * held <= t / (depth === 100 ? 1n : 2n);

type Signals = { trend: boolean; dip: boolean; room: boolean; wide: boolean };

/** Market state shared by all lots on the same books. Every value at hour j uses books up to j only. */
export class Tape {
  readonly books: Books;
  private readonly closes: bigint[];
  /** The first later hour whose reserves differ from this hour's, or the length. */
  private readonly change: number[];
  private readonly saved: (Signals | undefined)[] = [];
  private readonly cadence = new Map<string, ReturnType<typeof cadenceState>>();

  constructor(books: Books) {
    const { xs, ts, start } = books;
    assert(xs.length > 1 && ts.length === xs.length && Number.isSafeInteger(start) && start > 0 && start % HOUR === 0);
    this.books = books;
    this.closes = xs.map((x, i) => {
      assert(x > 1n && ts[i] > 1n, 'Missing reserves');
      return (x * PRICE) / ts[i];
    });
    this.change = Array.from({ length: xs.length }, () => xs.length);
    for (let i = xs.length - 2; i >= 0; i--)
      this.change[i] = xs[i] !== xs[i + 1] || ts[i] !== ts[i + 1] ? i + 1 : this.change[i + 1];
  }

  get length() {
    return this.closes.length;
  }

  pool(hour: number): Pool {
    assert(hour >= 0 && hour < this.length);
    return { x: this.books.xs[hour], t: this.books.ts[hour] };
  }

  time(hour: number) {
    return this.books.start + hour * HOUR;
  }

  /** The first hour after `hour` with different reserves. */
  nextChange(hour: number) {
    return this.change[hour];
  }

  /** The engine's sale signals at the latest completed close. Missing history disables a signal. */
  signals(hour: number): Signals {
    const { closes } = this;
    const window = (n: number) => closes.slice(Math.max(0, hour + 1 - n), hour + 1);
    return (this.saved[hour] ??= {
      trend: hour >= 24 && superSmartExitTrend(window(25), true, 'smart-v22'),
      dip: hour >= 23 && recoveredSmartDip(window(24)),
      room: hour >= 47 && hasReboundRoom(window(48)),
      wide: hour >= 23 && hasWideDay(window(24)),
    });
  }

  /** Weekly sign counts behind the engine's reserve for another failure. */
  steadiness(hour: number, lagMs: number) {
    if (hour < 167) return;
    const key = hour + '/' + lagMs;
    let state = this.cadence.get(key);
    if (!state) this.cadence.set(key, (state = cadenceState(this.closes.slice(hour - 167, hour + 1), lagMs)));
    return state;
  }
}

type Position = {
  openedAt: number;
  history: ClockHistory;
  /** Observed purchase lag. The engine ignores five minutes or less. */
  purchaseMs: number;
  lastReceipt: number;
};
type Quote = {
  hour: number;
  pool: Pool;
  held: bigint;
  /** Signed minimum of a sale of the whole lot now. */
  out: bigint;
  depth: 50 | 100;
  /** Fees already lost to failed sales of this lot. */
  failed: bigint;
};

/** The running engine's whole-lot target for a first purchase. Undefined blocks a sale at any price.
 * `offer` is the unsigned quote that the next hour may use as a confirmation. */
export function policyHurdle(
  tape: Tape,
  lot: Pick<Lot, 'gross' | 'ordinaryBps' | 'last'>,
  quote: Quote,
  position: Position,
  previous: SaleOffer | undefined
): { hurdle: bigint; offer?: SaleOffer } | undefined {
  const { gross, ordinaryBps, last } = lot;
  const { hour, pool, held, out, depth, failed } = quote;
  if (!saleFits(pool, held, depth) || !out) return;
  const at = tape.time(hour) + QUOTE_OFFSET;
  const remainingMs = tape.time(last) + HOUR - at;
  const reserves = pool.t / (depth === 100 ? 1n : 2n);
  const stressed = held * BPS > ordinaryBps * (reserves + held);
  if (stressed && out < stressedExitFloor(gross, NETWORK) + NETWORK + failed) return;
  const { trend, dip, room, wide } = tape.signals(hour);
  const age = at - position.openedAt;
  const target =
    failed +
    minimumExitOutput(
      gross,
      NETWORK,
      NETWORK,
      'smart-v22',
      remainingMs,
      age,
      true,
      0n,
      trend,
      MAXIMUM,
      dip,
      room,
      wide
    );
  if (!position.purchaseMs || stressed || remainingMs <= 6 * HOUR) return { hurdle: target };
  const offer = { at, held, minimum: out, cost: gross + NETWORK + failed, fee: NETWORK };
  const { history, purchaseMs, lastReceipt } = position;
  const observed = history.lastMs ? tape.steadiness(hour, history.lastMs) : undefined;
  const state = observed && { ...observed, lagMs: forecastMs(history, at) };
  return { offer, hurdle: profitableHurdle(target, offer, previous, purchaseMs, lastReceipt, SLIP, state) };
}

type Leaf = Omit<Life, 'net' | 'marked' | 'dual' | 'spare'>;
const BASE = { failures: 0, pending: false, exhausted: false, proceeds: 0n, expired: 0 };

/** Enumerate every branch of one lot whose purchase was included. The probabilities add to one.
 * A purchase that expires first costs nothing and has no branch here.
 * On the persistent book the lot's own purchase stays in the reserves until
 * the recorded reserves change. Otherwise the next observation replaces it. */
export function lotLives(tape: Tape, lot: Lot, rule: Rule, delay: Delay, execution: Execution): Life[] {
  const { at, last, gross, available, launch } = lot;
  const { depth, haircut, persistent } = execution;
  const { next, late, delayMs, expires = 0 } = delay;
  assert(Number.isInteger(at) && at >= 0 && last < tape.length && last - at >= 2 && last - at < HOURS);
  assert(gross > 0n && available >= 2n * NETWORK && late >= 0 && late <= next && next <= 1);
  assert(Number.isSafeInteger(delayMs) && delayMs >= 0 && delayMs <= HOUR && expires >= 0 && expires < 1);
  const net = netInput(gross);
  // Quotes follow the close, so the last useful quote is an hour before the final observation.
  const end = last - 1;
  const leaves: Leaf[] = [];
  const add = (leaf: Leaf) => leaf.p > 0 && leaves.push(leaf);

  /** Offer a filled lot from hour `first`. Its purchase changed the book recorded at `opened`. */
  const hold = (opened: number, held: bigint, after: Pool, first: number, start: Position, chance: number) => {
    const until = persistent ? tape.nextChange(opened) : 0;
    const view = (hour: number) => (hour < until ? after : tape.pool(hour));
    const walk = (from: number, attempts: Attempt[], position: Position, chance: number, lapsed: number) => {
      let reached = chance,
        expired = lapsed;
      const failures = attempts.length;
      const failed = BigInt(failures) * NETWORK;
      const leaf = { ...BASE, failures, opened, held, attempts, ended: last, charges: 1 + failures };
      if (BigInt(failures + 2) * NETWORK > available)
        return add({ ...leaf, p: reached, expired, state: 'open', exhausted: true });
      let previous: SaleOffer | undefined,
        prior = 0n;
      for (let j = from; j <= (rule === 'first' && late ? end - 1 : end); j++) {
        const pool = view(j);
        const out = salePrice(pool, held, depth, 50);
        if (rule === 'first') {
          const legal = saleFits(pool, held, depth) && out > gross + BigInt(failures + 2) * NETWORK;
          const ready = legal && (!failures || (prior > 0n && out >= prior));
          prior = legal ? out : 0n;
          if (!ready) continue;
        } else {
          const target = policyHurdle(tape, lot, { hour: j, pool, held, out, depth, failed }, position, previous);
          previous = target?.offer;
          if (!target || out < target.hurdle) continue;
        }
        // Only an included order can fill or fail. Fold a negligible expiry into inclusion.
        const lapse = reached * expires >= 1e-9 ? expires : 0;
        const p = reached * (1 - lapse);
        const before = expired;
        const close = (weight: number, ended: number, proceeds: bigint) =>
          add({
            ...leaf,
            expired: before,
            p: p * weight,
            state: 'closed',
            ended,
            proceeds,
            charges: 2 + failures,
            attempts: [...attempts, { hour: j, minimum: out, missed: false }],
          });
        // The signed haircut covers settlement on the quoted book.
        close(1 - next, j, salePrice(pool, held, depth, haircut));
        // A receipt after the final observation never resolves inside the session.
        const pending = j + 1 > end;
        if (pending) add({ ...leaf, p: p * late, expired, state: 'open', pending });
        const received = salePrice(view(j + 1), held, depth, haircut);
        if (received >= out) {
          close(next - late, j + 1, received);
          if (!pending) close(late, j + 1, received);
        } else {
          const tried = [...attempts, { hour: j, minimum: out, missed: true }];
          const resume = (weight: number, hour: number, lagMs: number) => {
            if (!(weight > 0)) return;
            const quotedAt = tape.time(j) + QUOTE_OFFSET;
            const lastReceipt = quotedAt + lagMs;
            const history = settledClock(position.history, quotedAt, lastReceipt);
            walk(hour, tried, { ...position, history, lastReceipt }, p * weight, before);
          };
          // Treat a negligible late branch as prompt. This bounds the tree and keeps its total at one.
          const fold = !pending && late < next && p * late < 1e-9;
          resume(next - late + (fold ? late : 0), j + 1, delayMs);
          if (!fold && !pending) resume(late, j + 2, HOUR);
        }
        // An expired order leaves the lot as it was. The next hourly quote may sign again.
        if (!lapse) return;
        reached *= lapse;
        expired++;
      }
      add({ ...leaf, p: reached, expired, state: 'open' });
    };
    walk(first, [], start, chance, 0);
  };

  const quotedAt = tape.time(at) + QUOTE_OFFSET;
  const minimum = buyPrice(tape.pool(at), net, 50);
  assert(minimum > 0n);
  const buy = (opened: number, first: number, lagMs: number, p: number) => {
    if (!(p > 0)) return;
    const pool = tape.pool(opened);
    const held = buyPrice(pool, net, haircut);
    if (held < minimum) {
      add({ ...BASE, p, state: 'missed', opened, ended: opened, held: 0n, charges: 1, attempts: [] });
      return;
    }
    const after = { x: pool.x + net, t: pool.t - (net * pool.t) / (pool.x + net) };
    const openedAt = quotedAt + lagMs;
    const history = settledClock(undefined, quotedAt, openedAt);
    hold(opened, held, after, first, { openedAt, history, purchaseMs: history.lastMs, lastReceipt: openedAt }, p);
  };
  buy(at, at + 1, delayMs, 1 - next);
  buy(at + 1, at + 1, delayMs, next - late);
  buy(at + 1, at + 2, HOUR, late);

  const terminal = tape.pool(last);
  return leaves.map((leaf) => {
    const net = leaf.proceeds - (leaf.state === 'missed' ? 0n : gross) - BigInt(leaf.charges) * NETWORK;
    const sale = leaf.state === 'open' ? salePrice(terminal, leaf.held, depth, 50) - NETWORK : 0n;
    // DAI never counts as spendable XOR. Both tests are strict.
    const wins = (extra: bigint) =>
      leaf.state === 'closed' &&
      ahead(CAPITAL + net - extra, terminal.x, terminal.t, { capitalX: launch.x, capitalT: launch.t });
    return { ...leaf, net, marked: net + (sale > 0n ? sale : 0n), dual: wins(0n), spare: wins(NETWORK) };
  });
}

/** Outcome classes of the protocol. Two or more failed sales are one class. */
export const CLASSES = ['missed', 'closed0', 'closed1', 'closed2', 'open'] as const;
export type Outcome = (typeof CLASSES)[number];

/** Assign a terminal branch to its class, whatever its profit. */
export function outcomeOf({ state, failures }: Pick<Life, 'state' | 'failures'>): Outcome {
  if (state !== 'closed') return state;
  return failures === 0 ? 'closed0' : failures === 1 ? 'closed1' : 'closed2';
}
