// @vitest-environment node
/** Generated wallet records only. Block the market and execution loaders. */
import { expect, it, vi } from 'vitest';
import { summarizeAdmissions } from '../../../../scripts/bots/smart-admission-economics';
import type { WalletRow } from '../../../../scripts/bots/smart-cohort-metrics';
import { cohortSchedules, type Schedule } from '../../../../scripts/bots/smart-cohort-study';
import type { queueStudy } from '../../../../scripts/bots/smart-queue-study';

vi.mock('../../../../scripts/bots/smart-cohort-panels', () => ({}));
vi.mock('../../../../scripts/bots/smart-cohort-ledger', () => ({}));
vi.mock('../../../../scripts/bots/smart-execution', () => ({}));
vi.mock('../../../../scripts/bots/smart-latency-history', () => ({}));
vi.mock('../../../../scripts/bots/super-smart-compare', () => ({}));
vi.mock('../../../../scripts/bots/super-smart-forward', () => ({}));
vi.mock('@/features/bot-trading/quant-loop', () => ({}));
vi.mock('@/features/bot-trading/quant-studio', () => ({}));
vi.mock('@/features/bot-trading/quote-target', () => ({}));

/** Replace one paid miss with two finished cycles on different starts. */
function trial(schedule: Schedule, active: boolean): ReturnType<typeof queueStudy> {
  const outcomes = Array.from({ length: 14 }, (_, i) => {
    const startMs = (i + 1) * 336 * 3600000;
    const win = active && i < 2,
      miss = !active && !i;
    const cashXor = miss ? '-0.1' : win ? (i ? '0.2' : '0.1') : '0';
    const rows = Array.from({ length: schedule.users }, (_, wallet): WalletRow => ({
      arm: 'spaced',
      panel: i < 7 ? 'older' : 'recent',
      scenario: schedule.name,
      phase: 0,
      startMs,
      wallet,
      accepted: i < 10,
      cashXor,
      markedXor: cashXor,
      feesXor: miss ? '0.1' : win ? '0.2' : '0',
      drawdownBps: miss ? 100 : win ? 10 : 0,
      fills: win ? 2 : 0,
      failures: Number(miss),
      failedBuys: Number(miss),
      failedSales: 0,
      collisions: 0,
      collisionMisses: 0,
      open: false,
      pending: false,
      cycles: Number(win),
    }));
    return { startMs, rows, traces: [] };
  });
  return {
    policy: 'guard',
    denials: [],
    replay: {
      schedule,
      carry: false,
      mode: 'spaced',
      logs: [],
      decisions: { offers: 0, watched: 0, compared: 0, confirmed: 0, admittedAfterConfirmation: 0 },
      outcomes,
    },
  };
}

/** Cover every primary combination with the same calendar. */
function pairs() {
  return cohortSchedules()
    .filter((s) => s.primary)
    .map((s) => ({ control: trial(s, false), active: trial(s, true) }));
}

it('pools codec amounts, keeps refusals separate and excludes all copies of the best start', () => {
  const report = summarizeAdmissions(pairs());
  expect(report.passed).toBe(24);
  expect(report.before).toMatchObject({
    paths: 2520,
    accepted: 1800,
    idle: 1620,
    failures: 180,
    failedBuys: 180,
    totalCashXor: '-18',
    meanApprovedCashXor: '-0.01',
    worstDrawdownBps: 100,
  });
  expect(report.after).toMatchObject({
    idle: 1440,
    fills: 720,
    cycles: 360,
    failures: 0,
    totalCashXor: '54',
    meanCashXor: '0.021428571428571428',
    meanApprovedCashXor: '0.03',
    worstDrawdownBps: 10,
    withoutBestStartXor: '0.007692307692307692',
  });
});

it('keeps an unresolved order active and cannot pass an unchanged schedule', () => {
  const input = pairs();
  input[0].active = input[0].control;
  input[1].active.replay.outcomes[2].rows[0].pending = true;
  const report = summarizeAdmissions(input);
  expect(report.passed).toBe(23);
  expect(report.criteria.moreCash).toBe(23);
  expect(report.after).toMatchObject({ pending: 1, idle: 1439 + input[0].control.replay.schedule.users });
});

it('rejects a missing or duplicated schedule and a mismatched reserve model', () => {
  const input = pairs();
  expect(() => summarizeAdmissions(input.slice(1))).toThrow();
  expect(() => summarizeAdmissions([input[1], ...input.slice(1)])).toThrow(/repeated/);
  input[0].active.replay.carry = true;
  expect(() => summarizeAdmissions(input)).toThrow();
});
