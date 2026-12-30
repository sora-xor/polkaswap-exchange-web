/** Apply the control programs to recorded development books. Offline only.
 *
 * A lot is followed on its own from purchase to sale or expiry, as in the hazard study, but under any sale rule.
 * With that study's two rules `walkLot` must return its lives exactly. Every model input at a start comes from
 * hours before that start. A calendar start is the unit of evidence. Token amounts are bigint base units. */
import assert from 'node:assert/strict';
import type { Pool as Book } from './smart-breakeven-model';
import { settledClock } from './smart-continuation-rule';
import {
  between,
  bookAt,
  holdProgram,
  priceChain,
  saleOffers,
  type Execution as Orders,
  type PriceModel,
} from './smart-control-model';
import { ahead, NETWORK } from './smart-dual-margin-model';
import { minimumExitOutput, stressedExitFloor } from '@/features/bot-trading/quote-target';
import { seriesBefore, type Start } from './smart-fillprice-data';
import { deletions, signFlip, startMean } from './smart-fillprice-stats';
import { weightedMean } from './smart-hazard-estimators';
import type { LedgerLot, Receipt, Replay } from './smart-hazard-ledger';
import {
  buyPrice,
  netInput,
  policyHurdle,
  QUOTE_OFFSET,
  saleFits,
  salePrice,
  SHIPPED,
  type Delay,
  type Life,
  type Lot,
  type Tape,
} from './smart-hazard-paths';
import type { SaleOffer } from './smart-patience-rule';
import { CAPITAL, HOUR, HOURS, PRIOR } from './smart-validation-replay';

/** Half the reserves on a sale, a 50 basis point haircut and a replenishing book. */
export const COSTS = { haircut: 50, depth: 50 } as const;
export const EXPOSURES = {
  floor: SHIPPED.floor,
  minute: SHIPPED.minute,
  limit: SHIPPED.limit,
  ceiling: SHIPPED.ceiling,
} as const;
export type Exposure = keyof typeof EXPOSURES;
export const LAST = PRIOR + HOURS - 1;
const WINDOW = 168;
const BPS = 10_000n;
/** The reviewed order ceiling of the approved strategy. */
const MAXIMUM = 3n * 10n ** 18n;

// ---------------------------------------------------------------- Model inputs

export const logPrice = ({ x, t }: Book) => Math.log(Number(t) / Number(x));

/** Log price now and its mean over the 168 earlier closes. */
export function gapAt(tape: Pick<Tape, 'pool'>, hour: number) {
  let sum = 0;
  for (let i = 1; i <= WINDOW; i++) sum += logPrice(tape.pool(hour - i));
  const level = sum / WINDOW;
  return { level, gap: logPrice(tape.pool(hour)) - level };
}

/** Root mean square 24-hour move and hourly update frequency of all books known before a start. */
export function movesBefore(starts: readonly Pick<Start, 'startMs' | 'books'>[], startMs: number) {
  let square = 0,
    days = 0,
    changed = 0,
    hours = 0;
  for (const { books } of seriesBefore(starts, startMs)) {
    const z = books.map(logPrice);
    for (let i = 24; i < z.length; i++) {
      square += (z[i] - z[i - 24]) ** 2;
      days++;
    }
    for (let i = 1; i < books.length; i++) {
      changed += Number(books[i].x !== books[i - 1].x || books[i].t !== books[i - 1].t);
      hours++;
    }
  }
  assert(days > 0 && changed > 0);
  return { sd24: Math.sqrt(square / days), update: changed / hours, hours };
}

export const MODELS = ['walk', 'fitted', 'short', 'long'] as const;
export type ModelName = (typeof MODELS)[number];
/** Half-lives in hours that the fill-price study read from its pooled one-hour and 24-hour slopes. */
export const HALF_LIFE = { short: 15.6, long: 163 } as const;
export function modelsFor(moves: { sd24: number; update: number }, fitted: number): Record<ModelName, PriceModel> {
  const { sd24, update } = moves;
  const model = (halfLife: number | null) => ({ sd24, update, halfLife });
  return { walk: model(null), fitted: model(fitted), short: model(HALF_LIFE.short), long: model(HALF_LIFE.long) };
}
/** The walk needs a wide grid and no detail, because its decisions do not depend on the gap. */
export const detailOf = (name: ModelName) => (name === 'walk' ? 1 : 2);

// ---------------------------------------------------------------- Lots on recorded books

type Offer = { hour: number; pool: Book; held: bigint; out: bigint; failures: number };
/** Decides one lot. `sells` is asked once an hour in order. `missed` returns the rule after a paid failure. */
export type Seller = { sells(o: Offer): boolean; missed(hour: number, lagMs: number): Seller };
export type Exit = (tape: Tape, lot: Lot, opened: { quotedAt: number; openedAt: number }) => Seller;

/** The running engine's rule with its price signals and confirmations. */
export const shippedExit: Exit = (tape, lot, { quotedAt, openedAt }) => {
  const seller = (history: ReturnType<typeof settledClock>, lastReceipt: number, purchaseMs: number): Seller => {
    let previous: SaleOffer | undefined;
    return {
      sells({ hour, pool, held, out, failures }) {
        const quote = { hour, pool, held, out, depth: COSTS.depth, failed: BigInt(failures) * NETWORK };
        const target = policyHurdle(tape, lot, quote, { openedAt, history, purchaseMs, lastReceipt }, previous);
        previous = target?.offer;
        return !!target && out >= target.hurdle;
      },
      missed(hour, lagMs) {
        const at = tape.time(hour) + QUOTE_OFFSET;
        return seller(settledClock(history, at, at + lagMs), at + lagMs, purchaseMs);
      },
    };
  };
  const history = settledClock(undefined, quotedAt, openedAt);
  return seller(history, openedAt, history.lastMs);
};

/** The first offer that covers every charge so far and the next one, confirmed once after a failure. */
export const firstExit: Exit = (_, { gross }) => {
  const seller = (): Seller => {
    let prior = 0n;
    return {
      sells({ pool, held, out, failures }) {
        const legal = saleFits(pool, held, COSTS.depth) && out > gross + BigInt(failures + 2) * NETWORK;
        const ready = legal && (!failures || (prior > 0n && out >= prior));
        prior = legal ? out : 0n;
        return ready;
      },
      missed: seller,
    };
  };
  return seller();
};

/** The shipped rule, then any legal price at the last useful quote. */
export const forcedExit: Exit = (tape, lot, opened) => {
  const wrap = (own: Seller): Seller => ({
    sells: (o) => own.sells(o) || (o.hour === lot.last - 1 && o.out > NETWORK && saleFits(o.pool, o.held, COSTS.depth)),
    missed: (hour, lagMs) => wrap(own.missed(hour, lagMs)),
  });
  return wrap(shippedExit(tape, lot, opened));
};

/** The best sale rule of a price model. Solve once at the purchase quote. Afterwards use only the hours left and
 * the current price against its current 168-hour mean. */
export function modelExit(program: ReturnType<typeof holdProgram>): Exit {
  const { chain, exit } = program;
  return (tape, lot) => {
    const seller: Seller = {
      sells({ hour, pool, held }) {
        if (!saleFits(pool, held, COSTS.depth)) return false;
        const gain = between(chain.gaps, exit.gain[lot.last - hour][0], gapAt(tape, hour).gap);
        return gain !== null && gain >= 0n;
      },
      missed: () => seller,
    };
    return seller;
  };
}

/** Every branch of one lot whose purchase is included, under any sale rule. Orders settle on the quoted book or,
 * with chance `delay.next`, on the next hourly book. A sale below its signed minimum costs one charge. */
export function walkLot(tape: Tape, lot: Lot, exit: Exit, { next, late, delayMs }: Delay): Life[] {
  assert(!late && lot.last < tape.length && lot.last - lot.at >= 2 && lot.available >= 2n * NETWORK);
  const { at, last, gross, available, launch } = lot;
  const net = netInput(gross),
    quotedAt = tape.time(at) + QUOTE_OFFSET,
    openedAt = quotedAt + delayMs;
  type Leaf = Omit<Life, 'net' | 'marked' | 'dual' | 'spare'>;
  const base = { failures: 0, pending: false, exhausted: false, proceeds: 0n, expired: 0 };
  const leaves: Leaf[] = [];
  const add = (leaf: Leaf) => leaf.p > 0 && leaves.push(leaf);
  const walk = (from: number, held: bigint, opened: number, attempts: Life['attempts'], seller: Seller, p: number) => {
    const failures = attempts.length;
    const leaf = { ...base, failures, opened, held, attempts, ended: last, charges: 1 + failures };
    if (BigInt(failures + 2) * NETWORK > available) return add({ ...leaf, p, state: 'open', exhausted: true });
    for (let j = from; j < last; j++) {
      const pool = tape.pool(j);
      const out = salePrice(pool, held, COSTS.depth, 50);
      if (!seller.sells({ hour: j, pool, held, out, failures })) continue;
      const close = (weight: number, ended: number, proceeds: bigint) =>
        add({
          ...leaf,
          p: p * weight,
          state: 'closed',
          ended,
          proceeds,
          charges: 2 + failures,
          attempts: [...attempts, { hour: j, minimum: out, missed: false }],
        });
      close(1 - next, j, salePrice(pool, held, COSTS.depth, COSTS.haircut));
      if (!(next > 0)) return;
      const received = salePrice(tape.pool(j + 1), held, COSTS.depth, COSTS.haircut);
      if (received >= out) close(next, j + 1, received);
      else
        walk(
          j + 1,
          held,
          opened,
          [...attempts, { hour: j, minimum: out, missed: true }],
          seller.missed(j, delayMs),
          p * next
        );
      return;
    }
    add({ ...leaf, p, state: 'open' });
  };
  const minimum = buyPrice(tape.pool(at), net, 50);
  assert(minimum > 0n);
  for (const [opened, p] of [
    [at, 1 - next],
    [at + 1, next],
  ]) {
    if (!(p > 0)) continue;
    const held = buyPrice(tape.pool(opened), net, COSTS.haircut);
    if (held < minimum) add({ ...base, p, state: 'missed', opened, ended: opened, held: 0n, charges: 1, attempts: [] });
    else walk(at + 1, held, opened, [], exit(tape, lot, { quotedAt, openedAt }), p);
  }
  const terminal = tape.pool(last);
  return leaves.map((leaf) => {
    const net = leaf.proceeds - (leaf.state === 'missed' ? 0n : gross) - BigInt(leaf.charges) * NETWORK;
    const sale = leaf.state === 'open' ? salePrice(terminal, leaf.held, COSTS.depth, 50) - NETWORK : 0n;
    const wins = (extra: bigint) =>
      leaf.state === 'closed' &&
      ahead(CAPITAL + net - extra, terminal.x, terminal.t, { capitalX: launch.x, capitalT: launch.t });
    return { ...leaf, net, marked: net + (sale > 0n ? sale : 0n), dual: wins(0n), spare: wins(NETWORK) };
  });
}

/** Solve every reversion and walk program for one recorded purchase. */
export function programsFor(
  tape: Tape,
  lot: Pick<Lot, 'at' | 'last' | 'gross'>,
  model: PriceModel,
  name: ModelName,
  unsold: 'zero' | 'marked',
  orders: Pick<Orders, 'exposure' | 'lapse' | 'blocked'>
) {
  return holdProgram({
    ...orders,
    model,
    unsold,
    fee: NETWORK,
    costs: COSTS,
    book: tape.pool(lot.at),
    gap: gapAt(tape, lot.at).gap,
    size: lot.gross,
    hours: lot.last - lot.at,
    detail: detailOf(name),
  });
}

/** The engine's sale minimum for a first lot with its price signals off, by hours since the purchase quote. */
export function engineMinimum(gross: bigint, hoursLeft: number, hoursHeld: number, failures: number, lagMs: number) {
  const remaining = (hoursLeft + 1) * HOUR - QUOTE_OFFSET,
    age = hoursHeld * HOUR - lagMs;
  const base = minimumExitOutput(
    gross,
    NETWORK,
    NETWORK,
    'smart-v22',
    remaining,
    age,
    true,
    0n,
    false,
    MAXIMUM,
    false,
    false,
    false
  );
  return base + BigInt(failures) * NETWORK;
}

/** The same rule inside a model: hours left, grid point and failures decide. */
export function engineRule(
  { books, held, offers }: ReturnType<typeof holdProgram>,
  lot: { gross: bigint; hours: number; ordinaryBps: bigint; lagMs: number }
) {
  const { gross, hours, ordinaryBps, lagMs } = lot;
  const floor = stressedExitFloor(gross, NETWORK) + NETWORK;
  const minimum = new Map<string, bigint>();
  return (h: number, i: number, k: number) => {
    const out = offers.signed[i];
    if (out === null) return false;
    const key = h + '/' + k;
    let target = minimum.get(key);
    if (target === undefined) minimum.set(key, (target = engineMinimum(gross, h, hours - h, k, lagMs)));
    const reserves = books[i].t / 2n;
    if (held * BPS > ordinaryBps * (reserves + held) && out < floor + BigInt(k) * NETWORK) return false;
    return out >= target;
  };
}

// ---------------------------------------------------------------- Per-start statistics

export type Row = { startMs: number; lives: readonly Life[] };
export type Measure = 'net' | 'marked' | 'dual';
const worth = (l: Life, m: Measure) => (m === 'dual' ? (l.dual ? 10n ** 18n : 0n) : l[m]);
/** Mean of a measure over branches, in base units. A dual win counts as 10^18. */
export const lotMean = (lives: readonly Life[], m: Measure) =>
  weightedMean(lives.map((l) => ({ value: worth(l, m), weight: l.p })))!;

const DAY = 24 * HOUR;
const decimal = (v: bigint) => Number(v) / 1e18;
/** Equal-weight mean of start means with its interval, the pooled mean and the effect of deletions. */
export function byStart(rows: readonly { startMs: number; value: number }[]) {
  const starts = [...Map.groupBy(rows, (r) => r.startMs)]
    .sort(([a], [b]) => a - b)
    .map(([startMs, own]) => ({ startMs, lots: own.length, mean: own.reduce((s, r) => s + r.value, 0) / own.length }));
  const means = starts.map((s) => s.mean);
  const without = means.map((_, i) => {
    const rest = means.filter((_, k) => k !== i);
    return rest.reduce((s, v) => s + v, 0) / rest.length;
  });
  const many = starts.length >= 3;
  return {
    lots: rows.length,
    pooled: rows.reduce((s, r) => s + r.value, 0) / rows.length,
    ...startMean(means),
    positive: means.filter((v) => v > 0).length,
    negative: means.filter((v) => v < 0).length,
    withoutOne: many ? [Math.min(...without), Math.max(...without)] : null,
    worstWithoutPair: many
      ? deletions(
          starts.map((s) => s.startMs),
          means,
          14 * DAY
        ).pair
      : null,
    signFlip: means.length ? signFlip(means).greater : null,
    byStart: starts,
  };
}
export const scoreRows = (rows: readonly Row[], m: Measure) =>
  byStart(rows.map((r) => ({ startMs: r.startMs, value: decimal(lotMean(r.lives, m)) })));

/** p·g against (1 − p)·L of lots that reached a block, with the required chance of a profit. */
export function inequality(rows: readonly Row[], m: 'net' | 'marked') {
  const all = rows.flatMap((r) => r.lives);
  const side = (win: boolean) => all.filter((l) => l[m] > 0n === win).map((l) => ({ value: l[m], weight: l.p }));
  const mass = (own: { weight: number }[]) => own.reduce((s, l) => s + l.weight, 0);
  const wins = side(true),
    losses = side(false);
  const gain = weightedMean(wins),
    loss = weightedMean(losses);
  const p = mass(wins) / (mass(wins) + mass(losses));
  return {
    lots: rows.length,
    win: p,
    gainXor: gain === null ? null : decimal(gain),
    lossXor: loss === null ? null : -decimal(loss),
    requiredWin: gain === null || loss === null ? null : -decimal(loss) / (decimal(gain) - decimal(loss)),
    value: scoreRows(rows, m),
    winByStart: byStart(
      rows.map((r) => ({ startMs: r.startMs, value: r.lives.reduce((s, l) => s + (l[m] > 0n ? l.p : 0), 0) }))
    ),
  };
}

/** Chance that a purchase misses its minimum, and the results of the lots that were bought. */
export function boughtOdds(rows: readonly Row[], m: 'net' | 'marked') {
  const bought = rows.flatMap(({ startMs, lives }) => {
    const own = lives.filter((l) => l.state !== 'missed');
    return own.length ? [{ startMs, lives: own }] : [];
  });
  const missed = rows.reduce((s, r) => s + r.lives.reduce((n, l) => n + (l.state === 'missed' ? l.p : 0), 0), 0);
  const { win, gainXor, lossXor, requiredWin } = inequality(bought, m);
  return { missed: missed / rows.length, win, gainXor, lossXor, requiredWin };
}

/** Largest charge at which lots with these receipts break even on the mean of start means. A mark contains one more
 * charge for the final conversion. */
export function feeCeiling(rows: readonly Row[], m: 'net' | 'marked') {
  const value = scoreRows(rows, m).value!;
  const count = (l: Life) => l.charges + Number(m === 'marked' && l.marked > l.net);
  const charges = byStart(
    rows.map((r) => ({ startMs: r.startMs, value: r.lives.reduce((s, l) => s + l.p * count(l), 0) }))
  ).value!;
  return {
    valueXor: value,
    charges,
    ceilingXor: decimal(NETWORK) + value / charges,
    freeXor: value + charges * decimal(NETWORK),
  };
}

// ---------------------------------------------------------------- Sessions of the archived ledgers

/** Results of every approved wallet session, from its own receipts. */
export function walletResults(replay: Replay, lots: readonly LedgerLot[], approved: ReadonlySet<number>) {
  const own = Map.groupBy(lots, (l) => l.startMs + '/' + l.wallet);
  return replay.outcomes
    .filter((o) => approved.has(o.startMs))
    .flatMap(({ startMs, rows }) =>
      rows.map((_, wallet) => {
        const mine = own.get(startMs + '/' + wallet) ?? [];
        return {
          startMs,
          wallet,
          net: mine.reduce((s, l) => s + l.net, 0n),
          marked: mine.reduce((s, l) => s + l.marked, 0n),
          purchases: mine.filter((l) => l.state !== 'missed').length,
          open: mine.some((l) => l.state === 'open'),
        };
      })
    );
}

export type Expired = { startMs: number; wallet: number; quotedAt: number };
/** Keep each wallet's receipts up to the order that ends its trading.
 * `blocked`: the first order that expired. `stopped`: the first that took longer than the app waits. */
export function truncate(replay: Replay, expired: readonly Expired[], reading: 'blocked' | 'stopped', waitMs = 90_000) {
  const first = new Map<string, number>();
  const note = (startMs: number, wallet: number, at: number) => {
    const key = startMs + '/' + wallet;
    first.set(key, Math.min(first.get(key) ?? Infinity, at));
  };
  for (const e of expired) note(e.startMs, e.wallet, e.quotedAt);
  if (reading === 'stopped')
    for (const { startMs, traces } of replay.outcomes)
      // A slow order that still fills keeps its receipt. The next one is not signed.
      for (const o of traces) if (o.due - o.quotedAt > waitMs) note(startMs, o.wallet, o.quotedAt + 1);
  const keep = (startMs: number, o: Receipt) => o.quotedAt < (first.get(startMs + '/' + o.wallet) ?? Infinity);
  return {
    ...replay,
    outcomes: replay.outcomes.map((g) => ({ ...g, traces: g.traces.filter((o) => keep(g.startMs, o)) })),
  };
}

/** Sell what an unfinished session still holds at the last quote before the final book. */
export function sellBeforeEnd(tape: Tape, held: bigint, terms: { depth: 50 | 100; haircut: 25 | 50 }) {
  const quote = tape.pool(LAST - 1),
    end = tape.pool(LAST);
  const minimum = salePrice(quote, held, terms.depth, 50),
    prompt = salePrice(quote, held, terms.depth, terms.haircut),
    late = salePrice(end, held, terms.depth, terms.haircut);
  return {
    allowed: saleFits(quote, held, terms.depth),
    /** Spendable change if the order settles on the quoted book, and if the last book applies first. */
    prompt: prompt - NETWORK,
    late: (late >= minimum ? late : 0n) - NETWORK,
    lateMisses: late < minimum,
  };
}

/** Distinct runs of consecutive hours. */
export const episodes = (hours: readonly number[]) => hours.filter((h, i) => !i || hours[i - 1] !== h - 1).length;

/** Lowest gap at which a program buys, interpolated between grid points. Null if it never does. The last `skip`
 * points absorb the tail of the distribution and are left out. */
export function entryEdge(gaps: readonly number[], gain: readonly (bigint | null)[], skip = 0) {
  const i = gain.findIndex((v, k) => k < gaps.length - skip && v !== null && v > 0n);
  if (i < 0) return null;
  const before = i ? gain[i - 1] : null;
  if (before === null || before === undefined) return gaps[i];
  return gaps[i] - (gaps[i] - gaps[i - 1]) * (Number(gain[i]) / Number(gain[i]! - before));
}

/** Highest net receipt that the best sale rule still refuses, in XOR, by hours left. Null if it sells at any price. */
export function exitEdge(program: Pick<ReturnType<typeof holdProgram>, 'chain' | 'offers' | 'exit'>, hours: number) {
  const { chain, offers, exit } = program;
  const gain = exit.gain[hours][0];
  let i = gain.findIndex((v) => v !== null && v >= 0n);
  if (i < 0) return { gap: null, receiptXor: null };
  while (i + 1 < gain.length && gain[i + 1] !== null && gain[i + 1]! >= 0n) i++;
  if (i + 1 === gain.length || gain[i + 1] === null) return { gap: chain.gaps[i], receiptXor: 0 };
  const share = Number(gain[i]) / Number(gain[i]! - gain[i + 1]!);
  const gap = chain.gaps[i] + share * (chain.gaps[i + 1] - chain.gaps[i]);
  return { gap, receiptXor: decimal(between(chain.gaps, offers.settled, gap)!) };
}

export { bookAt, priceChain, saleOffers };
