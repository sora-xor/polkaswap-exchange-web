// @vitest-environment node
/** Synthetic order counts only. No stored sessions or market history. */
import { expect, it, vi } from 'vitest';
import type { WalletRow } from '../../../../scripts/bots/smart-cohort-metrics';
import { firstGroups } from '../../../../scripts/bots/smart-first-group-metrics';
import type { queueStudy } from '../../../../scripts/bots/smart-queue-study';

vi.mock('../../../../scripts/bots/super-smart-compare', () => ({}));
vi.mock('../../../../scripts/bots/super-smart-forward', () => ({}));
vi.mock('@/features/bot-trading/quant-loop', () => ({}));
vi.mock('@/features/bot-trading/quant-studio', () => ({}));
vi.mock('@/features/bot-trading/quote-target', () => ({}));

type Trial = ReturnType<typeof queueStudy>;
type Grant = Trial['replay']['outcomes'][number];

/** All starts except the last are approved. */
function trial(users: 5 | 10 = 5): Trial {
  const name = 'group-' + users;
  return {
    policy: 'guard',
    denials: [],
    replay: {
      schedule: {
        name,
        calendar: 'primary',
        users,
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
      outcomes: [1, 2, 3, 4].map((startMs) => ({
        startMs,
        traces: [],
        rows: Array.from({ length: users }, (_, wallet): WalletRow => ({
          scenario: name,
          arm: 'spaced',
          panel: 'older',
          phase: 0,
          startMs,
          wallet,
          accepted: startMs !== 4,
          cashXor: '0',
          markedXor: '0',
          feesXor: '0',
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
        })),
      })),
      decisions: { offers: 0, watched: 0, compared: 0, confirmed: 0, admittedAfterConfirmation: 0 },
    },
  };
}

/** Attach signed receipts to an otherwise untouched synthetic wallet. */
function submit(g: Grant, wallet: number, kind: 'failed' | 'pending' | 'cycle' | 'open', cashXor = '0') {
  const status = kind === 'failed' || kind === 'pending' ? kind : 'filled';
  const count = kind === 'cycle' ? 2 : 1;
  for (let i = 0; i < count; i++)
    g.traces.push({
      wallet,
      status,
      quotedAt: i,
      due: i + 1,
      side: i ? 'sell' : 'buy',
      input: '1',
      minimum: '1',
      fee: '1',
      sold: '0',
      quoteX: '2',
      quoteT: '2',
      inclusionX: '2',
      inclusionT: '2',
      output: status === 'filled' ? '1' : null,
      collision: false,
      collisionMiss: false,
    });
  Object.assign(g.rows[wallet], {
    fills: status === 'filled' ? count : 0,
    failures: Number(kind === 'failed'),
    failedBuys: Number(kind === 'failed'),
    open: kind === 'open',
    pending: kind === 'pending',
    cycles: Number(kind === 'cycle'),
    cashXor,
    feesXor: kind === 'pending' ? '0' : count === 2 ? '0.02' : '0.01',
    drawdownBps: 100,
  });
}

it('separates control inactivity, successful closes, failed attempts, pending orders and refusals', () => {
  const control = trial(),
    active = trial();
  const [, miss, pending] = control.replay.outcomes;
  submit(miss, 1, 'failed', '-0.01');
  submit(pending, 3, 'pending');
  const [first, second, third] = active.replay.outcomes;
  submit(first, 0, 'cycle', '0.300000000000000001');
  submit(first, 2, 'open', '-0.3');
  submit(second, 1, 'cycle', '-0.1');
  third.rows.reverse();
  active.replay.outcomes.reverse();
  const { idle, trading } = firstGroups([{ control, active }]);
  expect(idle).toMatchObject({
    groups: 1,
    wallets: 5,
    activated: 1,
    idleAfter: 0,
    addedCycles: 1,
    profitable: 1,
    higherCash: 1,
    lowerCash: 0,
    before: { idle: 5, totalCashXor: '0', totalFeesXor: '0', meanDrawdownBps: 0 },
    after: {
      fills: 3,
      cycles: 1,
      open: 1,
      idle: 3,
      pending: 0,
      failures: 0,
      meanDrawdownBps: 40,
      worstDrawdownBps: 100,
      totalCashXor: '0.000000000000000001',
      totalFeesXor: '0.03',
    },
    deltaXor: '0.000000000000000001',
    meanDeltaXor: '0',
    meanDeltaWithoutBestXor: null,
  });
  expect(trading).toMatchObject({
    groups: 2,
    wallets: 10,
    activated: 0,
    idleAfter: 1,
    addedCycles: 1,
    profitable: 0,
    higherCash: 0,
    lowerCash: 1,
    before: { idle: 8, pending: 1, failures: 1 },
    after: { idle: 9, cycles: 1, failures: 0, pending: 0 },
    deltaXor: '-0.09',
    meanDeltaXor: '-0.009',
    bestStartMs: 3,
    meanDeltaWithoutBestXor: '-0.018',
  });
});

it('removes all schedules at the best start and weights only remaining segment wallets', () => {
  const pairs = ([5, 10] as const).map((users) => ({ control: trial(users), active: trial(users) }));
  for (const p of pairs) submit(p.active.replay.outcomes[0], 0, 'cycle', '1');
  submit(pairs[0].control.replay.outcomes[1], 0, 'pending');
  submit(pairs[1].active.replay.outcomes[1], 0, 'cycle', '0.5');
  submit(pairs[1].active.replay.outcomes[2], 0, 'failed', '-0.01');
  const { idle } = firstGroups(pairs);
  expect(idle).toMatchObject({
    groups: 5,
    wallets: 40,
    activated: 4,
    idleAfter: 1,
    addedCycles: 3,
    profitable: 3,
    higherCash: 3,
    lowerCash: 1,
    bestStartMs: 1,
    deltaXor: '2.49',
    meanDeltaXor: '0.06225',
    meanDeltaWithoutBestXor: '0.0196',
    byStart: [
      { startMs: 1, groups: 2, wallets: 15, activated: 2, deltaXor: '2' },
      { startMs: 2, groups: 1, wallets: 10, activated: 1, deltaXor: '0.5' },
      { startMs: 3, groups: 2, wallets: 15, activated: 1, deltaXor: '-0.01' },
    ],
  });
});

it('keeps empty segments unavailable and serializable', () => {
  const control = trial();
  const report = firstGroups([{ control, active: control }]);
  expect(report.trading).toMatchObject({
    groups: 0,
    wallets: 0,
    bestStartMs: null,
    meanDeltaXor: null,
    meanDeltaWithoutBestXor: null,
    byStart: [],
    before: { meanDrawdownBps: null, worstDrawdownBps: null },
  });
  expect(JSON.parse(JSON.stringify(report))).toEqual(report);
});

it('rejects mismatched schedules, grants, approvals, wallet identities and unrecorded orders', () => {
  const control = trial(),
    active = trial();
  const check = () => firstGroups([{ control, active }]);
  active.replay.schedule.seed++;
  expect(check).toThrow();
  active.replay.schedule.seed--;
  const g = active.replay.outcomes[0];
  g.startMs = 2;
  expect(check).toThrow(/repeated start/);
  g.startMs = 1;
  const w = g.rows[0];
  w.accepted = false;
  expect(check).toThrow(/Unpaired wallet/);
  w.accepted = true;
  w.wallet = 1;
  expect(check).toThrow(/Unpaired wallet/);
  w.wallet = 0;
  w.pending = true;
  expect(check).toThrow(/Unreconciled submissions/);
});
