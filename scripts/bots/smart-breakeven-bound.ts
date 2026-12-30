/** Hindsight bounds on every policy for one wallet on a fixed path of books. Uses the whole future path,
 * so nothing here can be traded. The dynamic program is described in docs/reports/smart-breakeven/protocol.md. */
import assert from 'node:assert/strict';
import {
  bestSize,
  buyOut,
  certifiedMax,
  curve,
  dualHurdle,
  isqrt,
  keepBps,
  queuedNets,
  RATE,
  SALE_KEEP,
  saleFactor,
  saleOut,
  type Curve,
  type Pool,
} from './smart-breakeven-model';
import { NETWORK } from './smart-dual-margin-model';
import { CAPITAL } from './smart-validation-replay';

/** Total network fees one session may spend. */
export const FEE_BUDGET = 2n * 10n ** 18n;
const BPS = 10000n;

export type Cell = Readonly<{
  /** Charge per included order. Hypothetical unless it equals NETWORK. */
  fee: bigint;
  /** 'band' applies the v22 cash floor. A number is a hypothetical maximum gross lot. */
  lot: 'band' | bigint;
  haircut: 25 | 50;
  depth: 50 | 100;
  /** Book steps between signature and inclusion. */
  delay: number;
  /** Keep the 5% impact ceilings on both quotes. */
  ceiling: boolean;
}>;
/** receipts: attainable integers. upper: certified real bound. split: bound that also covers partial sales. */
export type Bound = 'receipts' | 'upper' | 'split';
export type Cycle = { buy: number; sale: number; q: bigint; held: bigint; out: bigint };

/** Largest legal gross lot for a flat balance. The cash floor uses its most favorable peak. */
export function lotRange({ fee, lot }: Pick<Cell, 'fee' | 'lot'>, balance: bigint) {
  assert(fee >= 0n && balance > 0n);
  const lo = fee > 0n ? 10n * fee : 1n;
  const floor = (8720n * balance + BPS - 1n) / BPS;
  // A fixed lot still has to leave both charges in the wallet.
  const hi = lot === 'band' ? balance - fee - floor : lot < balance - 2n * fee ? lot : balance - 2n * fee;
  return { lo, hi };
}

/** Largest number of round trips the session's network allowance can pay for. */
export function cycleLimit(fee: bigint, budget = FEE_BUDGET) {
  return fee > 0n ? Number(budget / fee / 2n) : Infinity;
}

/** Largest gross purchase whose net input stays within 1/19 of the quoted XOR reserve. */
const buyCeiling = (quote: Pool) => ((quote.x / 19n + 1n) * 1000n - 1n) / 994n;

/** Gross purchase that returns `held` DAI on the real curve, or null when the pool cannot supply it. */
function sizeFor(pool: Pool, held: bigint, haircut: 25 | 50) {
  const room = keepBps(haircut) * pool.t - BPS * held;
  return room <= 0n ? null : (1000n * BPS * pool.x * held) / (994n * room);
}

/** Whether an included order can beat its signed 50 bp minimum anywhere on an input range. Each integer
 * receipt is less than `slack` units under its real value. n*L(n) plus the slack term is a convex function
 * over n, so the endpoints decide. `out` and `quote` are reserves as (input side, output side). */
function canFill(
  out: readonly [bigint, bigint],
  quote: readonly [bigint, bigint],
  haircut: 25 | 50,
  lo: bigint,
  hi: bigint,
  keep: readonly [bigint, bigint],
  slack: bigint
) {
  const h = keepBps(haircut),
    m = keepBps(50);
  return [lo, hi].some((n) => {
    if (n <= 0n) return true;
    const a = out[0] + n,
      b = quote[0] + n;
    return n * keep[0] * (h * out[1] * b - m * quote[1] * a) + slack * BPS * keep[1] * a * b > 0n;
  });
}

/** Input at which the included receipt equals the signed minimum on the real curves, if it is positive. */
function fillBoundary(out: readonly [bigint, bigint], quote: readonly [bigint, bigint], haircut: 25 | 50) {
  const h = keepBps(haircut) * out[1],
    m = keepBps(50) * quote[1];
  const slope = h - m;
  if (!slope) return null;
  const n = (m * out[0] - h * quote[0]) / slope;
  return n > 0n ? n : null;
}

/** Value of one round trip between two inclusion books from a known balance. The cycle is null for a bound. */
export type Pair = (
  books: readonly Pool[],
  i: number,
  j: number,
  balance: bigint,
  cell: Cell,
  bound: Bound
) => { net: bigint; cycle: Cycle | null } | null;

/** Best legal lot for one pair of inclusion books, given the balance available before the purchase. */
export const pairBest: Pair = (books, i, j, balance, cell, bound) => {
  const { fee, haircut, depth, delay, ceiling } = cell;
  const buy = books[i],
    sale = books[j],
    buyQuote = books[i - delay],
    saleQuote = books[j - delay];
  const range = lotRange(cell, balance);
  const { lo } = range;
  let { hi } = range;
  const charges = 2n * fee;
  const f = saleFactor(depth);
  if (ceiling) {
    const cap = buyCeiling(buyQuote);
    if (cap < hi) hi = cap;
  }
  if (hi < lo) return null;
  if (bound === 'split') {
    // Two or more sales: impact-free proceeds at this price, three charges, no ceiling or fill check.
    const h = keepBps(haircut);
    const u = sale.x / f,
      v = sale.t / f;
    const free: Curve = {
      alpha: 994n * h * h * SALE_KEEP * buy.t * u,
      beta: 1000n * BPS * BPS * RATE * buy.x * v,
      gamma: 994n * BPS * BPS * RATE * v,
    };
    const net = certifiedMax(free, lo, hi) - 3n * fee;
    const whole = pairBest(books, i, j, balance, cell, 'upper')?.net ?? null;
    return { net: whole !== null && whole > net ? whole : net, cycle: null };
  }
  const saleSide = [sale.t / f, sale.x / f] as const,
    saleSigned = [saleQuote.t / f, saleQuote.x / f] as const;
  const heldCap = ceiling ? saleSigned[0] / 19n : null;
  if (heldCap !== null) {
    const cap = sizeFor(buy, bound === 'upper' ? heldCap + 2n : heldCap, haircut);
    if (cap !== null && cap < hi) hi = bound === 'upper' ? cap + 1n : cap;
  }
  if (hi < lo) return null;
  const c = curve(buy, sale, cell);
  if (c.alpha <= c.beta) return null;
  const buySide = [buy.x, buy.t] as const,
    buySigned = [buyQuote.x, buyQuote.t] as const;
  if (bound === 'upper') {
    if (delay) {
      const n = (q: bigint) => (q * 994n) / 1000n;
      if (!canFill(buySide, buySigned, haircut, n(lo), n(hi), [1n, 1n], 2n)) return null;
      const held = (q: bigint) => buyOut(buy, q, haircut);
      if (!canFill(saleSide, saleSigned, haircut, held(lo), held(hi), [SALE_KEEP, RATE], 3n)) return null;
    }
    return { net: certifiedMax(c, lo, hi) - charges, cycle: null };
  }
  const attempt = (q: bigint) => {
    if (q < lo || q > hi) return null;
    const held = buyOut(buy, q, haircut);
    if (!held || (heldCap !== null && held > heldCap)) return null;
    const out = saleOut(sale, held, cell);
    if (delay && (held < buyOut(buyQuote, q, 50) || out < saleOut(saleQuote, held, { haircut: 50, depth })))
      return null;
    return { net: out - q - charges, cycle: { buy: i, sale: j, q, held, out } };
  };
  const first = attempt(bestSize(c, lo, hi));
  if (first) return first;
  // The legal sizes form an interval. If the unrestricted optimum is outside, one end is best.
  const ends = [lo, hi];
  const nb = fillBoundary(buySide, buySigned, haircut);
  if (nb !== null) ends.push((nb * 1000n) / 994n);
  const ns = fillBoundary(saleSide, saleSigned, haircut);
  if (ns !== null) ends.push(sizeFor(buy, ns, haircut) ?? 0n);
  let best: ReturnType<typeof attempt> = null;
  for (const e of ends)
    for (const q of [e - 1000n, e, e + 1000n]) {
      const r = attempt(q < lo ? lo : q > hi ? hi : q);
      if (r && (!best || r.net > best.net)) best = r;
    }
  return best;
};

/** Floating-point upper estimate, in XOR, of the net from book i to each later book. It only decides which
 * pairs deserve exact arithmetic. Its error is far below SCREEN, and no balance is ever taken from it. */
export type Screen = (i: number, balance: bigint) => (j: number) => number;
const SCREEN = 1e-9;

/** Estimate for whole sales with both impact limits, ignoring missed orders. For the split bound it also
 * covers impact-free sales in parts. */
export function pairScreen(books: readonly Pool[], cell: Cell, bound: Bound): Screen {
  const X = Float64Array.from(books, (b) => Number(b.x) / 1e18),
    T = Float64Array.from(books, (b) => Number(b.t) / 1e18);
  const a = 0.994,
    h = Number(keepBps(cell.haircut)) / 1e4,
    b = Number(SALE_KEEP) / 1e20,
    f = Number(saleFactor(cell.depth)),
    fee = Number(cell.fee) / 1e18;
  const peak = (A: number, B: number, lo: number, hi: number) => {
    const q = Math.min(hi, Math.max(lo, (Math.sqrt(A) - 1) / B));
    return (A * q) / (1 + B * q) - q;
  };
  return (i, balance) => {
    const range = lotRange(cell, balance);
    const lo = Number(range.lo) / 1e18;
    const top = Math.min(Number(range.hi) / 1e18, cell.ceiling ? (X[i - cell.delay] / 19 / a) * (1 + 1e-12) : Infinity);
    return (j) => {
      const u = X[j] / f,
        v = T[j] / f;
      const A = (a * b * h * h * T[i] * u) / (X[i] * v);
      let hi = top;
      if (cell.ceiling) {
        const held = (T[j - cell.delay] / f / 19) * (1 + 1e-12);
        const room = h * T[i] - held;
        if (room > 0) hi = Math.min(hi, ((X[i] * held) / (a * room)) * (1 + 1e-12));
      }
      const whole = hi < lo * (1 - 1e-12) ? -Infinity : peak(A, (a / X[i]) * (1 + (h * T[i]) / v), lo, hi) - 2 * fee;
      return bound === 'split' ? Math.max(whole, peak(A, a / X[i], lo, top) - 3 * fee) : whole;
    };
  };
}

const same = (a: Pool, b: Pool) => a.x === b.x && a.t === b.t;

type Node = { cycle: Cycle; from: Node | null } | null;
/** Balances while flat after each book, their exact path and how many round trips it uses. */
type State = { value: bigint[]; held: Float64Array; node: Node[]; used: number[] };

/** Try every sale of a purchase at book i from a known balance and record improvements in place.
 * Returns whether anything improved on `top`, the best balance already known at or before the sale. */
function extend(
  books: readonly Pool[],
  cell: Cell,
  bound: Bound,
  pair: Pair,
  estimate: (j: number) => number,
  i: number,
  from: { balance: bigint; node: Node; used: number },
  state: State,
  known: number
) {
  const { delay } = cell;
  const gap = Math.max(1, delay);
  const { value, held, node, used } = state;
  const start = Number(from.balance) / 1e18;
  let low: Pool | null = null,
    top = known,
    improved = false;
  for (let j = i + gap; j < books.length; j++) {
    if (held[j] > top) top = held[j];
    // Skip a repeat of the previous sale and any sale without a fall in P. A bound on partial sales
    // also needs every new low since the purchase, even above the purchase price.
    const repeat = j > i + gap && same(books[j], books[j - 1]) && same(books[j - delay], books[j - 1 - delay]);
    if (repeat && (bound !== 'split' || pair === pairBest)) continue;
    const fell = books[j].t * books[i].x < books[i].t * books[j].x;
    const record = !low || books[j].t * low.x < low.t * books[j].x;
    if (record) low = books[j];
    if (!fell && (bound !== 'split' || (pair === pairBest && !record))) continue;
    const guess = estimate(j) + SCREEN;
    if (guess <= 0 || start + guess <= top) continue;
    const r = pair(books, i, j, from.balance, cell, bound);
    if (!r || r.net <= 0n || from.balance + r.net <= value[j]) continue;
    value[j] = from.balance + r.net;
    held[j] = Number(value[j]) / 1e18;
    node[j] = r.cycle && { cycle: r.cycle, from: from.node };
    used[j] = from.used + 1;
    improved = true;
  }
  return improved;
}

const initial = (size: number): State => ({
  value: new Array<bigint>(size).fill(CAPITAL),
  held: new Float64Array(size).fill(Number(CAPITAL) / 1e18),
  node: new Array<Node>(size).fill(null),
  used: new Array<number>(size).fill(0),
});

/** Carry the previous observation's balance forward while holding cash. */
function carry({ value, held, node, used }: State, j: number) {
  if (j < 1 || value[j - 1] <= value[j]) return;
  value[j] = value[j - 1];
  held[j] = held[j - 1];
  node[j] = node[j - 1];
  used[j] = used[j - 1];
}

const unwind = (last: Node) => {
  const path: Cycle[] = [];
  for (let n = last; n; n = n.from) path.unshift(n.cycle);
  return path;
};

/** Best balance with at most k round trips for k = 0, 1, 2 and so on. Stops at the limit, when another
 * round trip adds nothing anywhere, or once `target` is reached. */
export function layered(
  books: readonly Pool[],
  cell: Cell,
  bound: Bound = 'receipts',
  limit = cycleLimit(cell.fee),
  pair: Pair = pairBest,
  screen: Screen = pairScreen(books, cell, bound),
  target: bigint | null = null
) {
  const size = books.length,
    { delay } = cell,
    gap = Math.max(1, delay);
  let prior = initial(size);
  let older: bigint[] | null = null;
  const wealth = [CAPITAL];
  let best: { cycles: number; node: Node } = { cycles: 0, node: null };
  for (let k = 1; k <= limit && (target === null || wealth[k - 1] < target); k++) {
    const state: State = {
      value: prior.value.slice(),
      held: prior.held.slice(),
      node: prior.node.slice(),
      used: prior.used.slice(),
    };
    let improved = false,
      top = 0;
    for (let p = 0; p < delay + gap; p++) top = Math.max(top, state.held[p] ?? 0);
    for (let i = delay; i + gap < size; i++) {
      const at = i - gap;
      const balance = at < 0 ? CAPITAL : prior.value[at];
      top = Math.max(top, state.held[i + gap - 1]);
      // The previous layer already tried every purchase that this balance allowed.
      if (k > 1 && balance === (at < 0 ? CAPITAL : older![at])) continue;
      const from = { balance, node: at < 0 ? null : prior.node[at], used: at < 0 ? 0 : prior.used[at] };
      if (extend(books, cell, bound, pair, screen(i, balance), i, from, state, top)) improved = true;
    }
    if (!improved) break;
    for (let j = 1; j < size; j++) carry(state, j);
    older = prior.value;
    prior = state;
    wealth.push(state.value[size - 1]);
    if (state.value[size - 1] > wealth[best.cycles]) best = { cycles: k, node: state.node[size - 1] };
  }
  return { wealth, cycles: best.cycles, value: wealth[best.cycles], path: unwind(best.node) };
}

/** Greatest balance attainable while flat after the last book. Without a binding network allowance one
 * forward pass is enough, because every balance used by a purchase is already final when it is read.
 * If that pass spends more round trips than the allowance, the balances are recomputed trip by trip. */
export function clairvoyant(
  books: readonly Pool[],
  cell: Cell,
  bound: Bound = 'receipts',
  limit = cycleLimit(cell.fee),
  pair: Pair = pairBest,
  screen: Screen = pairScreen(books, cell, bound)
) {
  const size = books.length,
    { delay } = cell;
  assert(size > 1 && Number.isSafeInteger(delay) && delay >= 0);
  const gap = Math.max(1, delay);
  const state = initial(size);
  let top = state.held[0];
  for (let i = delay; i + gap < size; i++) {
    const at = i - gap;
    carry(state, at);
    top = Math.max(top, state.held[i + gap - 1]);
    const from =
      at < 0
        ? { balance: CAPITAL, node: null, used: 0 }
        : { balance: state.value[at], node: state.node[at], used: state.used[at] };
    extend(books, cell, bound, pair, screen(i, from.balance), i, from, state, top);
  }
  for (let j = Math.max(1, size - 2 * gap); j < size; j++) carry(state, j);
  const last = size - 1;
  if (state.used[last] > limit) {
    const { cycles, value, path } = layered(books, cell, bound, limit, pair, screen);
    return { cycles, value, path };
  }
  return { cycles: state.used[last], value: state.value[last], path: unwind(state.node[last]) };
}

const SCALE = 1n << 64n;

/** Lagrangian bound on one lot sold in any number of parts at any later books. Each DAI bought is worth
 * lambda XOR, and each book contributes its best sale at that price less one charge. Weak duality makes
 * every lambda an upper bound, so the grid and the search only affect tightness. Ignores missed orders. */
export function partsPair(books: readonly Pool[], cell: Cell, steps = 96): { pair: Pair; screen: Screen } {
  const { fee, haircut, depth, delay, ceiling } = cell;
  const gap = Math.max(1, delay),
    f = saleFactor(depth),
    h = keepBps(haircut);
  const scale = RATE * BPS * SCALE;
  const sides = books.map((b, j) => ({
    u: b.x / f,
    v: b.t / f,
    cap: ceiling ? books[Math.max(0, j - delay)].t / f / 19n : null,
  }));
  // Effective XOR per DAI spans at most the observed prices. Interpolate geometrically between its ends.
  const values = sides.map(({ u, v }) => Number((SALE_KEEP * h * u * SCALE) / (v * RATE * BPS)));
  const low = Math.min(...values) * 0.8,
    high = Math.max(...values);
  const lambdas = Array.from({ length: steps }, (_, m) =>
    BigInt(Math.max(1, Math.round(low * (high / low) ** (m / (steps - 1)))))
  );
  // Repeated observations share one gain per lambda.
  const first = new Map<string, number>();
  const origin = sides.map(({ u, v, cap }, j) => {
    const key = [u, v, cap].join('/');
    if (!first.has(key)) first.set(key, j);
    return first.get(key)!;
  });
  const sums = lambdas.map((l) => {
    let total = 0n;
    const added: bigint[] = [];
    return [
      0n,
      ...sides.map(({ u, v, cap }, j) => {
        if (origin[j] !== j) {
          added[j] = added[origin[j]];
          return (total += added[j]);
        }
        added[j] = 0n;
        const ku = SALE_KEEP * h * u * SCALE,
          lv = l * v * RATE * BPS;
        if (ku <= lv) return total;
        let gain: bigint;
        if (cap !== null && ku * v > l * RATE * BPS * (v + cap) ** 2n)
          gain = (ku * cap) / ((v + cap) * scale) + 2n - (l * cap) / SCALE;
        else gain = (ku + lv - 2n * isqrt(ku * lv)) / scale + 1n;
        if (gain > fee) added[j] = gain - fee;
        return (total += added[j]);
      }),
    ];
  });
  type Entry = { balance: bigint; lo: bigint; hi: bigint; value: (bigint | null)[] };
  const memo = new Map<number, Entry>();
  const load = (i: number, balance: bigint) => {
    let entry = memo.get(i);
    if (entry?.balance !== balance) {
      const { lo, hi } = lotRange(cell, balance);
      const limit = ceiling ? buyCeiling(books[i - delay]) : hi;
      memo.set(i, (entry = { balance, lo, hi: limit < hi ? limit : hi, value: new Array(steps).fill(null) }));
    }
    return entry;
  };
  const pair: Pair = (_, i, j, balance) => {
    const entry = load(i, balance);
    const { lo, hi, value } = entry;
    if (hi < lo) return null;
    const { x, t } = books[i];
    const at = (m: number) =>
      (value[m] ??= certifiedMax(
        { alpha: lambdas[m] * h * 994n * t, beta: SCALE * BPS * 1000n * x, gamma: SCALE * BPS * 994n },
        lo,
        hi
      )) +
      sums[m][j + 1] -
      sums[m][i + gap];
    // Convex in lambda, so bisect. Any grid point would still be a valid bound.
    let a = 0,
      b = steps - 1;
    while (a < b) {
      const mid = (a + b) >> 1;
      if (at(mid) <= at(mid + 1)) b = mid;
      else a = mid + 1;
    }
    return { net: at(a) - fee, cycle: null };
  };
  // The same minimum in floating point. The best lambda never falls as more sale books become available.
  const rough = sums.map((row) => Float64Array.from(row, (v) => Number(v) / 1e18));
  const prices = lambdas.map((l) => Number(l) / Number(SCALE));
  const screen: Screen = (i, balance) => {
    const { lo, hi } = load(i, balance);
    if (hi < lo) return () => -Infinity;
    const [q0, q1, x, t] = [lo, hi, books[i].x, books[i].t].map((v) => Number(v) / 1e18);
    const keep = Number(h) / 1e4;
    const buy = prices.map((l) => {
      const A = (l * keep * 0.994 * t) / x,
        B = 0.994 / x;
      const q = Math.min(q1, Math.max(q0, (Math.sqrt(A) - 1) / B));
      return (A * q) / (1 + B * q) - q;
    });
    const at = (m: number, j: number) => buy[m] + rough[m][j + 1] - rough[m][i + gap];
    let m = 0;
    return (j) => {
      while (m < steps - 1 && at(m + 1, j) < at(m, j)) m++;
      return at(m, j) - Number(fee) / 1e18;
    };
  };
  return { pair, screen };
}

/** All N wallets take the same legs with the same lot. Settle them in turn and value either the average
 * wallet or the last one. Quotes ignore peers, so use this with immediate inclusion only. */
export function herdPair(wallets: number, role: 'average' | 'last'): Pair {
  return (books, i, j, balance, cell) => {
    assert.equal(cell.delay, 0);
    const buy = books[i],
      sale = books[j];
    const { lo, hi: top } = lotRange(cell, balance);
    let hi = top;
    if (cell.ceiling) {
      const cap = buyCeiling(buy);
      if (cap < hi) hi = cap;
      const held = sizeFor(buy, sale.t / saleFactor(cell.depth) / 19n, cell.haircut);
      if (held !== null && held < hi) hi = held;
    }
    if (hi < lo) return null;
    const c = curve(buy, sale, cell, wallets);
    if (c.alpha <= c.beta) return null;
    const value = (q: bigint) => {
      const nets = queuedNets(q, buy, sale, cell, wallets, 2, cell.fee);
      const net = role === 'last' ? nets[wallets - 1] : nets.reduce((a, b) => a + b) / BigInt(wallets);
      return { net, cycle: { buy: i, sale: j, q, held: 0n, out: 0n } };
    };
    const best = value(bestSize(c, lo, hi));
    if (role === 'average') return best;
    const small = value(lo);
    return small.net > best.net ? small : best;
  };
}

/** Settle a path again from its sizes alone and reject any illegal step. */
export function auditPath(books: readonly Pool[], cell: Cell, path: readonly Cycle[]) {
  const { delay, haircut, depth, fee, ceiling } = cell;
  const gap = Math.max(1, delay);
  let balance = CAPITAL,
    last = -gap;
  for (const { buy, sale, q } of path) {
    assert(buy - delay >= Math.max(0, last) && buy >= last + gap && sale >= buy + gap && sale < books.length);
    const { lo, hi } = lotRange(cell, balance);
    assert(q >= lo && q <= hi, 'Illegal size');
    const held = buyOut(books[buy], q, haircut);
    const out = saleOut(books[sale], held, cell);
    if (ceiling) {
      assert(19n * ((q * 994n) / 1000n) <= books[buy - delay].x, 'Purchase impact');
      assert(19n * held <= books[sale - delay].t / saleFactor(depth), 'Sale impact');
    }
    assert(held >= buyOut(books[buy - delay], q, 50), 'Missed purchase');
    assert(out >= saleOut(books[sale - delay], held, { haircut: 50, depth }), 'Missed sale');
    balance += out - q - 2n * fee;
    last = sale;
  }
  return balance;
}

/** Fewest cycles whose attainable balance reaches a gain, or null when none does. */
export function cyclesFor(books: readonly Pool[], cell: Cell, gain: bigint) {
  const target = CAPITAL + gain;
  const { wealth } = layered(books, cell, 'receipts', cycleLimit(cell.fee), pairBest, undefined, target);
  return wealth.at(-1)! >= target ? wealth.length - 1 : null;
}

/** Purchase observations with at least one later profitable sale from the starting balance.
 * Identical reserve pairs are one opportunity seen repeatedly, so they are also counted once. */
export function entryHours(books: readonly Pool[], cell: Cell) {
  const gap = Math.max(1, cell.delay);
  const distinct = new Set<string>();
  const screen = pairScreen(books, cell, 'receipts');
  let hours = 0;
  for (let i = cell.delay; i + gap < books.length; i++) {
    let found = false;
    const estimate = screen(i, CAPITAL);
    for (let j = i + gap; j < books.length && !found; j++) {
      if (estimate(j) + SCREEN <= 0) continue;
      const r = pairBest(books, i, j, CAPITAL, cell, 'receipts');
      found = !!r && r.net > 0n;
    }
    if (!found) continue;
    hours++;
    distinct.add(books[i].x + '/' + books[i].t);
  }
  return { hours, books: distinct.size };
}

/** One start in one cell: attainable receipts, certified bounds and the dual test at the last observation. */
export function sessionBound(books: readonly Pool[], cell: Cell, split = false, parts = false) {
  const hurdle = dualHurdle(books[0], books.at(-1)!);
  const real = clairvoyant(books, cell);
  assert.equal(auditPath(books, cell, real.path), real.value);
  const upper = clairvoyant(books, cell, 'upper');
  assert(upper.value >= real.value, 'Bound below an attainable path');
  // Both bounds allow partial sales. The smaller of two valid bounds is valid.
  const partial = split ? [clairvoyant(books, cell, 'split').value] : [];
  if (parts) {
    const dual = partsPair(books, cell);
    partial.push(clairvoyant(books, cell, 'split', undefined, dual.pair, dual.screen).value);
  }
  assert(partial.every((v) => v >= real.value));
  const loose = partial.length ? partial.reduce((a, b) => (a < b ? a : b)) - CAPITAL : null;
  const surplus = real.value - CAPITAL;
  return {
    hurdle,
    surplus,
    upper: upper.value - CAPITAL,
    split: loose,
    dual: surplus >= hurdle,
    dualUpper: upper.value - CAPITAL >= hurdle,
    dualSplit: loose === null ? null : loose >= hurdle,
    buffered: surplus >= hurdle + cell.fee,
    cycles: real.cycles,
    dualCycles: surplus >= hurdle ? cyclesFor(books, cell, hurdle) : null,
    path: real.path,
  };
}

/** Actual charge on chain in the development data. Every other fee is hypothetical. */
export const OBSERVED = NETWORK;
