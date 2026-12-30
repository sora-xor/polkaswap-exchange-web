// @vitest-environment node
/** Synthetic signatures and receipts only. No market fixture or stored replay. */
import { expect, it, vi } from 'vitest';
import {
  firstCycle,
  opportunities,
  probabilityScore,
  purchaseScores,
} from '../../../../scripts/bots/smart-first-group-scores';
import type { FirstProbe, firstTrial } from '../../../../scripts/bots/smart-first-group-study';
import { HOUR, units } from '../../../../scripts/bots/smart-validation-replay';

vi.mock('../../../../scripts/bots/super-smart-compare', () => ({}));
vi.mock('../../../../scripts/bots/super-smart-forward', () => ({}));
vi.mock('@/features/bot-trading/quant-loop', () => ({}));
vi.mock('@/features/bot-trading/quant-studio', () => ({}));
vi.mock('@/features/bot-trading/quote-target', () => ({}));

type Arm = ReturnType<typeof firstTrial>;
type Grant = Arm['trial']['replay']['outcomes'][number];
type Trace = Grant['traces'][number];
const start = 12 * HOUR;
const fee = String(units('0.01'));

/** One gross XOR buys 50 inventory units. The two depths predict distinct payoffs. */
function probe(startMs = start, action: FirstProbe['action'] = 'pass', added = true): FirstProbe {
  const full = {
    winBps: 7500,
    missBps: 1250,
    openBps: 0,
    failuresPer10000: 0,
    failedSaleFees: '0',
    cash: String(units('0.08')),
    trimmed: '1',
    debit: '0',
    laterCash: '0',
    laterSignedBps: 0,
    wait: '0',
    reason: 'enter',
  } as const;
  return {
    startMs,
    at: startMs + HOUR,
    wallet: 0,
    input: String(units('1')),
    minimum: '50',
    fee,
    quoteX: '150',
    quoteT: '100',
    estimateMs: 5000,
    action,
    added,
    forecast: {
      paths: 4,
      history: { groups: 2, signed: 0, probability: 0.25 },
      full,
      half: { ...full, winBps: 6250, cash: String(units('0.03')) },
      enter: true,
    },
  };
}

/** Receipt amounts are in input/output codec units. The buy input excludes the pool fee. */
function order(at: number, status: Trace['status'] = 'filled', sale?: { size: number; cash: string }): Trace {
  return {
    quotedAt: at,
    due: at + 5000,
    status,
    wallet: 0,
    side: sale ? 'sell' : 'buy',
    input: sale ? String(sale.size) : String(units('0.994')),
    minimum: '1',
    fee,
    sold: '0',
    quoteX: '150',
    quoteT: '100',
    inclusionX: '150',
    inclusionT: '100',
    output: status === 'filled' ? (sale ? String(units(sale.cash)) : '50') : null,
    collision: false,
    collisionMiss: false,
  };
}

/** Approval and event traces suffice for the first-cycle scorer. */
function grant(startMs: number, traces: Trace[] = [], accepted = true): Grant {
  return {
    startMs,
    traces,
    rows: Array.from({ length: 5 }, (_, wallet) => ({
      wallet,
      startMs,
      accepted,
      scenario: 'test',
      arm: 'spaced',
      panel: 'older',
      phase: 0,
      cashXor: '0',
      markedXor: '0',
      feesXor: '0',
      drawdownBps: 0,
      fills: 0,
      failures: 0,
      cycles: 0,
      failedBuys: 0,
      failedSales: 0,
      pending: false,
      open: false,
      collisions: 0,
      collisionMisses: 0,
    })),
  };
}

/** Assemble one aligned synthetic calendar without invoking the market engine. */
function arm(outcomes: Grant[], probes: FirstProbe[] = [], depth: 50 | 100 = 100): Arm {
  return {
    probes,
    trial: {
      policy: 'guard',
      mode: 'active',
      arm: 'regime',
      checks: [],
      denials: [],
      replay: {
        schedule: {
          name: 'test',
          calendar: 'primary',
          users: 5,
          profile: 'mixed',
          seed: 17,
          depth,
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
    },
  };
}

it('charges all included fees through a split liquidation, ignoring peers and subsequent cycles', () => {
  const p = probe();
  const g = grant(start, [
    { ...order(p.at, 'failed'), wallet: 1 },
    order(p.at),
    order(p.at + HOUR, 'filled', { size: 20, cash: '0.4' }),
    order(p.at + 2 * HOUR, 'failed', { size: 30, cash: '0' }),
    order(p.at + 3 * HOUR, 'filled', { size: 30, cash: '0.640000000000000001' }),
    order(p.at + 4 * HOUR, 'failed'),
  ]);
  expect(firstCycle(p, g)).toMatchObject({ cash: 1n, positive: true, open: false, failedSales: 1 });
  // These gross inputs produce the same rounded pool input.
  expect(firstCycle({ ...p, input: String(units('1') + 1n) }, g)).toMatchObject({
    cash: 0n,
    nonpositive: true,
    positive: false,
  });
  expect(() => firstCycle({ ...p, added: false }, g)).toThrow();
  expect(() => firstCycle({ ...p, input: String(units('2')) }, g)).toThrow();
});

it('distinguishes a paid buy miss from pending buys and unsold inventory', () => {
  const p = probe();
  const cycle = (...traces: Trace[]) => firstCycle(p, grant(start, traces));
  expect(cycle(order(p.at, 'failed'), order(p.at + HOUR))).toMatchObject({
    failed: true,
    filled: false,
    pending: false,
    cash: -BigInt(fee),
  });
  expect(cycle(order(p.at, 'pending'))).toMatchObject({ pending: true, failed: false, open: false, cash: 0n });
  expect(cycle(order(p.at), order(p.at + HOUR, 'pending', { size: 50, cash: '1.2' }))).toMatchObject({
    open: true,
    positive: false,
    nonpositive: false,
    failedSales: 0,
    cash: units('-1.01'),
  });
});

it('deletes all replicas of the strongest start together when scoring probability error', () => {
  const good = { startMs: start, probability: 1, event: true };
  expect(probabilityScore([])).toBeNull();
  expect(probabilityScore([good, good])?.worstWithoutStart).toBeNull();
  expect(
    probabilityScore([
      good,
      good,
      { ...good, startMs: start + 1, event: false },
      { ...good, startMs: start + 2, probability: 0.5 },
    ])
  ).toEqual({
    count: 4,
    dates: 3,
    events: 3,
    mean: 0.875,
    brier: 0.3125,
    worstWithoutStart: 0.625,
  });
});

it('counts approved groups separately from forecast hours and scores only their first quote', () => {
  const pass = probe(start, 'pass', false),
    watch = probe(start, 'watch', false),
    later = probe(start + 1, 'watch', false);
  pass.forecast.enter = false;
  pass.forecast.full.reason = 'inventory';
  pass.forecast.half.reason = 'profit';
  watch.at += HOUR;
  watch.forecast.history.probability = 0.5;
  later.forecast.history.probability = 0.75;
  const score = opportunities([
    arm(
      [
        grant(start),
        grant(start + 1, [order(later.at + HOUR, 'failed')]),
        grant(start + 2),
        grant(start + 3, [], false),
      ],
      [pass, watch, later]
    ),
  ]);
  expect(score.idle).toMatchObject({
    groups: 2,
    withProbe: 1,
    withPass: 1,
    withWatch: 1,
    withEntry: 1,
    hours: 2,
    pass: 1,
    watch: 1,
    profit: 1,
    inventory: 0,
    enter: 1,
  });
  expect(score.trading).toMatchObject({ groups: 1, hours: 1, watch: 1 });
  expect(score.laterSignature).toMatchObject({ count: 2, events: 1, mean: 0.5, brier: 0.0625 });
});

it('attributes only added orders by baseline activity and receipt depth, excluding pending buys from fill scoring', () => {
  const pass = probe(),
    watch = probe(start + 1, 'watch'),
    pending = probe(start + 2);
  watch.forecast.enter = false;
  watch.forecast.half.reason = 'wait';
  const control = arm([grant(start), grant(start + 1), grant(start + 2, [order(pending.at, 'failed')])]).trial;
  const action = arm(
    [
      grant(start, [order(pass.at), order(pass.at + HOUR, 'filled', { size: 50, cash: '1.12' })]),
      grant(start + 1, [order(watch.at, 'failed')]),
      grant(start + 2, [order(pending.at, 'pending')]),
    ],
    [probe(start, 'watch', false), pass, watch, pending]
  );
  const result = purchaseScores([{ control, action }]);
  expect(result.all).toMatchObject({
    orders: 3,
    dates: 3,
    clearedModel: 2,
    filled: 1,
    failed: 1,
    pending: 1,
    positive: 1,
    cashXor: '0.09',
    forecastCashXor: '0.24',
    fill: { count: 2, events: 1, mean: 0.875 },
  });
  expect(result.idlePass).toMatchObject({ orders: 1, positive: 1, cashXor: '0.1', profitable: { mean: 0.75 } });
  expect(result.idleWatch).toMatchObject({ orders: 1, failed: 1, clearedModel: 0, cashXor: '-0.01' });
  expect(result.trading).toMatchObject({ orders: 1, pending: 1, fill: null });
  action.trial.replay.schedule.depth = 50;
  expect(purchaseScores([{ control, action }]).idle).toMatchObject({
    orders: 2,
    forecastCashXor: '0.06',
    profitable: { mean: 0.625 },
  });
});
