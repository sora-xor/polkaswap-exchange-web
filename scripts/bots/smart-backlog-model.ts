/** Estimate time to a profitable whole sale behind confirmed peer inventory.
 * All prices and charges use integer codec amounts on the pinned development pair. */
import assert from 'node:assert/strict';

/** Cost still outstanding, remaining network budget and prior partial depletion. */
export type ExitLot = { held: bigint; cost: bigint; available: bigint; sold: bigint };
type Series = readonly bigint[];
const RATE = 10n ** 20n;
const SELL = 600000000000000018n;
const N = 502;

/** Index each possible next signature by the number of paid failures.
 * Reprice a partial remainder using the same virtual depletion as the ledger. */
function offers(xs: Series, ts: Series, depth: bigint, fee: bigint, lot: ExitLot) {
  const { held, cost, available, sold } = lot;
  assert(held > 0n && available >= 0n && sold >= 0n);
  const quotes = xs.map((reserve, i) => {
    const x = reserve / depth,
      t = ts[i] / depth,
      prior = t + sold;
    const gross = (held * ((x * t) / prior)) / (prior + held);
    return { credit: (((gross * (RATE - SELL)) / RATE) * 199n) / 200n, legal: 19n * held <= prior };
  });
  const index: number[][] = [];
  const next = (from: number, failures: number) => {
    const charge = BigInt(failures + 1) * fee;
    if (charge > available || from >= N) return N;
    if (!index[failures]) {
      const hit: number[] = [];
      let sign = N;
      for (let i = N - 1; i >= 0; i--) {
        const { credit, legal } = quotes[i],
          prev = quotes[i - 1];
        if (
          legal &&
          credit > cost + charge &&
          (!failures || (prev?.legal && prev.credit > cost + charge && prev.credit <= credit))
        )
          sign = i;
        hit[i] = sign;
      }
      index[failures] = hit;
    }
    return index[failures][from];
  };
  return { quotes, next, cost };
}

/** For every complete rolling path a new buyer waits for its own receipt.
 * Eligible peers take priority in purchase order. Each signature occupies
 * the sell side through the next hour. Unprofitable peers never block it. */
function project(books: ReturnType<typeof offers>[], hours: number, fee: bigint) {
  const candidate = books.length - 1;
  let exits = 0,
    failures = 0,
    elapsed = 0,
    cash = 0n;
  for (let origin = 0; origin + hours < N; origin++) {
    const end = origin + hours;
    const ready = books.map((_, i) => origin + (i === candidate ? 2 : 1));
    const missed = books.map(() => 0);
    let free = origin + 1;
    let time = hours;
    cash -= books[candidate].cost;
    while (free < end) {
      let sign = end,
        owner = -1;
      for (const [i, book] of books.entries()) {
        const at = book.next(Math.max(ready[i], free), missed[i]);
        if (at < sign) {
          sign = at;
          owner = i;
        }
      }
      if (owner < 0) break;
      const { quotes } = books[owner];
      const received = quotes[sign + 1].credit;
      const success = received >= quotes[sign].credit;
      free = sign + 2;
      if (owner === candidate) {
        cash -= fee;
        if (success) {
          cash += received;
          exits++;
          time = sign + 1 - origin;
          break;
        }
        failures++;
      }
      if (success) ready[owner] = N;
      else {
        missed[owner]++;
        // Both quotes in a retry comparison must be later than the failed receipt.
        ready[owner] = sign + 3;
      }
    }
    elapsed += time;
  }
  return { paths: N - hours, exits, failures, hours: elapsed, cash: String(cash) };
}

/** Evaluate all paths ending strictly before the current close. The clock and
 * sale depth used by the actual settlement engine are unknown at this point. */
export function exitForecast(
  xs: Series,
  ts: Series,
  hours: number,
  fee: bigint,
  lot: ExitLot,
  peers: readonly ExitLot[]
) {
  assert(xs.length === N && ts.length === N && xs.every((x) => x >= 2n) && ts.every((t) => t >= 2n));
  assert(Number.isInteger(hours) && hours >= 1 && hours <= 335 && fee > 0n);
  assert(lot.sold === 0n && lot.cost > 0n && peers.length <= 9);
  const depth = (divisor: bigint) => {
    const last = offers(xs, ts, divisor, fee, lot);
    const solo = project([last], hours, fee);
    const queue = peers.length
      ? project([...peers.map((p) => offers(xs, ts, divisor, fee, p)), last], hours, fee)
      : solo;
    return { solo, queue };
  };
  const full = depth(1n),
    half = depth(2n);
  const empty = [full, half].every(({ solo, queue }) => !solo.exits && !queue.exits);
  const crowded = [full, half].every(
    ({ solo, queue }) => queue.exits < solo.exits && BigInt(queue.cash) <= 0n && BigInt(queue.cash) < BigInt(solo.cash)
  );
  const decision: 'expiry' | 'queue' | 'allow' = empty ? 'expiry' : crowded ? 'queue' : 'allow';
  return { hours, peers: peers.length, full, half, decision };
}
