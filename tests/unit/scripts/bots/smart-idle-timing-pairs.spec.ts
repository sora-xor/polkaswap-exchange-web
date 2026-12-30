// @vitest-environment node
/** Synthetic quotes, delayed submissions and group balances only. */
import { expect, it, vi } from 'vitest';
import type { FirstProbe, firstTrial } from '../../../../scripts/bots/smart-first-group-study';
import { timingPairs } from '../../../../scripts/bots/smart-idle-timing-pairs';
import { HOUR, HOURS } from '../../../../scripts/bots/smart-validation-replay';

vi.mock('../../../../scripts/bots/super-smart-compare', () => ({}));
vi.mock('../../../../scripts/bots/super-smart-forward', () => ({}));
vi.mock('@/features/bot-trading/quant-loop', () => ({}));
vi.mock('@/features/bot-trading/quant-studio', () => ({}));
vi.mock('@/features/bot-trading/quote-target', () => ({}));

type Arm = ReturnType<typeof firstTrial>;
type Order = Arm['trial']['replay']['outcomes'][number]['traces'][number];

/** Keep forecasts deliberately identical across different physical quotes. */
function probe(startMs: number, added = true, at = startMs + HOUR / 5, wallet = 0): FirstProbe {
  const depth = {
    winBps: 0,
    missBps: 0,
    openBps: 0,
    failuresPer10000: 0,
    failedSaleFees: '0',
    cash: '0',
    trimmed: '0',
    debit: '0',
    laterCash: '0',
    laterSignedBps: 0,
    wait: '0',
    reason: 'profit',
  } as const;
  return {
    startMs,
    at,
    wallet,
    added,
    action: 'pass',
    input: '1000',
    minimum: '100',
    fee: '1',
    quoteX: '15000',
    quoteT: '20000',
    estimateMs: 5000,
    forecast: {
      paths: 2,
      history: { groups: 0, signed: 0, probability: 0.5 },
      full: depth,
      half: depth,
      enter: false,
    },
  };
}

/** A failed submission still counts as an order. */
function order(quotedAt: number, wallet = 0): Order {
  return {
    quotedAt,
    wallet,
    status: 'failed',
    due: quotedAt + HOUR,
    side: 'buy',
    input: '994',
    minimum: '100',
    fee: '1',
    sold: '0',
    quoteX: '15000',
    quoteT: '20000',
    inclusionX: '15000',
    inclusionT: '20000',
    output: null,
    collision: false,
    collisionMiss: false,
  };
}

/** Isolate one five-wallet approval per schedule with synthetic cash deltas. */
function arm(startMs: number, probes: FirstProbe[] = [], traces: Order[] = [], cash = '0'): Arm {
  const rows = Array.from({ length: 5 }, (_, wallet) => ({
    wallet,
    startMs,
    accepted: true,
    scenario: 'paired',
    arm: 'spaced',
    panel: 'test',
    phase: 0,
    cashXor: wallet ? '0' : cash,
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
  }));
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
          name: 'paired',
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
        outcomes: [{ startMs, traces, rows }],
        decisions: { offers: 0, watched: 0, compared: 0, confirmed: 0, admittedAfterConfirmation: 0 },
      },
    },
  };
}

/** The wait arm defaults to no second opportunity. */
function pair(start: number) {
  const now = probe(start);
  return {
    control: arm(start).trial,
    first: arm(start, [now], [order(now.at)], '-0.01'),
    wait: arm(start, [probe(start, false)]),
    model: arm(start, [probe(start, false)]),
  };
}

it('counts the next signal hour across wallet offsets and compares exact whole-group cash by date', () => {
  const start = 10 * HOUR;
  const p = pair(start),
    q = pair(start),
    r = pair(0);
  const next = probe(start, true, start + HOUR, 1);
  p.wait = arm(start, [probe(start, false), next], [order(next.at, 1)], '-0.01');
  p.wait.trial.replay.outcomes[0].rows[1].cashXor = '0.000000000000000001';
  p.model = p.first;
  q.wait.probes[0].estimateMs++;
  q.wait = { ...q.wait, trial: arm(start, [], [order(start + 3 * HOUR), order(start + HOUR)], '-0.01').trial };
  r.wait = arm(0, [probe(0, false), probe(0, false, 2 * HOUR)], [order(2 * HOUR)], '-0.02');
  const report = timingPairs([p, q, r]);
  expect(report.matched).toMatchObject({
    groups: 3,
    sameLag: 2,
    modelMatched: 3,
    modelTookFirst: 1,
    replacement: 1,
    earlyOrdinary: 1,
    lateOrdinary: 1,
    unsigned: 0,
    meanToOrderMs: (4 * HOUR) / 3 - HOUR / 5,
    meanToOrderOrExpiryMs: (4 * HOUR) / 3 - HOUR / 5,
    firstHigher: 1,
    waitHigher: 1,
    ties: 1,
    firstXor: '-0.03',
    waitXor: '-0.039999999999999999',
    modelXor: '-0.01',
    waitMinusFirstXor: '-0.009999999999999999',
  });
  expect(report.byStart.map((r) => [r.startMs, r.groups, r.waitMinusFirstXor])).toEqual([
    [0, 1, '-0.01'],
    [start, 2, '0.000000000000000001'],
  ]);
  expect(JSON.parse(JSON.stringify(report))).toEqual(report);
});

it('separates divergent and absent probes, censoring only unanswered quotes at expiry', () => {
  const p = pair(0),
    q = pair(0),
    r = pair(0),
    s = pair(0);
  p.wait.probes[0].minimum = '99';
  q.first = arm(0);
  q.wait = arm(0);
  r.model.probes[0].wallet++;
  s.wait = arm(0);
  const report = timingPairs([p, q, r, s]);
  expect(report.matched).toMatchObject({
    groups: 1,
    modelMatched: 0,
    unsigned: 1,
    meanToOrderMs: null,
    meanToOrderOrExpiryMs: HOURS * HOUR - HOUR / 5,
  });
  expect(report.divergent).toMatchObject({ groups: 2, noWaitProbe: 1, unsigned: 1 });
  expect(report.withoutProbe).toMatchObject({ groups: 1, noWaitProbe: 1, unsigned: 0, meanToOrderOrExpiryMs: null });
  expect(report.all).toMatchObject({ groups: 4, matched: 1, ties: 1, waitHigher: 3 });
});

it('ignores refused and already signed control groups and rejects impossible wait orders', () => {
  const p = pair(0),
    q = pair(0);
  p.control.replay.outcomes[0].traces.push(order(HOUR));
  q.control.replay.outcomes[0].rows[0].accepted = false;
  expect(timingPairs([p, q]).all.groups).toBe(0);
  const r = pair(0);
  r.wait.probes.push(probe(0, true, 2 * HOUR));
  expect(() => timingPairs([r])).toThrow();
  r.wait.probes[1].at = HOUR;
  expect(() => timingPairs([r])).toThrow();
  r.wait.trial.replay.outcomes[0].traces.push(order(HOUR));
  expect(timingPairs([r]).matched.replacement).toBe(1);
  r.wait.trial.replay.schedule.seed++;
  expect(() => timingPairs([r])).toThrow();
});
