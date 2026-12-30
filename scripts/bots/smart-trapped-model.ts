/** Historical stress model. Time counts are hours and all financial quantities are integer base units. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { requiredInvariant } from './smart-execution-capacity';
import { openingSize } from './smart-opening-size';

const RATE = 10n ** 20n;
const HORIZON = 24;
const HISTORY = 168;
type Opening = Parameters<typeof openingSize>[0];

interface Sale {
  x: bigint;
  t: bigint;
  held: bigint;
  target: bigint;
  fee: bigint;
  available: bigint;
  sellRate: bigint;
  slip: bigint;
}

/** Conditional on a one-hour delay, replay the full joint reserve paths of the preceding week.
 * An attempted sale that misses its minimum cannot be retried at the receipt itself.
 * The 24th exposed hour ends at h=25, when the last retry can still settle.
 */
export function projectTraps(anchor: Sale, xs: readonly bigint[], ts: readonly bigint[]) {
  const { x, t, held, target, fee, available, sellRate, slip } = anchor;
  assert(xs.length === HISTORY && ts.length === HISTORY && xs.every((v) => v > 0n) && ts.every((v) => v > 0n));
  assert(x > 0n && held > 0n && t >= 19n * held && fee >= 0n && available >= fee && target > 0n);
  assert([sellRate, slip].every((r) => r >= 0n && r < RATE));
  const credit = (a: bigint, b: bigint) => {
    const gross = (held * a) / (b + held);
    const net = (gross * (RATE - sellRate)) / RATE;
    return (net * (RATE - slip)) / RATE;
  };
  const signed = credit(x, t);
  assert(signed >= target);
  const paths = HISTORY - HORIZON - 1;
  let failed = 0,
    exposed = 0,
    blocked = 0,
    unresolved = 0;
  for (let i = 0; i < paths; i++) {
    const quote = (h: number) => {
      const y = (t * ts[i + h]) / ts[i];
      return { y, out: credit((x * xs[i + h]) / xs[i], y) };
    };
    let current = quote(1);
    if (current.out >= signed) continue;
    failed++;
    let paid = fee,
      retryAt = 2,
      resolved = false;
    for (let h = 1; h <= HORIZON; h++) {
      exposed++;
      const unavailable = 19n * held > current.y || paid + fee > available;
      if (unavailable) blocked++;
      const next = quote(h + 1);
      if (!unavailable && h >= retryAt && current.out >= target + paid) {
        if (next.out >= current.out) {
          resolved = true;
          break;
        }
        paid += fee;
        retryAt = h + 2;
      }
      current = next;
    }
    if (!resolved) unresolved++;
  }
  return { paths, failed, exposed, blocked, unresolved };
}
export type TrapForecast = ReturnType<typeof projectTraps>;

/** Solve q + (fee * exposed + q * blocked) / (24 * paths) <= spendable room. */
export function durationCap(room: bigint, fee: bigint, stats: TrapForecast) {
  const { paths, failed, exposed, blocked, unresolved } = stats;
  assert([paths, failed, exposed, blocked, unresolved].every((n) => Number.isSafeInteger(n) && n >= 0));
  assert(
    paths > 0 &&
      fee >= 0n &&
      failed <= paths &&
      unresolved <= failed &&
      blocked <= exposed &&
      exposed <= failed * HORIZON
  );
  const mass = BigInt(HORIZON) * BigInt(paths);
  const free = room * mass - fee * BigInt(exposed);
  return free > 0n ? free / (mass + BigInt(blocked)) : 0n;
}

/** Integer square root starting above the true root. */
function floorRoot(n: bigint) {
  if (n < 2n) return n;
  let v = 1n << BigInt(Math.ceil(n.toString(2).length / 2));
  for (;;) {
    const next = (v + n / v) / 2n;
    if (next >= v) return v;
    v = next;
  }
}

/** Place the first profitable sale at half depth. One extra gross base unit covers reserve rounding. */
export function recoveryBook(book: Opening, principal: bigint): Sale {
  const { x, t, costs, available } = book;
  const { buyFee, sellFee, buyRate, slip, sellRate } = costs;
  const net = (principal * (RATE - buyRate)) / RATE;
  const held = (net * t) / (x + net);
  const k = (x / 2n) * (t / 2n);
  const gross = requiredInvariant(principal + 1n, 1n, 1, false, costs) / 380n;
  assert(principal > 0n && held > 0n && k >= 380n * held * gross);
  const root = (floorRoot(held ** 2n + 4n * ((k * held) / (gross + 1n))) - held) / 2n;
  const y = root < 19n * held ? 19n * held : root;
  return {
    x: k / y,
    t: y,
    held,
    target: principal + buyFee + sellFee + 1n,
    fee: sellFee,
    available: available - buyFee,
    sellRate,
    slip,
  };
}

// Repeated clocks share historical prefixes. Key only on every input to the projection.
const cache = new Map<string, Readonly<TrapForecast>>();

/** Freeze frequency weights at the approved opening ceiling. Smaller lots get no assumed improvement in duration. */
export function trappedOpening(
  book: Opening,
  xs: readonly bigint[],
  ts: readonly bigint[]
): { amount: bigint; forecast?: TrapForecast } {
  const bound = openingSize(book);
  const { budget } = book.reference;
  if (!bound || !budget) return { amount: 0n };
  const sale = recoveryBook(book, bound);
  const key = createHash('sha256')
    .update([Object.values(sale).join(','), xs.join(','), ts.join(',')].join('|'))
    .digest('hex');
  let forecast = cache.get(key);
  if (!forecast) {
    forecast = Object.freeze(projectTraps(sale, xs, ts));
    if (cache.size >= 8192) cache.clear();
    cache.set(key, forecast);
  }
  const room = budget.cash - book.costs.buyFee - (8720n * budget.peak + 9999n) / 10000n;
  const cap = durationCap(room, sale.fee, forecast);
  return { amount: cap >= bound ? bound : openingSize({ ...book, preferred: cap }), forecast };
}
