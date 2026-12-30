/** Offline Smart single-position simulation. All money and reserves are in integer base units. */
import assert from 'node:assert/strict';
import { impactBps } from '@/features/bot-trading/guarded-order';
import {
  hasReboundRoom,
  hasWideDay,
  minimumExitOutput,
  recoveredSmartDip,
  repeatExitMinimum,
  salePortion,
  smartPartialMinimum,
  stagedSaleFees,
  stagedSaleInput,
  stagedSaleMinimum,
  stressedExitFloor,
  superSmartExitTrend,
} from '@/features/bot-trading/quote-target';
import type { CapacityCosts } from './smart-execution-capacity';

const HOUR = 3_600_000;
const RATE = 10n ** 20n;
const PRICE = 10n ** 36n;
const POLICY = 'smart-v22';

export interface RecoveryTerms {
  x: bigint;
  t: bigint;
  costs: CapacityCosts;
  available: bigint;
  ceiling: bigint;
  maximum: bigint;
  lotCap: bigint;
  opening: boolean;
  gain: bigint;
  limitBps: bigint;
  remainingMs: number;
}

type Pool = { x: bigint; t: bigint };
type Signal = { trend: boolean; dip: boolean; room: boolean; wide: boolean };
export interface RecoveryPath {
  books: readonly Pool[];
  signal: (h: number) => Signal;
}

/**
 * Pair each reserve with its own past starting value. A path runs all the way to the last
 * quote that can settle. The final 47 closes before the quote seed the projected sale signals.
 */
export function recoveryPaths(terms: RecoveryTerms, xs: readonly bigint[], ts: readonly bigint[]) {
  const { x, t, remainingMs, opening } = terms;
  assert(Number.isSafeInteger(remainingMs) && remainingMs <= 336 * HOUR && remainingMs >= HOUR);
  assert(
    xs.length === 503 && ts.length === 503 && xs.every((v) => v > 0n) && ts.every((v) => v > 0n) && x > 0n && t > 0n
  );
  const horizon = Math.floor(remainingMs / HOUR) - 1;
  const past = xs.slice(-48, -1).map((v, i) => (v * PRICE) / ts[455 + i]);
  const paths: RecoveryPath[] = [];
  for (let start = 502 - horizon; start >= 0; start -= 24) {
    const prices = past.slice();
    const books: Pool[] = [];
    for (let h = 0; h <= horizon; h++) {
      const a = (x * xs[start + h]) / xs[start],
        b = (t * ts[start + h]) / ts[start];
      assert(a >= 2n && b >= 2n && a * PRICE >= b);
      books.push({ x: a, t: b });
      prices.push((a * PRICE) / b);
    }
    const signals: Signal[] = [];
    paths.push({
      books,
      signal(h) {
        const end = 48 + h;
        const day = prices.slice(end - 24, end);
        return (signals[h] ??= {
          trend: superSmartExitTrend(prices.slice(end - 25, end), opening, POLICY),
          dip: opening && recoveredSmartDip(day),
          room: opening && hasReboundRoom(prices.slice(end - 48, end)),
          wide: opening && hasWideDay(day),
        });
      },
    });
  }
  return paths;
}

/** Project a signed buy, all subsequent exit attempts and the remaining inventory through expiry. */
export function projectPosition(terms: RecoveryTerms, q: bigint, path: RecoveryPath, lag: 0 | 1, depth: 1n | 2n) {
  const { costs, available, lotCap, limitBps, remainingMs, opening, maximum, gain } = terms;
  const { buyFee, sellFee, buyRate, sellRate, slip } = costs;
  const { books, signal } = path;
  assert(q > 0n && q <= terms.ceiling && buyFee > 0n && sellFee > 0n && available >= buyFee + sellFee);
  assert([buyRate, sellRate, slip].every((r) => r >= 0n && r < RATE));
  assert(books.length === Math.floor(remainingMs / HOUR) && books.length > lag && (depth === 1n || depth === 2n));
  const keep = (v: bigint, rate: bigint) => (v * (RATE - rate)) / RATE;
  const input = keep(q, buyRate);
  const buy = (p: Pool) => keep((input * p.t) / (p.x + input), slip);
  const minimum = buy(books[0]);
  assert(minimum > 0n);
  const original = buy(books[lag]);
  const failure = {
    net: -buyFee,
    shortfall: buyFee,
    area: 0n,
    hours: 0,
    failedBuys: 1,
    failedSells: 0,
    open: 0,
    recovered: 0,
  };
  if (original < minimum) return failure;

  let held = original,
    paid = buyFee,
    firstSlice = 0n,
    failed = 0n,
    proceeds = 0n,
    next = lag + 1;
  let failedSells = 0,
    area = 0n,
    shortfall = 0n,
    credit = 0n;
  const basis = q + buyFee;
  const end = books.length - 1;
  /** Replay the exact input against a depleted book. Queued orders cannot change size. */
  const pool = (h: number) => {
    const a = books[h].x / depth,
      b = books[h].t / depth;
    const t = b + (original - held);
    return { x: (a * b) / t, t };
  };
  const sell = (p: Pool, lot: bigint) => keep(keep((lot * p.x) / (p.t + lot), sellRate), slip);
  for (let h = lag; h <= end; h++) {
    const p = pool(h);
    const first = opening && !firstSlice;
    const canSplit = first || (firstSlice > 0n && 2n * firstSlice < original && held === original - firstSlice);
    const piece =
      canSplit && 19n * held > p.t ? stagedSaleInput(POLICY, held, impactBps(held, p.t + held), first ? 0 : 1) : 0n;
    const lot = piece || held;
    const count = piece ? stagedSaleFees(POLICY, held, lot, first ? 0 : 1) : 1n;
    const out = sell(p, lot);
    const stressed = piece > 0n || firstSlice > 0n || lot * 10000n > limitBps * (p.t + lot);
    const allowed =
      held <= lotCap &&
      19n * lot <= p.t &&
      available >= paid + count * sellFee &&
      BigInt(books.length - h) >= count &&
      (!stressed || out >= salePortion(stressedExitFloor(q, buyFee), lot, original) + sellFee + failed);
    credit = allowed && out > sellFee ? out - sellFee : 0n;
    const deficit = basis + failed - proceeds - credit;
    if (deficit > shortfall) shortfall = deficit;
    if (deficit > 0n) area += deficit;
    if (!allowed || h < next || h + lag > end || !out) continue;

    const age = (h - lag) * HOUR;
    const s = signal(h);
    const timed = minimumExitOutput(
      q,
      buyFee,
      sellFee,
      POLICY,
      remainingMs - h * HOUR,
      age,
      opening,
      gain,
      s.trend,
      maximum,
      first && !piece && s.dip,
      first && !piece && s.room,
      first && !piece ? s.wide : undefined
    );
    const whole = opening ? timed : repeatExitMinimum(timed, q, buyFee, sellFee, impactBps(lot, p.t + lot), POLICY);
    const target =
      piece && first
        ? smartPartialMinimum(whole, q, maximum, buyFee, sellFee, lot, original, age, POLICY)
        : firstSlice
          ? stagedSaleMinimum(whole - sellFee, held, lot, original, proceeds, basis, POLICY, {
              first: firstSlice,
              buyFee,
              ageMs: age,
            }) + sellFee
          : whole;
    if (out < target + failed) continue;
    const received = lag ? sell(pool(h + lag), lot) : out;
    paid += sellFee;
    next = h + lag + 1;
    if (received < out) {
      failed += sellFee;
      failedSells++;
      continue;
    }
    proceeds += received - sellFee - failed;
    failed = 0n;
    if (piece && !firstSlice) firstSlice = piece;
    held -= lot;
    if (!held) {
      if (!lag && deficit > 0n) area -= deficit;
      const net = proceeds - basis;
      if (-net > shortfall) shortfall = -net;
      return { net, shortfall, area, hours: h, failedBuys: 0, failedSells, open: 0, recovered: Number(net > 0n) };
    }
    // At immediate settlement mark only the remaining lot at this same close.
    if (!lag) {
      if (deficit > 0n) area -= deficit;
      h--;
    }
  }
  const net = proceeds + credit - basis - failed;
  return { net, shortfall, area, hours: books.length - lag, failedBuys: 0, failedSells, open: 1, recovered: 0 };
}
