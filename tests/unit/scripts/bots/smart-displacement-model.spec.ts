// @vitest-environment node
/** All orders, balances and timestamps in these tests are synthetic. */
import { expect, it, vi } from 'vitest';
import {
  blockedValue,
  displacementForecast,
  displacementHistory,
  pastGroup,
  replayRecovery,
  type Proposal,
} from '../../../../scripts/bots/smart-displacement-model';
import { HOUR, HOURS, units } from '../../../../scripts/bots/smart-validation-replay';

vi.mock('../../../../scripts/bots/super-smart-compare', () => ({}));
vi.mock('../../../../scripts/bots/super-smart-forward', () => ({}));
vi.mock('@/features/bot-trading/quant-loop', () => ({}));
vi.mock('@/features/bot-trading/quant-studio', () => ({}));
vi.mock('@/features/bot-trading/quote-target', () => ({}));

type Grant = Parameters<typeof pastGroup>[0];
type Order = Grant['traces'][number];
type Past = ReturnType<typeof pastGroup>;
type Lot = Past['wallets'][number];
const duration = HOURS * HOUR,
  last = duration - HOUR;
const q: Proposal = { elapsedMs: 2 * HOUR, estimateMs: 5000, input: 100n, minimum: 50n, x: 2000n, t: 1000n, fee: 2n };

/** Sign a purchase for 50 inventory units or sell a specified part of that lot. */
function order(at: number, sale?: bigint, amount = 50n): Order {
  return {
    wallet: 0,
    side: sale === undefined ? 'buy' : 'sell',
    quotedAt: at,
    due: at + 5000,
    status: 'filled',
    input: String(sale === undefined ? 100n : amount),
    minimum: sale === undefined ? '50' : '1',
    output: String(sale ?? 50n),
    fee: '2',
    sold: '0',
    quoteX: '2000',
    quoteT: '1000',
    inclusionX: '2000',
    inclusionT: '1000',
    collision: false,
    collisionMiss: false,
  };
}

/** First round trip has a default profit of ten base units after two fees. */
function lot(credit = 114n, at = q.elapsedMs, value = 0n): Lot {
  return { buy: order(at), sales: [order(at + HOUR, credit)], at, value };
}

/** One observation per complete grant regardless of the number of signing wallets. */
function history(...groups: Lot[][]): Past[] {
  return groups.map((wallets, i) => ({ startMs: i * duration, users: 5, wallets }));
}

/** Build only the grant fields used for extracting historical first lots. */
function grant(startMs: number, traces: Order[] = []): Grant {
  const rows = Array.from({ length: 5 }, (_, wallet) => ({
    scenario: 'test',
    arm: 'spaced',
    panel: 'older',
    phase: 2,
    startMs,
    wallet,
    accepted: true,
    cashXor: wallet ? '-1' : '1.000000000000000001',
    feesXor: '0',
    markedXor: '0',
    drawdownBps: 0,
    fills: 0,
    failures: 0,
    open: false,
    pending: false,
    cycles: 0,
    failedBuys: 0,
    failedSales: 0,
    collisions: 0,
    collisionMisses: 0,
  }));
  return { startMs, rows, traces };
}

/** Supply the reference calendar without invoking market adapters. */
function control(...outcomes: Grant[]): Parameters<typeof displacementHistory>[0] {
  return {
    policy: 'guard',
    arm: 'regime',
    mode: 'active',
    checks: [],
    denials: [],
    replay: {
      schedule: {
        name: 'test',
        calendar: 'primary',
        users: 5,
        profile: 'mixed',
        seed: 17,
        depth: 50,
        haircut: 50,
        isolated: false,
        primary: true,
      },
      carry: false,
      mode: 'spaced',
      logs: [],
      outcomes,
      decisions: { offers: 0, watched: 0, compared: 0, confirmed: 0, admittedAfterConfirmation: 0 },
    },
  };
}

it('extracts the first lot only, retaining missed attempts and whole-wallet upside to one codec unit', () => {
  const a = lot(114n, duration + 1000),
    b = lot(200n, duration + 2 * HOUR);
  const failed: Order = { ...a.buy, wallet: 1, status: 'failed', output: null };
  const g = grant(duration, [a.buy, failed, ...a.sales, b.buy, ...b.sales]);
  expect(pastGroup(g).wallets).toEqual([
    { ...a, at: 1000, value: units('1') + 1n },
    { buy: failed, sales: [], at: 1000, value: 0n },
  ]);
  g.traces.shift();
  expect(() => pastGroup(g)).toThrow();
});

it('excludes other phases, panels, refusals and incomplete grants before reading their outcomes', () => {
  const earlier = grant(0),
    prior = grant(duration);
  const other = grant(0),
    refused = grant(0),
    adjacent = grant(0);
  other.rows[0].panel = 'recent';
  refused.rows[0].accepted = false;
  adjacent.rows[0].phase++;
  for (const g of [other, refused, adjacent])
    Object.defineProperty(g, 'traces', {
      get() {
        throw Error('unrelated grant');
      },
    });
  const future = grant(duration + 1);
  Object.defineProperty(future, 'rows', {
    get() {
      throw Error('unfinished grant');
    },
  });
  const scope = { panel: 'older', phase: 2, startMs: 2 * duration };
  expect(displacementHistory(control(earlier, other, refused, adjacent, prior, future), scope)).toEqual(
    history([], [])
  );
  expect(() => displacementHistory(control(earlier, grant(duration - 1)), scope)).toThrow();
  expect(() => displacementHistory(control(prior, prior), scope)).toThrow();
});

it('transfers spot-normalized proceeds once across partial sales and bills every confirmed retry fee', () => {
  const w = lot();
  const credit = 10000000000000000001n;
  w.sales = [
    order(3 * HOUR, 1n, 20n),
    { ...order(4 * HOUR, 0n, 30n), status: 'failed', output: null },
    order(5 * HOUR, credit, 30n),
  ];
  const result = replayRecovery({ ...q, minimum: 25n, x: 4000n, t: 3000n }, w);
  expect(result).toMatchObject({
    closed: true,
    open: false,
    failedSales: 1,
    network: 8n,
    cash: (credit + 1n) / 3n - 108n,
    busyMs: 3 * HOUR + 5000,
  });
});

it('preserves slower receipts, stretches faster ones, and credits only through the last close inclusive', () => {
  const w = lot();
  w.buy.due = w.buy.quotedAt + 30000;
  const sale = order(w.buy.due + 24 * HOUR, 114n);
  w.sales = [sale];
  const expected = 24 * HOUR + 30000 + 15000;
  const proposal = { ...q, estimateMs: 15000, elapsedMs: last - expected };
  expect(replayRecovery(proposal, w)).toMatchObject({
    closed: true,
    cash: 10n,
    network: 4n,
    buyMs: 30000,
    busyMs: expected,
  });
  expect(replayRecovery({ ...proposal, elapsedMs: proposal.elapsedMs + 1 }, w)).toMatchObject({
    closed: false,
    open: true,
    cash: -102n,
    network: 2n,
    busyMs: expected - 1,
  });
  expect(replayRecovery({ ...proposal, elapsedMs: 0, estimateMs: HOUR }, w).busyMs).toBe(26 * HOUR);
});

it('charges a paid buy miss once and leaves an unresolved partial lot occupied without billing the remainder', () => {
  const w = lot();
  w.buy = { ...w.buy, status: 'failed', output: null };
  w.sales = [];
  expect(replayRecovery(q, w)).toMatchObject({
    failedBuy: true,
    closed: false,
    open: false,
    busyMs: 5000,
    cash: -2n,
    network: 2n,
  });
  const split = lot();
  split.sales = [order(3 * HOUR, 40n, 20n), { ...order(4 * HOUR, 80n, 30n), status: 'pending', output: null }];
  expect(replayRecovery(q, split)).toMatchObject({ open: true, cash: -64n, network: 4n, busyMs: last - q.elapsedMs });
});

it('rejects invalid horizons, estimates, overlapping orders, excess sales, and fee drift', () => {
  const w = lot();
  for (const change of [
    { elapsedMs: last - 24 * HOUR },
    { estimateMs: HOUR + 1 },
    { estimateMs: 0 },
    { fee: 3n },
    { minimum: 0n },
  ])
    expect(() => replayRecovery({ ...q, ...change }, w)).toThrow();
  for (const sale of [order(w.buy.due, 100n), order(3 * HOUR, 100n, 51n), { ...order(3 * HOUR, 100n), fee: '3' }])
    expect(() => replayRecovery(q, { ...w, sales: [sale] })).toThrow();
});

it('releases shared buy capacity and individual inventory exactly at their respective receipts', () => {
  const ages = [0, 4999, 5000, 5999, 6000];
  const [group] = history(ages.map((age, i) => lot(114n, q.elapsedMs + age, BigInt(i + 1))));
  // Returned cost is in fifths of a base unit for this group.
  expect(blockedValue(group, q.elapsedMs, 5000, 6000)).toBe(5n * (1n + 2n) + 3n + 4n);
  expect(blockedValue(group, q.elapsedMs, 5000, 5000)).toBe(5n * (1n + 2n));
  expect(() => blockedValue(group, q.elapsedMs + 1, 5000, 6000)).toThrow();
  expect(() => blockedValue(group, q.elapsedMs, 5000, 4999)).toThrow();
});

it('requires two grants and a strict grant-weighted recovery majority irrespective of signing counts', () => {
  const many = Array.from({ length: 5 }, () => lot());
  expect(displacementForecast(q, [])).toMatchObject({
    reason: 'history',
    cash: null,
    displaced: null,
    latestEnd: null,
  });
  expect(displacementForecast(q, history(many, []))).toMatchObject({ donors: 1, atRisk: 2, reason: 'history' });
  const flat = lot(104n);
  expect(displacementForecast(q, history(many, [flat]))).toMatchObject({
    donors: 2,
    recoveryBps: 5000,
    latestEnd: 2 * duration,
    reason: 'recovery',
    cash: '5',
  });
  const stranded = { ...lot(), sales: [] };
  expect(displacementForecast(q, history(many, [lot()], [stranded]))).toMatchObject({
    recoveryBps: 6666,
    openBps: 3333,
    feeReason: 'cash',
    reason: 'cash',
    cash: '-27',
  });
});

it('conditions opportunity cost on still-unsigned groups including zero-cost idle observations', () => {
  const prior = lot(114n, q.elapsedMs - 1, 100000n);
  const exact = lot(114n, q.elapsedMs, 10n);
  expect(displacementForecast(q, history([prior], [prior]))).toMatchObject({
    donors: 2,
    atRisk: 0,
    feeReason: 'enter',
    reason: 'unsupported',
    displaced: null,
    increment: null,
  });
  expect(displacementForecast(q, history([prior], [exact]))).toMatchObject({
    atRisk: 1,
    feeReason: 'enter',
    reason: 'displaced',
    cash: '10',
    displaced: '10',
    increment: '0',
  });
  expect(displacementForecast(q, history([prior], [exact], []))).toMatchObject({
    atRisk: 2,
    reason: 'enter',
    cash: '10',
    displaced: '5',
    increment: '5',
  });
});

it('compares exact projected opportunity costs even when reported means truncate to equal values', () => {
  const afterBuy = lot(114n, q.elapsedMs + 5000, 49n);
  const other = lot(113n, q.elapsedMs + 5000, 45n);
  const forecast = () => displacementForecast(q, history([afterBuy], [other]));
  expect(forecast()).toMatchObject({ cash: '9', displaced: '9', increment: '0', reason: 'enter' });
  afterBuy.value = 50n;
  expect(forecast().reason).toBe('displaced');
});

it('tracks failed buys and retries separately in the empirical projection', () => {
  const miss = lot();
  miss.buy = { ...miss.buy, status: 'failed', output: null };
  miss.sales = [];
  const retried = lot();
  retried.sales.unshift({ ...order(miss.buy.due + 5000, 0n), status: 'failed', output: null });
  expect(displacementForecast(q, history([miss, retried], [lot()]))).toMatchObject({
    failedBuyBps: 2500,
    saleFailuresPer10000: 2500,
    recoveryBps: 7500,
    cash: '6',
    network: '4',
    feeReason: 'enter',
    reason: 'enter',
  });
});
