// @vitest-environment node
/** Synthetic approvals and refusals with no market or ledger access. */
import { expect, it, vi } from 'vitest';
import { entryActivity } from '../../../../scripts/bots/smart-second-entry-activity';
import type { WalletRow } from '../../../../scripts/bots/smart-cohort-metrics';
import type { queueStudy } from '../../../../scripts/bots/smart-queue-study';

vi.mock('../../../../scripts/bots/super-smart-compare', () => ({}));
vi.mock('../../../../scripts/bots/super-smart-forward', () => ({}));
vi.mock('@/features/bot-trading/quant-loop', () => ({}));
vi.mock('@/features/bot-trading/quant-studio', () => ({}));
vi.mock('@/features/bot-trading/quote-target', () => ({}));

/** Three groups, with the last group refused and the others initially idle. */
function trial(): ReturnType<typeof queueStudy> {
  const outcomes = [1, 2, 3].map((startMs) => {
    const rows = Array.from({ length: 5 }, (_, wallet): WalletRow => ({
      scenario: 'five',
      arm: 'spaced',
      panel: 'older',
      phase: 0,
      startMs,
      wallet,
      accepted: startMs < 3,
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
    }));
    return { startMs, rows, traces: [] };
  });
  return {
    policy: 'guard',
    denials: [],
    replay: {
      schedule: {
        name: 'five',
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

/** Net proceeds are exact, including differences of one base unit. */
function completed(row: WalletRow, cycles: number, cashXor: string) {
  Object.assign(row, { fills: 2 * cycles, cycles, cashXor, markedXor: cashXor });
}

it('distinguishes filled legs, round trips, pending signatures and paid misses on matched approvals', () => {
  const control = trial(),
    active = trial();
  const b = control.replay.outcomes[1].rows;
  completed(b[0], 3, '1.000000000000000001');
  completed(b[1], 2, '1');
  completed(b[2], 1, '0.1');
  b[3].pending = true;
  const [first, second] = active.replay.outcomes;
  completed(first.rows[0], 1, '0.000000000000000001');
  Object.assign(first.rows[1], { failures: 1, failedBuys: 1, cashXor: '-0.01', feesXor: '0.01' });
  first.rows[2].pending = true;
  Object.assign(first.rows[3], { fills: 1, open: true, cashXor: '-1', markedXor: '0.1' });
  completed(second.rows[0], 3, '1.000000000000000002');
  completed(second.rows[2], 2, '0.1');
  second.rows.reverse();
  active.replay.outcomes.reverse();
  const { before, after, transitions } = entryActivity([{ control, active }]);
  expect(before).toEqual({
    approved: 10,
    idle: 6,
    approvedGroups: 2,
    idleGroups: 1,
    idleGroupShare: 0.5,
    fills: { zero: 7, one: 0, two: 1, threePlus: 2 },
    cycles: { zero: 7, one: 1, twoPlus: 2 },
    completed: { onePlus: 3, twoPlus: 2, threePlus: 1 },
    meanCycles: 0.6,
  });
  expect(after).toEqual({
    ...before,
    idle: 4,
    idleGroups: 0,
    idleGroupShare: 0,
    fills: { zero: 6, one: 1, two: 1, threePlus: 2 },
  });
  expect(transitions).toEqual({
    idleToActive: 4,
    activeToIdle: 2,
    idleToProfit: 1,
    idleToLoss: 2,
    cashUp: 2,
    cashDown: 3,
    moreFills: 3,
    fewerFills: 1,
  });
});

it('returns unavailable means and rates for a refused group alone', () => {
  const control = trial();
  control.replay.outcomes = control.replay.outcomes.slice(2);
  const report = entryActivity([{ control, active: control }]);
  expect(report.after).toMatchObject({ approved: 0, meanCycles: null, approvedGroups: 0, idleGroupShare: null });
});

it('rejects changed approvals, duplicate wallets and missing starts', () => {
  const control = trial(),
    active = trial();
  const read = () => entryActivity([{ control, active }]);
  const r = active.replay.outcomes[0].rows[0];
  r.accepted = false;
  expect(read).toThrow(/Unpaired wallet/);
  r.accepted = true;
  r.wallet = 1;
  expect(read).toThrow(/Unpaired wallet/);
  active.replay.outcomes[0].startMs = 2;
  expect(read).toThrow(/Missing or repeated start/);
});
