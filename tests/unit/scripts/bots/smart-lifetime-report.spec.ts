// @vitest-environment node
/** Hand-made receipts for the three-way split and the expiry table. */
import { describe, expect, it, vi } from 'vitest';
import { NETWORK } from '../../../../scripts/bots/smart-dual-margin-model';
import { brief, decompose, expiryTable, staticEffects } from '../../../../scripts/bots/smart-lifetime-report';
import type { LifeTrial } from '../../../../scripts/bots/smart-lifetime-study';
import { units } from '../../../../scripts/bots/smart-validation-replay';
import type { Session } from '../../../../scripts/bots/smart-viability-metrics';

vi.mock('../../../../scripts/bots/smart-cohort-panels', () => ({}));
vi.mock('../../../../scripts/bots/smart-lifetime-study', () => ({ WINDOWS: { life414: 414, life126: 126 } }));

const LIFE = 414_000,
  HOUR = 3_600_000;
type Order = Session['orders'][number];
/** Net input 994 costs a gross 1,000, so the pool fee is 6. */
const order = (hour: number, side: Order['side'], status: Order['status'], delayMs: number, rest = {}): Order => ({
  wallet: 0,
  quotedAt: hour * HOUR,
  due: hour * HOUR + delayMs,
  side,
  input: side === 'buy' ? '994' : '500',
  fee: String(NETWORK),
  output: status === 'filled' ? (side === 'buy' ? '500' : '1200') : null,
  status,
  ...rest,
});
const effects = (...orders: Order[]) => staticEffects({ orders }, LIFE);
const none = { cash: 0n, fills: 0, roundTrips: 0, failures: 0 };

describe('static edit of the reference', () => {
  it('leaves orders alone up to and including the window', () => {
    const e = effects(order(1, 'buy', 'filled', LIFE), order(2, 'sell', 'filled', LIFE));
    expect(e.removed).toEqual(none);
    expect(e.lost).toEqual(none);
    expect(Object.values(e.late).every((n) => n === 0)).toBe(true);
    expect(effects(order(1, 'buy', 'filled', LIFE + 1)).late.filledBuys).toBe(1);
  });

  it('returns one charge per late failure and nothing for a late pending order', () => {
    const e = effects(
      order(1, 'buy', 'failed', HOUR),
      order(3, 'buy', 'filled', 12_000),
      order(4, 'sell', 'failed', HOUR),
      order(6, 'sell', 'pending', HOUR)
    );
    expect(e.removed).toEqual({ ...none, cash: 2n * NETWORK, failures: -2 });
    expect(e.lost).toEqual(none);
    expect(e.late).toEqual({ filledBuys: 0, filledSales: 0, failedBuys: 1, failedSales: 1, pending: 1 });
  });

  it('removes a whole lot with its late purchase, including an in-time sale', () => {
    const e = effects(order(1, 'buy', 'filled', 600_000), order(2, 'sell', 'filled', 12_000));
    // The lot earned 1200 - 1000 less two charges. All of it goes.
    expect(e.lost).toEqual({ ...none, cash: 2n * NETWORK - 200n, fills: -2, roundTrips: -1 });
    expect(e.unsold).toEqual(none);
  });

  it('keeps an in-time purchase and unsells only the late part', () => {
    const half = { input: '250', output: '600' };
    const e = effects(
      order(1, 'buy', 'filled', 12_000),
      order(2, 'sell', 'filled', 12_000, half),
      order(3, 'sell', 'filled', 900_000, half)
    );
    expect(e.lost).toEqual({ ...none, cash: NETWORK - 600n, fills: -1, roundTrips: -1 });
    // A late first part also breaks the round trip that the second part closed.
    const first = effects(
      order(1, 'buy', 'filled', 12_000),
      order(2, 'sell', 'filled', 900_000, half),
      order(3, 'sell', 'filled', 12_000, half)
    );
    expect(first.lost).toEqual(e.lost);
    expect([e.unsold, first.unsold]).toEqual([e.lost, e.lost]);
  });

  it('counts a failed sale of a removed lot once, whether late or in time', () => {
    const late = effects(order(1, 'buy', 'filled', 600_000), order(2, 'sell', 'failed', HOUR));
    expect(late.removed.cash + late.lost.cash).toBe(1000n + 2n * NETWORK);
    expect(late.removed.failures + late.lost.failures).toBe(-1);
    const prompt = effects(order(1, 'buy', 'filled', 600_000), order(2, 'sell', 'failed', 12_000));
    expect(prompt.removed).toEqual(none);
    expect(prompt.lost).toEqual({ ...none, cash: 1000n + 2n * NETWORK, fills: -1, failures: -1 });
  });

  it('starts a clean lot after a removed one', () => {
    const e = effects(
      order(1, 'buy', 'filled', 600_000),
      order(2, 'sell', 'filled', 12_000),
      order(3, 'buy', 'filled', 12_000),
      order(4, 'sell', 'filled', 12_000)
    );
    expect(e.lost).toMatchObject({ fills: -2, roundTrips: -1 });
  });
});

/** Just the fields that decompose() reads. */
const session = (id: string, orders: Order[], cash: bigint) => {
  const n = (side: string, status: string) => orders.filter((o) => o.side === side && o.status === status).length;
  return {
    id,
    orders,
    cash,
    filledBuys: n('buy', 'filled'),
    filledSales: n('sell', 'filled'),
    failedBuys: n('buy', 'failed'),
    failedSales: n('sell', 'failed'),
    cycles: Math.min(n('buy', 'filled'), n('sell', 'filled')),
  } as Session;
};

it('adds up exactly and separates sessions with and without a late reference order', () => {
  const late = [order(1, 'buy', 'filled', 600_000), order(2, 'sell', 'filled', 12_000)];
  const prompt = [order(1, 'buy', 'filled', 12_000), order(2, 'sell', 'filled', 12_000)];
  const before = [
    session('a', late, 200n - 2n * NETWORK),
    session('b', prompt, 200n - 2n * NETWORK),
    session('c', [order(1, 'buy', 'failed', HOUR)], -NETWORK),
  ];
  const after = [session('a', [], 0n), session('b', prompt, 150n - 2n * NETWORK), session('c', prompt, 7n)];
  const d = decompose(before, after, LIFE);
  expect(d.lateReferenceOrders).toEqual({
    filledBuys: 1,
    filledSales: 0,
    failedBuys: 1,
    failedSales: 0,
    pending: 0,
    sessions: 2,
  });
  const cash = (e: { cashXor: string }) => units(e.cashXor);
  expect(cash(d.removedFailures)).toBe(NETWORK);
  expect(cash(d.lostFills)).toBe(2n * NETWORK - 200n);
  expect(cash(d.afterInOtherSessions)).toBe(-50n);
  expect(cash(d.afterInSessionsWithLateOrders)).toBe(7n);
  expect(cash(d.everythingAfter)).toBe(-43n);
  expect(cash(d.total)).toBe(cash(d.removedFailures) + cash(d.lostFills) + cash(d.everythingAfter));
  expect(d.total).toMatchObject({ fills: 0, roundTrips: 0, failures: -1 });
  expect(d.everythingAfter).toMatchObject({ fills: 2, roundTrips: 1, failures: 0 });
  expect(() => decompose(before, after.toReversed(), LIFE)).toThrow('Unpaired sessions');
});

it('tabulates expired orders by drawn delay and finds the same signature in the reference', () => {
  const signed = { wallet: 3, side: 'buy', input: '9', minimum: '8', fee: '1', sold: '0', quoteX: '5', quoteT: '6' };
  const expired = [600, 3600, 3600].map((s, i) => ({
    ...signed,
    startMs: HOUR,
    quotedAt: (i + 2) * HOUR,
    due: (i + 2) * HOUR + LIFE,
    delayMs: s * 1000,
  }));
  const trial = { replay: { schedule: { name: 'x' }, outcomes: [] } };
  const reference = {
    replay: {
      outcomes: [
        {
          startMs: HOUR,
          traces: [
            { ...signed, quotedAt: 2 * HOUR, status: 'filled' },
            { ...signed, quotedAt: 3 * HOUR, status: 'failed' },
            { ...signed, quotedAt: 4 * HOUR, minimum: '7', status: 'filled' },
          ],
        },
      ],
    },
  };
  const table = expiryTable(
    [{ trial, expired }] as unknown as LifeTrial[],
    [reference] as unknown as LifeTrial['trial'][]
  );
  expect(table).toMatchObject({
    orders: 3,
    buys: 3,
    sales: 0,
    walletSessions: 1,
    walletSessionsWithSeveral: 1,
    reference: { filled: 1, failed: 1, pending: 0, notSigned: 1 },
  });
  expect(table.byDrawnSeconds.map((r) => [r.seconds, r.orders])).toEqual([
    [600, 1],
    [3600, 2],
  ]);
});

it('counts a wallet with only expired orders as idle and reports it separately', () => {
  const price = { flatOrDown: true, daiGain: () => false, daiLoss: () => false, daiReturn: () => 0n };
  const idle = (wallet: number) =>
    ({
      ...session('s/' + wallet, [], 0n),
      group: 's',
      carry: false,
      schedule: { name: 's' },
      startMs: HOUR,
      wallet,
      accepted: true,
      active: false,
      settled: false,
      lots: [],
      pendingBuys: 0,
      pendingSales: 0,
      marked: 0n,
      fees: 0n,
      network: 0n,
      pool: 0n,
      poolBuys: 0n,
      drawdownBps: 0,
      inventoryMs: 0,
      weightedNetMs: 0n,
      price,
    }) as unknown as Session;
  const expiry = { schedule: 's', startMs: HOUR, wallet: 1, side: 'sell' as const, delayMs: HOUR };
  const other = { ...expiry, schedule: 'another' };
  expect(brief([idle(0), idle(1)], [expiry, other] as unknown as Parameters<typeof brief>[1])).toMatchObject({
    approved: 2,
    idle: 2,
    idleGroups: 1,
    idleAfterOnlyExpiredOrders: 1,
    expiredBuys: 0,
    expiredSales: 1,
  });
});
