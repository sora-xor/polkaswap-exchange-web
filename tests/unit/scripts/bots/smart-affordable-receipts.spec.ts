// @vitest-environment node
/** Synthetic wallet sessions only. All amounts are integer XOR base units. */
import { expect, it } from 'vitest';
import { feeReceipts } from '../../../../scripts/bots/smart-affordable-receipts';
import { NETWORK } from '../../../../scripts/bots/smart-dual-margin-model';
import { units, xor } from '../../../../scripts/bots/smart-validation-replay';

type Group = Parameters<typeof feeReceipts>[0][number];
type Order = Group['traces'][number];
const flat = { x: '1', t: '1' };
const down = { x: '11', t: '10' };
const one = units('1');

/** Build one settled wallet with any number of failed sale receipts. */
function session(startMs: number, gross: bigint, misses = 0, sale = flat): Group {
  const fee = NETWORK * BigInt(2 + misses);
  const cash = xor(gross - fee);
  const buy: Order = {
    wallet: 0,
    quotedAt: startMs,
    due: startMs + 1,
    side: 'buy',
    input: '994',
    minimum: '100',
    sold: '0',
    fee: String(NETWORK),
    quoteX: '1',
    quoteT: '1',
    inclusionX: '1',
    inclusionT: '1',
    output: '100',
    status: 'filled',
    collision: false,
    collisionMiss: false,
  };
  const sell: Order = {
    ...buy,
    quotedAt: startMs + 2,
    due: startMs + 3,
    side: 'sell',
    input: '100',
    output: String(gross + 1000n),
    inclusionX: sale.x,
    inclusionT: sale.t,
  };
  return {
    startMs,
    traces: [buy, ...Array.from({ length: misses }, (): Order => ({ ...sell, status: 'failed', output: null })), sell],
    rows: [
      {
        startMs,
        scenario: 'mixed',
        arm: 'reference',
        panel: 'older',
        phase: 0,
        wallet: 0,
        accepted: true,
        cashXor: cash,
        markedXor: cash,
        feesXor: xor(fee + 6n),
        drawdownBps: 0,
        fills: 2,
        failures: misses,
        cycles: 1,
        failedBuys: 0,
        failedSales: misses,
        open: false,
        pending: false,
        collisions: 0,
        collisionMisses: 0,
      },
    ],
  };
}

/** Supply one valuation per distinct launch. */
function score(groups: Group[], end = flat) {
  return feeReceipts(groups, new Map(groups.map(({ startMs }) => [startMs, { startMs, initial: flat, end }])));
}

it('retains pool costs, debits actual and hypothetical retries, and binds the lower price', () => {
  const g = session(1, 4n * NETWORK + 1n, 1, down);
  const r = score([g]);
  expect(r).toMatchObject({
    resolved: 1,
    paid: 3,
    failures: 1,
    cycles: 1,
    networkFeesXor: xor(3n * NETWORK),
    expiry: { atActual: 1, maxXor: xor((4n * NETWORK) / 3n) },
    expiryRetry: { atActual: 1, maxXor: xor(NETWORK) },
    bothMarks: { atActual: 0, impossible: 1, medianFeasibleXor: null },
    bothMarksRetry: { atActual: 0, impossible: 1, maxXor: null },
  });
  expect(score([session(1, 4n * NETWORK, 1)]).expiryRetry.atActual).toBe(0);
  expect(score([session(1, one + 3n * NETWORK + 1n)], down).bothMarksRetry.maxXor).toBe(xor(NETWORK));
  expect(score([session(1, one + 3n * NETWORK)], down).expiryRetry.atActual).toBe(0);
  expect(JSON.parse(JSON.stringify(r))).toEqual(r);
});

it('distinguishes no feasible fee from zero and measures coverage across all resolved wallets', () => {
  const groups = [one, one + 1n, one + NETWORK + 1n, one + 2n * NETWORK + 1n].map((g, i) => session(i, g));
  expect(score(groups, down).expiry).toEqual({
    impossible: 1,
    atFivePercentSteps: [3, ...Array(10).fill(2), ...Array(10).fill(1)],
    zeroOnly: 1,
    atActual: 1,
    atHalf: 2,
    budgetLimited: 0,
    coverHalfResolvedXor: xor(NETWORK / 2n),
    medianFeasibleXor: xor(NETWORK / 2n),
    maxXor: xor(NETWORK),
  });
  expect(score(groups.slice(0, 2), down).expiry.coverHalfResolvedXor).toBe('0');
  expect(score([groups[0], session(4, one), groups[1]], down).expiry.coverHalfResolvedXor).toBeNull();
  expect(score(groups.slice(1, 3), down).expiry.medianFeasibleXor).toBe(xor(NETWORK / 4n));
  expect(score([])).toMatchObject({ networkPerCycleXor: null, expiry: { impossible: 0, maxXor: null } });
});

it('bounds the common fee by the full session budget, including a hypothetical additional charge', () => {
  const r = score([session(1, 3n * one)]);
  expect(r.expiry).toMatchObject({ budgetLimited: 1, maxXor: '1' });
  expect(r.bothMarksRetry).toMatchObject({ budgetLimited: 1, maxXor: '0.666666666666666666' });
  expect(() => score([session(1, 3n * one, 18)])).toThrow(/budget/);
});

it('excludes unclosed inventory, pending signatures and idle wallets while counting paid buy misses', () => {
  const g = session(1, one);
  const [buy, sale] = g.traces;
  const idle = { ...g.rows[0], cashXor: '0', markedXor: '0', feesXor: '0', fills: 0, cycles: 0 };
  g.rows = [
    idle,
    { ...idle, wallet: 1, accepted: false },
    {
      ...idle,
      wallet: 2,
      open: true,
      pending: true,
      fills: 1,
      feesXor: xor(NETWORK + 6n),
      cashXor: '-1',
      markedXor: '1',
    },
    {
      ...idle,
      wallet: 3,
      failedBuys: 1,
      failures: 1,
      feesXor: xor(NETWORK),
      cashXor: xor(-NETWORK),
      markedXor: xor(-NETWORK),
    },
  ];
  g.traces = [
    { ...buy, wallet: 2 },
    { ...sale, wallet: 2, status: 'pending', output: null },
    { ...buy, wallet: 3, status: 'failed', output: null },
  ];
  expect(score([g, session(2, one)])).toMatchObject({
    scheduled: 5,
    approved: 4,
    idle: 1,
    active: 3,
    unresolved: 1,
    open: 1,
    pending: 1,
    resolved: 2,
    paid: 4,
    cycles: 1,
    failures: 1,
    networkPerCycleXor: xor(NETWORK * 4n),
    bothMarks: { impossible: 1, atActual: 1 },
  });
});

it('rejects unmatched or altered receipts, repeated sessions and missing valuations', () => {
  const g = session(1, one);
  expect(() => feeReceipts([g], new Map())).toThrow(/Missing session/);
  expect(() => score([g, g])).toThrow(/Duplicate/);
  expect(() => score([{ ...g, traces: [...g.traces, { ...g.traces[0], wallet: 1 }] }])).toThrow(/Unmatched/);
  expect(() => score([{ ...g, traces: g.traces.slice(1) }])).toThrow();
  g.traces[0].fee = '0';
  expect(() => score([g])).toThrow(/network fee/);
});
