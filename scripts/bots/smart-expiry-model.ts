/** Historical first passage to a cash-positive whole-sale receipt. All money uses integer base units. */
import assert from 'node:assert/strict';

const RATE = 10n ** 20n;
const HOUR = 3_600_000;
export type Liquidation = {
  held: bigint;
  cost: bigint;
  fee: bigint;
  available: bigint;
  sellRate: bigint;
  remainingMs: number;
};
export type Branch = { cash: bigint; hours: number; failures: number; sold: boolean };
type Tick = { out: bigint; legal: boolean };

/** Apply pool fees before the 50 bp signed haircut. A blocked book may still settle a prior signature. */
export function expiryBook(q: Liquidation, xs: readonly bigint[], ts: readonly bigint[], depth: 1n | 2n) {
  const { held, sellRate } = q;
  assert(
    held > 0n &&
      sellRate >= 0n &&
      sellRate < RATE &&
      xs.length === 503 &&
      ts.length === 503 &&
      (depth === 1n || depth === 2n)
  );
  // Exclude even the most recent close so paths always end strictly before the current quote.
  return xs.slice(0, 502).map((reserve, i) => {
    const x = reserve / depth,
      t = ts[i] / depth;
    assert(x > 0n && t > 0n);
    const net = (((held * x) / (held + t)) * (RATE - sellRate)) / RATE;
    return { out: (net * 199n) / 200n, legal: 19n * held <= t };
  });
}

/** For every possible origin, follow the first eligible sale to settlement or a paid failure.
 * Index the next signature backwards once per fee level. After each failure require a new
 * nondecreasing, profitable pair strictly after inclusion, never a stale earlier quote.
 */
export function passage(book: readonly Tick[], q: Liquidation, opening: boolean) {
  const { cost, fee, available, remainingMs } = q;
  assert(cost > 0n && fee > 0n && available >= fee && Number.isSafeInteger(remainingMs) && remainingMs <= 336 * HOUR);
  const end = Math.floor(remainingMs / HOUR) - 1;
  assert(end >= 5 && book.length > end && book.length <= 502 && book.every((t) => t.out >= 0n));
  const start = opening ? 2 : 1;
  const index: number[][] = [];
  const next = (losses: number) => {
    if (index[losses]) return index[losses];
    const threshold = cost + BigInt(losses + 1) * fee;
    let candidate = book.length;
    const first: number[] = [];
    for (let i = book.length - 1; i >= 0; i--) {
      const now = book[i],
        prev = book[i - 1];
      if (now.legal && now.out > threshold && (!losses || (prev?.legal && prev.out > threshold && now.out >= prev.out)))
        candidate = i;
      first[i] = candidate;
    }
    index[losses] = first;
    return first;
  };
  const scan = (origin: number, forced: boolean): Branch => {
    let failures = Number(forced);
    let from = origin + start + (forced ? (opening ? 3 : 2) : 0);
    for (; from < origin + end && BigInt(failures + 1) * fee <= available;) {
      const sign = next(failures)[from];
      if (sign >= origin + end) break;
      const received = book[sign + 1].out;
      if (received >= book[sign].out) {
        const cash = received - cost - BigInt(failures + 1) * fee;
        return { cash, hours: sign + 1 - origin, failures, sold: true };
      }
      failures++;
      from = sign + 3;
    }
    return { cash: -cost - BigInt(failures) * fee, hours: end, failures, sold: false };
  };
  // When assessing the first exit, a failed sale now pays at hour 1. The next
  // observations can be hours 2 and 3. An opening first has to buy and wait to sell.
  return Array.from({ length: book.length - end }, (_, origin) => ({
    wait: scan(origin, false),
    failed: scan(origin, true),
  }));
}

/** Count empirical recoveries and capped hours. Cash gives no credit for an unclosed position. */
export function aggregate(paths: readonly Branch[]) {
  assert(paths.length > 0);
  let cash = 0n,
    peak = 0n,
    hours = 0,
    failures = 0,
    recovered = 0;
  for (const path of paths) {
    cash += path.cash;
    if (path.cash > peak) peak = path.cash;
    hours += path.hours;
    failures += path.failures;
    recovered += Number(path.sold);
  }
  return { paths: paths.length, recovered, hours, failures, cash: String(cash), withoutBest: String(cash - peak) };
}

/** Reprice a filled bid at its guaranteed inventory, under native and halved sale liquidity. */
export function bidRecovery(q: Liquidation, xs: readonly bigint[], ts: readonly bigint[]) {
  const project = (d: 1n | 2n) => {
    const paths = passage(expiryBook(q, xs, ts, d), q, true);
    return { ordinary: aggregate(paths.map((p) => p.wait)), failed: aggregate(paths.map((p) => p.failed)) };
  };
  return { full: project(1n), half: project(2n) };
}

/** Jeffreys-smoothed one-hour stale frequency after a comparable move.
 * Count only moves and responses entirely inside the history. No matches leave the adverse probability at one half before lag weighting.
 */
export function adverseMass(book: readonly Tick[], current: bigint, prior: bigint | undefined, lagMs: number) {
  assert(
    book.length >= 3 &&
      book.every((p) => p.out >= 0n) &&
      current > 0n &&
      (prior === undefined || prior > 0n) &&
      Number.isSafeInteger(lagMs) &&
      lagMs > 0 &&
      lagMs <= HOUR
  );
  let samples = 0,
    stale = 0;
  for (let i = 1; i + 1 < book.length; i++) {
    const a = book[i - 1],
      b = book[i];
    if (!a.out || !b.legal || !b.out) continue;
    if (prior) {
      const change = (b.out - a.out) * prior,
        move = (current - prior) * a.out;
      if (move > 0n ? change < move : move < 0n ? change > move : change !== 0n) continue;
    }
    samples++;
    if (book[i + 1].out < b.out) stale++;
  }
  return { samples, stale, bad: BigInt(2 * stale + 1) * BigInt(lagMs), mass: BigInt(2 * samples + 2) * BigInt(HOUR) };
}

/** Value selling now at the signed floor against keeping the lot until the next fresh offer.
 * Condition the continuation on the fee paid and time lost if this attempt fails.
 */
export function compareFirst(
  q: Liquidation,
  book: readonly Tick[],
  current: bigint,
  prior: bigint | undefined,
  lagMs: number
) {
  const gain = current - q.cost - q.fee;
  assert(gain > 0n);
  const { samples, stale, bad, mass } = adverseMass(book, current, prior, lagMs);
  const paths = passage(book, q, false);
  let total = 0n,
    best = 0n,
    worst = 0n,
    submit = 0n;
  for (const { wait, failed } of paths) {
    const now = (mass - bad) * gain + bad * failed.cash;
    const delta = now - mass * wait.cash;
    submit += now;
    total += delta;
    if (delta > best) best = delta;
    if (delta < worst) worst = delta;
  }
  const failed = aggregate(paths.map((p) => p.failed)),
    wait = aggregate(paths.map((p) => p.wait));
  return {
    samples,
    stale,
    bad: String(bad),
    mass: String(mass),
    failed,
    wait,
    submit: String(submit),
    robustNow: String(total - best),
    robustLater: String(worst - total),
  };
}
