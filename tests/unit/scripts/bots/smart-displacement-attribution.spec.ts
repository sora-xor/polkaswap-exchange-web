// @vitest-environment node
/** Entirely synthetic grants and receipt streams in base units. */
import { expect, it, vi } from 'vitest';
import { displacementAttribution } from '../../../../scripts/bots/smart-displacement-attribution';
import type { FirstProbe, firstTrial } from '../../../../scripts/bots/smart-first-group-study';
import { HOUR, HOURS, units, xor } from '../../../../scripts/bots/smart-validation-replay';

vi.mock('../../../../scripts/bots/super-smart-compare', () => ({}));
vi.mock('../../../../scripts/bots/super-smart-forward', () => ({}));
vi.mock('@/features/bot-trading/quant-loop', () => ({}));
vi.mock('@/features/bot-trading/quant-studio', () => ({}));
vi.mock('@/features/bot-trading/quote-target', () => ({}));

type Arm = ReturnType<typeof firstTrial>;
type Grant = Arm['trial']['replay']['outcomes'][number];
type Order = Grant['traces'][number];
const last = (HOURS - 1) * HOUR;
const fee = units('0.01');

/** One buy spends a gross XOR and receives 50 inventory units. */
function order(hour: number, sale?: string, status: Order['status'] = 'filled', wallet = 0, size = '50'): Order {
  const buy = sale === undefined;
  return {
    wallet,
    status,
    side: buy ? 'buy' : 'sell',
    quotedAt: hour * HOUR,
    due: hour * HOUR + 5000,
    input: buy ? String(units('0.994')) : size,
    minimum: '1',
    fee: String(fee),
    sold: '0',
    quoteX: '150',
    quoteT: '100',
    inclusionX: '150',
    inclusionT: '100',
    output: status === 'filled' ? (buy ? '50' : String(units(sale))) : null,
    collision: false,
    collisionMiss: false,
  };
}

/** Create the synthetic wallet ledger independently of any first-lot partition. */
function arm(traces: Order[] = [], added = false): Arm {
  const rows = Array.from({ length: 5 }, (_, wallet) => {
    const orders = traces.filter((o) => o.wallet === wallet && o.status !== 'pending');
    const filled = orders.filter((o) => o.status === 'filled');
    const failures = orders.length - filled.length;
    const failedBuys = orders.filter((o) => o.status === 'failed' && o.side === 'buy').length;
    const bought = filled.filter((o) => o.side === 'buy').length;
    const sold = filled.reduce((n, o) => n + (o.side === 'sell' ? BigInt(o.input) : 0n), 0n);
    const cycles = Number(sold / 50n);
    const costs = fee * BigInt(orders.length);
    const cash = filled.reduce((n, o) => n + (o.side === 'sell' ? BigInt(o.output!) : -units('1')), -costs);
    return {
      scenario: 'test',
      arm: 'spaced',
      panel: 'older',
      phase: 0,
      startMs: 0,
      wallet,
      accepted: true,
      cashXor: xor(cash),
      feesXor: xor(costs),
      markedXor: '0',
      drawdownBps: 0,
      fills: filled.length,
      failures,
      failedBuys,
      failedSales: failures - failedBuys,
      cycles,
      open: bought > cycles,
      pending: traces.some((o) => o.wallet === wallet && o.status === 'pending'),
      collisions: 0,
      collisionMisses: 0,
    };
  });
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
  const probe: FirstProbe = {
    startMs: 0,
    at: HOUR,
    wallet: 0,
    input: String(units('1')),
    fee: String(fee),
    minimum: '1',
    quoteX: '150',
    quoteT: '100',
    action: 'pass',
    added,
    estimateMs: 5000,
    forecast: { paths: 1, history: { groups: 0, signed: 0, probability: 0.5 }, full: depth, half: depth, enter: false },
  };
  return {
    probes: added ? [probe] : [],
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
          depth: 50,
          haircut: 50,
          isolated: false,
          primary: true,
        },
        carry: false,
        mode: 'spaced',
        logs: [],
        outcomes: [{ startMs: 0, traces, rows }],
        decisions: { offers: 0, watched: 0, compared: 0, confirmed: 0, admittedAfterConfirmation: 0 },
      },
    },
  };
}

it('isolates the added lot, paid retry, later same-wallet trades and displaced peer cycles to a base unit', () => {
  const control = arm([
    order(2),
    order(3, '1.1'),
    order(4, undefined, 'filled', 1),
    order(5, '1.22', 'filled', 1),
  ]).trial;
  const action = arm(
    [
      order(1),
      order(2, '0.4', 'filled', 0, '20'),
      order(3, '0', 'failed', 0, '30'),
      order(4, '0.640000000000000001', 'filled', 0, '30'),
      order(5, undefined, 'failed'),
    ],
    true
  );
  action.trial.replay.outcomes[0].rows.reverse();
  const report = displacementAttribution([{ control, action }]);
  expect(report.idle.groups).toBe(0);
  expect(report.trading).toEqual(report.all);
  expect(report.all).toMatchObject({
    groups: 1,
    orders: 1,
    closed: 1,
    principalRecovered: 1,
    feesRecovered: 1,
    positive: 1,
    positiveLotAndGroup: 0,
    meanRecoveryMs: 3 * HOUR + 5000,
    failedSales: 1,
    failedBuys: 0,
    beforeNetworkXor: '0.040000000000000001',
    networkFeesXor: '0.04',
    lotXor: '0.000000000000000001',
    sameWalletOtherXor: '-0.09',
    peersXor: '-0.2',
    otherXor: '-0.29',
    spilloverXor: '0',
    lostCycles: 2,
    otherCyclesDelta: -2,
    otherFailuresDelta: 1,
    deltaXor: '-0.289999999999999999',
  });
  expect(JSON.parse(JSON.stringify(report))).toEqual(report);
});

it('distinguishes recovering the principal, repaying both fees and turning a profit at the final included receipt', () => {
  const actions = ['0.99', '1', '1.019999999999999999', '1.02', '1.020000000000000001'].map((sale) => ({
    control: arm().trial,
    action: arm([order(1), { ...order(HOURS - 2, sale), due: last }], true),
  }));
  const report = displacementAttribution(actions);
  expect(report.idle).toMatchObject({
    groups: 5,
    orders: 5,
    closed: 5,
    principalRecovered: 4,
    feesRecovered: 2,
    positive: 1,
    positiveLotAndGroup: 1,
    meanRecoveryMs: last - HOUR,
  });
  expect(report.byStart).toHaveLength(1);
  expect(report.byStart[0]).toMatchObject({ startMs: 0, feesRecovered: 2, deltaXor: report.all.deltaXor });
  actions[0].action.trial.replay.outcomes[0].traces[1].due++;
  expect(() => displacementAttribution(actions)).toThrow();
});

it('charges only confirmed costs on an open partial, failed buy or pending buy', () => {
  const control = arm().trial;
  const partial = arm([order(1), order(2, '0.4', 'filled', 0, '20'), order(HOURS - 1, '1', 'pending', 0, '30')], true);
  const failed = arm([order(1, undefined, 'failed')], true);
  const pending = arm([{ ...order(1, undefined, 'pending'), due: last + 1 }], true);
  const { all } = displacementAttribution([partial, failed, pending].map((action) => ({ control, action })));
  expect(all).toMatchObject({
    orders: 3,
    closed: 0,
    open: 1,
    failedBuys: 1,
    pendingBuys: 1,
    feesRecovered: 0,
    meanRecoveryMs: null,
    beforeNetworkXor: '-0.6',
    networkFeesXor: '0.03',
    lotXor: '-0.63',
    otherFailuresDelta: 0,
  });
});

it('keeps grants without a direct addition separate even when their cash or failures changed', () => {
  const pairs = [
    { control: arm().trial, action: arm([order(1), order(2, '1.12')]) },
    { control: arm([order(1, undefined, 'failed')]).trial, action: arm() },
  ];
  const { all, idle, trading } = displacementAttribution(pairs);
  expect(all).toMatchObject({
    orders: 0,
    otherXor: '0',
    lotXor: '0',
    spilloverXor: '0.11',
    spilloverCyclesDelta: 1,
    spilloverFailuresDelta: -1,
    deltaXor: '0.11',
  });
  expect(idle.spilloverXor).toBe('0.1');
  expect(trading.spilloverXor).toBe('0.01');
});

it('rejects duplicate or unmatched additions before reporting a gain', () => {
  const control = arm().trial;
  const action = arm([order(1)], true);
  const check = () => displacementAttribution([{ control, action }]);
  action.probes.push(action.probes[0]);
  expect(check).toThrow();
  action.probes.pop();
  action.probes[0].startMs++;
  expect(check).toThrow();
});
