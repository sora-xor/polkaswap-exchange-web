// @vitest-environment node
/** Hand-built books, the older estimators and the simulator's own pricing check the enumerator. */
import { expect, it, vi } from 'vitest';
import { priceCohortOrder } from '../../../../scripts/bots/smart-cohort-book';
import { cohortPanels } from '../../../../scripts/bots/smart-cohort-panels';
import { isolatedCycle } from '../../../../scripts/bots/smart-cycle-opportunity';
import { NETWORK, SELL_RATE } from '../../../../scripts/bots/smart-dual-margin-model';
import { expiryBook, passage } from '../../../../scripts/bots/smart-expiry-model';
import {
  buyPrice,
  GRID,
  lotLives,
  netInput,
  ORDER_LIFE,
  outcomeOf,
  policyHurdle,
  QUOTE_OFFSET,
  saleFits,
  salePrice,
  SHIPPED,
  Tape,
  UPDATE,
  type Delay,
  type Execution,
  type Rule,
} from '../../../../scripts/bots/smart-hazard-paths';
import { CAPITAL, HOUR, HOURS, PRIOR, units } from '../../../../scripts/bots/smart-validation-replay';

// The recorded panels load slowly on a busy machine.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const BASE: Execution = { depth: 50, haircut: 50, persistent: false };
const ONE = units('1');
const start = 1_700_000_000_000 - (1_700_000_000_000 % HOUR);
/** Books with 1,000 XOR and the listed DAI. Fewer DAI per XOR makes a sale worth more. */
const books = (dai: number[]) => {
  const xs = dai.map(() => units('1000'));
  return new Tape({ start, xs, ts: dai.map((v) => units(String(v))) });
};
const walk = (n: number, seed: number, step = 30) => {
  let s = seed,
    dai = 6000;
  return Array.from({ length: n }, () => {
    s = (s * 48271) % 2147483647;
    if (s % 3) return dai;
    return (dai = Math.min(9000, Math.max(3500, dai + ((s % 21) - 10) * step)));
  });
};
const run = (
  tape: Tape,
  rule: Rule,
  delay: Delay,
  execution: Execution = BASE,
  lot: { at?: number; last?: number; available?: bigint; gross?: bigint } = {}
) => {
  const at = lot.at ?? 0;
  const terms = { at, last: tape.length - 1, gross: ONE, available: units('2'), ordinaryBps: 500n, ...lot };
  return lotLives(tape, { ...terms, launch: tape.pool(at) }, rule, delay, execution);
};
const total = (lives: { p: number }[]) => lives.reduce((s, l) => s + l.p, 0);

it('prices both sides exactly as the simulator does', () => {
  for (const [x, t] of [
    [units('108.936178007402763084'), units('478.638455763224787906')],
    [units('69.621443818584318641'), units('446.044229646836990626')],
  ])
    for (const depth of [50, 100] as const)
      for (const haircut of [25, 50] as const) {
        const order = { kind: 'order' as const, at: 1, fee: NETWORK, minimum: 1n, sold: 0n };
        const price = (side: 'buy' | 'sell', input: bigint) =>
          priceCohortOrder({ x, t }, { ...order, side, input }, { depth, haircut, sellRate: SELL_RATE }).output;
        const net = netInput(units('1.09'));
        const held = buyPrice({ x, t }, net, haircut);
        expect(held).toBe(price('buy', net));
        expect(salePrice({ x, t }, held, depth, haircut)).toBe(price('sell', held));
      }
  expect(saleFits({ x: ONE, t: 38n }, 1n, 50)).toBe(true);
  expect(saleFits({ x: ONE, t: 37n }, 1n, 50)).toBe(false);
  expect(saleFits({ x: ONE, t: 19n }, 1n, 100)).toBe(true);
});

it('charges a missed purchase once and never opens a lot', () => {
  const [l, ...rest] = run(books([6000, 5000, 4000, 4000, 4000, 4000, 4000]), 'first', GRID.hour);
  expect(rest).toEqual([]);
  expect(l).toMatchObject({
    p: 1,
    state: 'missed',
    charges: 1,
    net: -NETWORK,
    marked: -NETWORK,
    held: 0n,
    attempts: [],
  });
  // The same move is invisible to a shorter delay on the hourly grid.
  const [quick] = run(books([6000, 5000, 4000, 4000, 4000, 4000, 4000]), 'first', GRID.ten);
  expect(quick.state).toBe('closed');
});

it('lets a failed sale meet a better price later', () => {
  const tape = books([6000, 6000, 4500, 5000, 4000, 3900, 3900, 6000, 6000, 6000, 6000]);
  const [l, ...rest] = run(tape, 'first', GRID.hour);
  expect(rest).toEqual([]);
  // One fresh offer does not confirm. The second at hour 5 does.
  expect(l.attempts.map((a) => [a.hour, a.missed])).toEqual([
    [2, true],
    [5, false],
  ]);
  const proceeds = salePrice(tape.pool(6), l.held, 50, 50);
  expect(l).toMatchObject({ state: 'closed', failures: 1, charges: 3, proceeds, net: proceeds - ONE - 3n * NETWORK });
  expect(l.net > salePrice(tape.pool(2), l.held, 50, 50) - ONE - 2n * NETWORK).toBe(true);
  expect(outcomeOf(l)).toBe('closed1');
});

it('fills on unchanged books and stops when the network budget is spent', () => {
  const flat = run(books([6000, 6000, 4500, 4500, 4500, 4500, 4500]), 'first', GRID.hour);
  expect(flat).toHaveLength(1);
  expect(flat[0]).toMatchObject({ state: 'closed', failures: 0, charges: 2 });
  const tape = books([6000, 6000, 4500, 5000, 4000, 3900, 3900, 3900, 3900]);
  const [spent] = run(tape, 'first', GRID.hour, BASE, { available: 2n * NETWORK });
  expect(spent).toMatchObject({ state: 'open', exhausted: true, failures: 1, charges: 2, dual: false, spare: false });
  expect(spent.net).toBe(-ONE - 2n * NETWORK);
  expect(spent.marked).toBe(spent.net + salePrice(tape.pool(8), spent.held, 50, 50) - NETWORK);
  expect(() => run(tape, 'first', GRID.hour, BASE, { available: 2n * NETWORK - 1n })).toThrow();
});

it('leaves an order open when the session ends before its receipt', () => {
  const dai = Array(30).fill(6000);
  dai[28] = dai[29] = 3000;
  const [l, ...rest] = run(books(dai), 'policy', GRID.hour);
  expect(rest).toEqual([]);
  // The purchase is charged. The unresolved sale is neither charged nor filled.
  expect(l).toMatchObject({ state: 'open', pending: true, failures: 0, charges: 1, net: -ONE - NETWORK });
});

it('splits a shorter delay by the chance of meeting the next hourly book', () => {
  const tape = books([6000, 6000, 4500, 5000, 6000, 6000, 6000, 6000]);
  const lives = run(tape, 'first', UPDATE.ten);
  expect(total(lives)).toBeCloseTo(1, 12);
  const closed = lives.filter((l) => l.state === 'closed'),
    failed = lives.filter((l) => l.failures === 1);
  expect(total(closed)).toBeCloseTo(5 / 6, 12);
  expect(total(failed)).toBeCloseTo(1 / 6, 12);
  expect(failed.every((l) => l.state === 'open' && l.charges === 2)).toBe(true);
});

it('expires a late shipped order for free and tries again', () => {
  const tape = books([6000, 6000, 4500, 4500, 4500, 6000, 6000, 6000]);
  const lives = run(tape, 'first', { ...SHIPPED.mixed, next: 0 });
  expect(lives.map((l) => [l.state, l.expired, l.charges])).toEqual([
    ['closed', 0, 2],
    ['closed', 1, 2],
    ['closed', 2, 2],
    ['open', 3, 1],
  ]);
  for (const [i, p] of [0.8, 0.16, 0.032, 0.008].entries()) expect(lives[i].p).toBeCloseTo(p, 12);
  expect(lives[1].attempts).toEqual([{ hour: 3, minimum: expect.any(BigInt), missed: false }]);
  expect(() => run(tape, 'first', { ...SHIPPED.mixed, expires: 1 })).toThrow();
  // Every shipped order is included inside its 414-second life or never.
  expect(ORDER_LIFE).toBe(30_000 + 64 * 6_000);
  for (const d of Object.values(SHIPPED)) expect(d.delayMs <= ORDER_LIFE && d.late === 0).toBe(true);
  expect(QUOTE_OFFSET + ORDER_LIFE < HOUR).toBe(true);
});

it('accounts for every branch under every rule, delay and book', () => {
  const tape = new Tape({
    start,
    xs: Array(400).fill(units('100')),
    ts: walk(400, 7).map((v) => units(String(v / 10))),
  });
  const delays: Delay[] = [...Object.values(GRID), ...Object.values(UPDATE), ...Object.values(SHIPPED)];
  for (const rule of ['policy', 'first'] as const)
    for (const delay of delays)
      for (const persistent of [false, true])
        for (const at of [0, 60, 180]) {
          const lives = run(tape, rule, delay, { ...BASE, persistent }, { at, last: at + 120 });
          expect(total(lives)).toBeCloseTo(1, 9);
          for (const l of lives) {
            const misses = l.attempts.filter((a) => a.missed).length;
            expect(l.failures).toBe(misses);
            expect(l.charges).toBe(l.state === 'missed' ? 1 : 1 + misses + Number(l.state === 'closed'));
            const spent = l.state === 'missed' ? 0n : ONE;
            expect(l.net).toBe(l.proceeds - spent - BigInt(l.charges) * NETWORK);
            expect(l.ended >= l.opened && l.ended <= at + 120).toBe(true);
            expect(!l.spare || l.dual).toBe(true);
            if (!delay.next) expect(l.failures).toBe(0);
            if (!('expires' in delay)) expect(l.expired).toBe(0);
          }
        }
});

it('signs without looking at later books', () => {
  const dai = walk(300, 11, 60);
  const tape = books(dai);
  for (const rule of ['policy', 'first'] as const)
    for (const at of [30, 90]) {
      const [l] = run(tape, rule, GRID.hour, BASE, { at, last: at + 180 });
      const [signed] = l.attempts;
      if (!signed) continue;
      const other = books(dai.map((v, i) => (i > signed.hour ? 7777 : v)));
      const [m] = run(other, rule, GRID.hour, BASE, { at, last: at + 180 });
      expect([m.attempts[0].hour, m.attempts[0].minimum]).toEqual([signed.hour, signed.minimum]);
    }
});

it('keeps the purchase in a persistent book only until reserves change', () => {
  const dai = Array(12).fill(6000);
  dai[6] = 4000;
  const tape = books(dai);
  expect(tape.nextChange(0)).toBe(6);
  expect(tape.nextChange(6)).toBe(7);
  expect(tape.nextChange(7)).toBe(12);
  const [open] = run(tape, 'first', GRID.minute, { ...BASE, persistent: true });
  expect(open.attempts[0].hour).toBe(6);
  expect(open.proceeds).toBe(salePrice(tape.pool(6), open.held, 50, 50));
});

it('raises the policy target by each failed charge and blocks an oversized sale', () => {
  const tape = books(walk(200, 3));
  const lot = { gross: ONE, ordinaryBps: 500n, last: 199 };
  const pool = tape.pool(100);
  const held = buyPrice(pool, netInput(ONE), 50);
  const position = {
    openedAt: tape.time(90),
    history: { lastMs: 0, slowMs: 0 } as never,
    purchaseMs: 0,
    lastReceipt: 0,
  };
  const quote = { hour: 100, pool, held, out: salePrice(pool, held, 50, 50), depth: 50 as const, failed: 0n };
  const base = policyHurdle(tape, lot, quote, position, undefined)!;
  expect(base.hurdle > ONE + 2n * NETWORK).toBe(true);
  const after = policyHurdle(tape, lot, { ...quote, failed: NETWORK }, position, undefined)!;
  expect(after.hurdle - base.hurdle).toBe(NETWORK);
  expect(policyHurdle(tape, lot, { ...quote, held: pool.t }, position, undefined)).toBeUndefined();
});

it('matches the earlier first-passage estimator at every origin', () => {
  const dai = walk(503, 19, 80);
  const tape = books(dai);
  const available = units('0.7'),
    horizon = 96;
  let compared = 0,
    failures = 0;
  for (let at = 0; at + horizon < 502; at += 3) {
    const held = buyPrice(tape.pool(at + 1), netInput(ONE), 50);
    const [l] = run(tape, 'first', GRID.hour, BASE, { at, last: at + horizon + 1, available });
    if (l.state === 'missed') continue;
    const q = {
      held,
      cost: ONE + NETWORK,
      fee: NETWORK,
      available: available - NETWORK,
      sellRate: SELL_RATE,
      remainingMs: (horizon + 1) * HOUR,
    };
    const { wait } = passage(expiryBook(q, tape.books.xs, tape.books.ts, 2n), q, true)[at];
    expect([l.net, l.failures, l.state === 'closed']).toEqual([wait.cash, wait.failures, wait.sold]);
    compared++;
    failures += l.failures;
  }
  expect(compared).toBeGreaterThan(60);
  expect(failures).toBeGreaterThan(0);
});

it('matches the isolated cycle on the recorded books of two starts', () => {
  const { grants } = cohortPanels();
  let compared = 0;
  for (const g of [grants[0], grants.at(-1)!]) {
    const m = g.market;
    const tape = new Tape({ start: m.timestamps[0], xs: m.xorReserves, ts: m.tokenReserves });
    for (let hour = 0; hour <= 329; hour += 7) {
      const i = PRIOR + hour,
        pool = tape.pool(i),
        gross = units('1.09');
      const d = {
        startMs: g.startMs,
        at: g.startMs + hour * HOUR + QUOTE_OFFSET,
        source: 'extra',
        signed: false,
        cash: String(CAPITAL),
        available: String(units('2')),
        gross: String(gross),
        held: String(buyPrice(pool, netInput(gross), 50)),
        x: String(pool.x),
        t: String(pool.t),
      };
      const a = isolatedCycle(d as never, m);
      const lot = { at: i, last: PRIOR + HOURS - 1, gross, available: units('2'), ordinaryBps: 500n };
      const [l] = lotLives(tape, { ...lot, launch: tape.pool(PRIOR) }, 'first', GRID.hour, BASE);
      expect([l.net, l.dual, l.spare]).toEqual([a.cash, a.dual, a.buffered]);
      expect(l.state).toBe(a.reason === 'miss' ? 'missed' : a.reason);
      compared++;
    }
  }
  expect(compared).toBe(96);
});
