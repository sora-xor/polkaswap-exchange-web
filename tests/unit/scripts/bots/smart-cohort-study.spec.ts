// @vitest-environment node
/** Synthetic books and receipts only. Never import the historical loaders or the trading engine. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { QuantReplay } from '@/features/bot-trading/quant-loop';
import type { WalletLedger } from '../../../../scripts/bots/smart-cohort-ledger';
import type { WalletRow } from '../../../../scripts/bots/smart-cohort-metrics';
import {
  checkSolo,
  cohortGrant,
  cohortSchedules,
  cohortStudy,
  cohortTape,
  reconcileWallet,
  runCohort,
} from '../../../../scripts/bots/smart-cohort-study';
import { GrantHistory } from '../../../../scripts/bots/smart-latency-history';
import { CASH, HOUR, HOURS, PRIOR, units, xor, type Result } from '../../../../scripts/bots/smart-validation-replay';

type Data = Parameters<typeof cohortTape>[0];
type Grant = Data['grants'][number];
type Order = Parameters<typeof reconcileWallet>[1][number];
type Account = QuantReplay & { result: Result };
const io = vi.hoisted(() => ({
  mkdirSync: vi.fn(),
  readFileSync: vi.fn(),
  writeFileSync: vi.fn(),
  panels: vi.fn<() => Data>(),
  ledger: vi.fn<(work: (run: WalletLedger) => void) => void>(),
}));
vi.mock('node:fs', () => io);
vi.mock('../../../../scripts/bots/smart-cohort-panels', () => ({ cohortPanels: io.panels }));
vi.mock('../../../../scripts/bots/smart-cohort-ledger', () => ({ withCohortLedger: io.ledger }));
vi.mock('../../../../scripts/bots/smart-execution', () => ({ executionResult: (a: Account) => a.result }));
vi.mock('../../../../scripts/bots/smart-validation-replay', async () => {
  const { fromCodec, toCodec } = await import('@/features/bot-trading/amounts');
  return {
    HOUR: 3600000,
    HOURS: 336,
    PRIOR: 502,
    CASH: {
      cash: 0n,
      marked: 0n,
      drawdown: 0n,
      fees: 0n,
      fills: 0,
      failures: 0,
      losses: 0,
      unsold: false,
      pending: false,
    },
    units: (s: string) => (s.startsWith('-') ? -BigInt(toCodec(s.slice(1), 18)) : BigInt(toCodec(s, 18))),
    xor: (n: bigint) => (n < 0n ? '-' : '') + fromCodec(String(n < 0n ? -n : n), 18),
  };
});
beforeEach(() => {
  vi.clearAllMocks();
});

const start = 600 * HOUR;
const last = start + (HOURS - 1) * HOUR;
const x = units('100'),
  t = units('202');
const schedules = cohortSchedules();
const shared = schedules.find((s) => s.name === 'primary-5-prompt-100-50-17-shared')!;
const quarter = schedules.find((s) => s.name === 'quarter-5-q15-50-25-17-shared')!;

/** The tape ends on the last observed hourly close. Intermediate quarters have distinct reserves. */
function inputs() {
  const timestamps = Array.from({ length: PRIOR + HOURS }, (_, i) => start + (i - PRIOR) * HOUR);
  const pools = new Map<number, [bigint, bigint]>();
  for (let at = start; at <= last; at += HOUR / 4) pools.set(at, [x + BigInt(at % HOUR), t]);
  const latest = {
    startMs: start,
    phase: 0,
    panel: 'recent',
    check: { impactLimit: 5 },
    market: { timestamps, xorReserves: timestamps.map(() => x), tokenReserves: timestamps.map(() => t) },
  };
  const data = {
    latest,
    grants: [latest],
    pools,
    strategy: {},
    rates: { sellSwapFeePercent: '0.3' },
  } as unknown as Data;
  return { data, pools, g: data.latest };
}

/** Supply independent expected totals for the study to reconcile with exact signed orders. */
function account(result: Partial<Result> = {}): Account {
  return {
    fills: [],
    failedFills: [],
    trades: 0,
    returnPercent: '0',
    drawdownPercent: '0',
    equity: [],
    maxImpactPercent: '0',
    result: { ...CASH, ...result },
  };
}

/** The first wallet gets the quoted credit. Competing bids for the original credit miss. */
const bid: WalletLedger = function* (
  market,
  _strategy,
  from,
  to,
  _rates,
  _prefix,
  _preview,
  options
): ReturnType<WalletLedger> {
  expect([from, to]).toEqual([PRIOR, PRIOR + HOURS]);
  expect(options).toMatchObject({
    opportunity: true,
    patience: true,
    entryMode: 'recheck',
    unwindMode: 'screen',
    replacementMode: 'replacement',
    conservativeMarks: true,
    fillSlippageBps: 50n,
    exitDepthPercent: 100n,
    impactLimit: 5n,
  });
  const close = market.timestamps[from + 1];
  const at = close + options.cohortOffset(close);
  expect(close + options.cohortOffset(close)).toBe(at);
  const observed = yield { kind: 'quote', at };
  if (!observed || observed.at !== at) throw new Error('Expected a synthetic quote');
  const input = units('1');
  const minimum = (((input * observed.t) / (observed.x + input)) * 995n) / 1000n;
  const received = yield { kind: 'order', at, side: 'buy', input, minimum, fee: units('0.1'), sold: 0n };
  if (!received) throw new Error('Expected a synthetic receipt');
  const receipt = { side: 'buy' as const, timestamp: received.at, decisionAt: close, quotedAt: at, fee: '0.1' };
  if (received.x !== observed.x) {
    const a = account({ cash: units('-0.1'), fees: units('0.1'), failures: 1 });
    a.failedFills = [{ ...receipt, reason: 'slippage' }];
    return a;
  }
  const a = account({ cash: units('-1.11'), fees: units('0.11'), fills: 1, unsold: true });
  a.fills.push({
    ...receipt,
    input: '1.01',
    output: xor(minimum),
    swapFeeXor: '0.01',
    price: '1',
    impactPercent: '0',
    pnlPercent: '0',
  });
  return a;
};

it('covers every paired primary setting once and keeps sensitivity runs outside the primary set', () => {
  expect(schedules).toHaveLength(81);
  expect(new Set(schedules.map((s) => s.name)).size).toBe(81);
  expect(schedules.filter((s) => s.primary)).toHaveLength(24);
  for (const depth of [50, 100]) {
    for (const haircut of [25, 50]) {
      const subset = schedules.filter((s) => s.depth === depth && s.haircut === haircut);
      expect(subset.filter((s) => s.primary).map((s) => [s.users, s.seed])).toEqual([
        [5, 17],
        [10, 17],
        [5, 29],
        [10, 29],
        [5, 43],
        [10, 43],
      ]);
      expect(subset.filter((s) => s.calendar === 'quarter' && s.users === 5).map((s) => s.profile)).toEqual([
        'prompt',
        'normal',
        'slow',
        'mixed',
        'q15',
        'q30',
        'q45',
        'hour',
      ]);
    }
  }
  expect(schedules.filter((s) => s.isolated)).toHaveLength(2);
  expect(schedules.filter((s) => s.calendar === 'daily')).toHaveLength(2);
  expect(schedules.filter((s) => s.users === 1 && s.profile !== 'mixed')).toHaveLength(9);
});

it('uses exact hourly and intermediate reserves without extending the final observed hour', () => {
  const { data, g, pools } = inputs();
  const tape = cohortTape(data, g, quarter);
  expect(tape).toMatchObject({ start, step: HOUR / 4, depth: 50, haircut: 25, sellRate: units('0.3') });
  expect(tape.books).toHaveLength(1341);
  expect(tape.books[3]).toEqual({ x: x + 2700000n, t });
  expect(tape.books[4]).toEqual({ x, t });
  expect(tape.books.at(-1)).toEqual({ x, t });
  expect(start + (tape.books.length - 1) * tape.step).toBe(last);
  pools.delete(start + HOUR / 4);
  expect(() => cohortTape(data, g, quarter)).toThrow('Missing quarter book');
  expect(cohortTape(data, g, shared).books).toHaveLength(336);
  pools.set(start, [x + 1n, t]);
  expect(() => cohortTape(data, g, quarter)).toThrow();
  g.market.timestamps[PRIOR]++;
  expect(() => cohortTape(data, g, shared)).toThrow();
});

/** A buy, a failed sale, two partial-cycle receipts and a final pending bid. */
function cycle() {
  const a = account({ cash: units('0.09'), fees: units('0.43'), fills: 3, failures: 1, pending: true });
  const orders: Order[] = [];
  const events = [
    ['buy', '1', '1.99', 'filled'],
    ['sell', '1.99', '1.45', 'failed'],
    ['sell', '1', '0.7', 'filled'],
    ['sell', '0.99', '0.8', 'filled'],
    ['buy', '1', '1.99', 'pending'],
  ] as const;
  for (const [i, [side, input, output, status]] of events.entries()) {
    const at = last - (8 - 2 * i) * HOUR;
    const r = { side, quotedAt: at, decisionAt: at, timestamp: at + HOUR, fee: '0.1' };
    orders.push({
      wallet: 0,
      side,
      quotedAt: at,
      due: r.timestamp,
      input: String(units(input)),
      minimum: String(units(output)),
      fee: String(units(r.fee)),
      sold: i === 3 ? String(units('1')) : '0',
      quoteX: String(x),
      quoteT: String(t),
      inclusionX: status === 'pending' ? '' : String(x),
      inclusionT: status === 'pending' ? '' : String(t),
      output: status === 'filled' ? String(units(output)) : null,
      status,
      collision: false,
      collisionMiss: false,
    });
    if (status === 'filled')
      a.fills.push({
        ...r,
        input: side === 'buy' ? '1.01' : input,
        output,
        swapFeeXor: '0.01',
        price: '1',
        pnlPercent: '0',
        impactPercent: '0',
        ...(i === 2 && { partial: true as const }),
      });
    if (status === 'failed') a.failedFills!.push({ ...r, reason: 'slippage' });
  }
  return { a, orders };
}

it('reconciles net pool input, failed fees, partial inventory and pending signatures exactly once', () => {
  const { a, orders } = cycle();
  const before = structuredClone({ a, orders });
  expect(reconcileWallet(a, orders, last)).toEqual({ cycles: 1, failedBuys: 0, failedSales: 1 });
  expect({ a, orders }).toEqual(before);
  const pending = account({ pending: true });
  expect(reconcileWallet(pending, orders.slice(-1), last)).toEqual({ cycles: 0, failedBuys: 0, failedSales: 0 });
});

it('rejects changes to signed terms, settlement chronology, partial status and account totals', () => {
  const edits: ((v: ReturnType<typeof cycle>) => void)[] = [
    ({ orders }) => {
      orders[0].input = String(units('1.01'));
    },
    ({ orders }) => {
      orders[2].minimum = String(units('0.700000000000000001'));
    },
    ({ orders }) => {
      orders[3].output = '1';
    },
    ({ orders }) => {
      orders[3].fee = '0';
    },
    ({ orders }) => {
      orders[2].quotedAt = orders[1].due;
    },
    ({ orders }) => {
      orders[4].due = last;
    },
    ({ orders }) => {
      orders[4].output = '1';
    },
    ({ orders }) => {
      orders.pop();
    },
    ({ a }) => {
      a.failedFills![0].reason = 'failed';
    },
    ({ a }) => {
      delete a.fills[1].partial;
    },
    ({ a }) => {
      delete a.fills[2].swapFeeXor;
    },
    ({ a }) => {
      a.result.fees++;
    },
    ({ a }) => {
      a.result.cash--;
    },
    ({ a }) => {
      a.result.unsold = true;
    },
    ({ a }) => {
      a.result.failures++;
    },
  ];
  for (const edit of edits) {
    const value = cycle();
    edit(value);
    expect(() => reconcileWallet(value.a, value.orders, last)).toThrow();
  }
});

it('counts competing paid failures as active, and restores the original wallet IDs on separate books', () => {
  const { data, g } = inputs();
  const result = cohortGrant(bid, data, g, shared, 'sync', new GrantHistory());
  expect(result.traces.map((r) => r.status)).toEqual(['filled', 'failed', 'failed', 'failed', 'failed']);
  expect(result.rows.filter((r) => r.open)).toHaveLength(1);
  for (const row of result.rows.filter((r) => !r.open)) {
    expect(row).toMatchObject({
      accepted: true,
      failedBuys: 1,
      failedSales: 0,
      fills: 0,
      cashXor: '-0.1',
      feesXor: '0.1',
      collisions: 1,
      collisionMisses: 1,
      pending: false,
    });
  }
  const isolated = schedules.find((s) => s.isolated && s.depth === 100)!;
  const separate = cohortGrant(bid, data, g, isolated, 'spread', new GrantHistory());
  expect(separate.traces.map((r) => r.wallet)).toEqual([0, 1, 2, 3, 4]);
  for (const row of separate.rows) {
    expect(row).toMatchObject({ open: true, failures: 0, collisions: 0, fills: 1, cashXor: '-1.11', feesXor: '0.11' });
  }
});

it('retains refused grants in each calendar and limits quarter studies to the latest grant', () => {
  const { data, g } = inputs();
  const refused = (phase: number, hours: number): Grant => ({
    ...g,
    phase,
    startMs: g.startMs - hours * HOUR,
    check: { rejection: 'insufficient-history-depth' },
  });
  data.grants.unshift(refused(0, HOURS), refused(1, 24));
  const primary = cohortStudy(bid, data, shared);
  expect(primary.summary.baseline).toMatchObject({
    grants: 2,
    refusedGrants: 1,
    acceptedGrants: 1,
    accepted: 5,
    refused: 5,
    active: 5,
    idle: 0,
    feeOnly: 4,
    filledWallets: 1,
    collisions: 4,
    collisionMisses: 4,
  });
  expect(primary.sync[0].traces).toEqual([]);
  expect(primary.sync[0].rows.every((r) => !r.accepted && r.cashXor === '0' && r.feesXor === '0')).toBe(true);
  const idle: WalletLedger = function* (market, _strategy, from) {
    yield { kind: 'quote', at: market.timestamps[from] };
    return account();
  };
  const daily = cohortStudy(
    idle,
    data,
    schedules.find((s) => s.calendar === 'daily')!
  );
  expect(daily.summary.candidate).toMatchObject({ grants: 3, refused: 10, active: 0, idle: 5 });
  const recent = cohortStudy(idle, data, quarter);
  expect(recent.summary.baseline).toMatchObject({ grants: 1, refused: 0, idle: 5 });
  expect(recent.sync[0].startMs).toBe(g.startMs);
  expect(recent.spread[0].startMs).toBe(g.startMs);
  expect(io.readFileSync).not.toHaveBeenCalled();
});

it('keeps grant history separate by wallet, arm and schedule', () => {
  const { data, g } = inputs();
  const history = new GrantHistory();
  const first = cohortGrant(bid, data, g, shared, 'sync', history);
  const next = {
    ...g,
    startMs: g.startMs + HOURS * HOUR,
    market: { ...g.market, timestamps: g.market.timestamps.map((v) => v + HOURS * HOUR) },
  };
  const observed: unknown[] = [];
  const collect: WalletLedger = function* (...args) {
    const options = args[7] as { bidObservations?: unknown };
    observed.push(options.bidObservations);
    yield { kind: 'quote', at: args[0].timestamps[args[2]] };
    return account();
  };
  cohortGrant(collect, data, next, shared, 'sync', history);
  expect(observed).toEqual(
    first.rows.map((r) => [
      {
        headAt: start + HOUR,
        includedAt: start + HOUR,
        knownAt: start + 2 * HOUR,
        failed: !!r.failures,
      },
    ])
  );
  cohortGrant(collect, data, next, shared, 'spread', history);
  cohortGrant(collect, data, next, { ...shared, name: 'separate-history' }, 'sync', history);
  expect(observed.slice(5)).toEqual(Array.from({ length: 10 }, () => []));
  expect(() => cohortGrant(collect, data, next, shared, 'sync', history)).toThrow('Overlapping grants');
});

it('keeps a delayed final-hour submission pending without charging a fee or recording a failure', () => {
  const { data, g } = inputs();
  const hour = schedules.find((s) => s.name === 'primary-5-hour-100-50-17-shared')!;
  const pending: WalletLedger = function* (): ReturnType<WalletLedger> {
    yield { kind: 'quote', at: last };
    const receipt = yield {
      kind: 'order',
      at: last,
      side: 'buy',
      input: units('1'),
      minimum: units('1.99'),
      fee: units('0.1'),
      sold: 0n,
    };
    expect(receipt).toBeUndefined();
    return account({ pending: true });
  };
  const result = cohortGrant(pending, data, g, hour, 'sync', new GrantHistory());
  expect(result.traces).toHaveLength(5);
  for (const r of result.traces)
    expect(r).toMatchObject({ due: last + HOUR, status: 'pending', output: null, collision: false });
  for (const r of result.rows)
    expect(r).toMatchObject({ cashXor: '0', feesXor: '0', fills: 0, failures: 0, pending: true });
});

/** A single prior account with a paid failed bid and a second pending order. */
function solo(): WalletRow {
  return {
    arm: 'sync',
    scenario: 'prior',
    panel: 'recent',
    phase: 0,
    startMs: start,
    wallet: 0,
    accepted: true,
    cashXor: '-0.1',
    markedXor: '-0.1',
    feesXor: '0.1',
    drawdownBps: 100,
    fills: 0,
    failures: 1,
    open: false,
    pending: true,
    cycles: 0,
    failedBuys: 1,
    failedSales: 0,
    collisions: 0,
    collisionMisses: 0,
  };
}

it('matches all nine solo controls in memory while ignoring the other arm and calendar phases', () => {
  const controls = schedules.filter((s) => s.users === 1 && s.profile !== 'mixed');
  const labels = [
    'direct',
    'delay',
    'half',
    'delayHalf',
    'quote0lag0',
    'quote0lag15',
    'quote0lag30',
    'quote0lag45',
    'quote0lag60',
  ];
  const row = solo(),
    time = new Date(start).toISOString(),
    after = new Date(start + HOURS * HOUR).toISOString();
  const refused = {
    ...row,
    startMs: start + HOURS * HOUR,
    accepted: false,
    cashXor: '0',
    markedXor: '0',
    feesXor: '0',
    drawdownBps: 0,
    failures: 0,
    failedBuys: 0,
    pending: false,
  };
  const control = (name: string) =>
    [
      'header',
      [time, 'recent', 0, name, 'control', 'accepted'].join(),
      [time, 'recent', 1, name, 'feecover', 'accepted'].join(),
      [time, 'recent', 0, name, 'feecover', 'accepted', '-0.1', '-0.1', '0.1', 100, 0, 0, false, 1, true].join(),
      [after, 'recent', 0, name, 'feecover', 'refused', 0, 0, 0, 0, 0, 0, false, 0, false].join(),
    ].join('\n');
  expect(checkSolo(shared, [])).toBe(0);
  expect(
    checkSolo(
      schedules.find((s) => s.users === 1 && s.profile === 'mixed')!,
      []
    )
  ).toBe(0);
  expect(io.readFileSync).not.toHaveBeenCalled();
  for (const [i, s] of controls.entries()) {
    io.readFileSync.mockReturnValue(control(labels[i]));
    expect(checkSolo(s, [row, refused])).toBe(2);
    expect(() => checkSolo(s, [row])).toThrow();
    expect(() => checkSolo(s, [refused, row])).toThrow();
    for (const delta of [
      { pending: false },
      { feesXor: '0' },
      { arm: 'spread' },
      { drawdownBps: 99 },
      { cashXor: '-0.100000000000000001' },
    ]) {
      expect(() => checkSolo(s, [{ ...row, ...delta }, refused])).toThrow();
    }
  }
  expect(io.readFileSync).toHaveBeenCalledWith('docs/reports/smart-feecover/feecover/grants.csv', 'utf8');
});

it('rejects malformed partitions before dispatch and writes a whole schedule per selected shard', () => {
  for (const [part, count] of [
    [0, 0],
    [0, 82],
    [1, 1],
    [-1, 1],
    [0.5, 1],
    [0, 1.5],
  ])
    expect(() => runCohort('virtual', part, count)).toThrow();
  expect(io.mkdirSync).not.toHaveBeenCalled();
  expect(io.panels).not.toHaveBeenCalled();
  io.panels.mockReturnValue(inputs().data);
  io.ledger.mockImplementation((work) => work(bid));
  runCohort('virtual', schedules.indexOf(shared), schedules.length);
  expect(io.writeFileSync).toHaveBeenCalledTimes(1);
  const [path, text, options] = io.writeFileSync.mock.calls[0];
  expect(path).toBe('virtual/' + shared.name + '.json');
  expect(options).toEqual({ flag: 'wx' });
  const result = JSON.parse(text);
  expect(result.schedule).toEqual(shared);
  for (const arm of ['sync', 'spread']) expect(result[arm][0].rows).toHaveLength(shared.users);
});
