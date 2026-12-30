/** What each action of one Smart wallet is worth, and where the decision changes.
 *
 * Pure functions. No data, strategy or wallet access. Token amounts are bigint base units of 18 decimals.
 * Probabilities and log prices are numbers, turned into integer weights before they meet an amount.
 *
 *   decide(inputs)       enter, wait, confirm or stay out, from measured odds, with every boundary
 *   exitProgram(...)     when to sell a held lot: optimal, or the value of any given rule
 *   cycleProgram(...)    when to buy and sell in one price model, with repeat trades
 *   reachProgram(...)    the same for a yes-or-no goal
 *   robustChoice(...)    worst case, best case and smallest maximum regret over readings
 *
 * Three accountings stay apart. Spendable: an unsold lot ends at zero. Marked: it ends at a whole sale on the
 * last book less one charge. Goal: one if the target is reached. Pass the matching `final` values. */
import assert from 'node:assert/strict';
import {
  breakEvenRatio,
  buyOut,
  movedBook,
  ONE,
  saleFactor,
  saleOut,
  type Costs,
  type Pool,
} from './smart-breakeven-model';

/** Probabilities are integer parts of this weight. */
const BITS = 40n;
export const WEIGHT = 2n ** BITS;
const SIGNED = 50;

const odds = (p: number) => {
  assert(p >= 0 && p <= 1, 'Not a probability');
  return BigInt(Math.round(p * Number(WEIGHT)));
};
/** An amount times a probability, rounded down. */
export const part = (value: bigint, p: number) => (value * odds(p)) >> BITS;

// ---------------------------------------------------------------- Price model

/** One hour from a grid point. Weights start at grid index `from` and add to WEIGHT. */
export type Row = Readonly<{ from: number; w: readonly bigint[] }>;
/** `gaps` are log prices of XOR in DAI relative to a reference level, rising in equal steps. */
export type Chain = Readonly<{ gaps: readonly number[]; rows: readonly Row[] }>;

/** Expected value one hour later, rounded down. */
export function expected({ from, w }: Row, values: readonly bigint[]) {
  let sum = 0n;
  for (let i = 0; i < w.length; i++) sum += w[i] * values[from + i];
  return sum >> BITS;
}

export type PriceModel = {
  /** Root mean square of the 24-hour log price change. */
  sd24: number;
  /** Hours in which half of a gap closes. Null is a walk on which the XOR value of DAI has no drift. */
  halfLife: number | null;
  /** Chance that the book changes in an hour. */
  update: number;
};

/** Hourly chain with the given 24-hour variance. An hour changes the price with chance `update`. A change closes
 * a constant share of the gap and adds normal noise. Sampling the density on steps of half its deviation keeps
 * mean, variance and exponential moment exact to about 1e-7. `anchor` is always a grid point. */
export function priceChain({ sd24, halfLife, update }: PriceModel, hours: number, anchor = 0, detail = 2): Chain {
  assert(sd24 > 0 && update > 0 && update <= 1 && hours > 0 && detail >= 1 && (halfLife === null || halfLife > 0));
  let pull = 0,
    noise = sd24 / Math.sqrt(24 * update),
    reach = 5 * sd24 * Math.sqrt(hours / 24);
  if (halfLife !== null) {
    const keep = 2 ** (-1 / halfLife);
    const spread = sd24 / Math.sqrt(2 * (1 - keep ** 24));
    pull = (1 - keep) / update;
    assert(pull <= 1, 'The gap would close faster than the book changes');
    noise = spread * Math.sqrt(pull * (2 - pull));
    reach = 4.5 * spread;
  }
  const step = noise / detail;
  const low = Math.ceil((Math.max(0, anchor) + reach) / step - 1e-9),
    high = Math.ceil((reach - Math.min(0, anchor)) / step - 1e-9);
  const gaps = Array.from({ length: low + high + 1 }, (_, i) => anchor + (i - low) * step);
  const drift = halfLife === null ? noise ** 2 / 2 : 0;
  const width = 5 * detail;
  const rows = gaps.map((gap, i): Row => {
    const mean = drift - pull * gap;
    const middle = i + Math.round(mean / step);
    const chance = new Map<number, number>();
    const add = (to: number, p: number) => {
      const j = Math.min(gaps.length - 1, Math.max(0, to));
      chance.set(j, (chance.get(j) ?? 0) + p);
    };
    const density = Array.from({ length: 2 * width + 1 }, (_, k) => {
      const at = (middle - width + k - i) * step;
      return Math.exp(-((at - mean) ** 2) / (2 * noise ** 2));
    });
    const total = density.reduce((a, b) => a + b, 0);
    density.forEach((d, k) => add(middle - width + k, (update * d) / total));
    if (update < 1) add(i, 1 - update);
    const from = Math.min(...chance.keys()),
      to = Math.max(...chance.keys());
    const w = Array.from({ length: to - from + 1 }, (_, k) => odds(Math.min(1, chance.get(from + k) ?? 0)));
    // Put the rounding remainder on the most likely point, so that each row adds exactly to WEIGHT.
    const top = w.reduce((best, v, k) => (v > w[best] ? k : best), 0);
    w[top] += WEIGHT - w.reduce((a, b) => a + b, 0n);
    return { from, w };
  });
  return { gaps, rows };
}

/** The book on the same constant product curve after a log price change. */
export function bookAt(level: Pool, gap: number): Pool {
  assert(Math.abs(gap) < 20);
  return movedBook(level, BigInt(Math.round(Math.exp(gap) * Number(ONE))));
}

export type Offers = {
  /** Signed XOR minimum of a whole sale at each grid point. Null where the 5% impact limit refuses it. */
  signed: (bigint | null)[];
  /** XOR received when the order settles there. */
  settled: bigint[];
};
/** Whole-lot sale offers for `held` DAI on every book. The signed minimum always allows 50 basis points. */
export function saleOffers(books: readonly Pool[], held: bigint, costs: Costs): Offers {
  const factor = saleFactor(costs.depth);
  return {
    signed: books.map((b) => (19n * held <= b.t / factor ? saleOut(b, held, { ...costs, haircut: SIGNED }) : null)),
    settled: books.map((b) => saleOut(b, held, costs)),
  };
}

/** What a whole sale on this book returns, and what converting costs against the spot price. */
export function forcedSale(book: Pool, held: bigint, costs: Costs, fee: bigint) {
  const spot = (held * book.x) / book.t;
  const [signed] = saleOffers([book], held, costs).signed;
  const net = saleOut(book, held, costs) - fee;
  return { spot, net, cost: spot - net, allowed: signed !== null };
}

/** Marked value of unsold DAI at each book: a whole sale less one charge, never below zero. */
export const marks = (settled: readonly bigint[], fee: bigint) => settled.map((v) => (v > fee ? v - fee : 0n));

// ---------------------------------------------------------------- Orders

export type Execution = {
  fee: bigint;
  /** Chance that the book moves to its next hourly value before the order is included. */
  exposure: number;
  /** Chance that an included order fails for a reason unrelated to the price. Default zero. */
  loss?: number;
  /** Chance that a signed order expires without inclusion and without a charge. Default zero. */
  lapse?: number;
  /** After such an expiry the wallet cannot trade again. Otherwise it decides again an hour later. */
  blocked?: boolean;
};

/** Value of signing at one grid point. `fill` is credited where the order settles, `miss` after a paid failure.
 * An order that settles on its own book meets its limit. */
function signValue(row: Row, i: number, settles: (j: number) => boolean, fill: V, miss: V, stay: Stay, e: Execution) {
  const { fee, exposure, loss = 0, lapse = 0 } = e;
  const lost = odds(loss);
  const mix = (yes: bigint, no: bigint) => (lost ? (yes * (WEIGHT - lost) + no * lost) >> BITS : yes);
  let value = 0n;
  if (exposure < 1) value += odds(1 - exposure) * mix(stay.fill, stay.miss);
  if (exposure > 0) {
    let sum = 0n;
    for (let k = 0; k < row.w.length; k++) {
      const j = row.from + k;
      sum += row.w[k] * (settles(j) ? mix(fill(j), miss(j)) : miss(j));
    }
    value += (WEIGHT - odds(1 - exposure)) * (sum >> BITS);
  }
  const included = (value >> BITS) - fee;
  return lapse ? part(included, 1 - lapse) + part(stay.free, lapse) : included;
}
type V = (j: number) => bigint;
/** The same two outcomes when the book has not moved, already averaged over the next hour, and a free expiry. */
type Stay = { fill: bigint; miss: bigint; free: bigint };

export type Exit = Execution &
  Offers & {
    rows: readonly Row[];
    /** Hourly decisions left. */
    hours: number;
    /** Value of the unsold lot at the end, by grid point. All zero for spendable XOR. */
    final: readonly bigint[];
    /** Sale charges the wallet can still pay. By default the budget never binds. */
    charges?: number;
    /** Value of being flat again with h decisions left, by grid point. */
    after?: (h: number) => readonly bigint[];
    /** Value at the end of these hours of a lot that can no longer be sold. By default the final value. */
    idle?: readonly bigint[];
    /** Evaluate this rule instead of the best one. `failures` counts paid failed sales of the lot. */
    rule?: (h: number, i: number, failures: number) => boolean;
  };

/** Backward induction for one held lot. `value[h][k][i]`, `sign[h][k][i]` and `gain[h][k][i]` refer to h decisions
 * left, k paid failures and grid point i. `gain` is what signing now adds over waiting, or null if it is not
 * possible. Without a budget and a rule the failures cannot matter, so only k = 0 exists. */
export function exitProgram(e: Exit) {
  const { rows, hours, signed, settled, final, charges, after, rule, blocked } = e;
  const n = rows.length;
  assert(Number.isSafeInteger(hours) && hours >= 0 && [signed, settled, final].every((v) => v.length === n));
  const free = charges === undefined && !rule;
  const layers = free ? 1 : (charges ?? hours) + 1;
  let next: (readonly bigint[])[] = Array.from({ length: layers }, () => final);
  const value = [next],
    sign: boolean[][][] = [next.map(() => rows.map(() => false))],
    gain: (bigint | null)[][][] = [next.map(() => rows.map(() => null))];
  let idle = e.idle ?? final;
  for (let h = 1; h <= hours; h++) {
    const flat = after?.(h - 1);
    if (blocked) idle = rows.map((row) => expected(row, idle));
    const signs: boolean[][] = [],
      gains: (bigint | null)[][] = [];
    const now = next.map((own, k) => {
      const chosen: boolean[] = [],
        spare: (bigint | null)[] = [];
      signs.push(chosen);
      gains.push(spare);
      // The last layer has no charge left.
      const missed = free ? own : next[k + 1];
      return rows.map((row, i) => {
        const wait = expected(row, own);
        const minimum = signed[i];
        const open = minimum !== null && missed !== undefined && (!rule || rule(h, i, k));
        const sell =
          open &&
          signValue(
            row,
            i,
            (j) => settled[j] >= minimum,
            (j) => settled[j] + (flat ? flat[j] : 0n),
            (j) => missed[j],
            {
              fill: settled[i] + (flat ? expected(row, flat) : 0n),
              miss: missed === own ? wait : expected(row, missed),
              free: blocked ? idle[i] : wait,
            },
            e
          );
        const take = sell !== false && (!!rule || sell >= wait);
        chosen.push(take);
        spare.push(sell === false ? null : sell - wait);
        return take ? (sell as bigint) : wait;
      });
    });
    value.push(now);
    sign.push(signs);
    gain.push(gains);
    next = now;
  }
  return { value, sign, gain };
}

/** Read integer values between two grid points on a straight line. Outside the grid the nearest point counts.
 * Null next to the position gives null. */
export function between(gaps: readonly number[], values: readonly (bigint | null)[], gap: number) {
  const place = Math.min(gaps.length - 1, Math.max(0, (gap - gaps[0]) / (gaps[1] - gaps[0])));
  const i = Math.min(gaps.length - 2, Math.floor(place));
  const [a, b] = [values[i], values[i + 1]];
  if (a === null || b === null) return place === i ? a : place === i + 1 ? b : null;
  return a + part(b - a, place - i);
}

export type Hold = Execution & {
  model: PriceModel;
  /** The book at the purchase quote, and its log price above the reference level. */
  book: Pool;
  gap: number;
  size: bigint;
  costs: Costs;
  /** Hourly decisions left, the purchase included. */
  hours: number;
  unsold: 'zero' | 'marked';
  detail?: number;
};
/** Buy one lot now and hold it under the best sale rule. `worth` is the expected XOR change of signing the
 * purchase, without any later trade. `exit` is the program of the lot, `at` the grid point of the quote. */
export function holdProgram(o: Hold) {
  const { book, gap, size, costs, hours, unsold, fee } = o;
  assert(hours >= 2);
  const chain = priceChain(o.model, hours, gap, o.detail);
  const at = chain.gaps.findIndex((g) => Math.abs(g - gap) < 1e-9);
  const books = chain.gaps.map((g) => bookAt(book, g - gap));
  const held = buyOut(book, size, SIGNED);
  const offers = saleOffers(books, held, costs);
  const final = unsold === 'marked' ? marks(offers.settled, fee) : books.map(() => 0n);
  const exit = exitProgram({ ...o, ...offers, rows: chain.rows, hours: hours - 1, final });
  const next = exit.value[hours - 1][0];
  const worth = signValue(
    chain.rows[at],
    at,
    (j) => j >= at,
    (j) => next[j] - size,
    () => 0n,
    { fill: expected(chain.rows[at], next) - size, miss: 0n, free: 0n },
    o
  );
  return { chain, at, books, held, offers, final, exit, worth };
}

/** Highest grid point at which the program sells, scanning up from the first point where it does. */
export function lastSale(sign: readonly boolean[]) {
  const first = sign.indexOf(true);
  if (first < 0) return null;
  let i = first;
  while (i + 1 < sign.length && sign[i + 1]) i++;
  return i;
}

/** Best chance that the receipts of one lot reach `need` plus every sale charge. The goal is yes or no, so only
 * the first covering offer matters when an order cannot fail. Values are probabilities. */
export function reachProgram(e: Omit<Exit, 'final' | 'after' | 'rule'> & { need: bigint; charges: number }) {
  const { rows, hours, signed, settled, need, charges, fee, exposure, loss = 0, lapse = 0, blocked } = e;
  let next = Array.from({ length: charges + 1 }, () => rows.map(() => 0));
  const sign: boolean[][][] = [next.map(() => rows.map(() => false))];
  const mean = ({ from, w }: Row, v: (j: number) => number) =>
    w.reduce((s, p, k) => s + (Number(p) / Number(WEIGHT)) * v(from + k), 0);
  for (let h = 1; h <= hours; h++) {
    const signs: boolean[][] = [];
    const now = next.map((own, k) => {
      const chosen: boolean[] = [];
      signs.push(chosen);
      const covers = (j: number) => Number(settled[j] >= need + BigInt(k + 1) * fee);
      return rows.map((row, i) => {
        const wait = mean(row, (j) => own[j]);
        const minimum = signed[i];
        if (minimum === null || k === charges) return (chosen.push(false), wait);
        const missed = (j: number) => next[k + 1][j];
        const try_ = (fill: number, miss: number) => (1 - loss) * fill + loss * miss;
        const included =
          (1 - exposure) * try_(covers(i), loss ? mean(row, missed) : 0) +
          (exposure
            ? exposure * mean(row, (j) => (settled[j] >= minimum ? try_(covers(j), missed(j)) : missed(j)))
            : 0);
        const sell = (1 - lapse) * included + (blocked ? 0 : lapse * wait);
        chosen.push(sell > 0 && sell >= wait);
        return Math.max(wait, sell);
      });
    });
    sign.push(signs);
    next = now;
  }
  return { chance: next[0], sign };
}

// ---------------------------------------------------------------- Buy and sell

export type Cycle = Execution & {
  chain: Chain;
  /** The book at gap zero. */
  level: Pool;
  /** Gross XOR of one purchase. */
  size: bigint;
  costs: Costs;
  hours: number;
  unsold: 'zero' | 'marked';
  /** Allow another purchase after a sale. */
  repeat: boolean;
  /** Purchases are considered from this gap up. A purchase below the level bets on a further fall. */
  entryFrom?: number;
};

/** Best purchases and sales of a wallet that holds at most one lot, on one price model. Backward induction over
 * the pair (DAI held, price). `flat[h][i]` is the expected XOR change still to come for a wallet without DAI,
 * `enter[h][i]` whether it should buy now and `gain[h][i]` what that adds over waiting. The network budget is
 * assumed not to bind. */
export function cycleProgram(c: Cycle) {
  const { chain, level, size, costs, hours, unsold, repeat, fee, entryFrom = -Infinity } = c;
  const { gaps, rows } = chain;
  const n = gaps.length;
  const books = gaps.map((g) => bookAt(level, g));
  const minimum = books.map((b) => buyOut(b, size, SIGNED));
  const bought = books.map((b) => buyOut(b, size, costs.haircut));
  const first = gaps.findIndex((g) => g >= entryFrom - 1e-12);
  assert(first >= 0 && size > 0n && hours > 0);
  // A smaller settlement haircut can fill slightly below the quoted point.
  const lowest = bought.findIndex((held) => held >= minimum[first]);
  const lots = books.map((_, d) => {
    if (d < Math.min(lowest, first)) return;
    const offers = saleOffers(books, bought[d], costs);
    const value = unsold === 'marked' ? marks(offers.settled, fee) : books.map(() => 0n);
    return { ...offers, value, idle: value };
  });
  let flat: readonly bigint[] = books.map(() => 0n);
  const flats = [flat],
    enter: boolean[][] = [books.map(() => false)],
    gain: (bigint | null)[][] = [books.map(() => null)];
  const none = books.map(() => 0n);
  for (let h = 1; h <= hours; h++) {
    const before = flat;
    const chosen: boolean[] = [],
      spare: (bigint | null)[] = [];
    flat = rows.map((row, i) => {
      const wait = expected(row, before);
      const lot = lots[i];
      const buy =
        i >= first &&
        lot &&
        signValue(
          row,
          i,
          (j) => bought[j] >= minimum[i],
          (j) => lots[j]!.value[j] - size,
          (j) => before[j],
          { fill: expected(row, lot.value) - size, miss: wait, free: c.blocked ? 0n : wait },
          c
        );
      const take = typeof buy === 'bigint' && buy > wait;
      chosen.push(take);
      spare.push(typeof buy === 'bigint' ? buy - wait : null);
      return take ? buy : wait;
    });
    for (const lot of lots) {
      if (!lot) continue;
      const step = exitProgram({
        ...c,
        ...lot,
        rows,
        hours: 1,
        final: lot.value,
        after: () => (repeat ? before : none),
      });
      lot.value = [...step.value[1][0]];
      if (c.blocked) lot.idle = rows.map((row) => expected(row, lot.idle));
    }
    flats.push(flat);
    enter.push(chosen);
    gain.push(spare);
  }
  assert(flat.length === n);
  return { flat: flats, enter, gain, books };
}

/** Lowest grid point at which the wallet buys. Null means that it never does. */
export function firstEntry(enter: readonly boolean[]) {
  const i = enter.indexOf(true);
  return i < 0 ? null : i;
}

// ---------------------------------------------------------------- Enter or stay out

/** Results of lots that were bought: the chance of a profit, the mean profit and the mean loss (positive). */
export type LotOdds = Readonly<{ win: number; gain: bigint; loss: bigint }>;
export const lotValue = ({ win, gain, loss }: LotOdds) => {
  assert(gain >= 0n && loss >= 0n);
  return (gain * odds(win) - loss * (WEIGHT - odds(win))) >> BITS;
};
/** The chance of a profit at which p·g − (1 − p)·L equals the value of not buying. Null if no chance suffices. */
export function requiredWin({ gain, loss }: Pick<LotOdds, 'gain' | 'loss'>, wait = 0n) {
  if (gain <= wait || gain + loss <= 0n) return null;
  return Math.max(0, Number(((loss + wait) * ONE) / (gain + loss)) / Number(ONE));
}

export type Inputs = {
  fee: bigint;
  size: bigint;
  costs: Costs;
  /** XOR reserve at the quote. */
  depth: bigint;
  /** Odds of this offer once bought. */
  lot: LotOdds;
  /** Value of a lot bought at an arbitrary hour. */
  arbitrary: bigint;
  /** Mean charges per purchase, failures included. */
  charges: number;
  /** Chances that the purchase fails for a charge and that it expires for free. */
  miss: number;
  lapse: number;
  /** A free expiry ends trading, so later offers are lost. */
  blocked?: boolean;
  /** What a flat wallet still expects from later offers, and the same once this lot is gone. */
  later: bigint;
  laterAfter: bigint;
  /** Chance that the offer still stands an hour later, and the odds of the offers that do. */
  stand: number;
  confirmed: LotOdds;
  /** Loss of the next wallets in line caused by this lot. */
  peers: bigint;
};

/** Expected XOR change of each action of a flat wallet, the best one, and the boundaries of entering. */
export function decide(q: Inputs) {
  const { fee, lot, miss, lapse, later, laterAfter } = q;
  assert(q.charges > 0 && q.stand >= 0 && q.stand <= 1);
  const enter = (own: LotOdds) => {
    const filled = lotValue(own) + laterAfter;
    const included = part(filled, 1 - miss) + part(later - fee, miss);
    return part(included, 1 - lapse) + part(q.blocked ? 0n : later, lapse);
  };
  const now = enter(lot);
  const values = {
    abstain: 0n,
    wait: later,
    enter: now,
    confirm: part(enter(q.confirmed), q.stand) + part(later, 1 - q.stand),
  };
  const order = ['abstain', 'wait', 'confirm', 'enter'] as const;
  // Ties go to the action that does less.
  const best = order.reduce((a, b) => (values[b] > values[a] ? b : a));
  const value = lotValue(lot);
  return {
    values,
    best,
    /** What entering adds over waiting, for the wallet and after the loss it causes to peers. */
    margin: now - later,
    groupMargin: now - later - q.peers,
    requiredWin: requiredWin(lot, later - laterAfter),
    /** Largest charge at which the bought lot breaks even, with its receipts and number of charges unchanged. */
    largestFee: fee + (value * ONE) / BigInt(Math.round(q.charges * Number(ONE))),
    /** Fall in the XOR price that repays one round trip and one with a failed sale. */
    requiredFall: [2, 3].map((n) => 1 - Number(breakEvenRatio(q.size, q.depth, n, q.costs, 0n, fee)) / Number(ONE)),
    /** Share of the advantage over an arbitrary hour that must persist on new data. */
    requiredRetention: requiredRetention(value, q.arbitrary, later - laterAfter),
  };
}

/** The share r at which r·selected + (1 − r)·arbitrary equals the value of not buying. Null if no share between
 * zero and one does. Zero means that even arbitrary lots suffice. */
export function requiredRetention(selected: bigint, arbitrary: bigint, wait = 0n) {
  if (arbitrary >= wait) return 0;
  if (selected < wait) return null;
  return Number(((wait - arbitrary) * ONE) / (selected - arbitrary)) / Number(ONE);
}

/** Compare actions over readings that the data cannot separate. Regret is the shortfall against the best action
 * in the same reading. Ties keep the action listed first. */
export function robustChoice<A extends string, S extends string>(payoff: Record<A, Record<S, bigint>>) {
  const actions = Object.keys(payoff) as A[];
  assert(actions.length > 0);
  const readings = Object.keys(payoff[actions[0]]) as S[];
  assert(readings.length > 0 && actions.every((a) => readings.every((s) => typeof payoff[a][s] === 'bigint')));
  const top = (v: readonly bigint[]) => v.reduce((a, b) => (b > a ? b : a));
  const best = new Map(readings.map((s) => [s, top(actions.map((a) => payoff[a][s]))]));
  const rows = actions.map((action) => {
    const own: bigint[] = readings.map((s) => payoff[action][s]);
    return {
      action,
      worst: own.reduce((a, b) => (b < a ? b : a)),
      best: top(own),
      regret: top(readings.map((s) => best.get(s)! - payoff[action][s])),
    };
  });
  const pick = (score: (r: (typeof rows)[number]) => bigint) => rows.reduce((a, b) => (score(b) > score(a) ? b : a));
  return {
    rows,
    pessimistic: pick((r) => r.worst).action,
    optimistic: pick((r) => r.best).action,
    leastRegret: pick((r) => -r.regret).action,
  };
}
