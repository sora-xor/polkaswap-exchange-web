/** Hindsight diagnostic for approved hourly groups whose control submitted
 * nothing. Each probe is an independent solo purchase. Never use the result
 * for a decision or sum competing probes as achievable trading proceeds. */
import assert from 'node:assert/strict';
import { priceCohortOrder } from './smart-cohort-book';
import { cohortTime } from './smart-cohort-clock';
import type { FirstProbe } from './smart-first-group-study';
import type { queueStudy } from './smart-queue-study';
import { CAPITAL, HOUR, HOURS, units, xor } from './smart-validation-replay';

type Probe = Pick<FirstProbe, 'startMs' | 'wallet' | 'at' | 'input' | 'minimum' | 'fee' | 'quoteX' | 'quoteT'>;
type Market = { timestamps: readonly number[]; xorReserves: readonly bigint[]; tokenReserves: readonly bigint[] };
type Trial = ReturnType<typeof queueStudy>;
type Exit = { at: number; due: number; cash: bigint };
const WINDOW = 900000,
  SELL_RATE = 600000000000000018n;

/** Honor the probe's existing reservation chain. Once the buy is signed,
 * return to the absolute slot rotation without any further reservations. */
function rotation(probe: Probe, { replay }: Trial) {
  const { startMs, wallet, at } = probe;
  const { schedule, logs, outcomes, mode } = replay;
  assert(
    mode === 'spaced' && !schedule.isolated && schedule.calendar !== 'quarter',
    'Expected a shared hourly schedule'
  );
  const grant = outcomes.find((g) => g.startMs === startMs);
  assert(
    grant && !grant.traces.length && grant.rows.length === schedule.users && grant.rows.every((r) => r.accepted),
    'Expected an approved idle group'
  );
  const log = logs.find((l) => l.startMs === startMs && l.wallet === wallet);
  const hour = Math.floor((at - startMs) / HOUR);
  assert(log && hour >= 0 && hour < HOURS && !log.missing.includes(hour), 'Missing probe slot');
  const step = WINDOW / schedule.users;
  assert(log.firstMs >= 0 && log.firstMs < WINDOW && log.firstMs % step === step / 2);
  const offset = (h: number) => (log.firstMs + h * step) % WINDOW;
  let source = hour;
  while (source && (log.watched.includes(source - 1) || log.sales.includes(source - 1))) source--;
  assert.equal(at, startMs + hour * HOUR + offset(source), 'Off-schedule probe');
  const due = (h: number, quote: number) =>
    quote + cohortTime(schedule.profile, 'spread', schedule.seed, wallet, startMs + h * HOUR).delayMs;
  return { hour, offset, due };
}

/** Use exactly the 336 hourly observations from this grant. The last
 * observed close is the inclusive cutoff even if more market data exists. */
function grantBooks(market: Market, startMs: number) {
  const from = market.timestamps.indexOf(startMs);
  assert(from >= 0, 'Missing start');
  return Array.from({ length: HOURS }, (_, h) => {
    const i = from + h;
    assert.equal(market.timestamps[i], startMs + h * HOUR, 'Missing hourly close');
    const x = market.xorReserves[i],
      t = market.tokenReserves[i];
    assert(x > 0n && t > 0n, 'Missing reserves');
    return { x, t };
  });
}

/** Find the first and best cash-positive whole sales. Both the signed sale
 * minimum and the actual receipt must pay for principal and both fees.
 * The hypothetical seller knows which slots will fail and skips them free. */
export function firstExit(probe: Probe, market: Market, control: Trial) {
  const { startMs, at } = probe;
  const { hour, offset, due } = rotation(probe, control);
  const { schedule: s, carry } = control.replay;
  const books = grantBooks(market, startMs);
  const last = startMs + (HOURS - 1) * HOUR;
  assert(at <= last && probe.fee === '100020612589707326');
  for (const v of [probe.input, probe.minimum, probe.quoteX, probe.quoteT]) assert(/^[1-9]\d{0,38}$/.test(v));
  const fee = BigInt(probe.fee),
    principal = BigInt(probe.input);
  assert(principal + fee <= CAPITAL && 2n * fee <= units('2'), 'Unfunded purchase');
  const input = (principal * 994n) / 1000n;
  const quote = books[hour];
  assert(quote.x === BigInt(probe.quoteX) && quote.t === BigInt(probe.quoteT), 'Changed initial book');
  assert(20n * input <= quote.x + input, 'Excess buy impact');
  const sign = { depth: s.depth, haircut: 50, sellRate: SELL_RATE } as const;
  const settle = { ...sign, haircut: s.haircut };
  const buy = { kind: 'order', side: 'buy', input, at, fee, minimum: BigInt(probe.minimum), sold: 0n } as const;
  assert.equal(priceCohortOrder(quote, buy, sign).output, buy.minimum, 'Changed buy minimum');
  const buyDue = due(hour, at);
  let first: Exit | undefined, best: Exit | undefined;
  let executableSlots = 0,
    quoteSlots = 0,
    profitableSlots = 0;
  const outcome = (status: 'pending' | 'failed' | 'open' | 'profitable', fallback: bigint) => ({
    status,
    buyDue,
    exitAt: first?.at ?? null,
    exitDue: first?.due ?? null,
    cashXor: xor(first?.cash ?? fallback),
    bestExitAt: best?.at ?? null,
    bestExitDue: best?.due ?? null,
    bestCashXor: xor(best?.cash ?? fallback),
    executableSlots,
    quoteSlots,
    profitableSlots,
  });
  if (buyDue > last) return outcome('pending', 0n);
  const index = (time: number) => Math.floor((time - startMs) / HOUR);
  const included = index(buyDue);
  const pool = books[included];
  const purchase = priceCohortOrder(pool, buy, settle);
  if (!purchase.filled) return outcome('failed', -fee);
  const held = purchase.output,
    cost = principal + 2n * fee;
  let reset = included + 1;
  while (carry && reset < HOURS && books[reset].x === pool.x && books[reset].t === pool.t) reset++;
  const book = (h: number) => (h < reset ? purchase.after : books[h]);
  for (let h = hour + 1; h < HOURS; h++) {
    const slot = startMs + h * HOUR + offset(h);
    if (slot > last) break;
    if (slot - buyDue < 6000) continue;
    const saleDue = due(h, slot);
    if (saleDue > last) continue;
    const current = book(h);
    const depth = s.depth === 50 ? current.t / 2n : current.t;
    if (20n * held > depth + held) continue;
    executableSlots++;
    const sale = { kind: 'order', side: 'sell', input: held, at: slot, fee, minimum: 1n, sold: 0n } as const;
    const minimum = priceCohortOrder(current, sale, sign).output;
    if (minimum <= cost) continue;
    quoteSlots++;
    const receipt = priceCohortOrder(book(index(saleDue)), { ...sale, minimum }, settle);
    if (!receipt.filled) continue;
    profitableSlots++;
    const exit = { at: slot, due: saleDue, cash: receipt.output - cost };
    first ??= exit;
    if (!best || best.cash < exit.cash) best = exit;
  }
  return outcome(first ? 'profitable' : 'open', -principal - fee);
}
