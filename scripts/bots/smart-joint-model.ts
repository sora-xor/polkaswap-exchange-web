/** Offline joint buy and whole-lot sale simulations. Prices and cash are integer base units. */
import assert from 'node:assert/strict';
import { trailingBid } from './smart-patience-rule';
import type { RecoveryTerms } from './smart-recovery-model';

const RATE = 10n ** 20n;
const HOUR = 3_600_000;
const DAY = 24;
const NOW = 502;
type Series = readonly bigint[];
type Quote = { input: bigint; minimum: bigint; elapsedMs: number; estimateMs: number };
type Pool = { x: bigint; t: bigint };
type Result = { filled: boolean; cash: bigint; failedSales: number; receipt: number | null };

/** Select similar executable quotes one day or more apart. The last observation of every
 * outcome path must precede the current close. Matching sees only the origin and its past.
 */
export function jointOrigins(q: Quote, xs: Series, ts: Series, terms: RecoveryTerms) {
  const { input, minimum, elapsedMs } = q;
  const hours = Math.floor(terms.remainingMs / HOUR);
  assert(Number.isSafeInteger(terms.remainingMs) && hours >= DAY && hours <= 336);
  assert(Number.isSafeInteger(elapsedMs) && elapsedMs > 0 && elapsedMs <= HOUR);
  assert(xs.length === NOW + 1 && ts.length === NOW + 1);
  assert(input > 0n && input <= terms.ceiling && minimum > 0n && minimum <= terms.lotCap);
  assert.equal(trailingBid(input, terms.x, terms.t, terms.costs), minimum);
  const price = xs.map((x, i) => trailingBid(input, x, ts[i], terms.costs));
  assert(price.every((p) => p > 0n));
  const move = (a: bigint, b: bigint, ms = HOUR) => Number((20000n * (b - a) * BigInt(HOUR)) / ((a + b) * BigInt(ms)));
  const features = (i: number, p: bigint, ms: number) => [
    move(price[i], p, ms),
    move(price[i - 1], price[i]),
    move(price[i - 1 - DAY], price[i - 1]),
  ];
  const current = features(NOW - Number(elapsedMs === HOUR), minimum, elapsedMs);
  const ranked: { i: number; distance: number }[] = [];
  for (let i = DAY + 2; i + hours <= NOW; i++) {
    const distance = features(i - 1, price[i], HOUR).reduce(
      (s, v, k) => s + Math.abs(v - current[k]),
      Math.abs(move(price[i], minimum))
    );
    ranked.push({ i, distance });
  }
  ranked.sort((a, b) => a.distance - b.distance || b.i - a.i);
  const selected: number[] = [];
  for (const { i } of ranked) if (selected.every((j) => Math.abs(i - j) >= DAY)) selected.push(i);
  return selected;
}

/** Carry only the purchased DAI through the same path. A stale receipt loses its fee,
 * an oversized lot stays debited, and a failed sale raises the next profit hurdle.
 */
export function jointPath(
  q: Pick<Quote, 'input' | 'minimum'>,
  terms: RecoveryTerms,
  book: (h: number) => Pool,
  depth: 1n | 2n,
  lag: 0 | 1
): Result {
  const { buyFee, sellFee, sellRate, slip } = terms.costs;
  const hours = Math.floor(terms.remainingMs / HOUR);
  assert(hours >= DAY && hours <= 336 && (depth === 1n || depth === 2n) && (lag === 0 || lag === 1));
  assert(buyFee > 0n && sellFee > 0n && buyFee + sellFee <= terms.available && sellRate >= 0n && sellRate < RATE);
  assert(q.input > 0n && q.minimum > 0n && q.minimum <= terms.lotCap);
  const buy = book(lag);
  const held = trailingBid(q.input, buy.x, buy.t, terms.costs);
  if (held < q.minimum) return { filled: false, cash: -buyFee, failedSales: 0, receipt: null };
  let fees = buyFee,
    failedSales = 0;
  const sale = (h: number, sign: boolean) => {
    const p = book(h),
      x = p.x / depth,
      t = p.t / depth;
    if (!x || !t || (sign && 19n * held > t)) return 0n;
    const net = (((held * x) / (held + t)) * (RATE - sellRate)) / RATE;
    return (net * (RATE - slip)) / RATE;
  };
  if (held <= terms.lotCap) {
    for (let j = lag + 1; j + lag < hours && fees + sellFee <= terms.available; j++) {
      const signed = sale(j, true);
      if (signed <= q.input + fees + sellFee) continue;
      fees += sellFee;
      j += lag;
      const received = lag ? sale(j, false) : signed;
      if (received >= signed) return { filled: true, cash: received - q.input - fees, failedSales, receipt: j };
      failedSales++;
    }
  }
  return { filled: true, cash: -q.input - fees, failedSales, receipt: null };
}

/** Pair clock exposure across both legs. A stale bid never receives a sale label.
 * Remove the best 24-hour block of exit proceeds for additions, and the worst
 * origin's losses for vetoes. Counts of overlapping paths are descriptive only.
 */
export function jointDepth(rows: readonly { origin: number; weight: bigint; result: Result }[]) {
  let mass = 0n,
    fill = 0n,
    win = 0n,
    cash = 0n,
    failures = 0n;
  const wins = new Map<number, bigint>(),
    losses = new Map<number, bigint>();
  for (const { origin, weight, result: r } of rows) {
    assert(Number.isSafeInteger(origin) && origin >= 0 && weight > 0n && (r.receipt !== null) === r.cash > 0n);
    mass += weight;
    if (r.filled) fill += weight;
    cash += weight * r.cash;
    failures += BigInt(r.failedSales) * weight;
    if (r.receipt !== null) {
      assert(r.filled);
      win += weight;
      const day = Math.floor((NOW - 1 - origin - r.receipt) / DAY);
      assert(day >= 0);
      wins.set(day, (wins.get(day) ?? 0n) + weight * r.cash);
    } else losses.set(origin, (losses.get(origin) ?? 0n) - weight * r.cash);
  }
  assert(mass > 0n);
  const largest = (values: Map<number, bigint>) => Array.from(values.values()).reduce((a, b) => (a > b ? a : b), 0n);
  const trimmed = cash - largest(wins),
    optimistic = cash + largest(losses);
  const bps = (n: bigint) => Number((10000n * n) / mass);
  return {
    fillBps: bps(fill),
    winBps: bps(win),
    conditionalBps: fill ? Number((10000n * win) / fill) : null,
    openBps: bps(fill - win),
    failedSalesPer10000: bps(failures),
    days: wins.size,
    cash: String(cash / mass),
    trimmed: String(trimmed / mass),
    optimistic: String(optimistic / mass),
    strong: 2n * win > mass && trimmed > 0n,
    weak: 2n * fill < mass && optimistic < 0n,
  };
}

/** Rebase both reserve trajectories to the visible pool. Never substitute an
 * unrelated favorable sale path for a failed or poorly filled opening.
 */
export function jointForecast(q: Quote, xs: Series, ts: Series, terms: RecoveryTerms) {
  assert(Number.isSafeInteger(q.estimateMs) && q.estimateMs > 0 && q.estimateMs <= HOUR);
  const origins = jointOrigins(q, xs, ts, terms);
  const rows = origins.flatMap((origin) => {
    const book = (h: number) => ({
      x: (terms.x * xs[origin + h]) / xs[origin],
      t: (terms.t * ts[origin + h]) / ts[origin],
    });
    return ([0, 1] as const).flatMap((lag) => {
      const weight = BigInt(lag ? q.estimateMs : HOUR - q.estimateMs);
      if (!weight) return [];
      return [{ origin, weight, full: jointPath(q, terms, book, 1n, lag), half: jointPath(q, terms, book, 2n, lag) }];
    });
  });
  const depth = (key: 'full' | 'half') =>
    jointDepth(rows.map((r) => ({ origin: r.origin, weight: r.weight, result: r[key] })));
  return { paths: origins.length, full: depth('full'), half: depth('half') };
}
