/** Offline opening comparison with paid, confirmed whole-lot retries. All balances use integer XOR base units. */
import assert from 'node:assert/strict';
import { bidImpactLimit } from '@/features/bot-trading/quote-target';
import { confirmTiming } from './smart-confirm-rule';
import { trailingBid } from './smart-patience-rule';
import type { RecoveryTerms } from './smart-recovery-model';
import { waitAdvantage, type actionValue, type WaitOpening } from './smart-wait-rule';

export { waitOpening } from './smart-wait-rule';

const HOUR = 3_600_000;
const DAY = 24;
const RATE = 10n ** 20n;
type Book = Parameters<typeof actionValue>[0][number];
type Action = ReturnType<typeof actionValue> & {
  fees: bigint;
  failedSales: number;
  retries: number;
  exposedHours: number;
  censored: boolean;
};
type Pair = { now: Action; later: Action };
export type RetryOpening = Omit<WaitOpening, 'waiting'> & { waiting?: ReturnType<typeof retryEstimate> };

/**
 * Incremental cash and cash-hours from sales only. The caller accounts for all sunk costs.
 * A decision at hour i signs outputs[i]. Only the receipt may consult outputs[i + lag].
 * For a prior failed sale, hour zero is an already qualified offer and can seed hour one's confirmation.
 */
export function retrySales(
  outputs: readonly bigint[],
  legal: readonly boolean[],
  cost: bigint,
  available: bigint,
  fee: bigint,
  lag: 0 | 1,
  start: number,
  alreadyRetry: boolean
) {
  assert(outputs.length > 0 && outputs.length <= DAY + 1 && outputs.length === legal.length);
  assert(outputs.every((v) => v >= 0n) && legal.every((v) => typeof v === 'boolean'));
  assert(cost >= 0n && available >= 0n && fee > 0n && (lag === 0 || lag === 1));
  const end = outputs.length - 1;
  assert(Number.isSafeInteger(start) && start >= 0 && start <= end);
  let cash = 0n,
    area = 0n,
    fees = 0n,
    failures = 0,
    retries = 0,
    sold = false,
    stop = end;
  let firstFailure = alreadyRetry ? 0 : undefined;
  let prior = alreadyRetry && start === 1 && legal[0] && outputs[0] > cost + fee ? outputs[0] : undefined;
  for (let i = start; i + lag <= end && fees + fee <= available; i++) {
    const signed = outputs[i];
    if (!legal[i] || signed <= cost + fees + fee) {
      prior = undefined;
      continue;
    }
    if (firstFailure !== undefined) {
      if (i > 0 && (prior === undefined || signed < prior)) {
        prior = signed;
        continue;
      }
      retries++;
    }
    const receipt = i + lag;
    const received = outputs[receipt];
    sold = received >= signed;
    fees += fee;
    const credit = (sold ? received : 0n) - fee;
    cash += credit;
    area += credit * BigInt(end + 1 - receipt);
    if (sold) {
      stop = receipt;
      break;
    }
    failures++;
    firstFailure ??= receipt;
    prior = undefined;
    i = receipt;
  }
  const exposedHours = firstFailure === undefined ? 0 : stop - firstFailure;
  return { cash, area, fees, sold, failures, retries, exposedHours, censored: !sold && firstFailure !== undefined };
}

/** Price the same opening at either signing time and count each paid fee from its own receipt through hour 24. */
export function retryAction(
  books: readonly Book[],
  q: bigint,
  target: bigint,
  terms: RecoveryTerms,
  start: 0 | 1,
  lag: 0 | 1,
  depth: 1n | 2n
): Action {
  const { costs: c, available } = terms;
  assert(books.length === DAY + 1 && books.every((p) => p.x > 1n && p.t > 1n));
  assert(q > 0n && q <= terms.ceiling && target > 0n && (depth === 1n || depth === 2n));
  assert(c.buyFee > 0n && c.sellFee > 0n && terms.limitBps > 0n && terms.limitBps <= 500n && available >= 0n);
  assert([c.slip, c.buyRate, c.sellRate].every((v) => v >= 0n && v < RATE));
  const idle: Action = {
    cash: 0n,
    area: 0n,
    failures: 0,
    state: 'idle',
    fees: 0n,
    failedSales: 0,
    retries: 0,
    exposedHours: 0,
    censored: false,
  };
  if (available < c.buyFee + c.sellFee || (start && terms.remainingMs <= (DAY + 1) * HOUR)) return idle;
  const entry = books[start];
  const net = (q * (RATE - c.buyRate)) / RATE;
  const impact = BigInt(bidImpactLimit('smart-v22', q, c.buyFee + c.sellFee));
  const minimum = trailingBid(q, entry.x, entry.t, c);
  if (
    minimum < target ||
    net * 1000000n > terms.limitBps * impact * (entry.x + net) ||
    (net * entry.t) / (entry.x + net) > terms.lotCap
  )
    return idle;
  const receipt = start + lag;
  const held = trailingBid(q, books[receipt].x, books[receipt].t, c);
  const hours = BigInt(DAY + 1 - receipt);
  if (held < minimum)
    return { ...idle, cash: -c.buyFee, area: -c.buyFee * hours, failures: 1, fees: c.buyFee, state: 'stale' };
  const cost = q + c.buyFee;
  if (held > terms.lotCap) return { ...idle, cash: -cost, area: -cost * hours, fees: c.buyFee, state: 'held' };
  const outputs = books.map(({ x, t }) => {
    const gross = (held * (x / depth)) / (t / depth + held);
    return (((gross * (RATE - c.sellRate)) / RATE) * (RATE - c.slip)) / RATE;
  });
  const legal = books.map(({ t }) => 19n * held <= t / depth);
  const sale = retrySales(outputs, legal, cost, available - c.buyFee, c.sellFee, lag, receipt + 1, false);
  return {
    cash: sale.cash - cost,
    area: sale.area - cost * hours,
    state: sale.sold ? 'sold' : sale.censored ? 'failedSale' : 'held',
    fees: c.buyFee + sale.fees,
    failures: sale.failures,
    failedSales: sale.failures,
    retries: sale.retries,
    exposedHours: sale.exposedHours,
    censored: sale.censored,
  };
}

/** Sum outcomes in exact millisecond weights. A censored path is still held after at least one paid sale failure. */
export function retryAdvantage(days: readonly { instant: Pair; delayed: Pair }[], estimateMs: number, fee: bigint) {
  const base = waitAdvantage(days, estimateMs, fee);
  const weighted = (side: keyof Pair) => {
    const total = (read: (a: Action) => bigint | number | boolean) =>
      String(
        days.reduce(
          (sum, day) =>
            sum +
            BigInt(HOUR - estimateMs) * BigInt(read(day.instant[side])) +
            BigInt(estimateMs) * BigInt(read(day.delayed[side])),
          0n
        )
      );
    return {
      fees: total((a) => a.fees),
      failedSales: total((a) => a.failedSales),
      retries: total((a) => a.retries),
      retried: total((a) => a.retries > 0),
      recovered: total((a) => a.retries > 0 && a.state === 'sold'),
      censored: total((a) => a.censored),
      exposedHours: total((a) => a.exposedHours),
    };
  };
  const now = weighted('now'),
    later = weighted('later');
  return { ...base, now, later, preferWait: base.preferWait && BigInt(later.exposedHours) <= BigInt(now.exposedHours) };
}

/** Match Wait's disjoint past moves before repricing either arm, without also running its one-shot simulation. */
export function retryEstimate(offer: WaitOpening, xs: readonly bigint[], ts: readonly bigint[], terms: RecoveryTerms) {
  const { x, t, costs: c } = terms;
  const q = BigInt(offer.input),
    target = BigInt(offer.target!),
    prior = BigInt(offer.prior),
    now = BigInt(offer.minimum);
  assert(xs.length === 503 && ts.length === 503 && xs.every((v) => v > 1n) && ts.every((v) => v > 1n));
  assert(terms.opening && terms.remainingMs > DAY * HOUR && terms.limitBps > 0n && terms.limitBps <= 500n);
  assert(
    x > 1n && t > 1n && prior > 0n && now !== prior && target > 0n && now >= target && now === trailingBid(q, x, t, c)
  );
  assert(offer.elapsedMs > 0 && offer.elapsedMs <= HOUR && c.buyFee === BigInt(offer.fee) && c.sellFee > 0n);
  const prices = xs.map((reserve, i) => trailingBid(q, reserve, ts[i], c));
  const offsets: number[] = [];
  const paths: Book[][] = [];
  for (let i = 1; i + DAY < 502; i++) {
    const a = prices[i - 1],
      b = prices[i];
    if (!a || !b) continue;
    const move = (now > prior ? b - a : a - b) * prior * BigInt(offer.elapsedMs);
    const required = (now > prior ? now - prior : prior - now) * a * BigInt(HOUR);
    if (move < required) continue;
    offsets.push(502 - i);
    paths.push(
      Array.from({ length: DAY + 1 }, (_, j) => ({
        x: (x * xs[i + j]) / xs[i],
        t: (t * ts[i + j]) / ts[i],
      }))
    );
    i += DAY + 1;
  }
  const score = (depth: 1n | 2n) =>
    retryAdvantage(
      paths.map((books) => {
        const pair = (lag: 0 | 1) => ({
          now: retryAction(books, q, target, terms, 0, lag, depth),
          later: retryAction(books, q, target, terms, 1, lag, depth),
        });
        return { instant: pair(0), delayed: pair(1) };
      }),
      offer.estimateMs,
      c.buyFee
    );
  const full = score(1n),
    half = score(2n);
  return { offsets, full, half, preferWait: full.preferWait && half.preferWait };
}

/** Only the ordinary changing opening uses paired retry paths. Keep Wait's other eligibility checks intact. */
export function retryTiming(
  offer: WaitOpening,
  xs: readonly bigint[],
  ts: readonly bigint[],
  terms: RecoveryTerms
): RetryOpening {
  const checked = confirmTiming(offer, xs, ts, terms.costs);
  const reason = checked.confirm?.reason;
  if (reason !== 'supported' && reason !== 'reversal') return checked;
  const waiting = retryEstimate(offer, xs, ts, terms);
  return { ...checked, admitted: !waiting.preferWait, waiting };
}
