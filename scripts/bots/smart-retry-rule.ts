/** Paper-only Smart decisions. All amounts are integer token base units and all clocks are milliseconds. */
import assert from 'node:assert/strict';
import { surpriseCost } from './smart-arrival-rule';
import type { SaleOffer } from './smart-patience-rule';
import { confirmsQuote, trailingBid } from './smart-patience-rule';
import { stressedSale } from './smart-resilience-rule';
import { retrySales } from './smart-retry-opening';
import { priceTiming } from './smart-tempo-rule';
import { waitOpening, type WaitOpening } from './smart-wait-rule';

const HOUR = 3_600_000;
const RATE = 10n ** 20n;
const DAY = 24;

type Bid = Parameters<typeof waitOpening>[0];
type Clock = Parameters<typeof waitOpening>[3];
type Offer = WaitOpening & { recoveryDays?: number[] };

/** Try one daily recovery from a hypothetical failure. Only legal offers may be signed.
 * An illegal inclusion book can still settle an order signed on an earlier book.
 */
export function recoveryDays(bid: Bid, xs: readonly bigint[], ts: readonly bigint[], available: bigint) {
  const { held, q, costs, limitBps } = bid;
  assert(xs.length === 503 && ts.length === 503 && costs.slip === RATE / 200n && held > 0n && q > 0n);
  const budget = available - costs.buyFee - costs.sellFee;
  const days: number[] = [];
  if (budget < costs.sellFee) return days;
  const cost = q + costs.buyFee + costs.sellFee;
  for (let d = 0; d < 7; d++) {
    // Distinct sets of 24 closes ending strictly before this quote.
    const offset = 502 - (d + 1) * DAY;
    const legal: boolean[] = [];
    const outputs = Array.from({ length: DAY }, (_, h) => {
      const x = xs[offset + h],
        t = ts[offset + h];
      const allowed = 10000n * held <= limitBps * (t / 2n + held);
      legal.push(allowed);
      if (allowed) return stressedSale(held, x, t, costs, limitBps);
      return proceeds(held, x / 2n, t / 2n, costs.sellRate);
    });
    const trial = retrySales(outputs, legal, cost, budget, costs.sellFee, 1, 1, true);
    if (trial.failures) return [];
    if (trial.sold) days.push(d);
    else if (!d) return [];
  }
  return days;
}

/** A separate route for previously unsupported, stable entries. It cannot reverse a price veto,
 * exceed the chosen size, bypass the independent confirmation, or spend the hypothetical fees.
 */
export function retryBid(
  bid: Bid,
  xs: readonly bigint[],
  ts: readonly bigint[],
  clock: Clock,
  available: bigint
): Offer | undefined {
  const priorOffer = waitOpening(bid, xs, ts, clock);
  const { q, held, target, floor, ordinary, at, close, costs } = bid;
  if (priorOffer || !ordinary || held >= target || held < floor) return priorOffer;
  const elapsedMs = at - close || HOUR;
  const i = at === close ? 501 : 502;
  const prior = trailingBid(q, xs[i], ts[i], costs),
    earlier = trailingBid(q, xs[i - 1], ts[i - 1], costs);
  if (!confirmsQuote(earlier, prior, HOUR, costs.slip) || !confirmsQuote(prior, held, HOUR, costs.slip)) return;
  const delta = held > prior ? held - prior : prior - held;
  if (delta * BigInt(HOUR) * RATE > (held < prior ? held : prior) * BigInt(elapsedMs) * costs.slip) return;
  const days = recoveryDays(bid, xs, ts, available);
  if (days.length < 4) return;
  const offer = priceTiming(
    {
      at,
      action: 'opening',
      route: 'steady',
      alternative: true,
      admitted: false,
      lagMs: 0,
      elapsedMs,
      span: days[days.length - 1] * DAY,
      confirmed: days.length,
      prior: String(prior),
      earlier: String(earlier),
      surprise: String(surpriseCost(q, earlier, prior, held, elapsedMs)),
      input: String(q),
      fee: String(costs.buyFee),
      minimum: String(held),
      target: String(target),
      floor: String(floor),
      limit: String(bid.cap),
    },
    clock
  );
  return { ...offer, failedSamples: clock.failed, recoveryDays: days };
}

/** Constant product proceeds after the swap charge and the fixed 50 bp signed haircut. */
function proceeds(held: bigint, x: bigint, t: bigint, rate: bigint) {
  assert(held > 0n && x > 0n && t > 0n && rate >= 0n && rate < RATE);
  return (((((held * x) / (held + t)) * (RATE - rate)) / RATE) * 199n) / 200n;
}

export type ExitState = SaleOffer & {
  x: bigint;
  t: bigint;
  sellRate: bigint;
  available: bigint;
  lagMs: number;
  failures: number;
  lastReceipt: number;
  remainingMs: number;
  hurdle: bigint;
  previouslyDeferred: boolean;
};

/** Paired consequences of submitting this whole sale or starting again next hour.
 * A positive difference favors immediate submission. Exclude the most favorable
 * trajectory separately for either direction before changing a decision.
 */
export function exitProjection(
  q: ExitState,
  previous: SaleOffer | undefined,
  xs: readonly bigint[],
  ts: readonly bigint[]
) {
  const { at, x, t, held, minimum, cost, fee, sellRate, lagMs, available, failures, remainingMs, lastReceipt, hurdle } =
    q;
  assert([at, lagMs, failures, remainingMs, lastReceipt].every(Number.isSafeInteger));
  assert(failures >= 0 && lastReceipt >= 0 && lastReceipt < at && lagMs > 0 && lagMs <= HOUR && remainingMs > 6 * HOUR);
  assert(cost > 0n && fee > 0n && available >= fee && minimum > cost + fee && hurdle >= 0n && 19n * held <= t);
  assert(xs.length === 503 && ts.length === 503 && xs.every((a) => a > 0n) && ts.every((a) => a > 0n));
  assert.equal(proceeds(held, x, t, sellRate), minimum);
  const prior =
    previous &&
    previous.at === at - HOUR &&
    previous.at > lastReceipt &&
    previous.held === held &&
    previous.fee === fee &&
    previous.cost === cost
      ? previous.minimum
      : undefined;
  const horizon = Math.min(DAY, Math.floor(remainingMs / HOUR) - 1);
  const offsets: number[] = [];
  let cash = 0n,
    area = 0n,
    paid = 0n,
    exposure = 0n,
    closed = 0n,
    best = 0n,
    worst = 0n;
  // Condition on the direction of the last comparable offer. Match without looking at its response.
  for (let i = 1; i + horizon < 502; i++) {
    const projected = (j: number) => proceeds(held, (x * xs[j]) / xs[i], (t * ts[j]) / ts[i], sellRate);
    if (prior !== undefined) {
      const before = projected(i - 1);
      if (before < minimum !== prior < minimum || before > minimum !== prior > minimum) continue;
    }
    offsets.push(502 - i);
    const outputs = Array.from({ length: horizon + 1 }, (_, h) => projected(i + h));
    const legal = outputs.map((_, h) => 19n * held <= (t * ts[i + h]) / ts[i]);
    let score = 0n;
    for (const lag of [0, 1] as const) {
      const weight = BigInt(lag ? lagMs : HOUR - lagMs);
      if (!weight) continue;
      const run = (start: 0 | 1) => retrySales(outputs, legal, cost, available, fee, lag, start, failures > 0);
      const a = run(0),
        b = run(1);
      const diff = weight * (a.cash - b.cash),
        time = weight * (a.area - b.area);
      cash += diff;
      area += time;
      paid += weight * BigInt(a.failures - b.failures);
      exposure += weight * BigInt(a.exposedHours - b.exposedHours);
      closed += weight * (BigInt(a.sold) - BigInt(b.sold));
      score += diff * BigInt(horizon + 1) + time;
    }
    if (score > best) best = score;
    if (score < worst) worst = score;
    i += horizon + 1;
  }
  const total = cash * BigInt(horizon + 1) + area;
  const robustNow = total - best,
    robustLater = worst - total;
  const canRetry = !failures || (prior !== undefined && prior > cost + fee && prior <= minimum);
  const advance = canRetry && robustNow > 0n && cash >= 0n && closed >= 0n && exposure <= 0n && paid <= 0n;
  const defer =
    !q.previouslyDeferred &&
    available >= 2n * fee &&
    robustLater > 0n &&
    cash < 0n &&
    closed <= 0n &&
    exposure >= 0n &&
    paid > 0n;
  const action = minimum >= hurdle ? (defer ? 'defer' : 'submit') : advance ? 'advance' : 'skip';
  return {
    action,
    previouslyDeferred: q.previouslyDeferred,
    failures,
    lagMs,
    horizon,
    offsets,
    hurdle: String(hurdle),
    cash: String(cash),
    area: String(area),
    paid: String(paid),
    exposure: String(exposure),
    closed: String(closed),
    robustNow: String(robustNow),
    robustLater: String(robustLater),
  };
}
