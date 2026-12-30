// @vitest-environment node
/** Synthetic wallet actors run through the original quote queue and receipt book.
 * None of these tests needs a market input or the patched strategy. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import {
  Backlog,
  backlogCases,
  backlogManifest,
  runBacklog,
  type BacklogCase,
} from '../../../../scripts/bots/smart-backlog-study';
import { priceCohortOrder, shareBook } from '../../../../scripts/bots/smart-cohort-book';
import type { WalletLedger } from '../../../../scripts/bots/smart-cohort-ledger';
import { Reservations, reservedWallet, type Draft } from '../../../../scripts/bots/smart-queue-reservations';
import { HOUR, HOURS, PRIOR, units } from '../../../../scripts/bots/smart-validation-replay';

const start = 1000 * HOUR,
  unit = units('1'),
  fee = unit / 10n;
const rates = { depth: 100, haircut: 50, sellRate: 600000000000000018n } as const;
const pool = { x: 100n * unit, t: 100n * unit };
const basis = backlogCases().find(
  (c) =>
    c.schedule.users === 5 &&
    c.schedule.primary &&
    c.policy === 'guard' &&
    c.modeScreen === 'active' &&
    c.schedule.depth === 100 &&
    c.schedule.haircut === 50
)!;
const first = start + HOUR + 1,
  last = start + 331 * HOUR + 1;
type Sale = 'whole' | 'partial' | 'failed' | 'pending';
type Order = { at: number; side: 'buy' | 'sell'; input: bigint };

/** Reserve in the actual queue with the observed book as the only input to a signature. */
function wallet(group: Backlog, locks: Reservations, id: number, orders: Order[], history: bigint[]) {
  const actor: WalletLedger = function* (_m, _c, _from, _to, _r, _p, _v, options) {
    const { reserveOutput } = options as typeof options & { reserveOutput: (d: Draft) => boolean };
    for (const o of orders) {
      const quote = yield { kind: 'quote', at: o.at };
      assert(quote);
      const order = { ...o, kind: 'order' as const, fee, minimum: 1n, sold: 0n };
      const minimum = priceCohortOrder(quote, order, rates).output;
      if (reserveOutput({ ...order, minimum, quoteX: quote.x, quoteT: quote.t })) yield { ...order, minimum };
    }
    return { trades: 0, fills: [], equity: [], maxImpactPercent: '0', returnPercent: '0', drawdownPercent: '0' };
  };
  const market = {
    timestamps: Array.from({ length: PRIOR + HOURS }, (_, i) => start + (i - PRIOR) * HOUR),
    xorReserves: history,
    tokenReserves: history.map(() => pool.t),
  };
  const args = [market, {}, PRIOR, PRIOR + HOURS, {}, undefined, undefined, {}] as unknown as Parameters<WalletLedger>;
  return reservedWallet(group.bind(actor), locks, id)(...args);
}

/** An earlier owner and a buyer with exactly three full hours left.
 * Modify only a delivered reserve observation to induce an actual miss. */
function simulate(
  options: {
    sale?: Sale;
    miss?: boolean;
    weak?: boolean;
    overlap?: boolean;
    mode?: 'active' | 'shadow';
    policy?: 'guard' | 'outsider';
  } = {}
) {
  const design: BacklogCase = { ...basis, modeScreen: options.mode ?? 'active', policy: options.policy ?? 'guard' };
  const group = new Backlog(start, design);
  const locks = new Reservations(start, 5, design.policy);
  const history = Array<bigint>(PRIOR + HOURS).fill(options.weak ? pool.x : 2n * pool.x);
  // Poison the current and all future closes for the final proposal.
  history.fill(0n, PRIOR + 331);
  const buy = { side: 'buy' as const, input: (994n * unit) / 1000n, at: first };
  const held = priceCohortOrder(pool, { ...buy, kind: 'order', minimum: 1n, fee, sold: 0n }, rates).output;
  const plan: Order[] = [buy];
  const step = HOUR / 4;
  const books = Array.from({ length: 1 + 4 * (HOURS - 1) }, () => pool);
  if (options.miss) books[5] = { ...pool, x: pool.x * 2n };
  if (options.sale) {
    const at = options.sale === 'pending' ? last - 1 : first + 2 * HOUR;
    plan.push({ side: 'sell', input: options.sale === 'partial' ? held / 2n : held, at });
    if (options.sale === 'failed') books[13] = { ...pool, x: pool.x / 2n };
  }
  const other: Order[] = [{ ...buy, at: last }];
  if (options.overlap) other.unshift({ ...buy, at: first + 1 });
  const actors = [wallet(group, locks, 0, plan, history), wallet(group, locks, 1, other, history)];
  const { receipts } = shareBook(actors, { ...rates, start, step, books }, (wallet) => ({
    delayMs: step,
    priority: wallet,
  }));
  locks.finish([]);
  return { checks: group.checks, denials: locks.denied, receipts };
}

it('releases the grant after an unsigned refusal without spending a fee or reserving the buy', () => {
  const active = simulate(),
    shadow = simulate({ mode: 'shadow' });
  expect(active.checks).toEqual(shadow.checks);
  expect(active.checks[1]).toMatchObject({ owners: [0], forecast: { decision: 'queue', hours: 3 } });
  expect(active.receipts).toHaveLength(1);
  expect(shadow.receipts).toHaveLength(2);
  expect(active.denials).toEqual([]);
  expect(simulate({ weak: true }).receipts).toEqual([]);
});

it('keeps a seller in the model until the final confirmed fill, including a partial or paid miss', () => {
  for (const sale of ['partial', 'failed', 'pending'] as const) {
    const q = simulate({ sale });
    expect(q.checks[1].owners).toEqual([0]);
    expect(q.receipts[1].status).toBe(sale === 'failed' ? 'failed' : 'filled');
  }
  const sold = simulate({ sale: 'whole' });
  expect(sold.checks[1]).toMatchObject({ owners: [], forecast: { decision: 'allow' } });
  expect(sold.receipts).toHaveLength(3);
});

it('cannot observe a later reserve shock or treat failed buys and outsider inventory as peer demand', () => {
  const regular = simulate({ overlap: true }),
    failed = simulate({ overlap: true, miss: true });
  expect(failed.receipts[0].status).toBe('failed');
  expect(regular.checks[0]).toEqual(failed.checks[0]);
  expect(regular.denials).toEqual(failed.denials);
  expect(regular.denials).toHaveLength(1);
  expect(failed.checks[1].owners).toEqual([]);
  const outside = simulate({ policy: 'outsider' });
  expect(outside.checks).toHaveLength(1);
  expect(outside.checks[0]).toMatchObject({ wallet: 1, owners: [], forecast: { decision: 'allow' } });
  expect(outside.receipts).toHaveLength(2);
});

it('seals complete active and shadow designs and rejects invalid sharding before loading inputs', () => {
  expect(backlogManifest()).toBe(readFileSync('docs/reports/smart-backlog/protocol.sha256', 'utf8'));
  const cases = backlogCases();
  expect(new Set(cases.map((c) => JSON.stringify(c))).size).toBe(440);
  expect(cases.filter((c) => c.modeScreen === 'shadow' && c.policy === 'guard' && c.schedule.primary)).toHaveLength(96);
  expect(cases.filter((c) => c.policy === 'outsider')).toHaveLength(96);
  expect(() => new Backlog(start, { ...basis, policy: 'off' })).toThrow();
  expect(() => runBacklog('', 1, 1)).toThrow();
  expect(() => runBacklog('', 0, 441)).toThrow();
});
