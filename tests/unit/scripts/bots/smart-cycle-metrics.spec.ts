// @vitest-environment node
/** All inputs are synthetic paired wallet allocations and exact reserve ratios. */
import { expect, it, vi } from 'vitest';
import type { WalletRow } from '../../../../scripts/bots/smart-cohort-metrics';
import { cycleMetrics } from '../../../../scripts/bots/smart-cycle-metrics';
import type { Spot } from '../../../../scripts/bots/smart-dual-margin-metrics';

vi.mock('../../../../scripts/bots/super-smart-compare', () => ({}));
vi.mock('../../../../scripts/bots/super-smart-forward', () => ({}));
vi.mock('@/features/bot-trading/quant-loop', () => ({}));
vi.mock('@/features/bot-trading/quant-studio', () => ({}));
vi.mock('@/features/bot-trading/quote-target', () => ({}));

const period = 14 * 24 * 3_600_000;

/** Default to an approved idle allocation unless a completed cycle is supplied. */
function wallet(date: number, cash?: string, changed: Partial<WalletRow> = {}): WalletRow {
  return {
    startMs: date * period,
    panel: 'older',
    phase: 0,
    scenario: 'mixed',
    arm: 'reference',
    wallet: 0,
    accepted: true,
    cashXor: cash ?? '0',
    markedXor: cash ?? '0',
    feesXor: cash ? '0.21' : '0',
    fills: cash ? 2 : 0,
    cycles: cash ? 1 : 0,
    failures: 0,
    failedBuys: 0,
    failedSales: 0,
    drawdownBps: 0,
    open: false,
    pending: false,
    collisions: 0,
    collisionMisses: 0,
    ...changed,
  };
}

/** Vary the final DAI per XOR rate from an initial ratio of one. */
function spot(date: number, x = '3', t = '3'): Spot {
  return { startMs: date * period, initial: { x: '2', t: '2' }, end: { x, t } };
}

it('isolates settled joint gains on flat and falling dates with a strict extra-fee test', () => {
  const before = [1, 2, 3, 4].map((i) => wallet(i));
  const after = [
    wallet(1, '0.100020612589707326'),
    wallet(2, '1.100020612589707327'),
    wallet(3, '0.1'),
    wallet(4, '1'),
  ];
  const spots = [spot(1), spot(2, '11', '10'), spot(3, '1', '2'), spot(4, '11', '10')];
  const result = cycleMetrics(before, after, spots);
  expect(result.base).toMatchObject({ idle: 4, active: 0, dual: 0 });
  expect(result.active).toMatchObject({
    active: 4,
    idle: 0,
    dual: 3,
    afterFee: 1,
    passiveFlatOrDown: 2,
    xorOnly: 1,
    daiOnly: 0,
    neither: 0,
  });
  expect(result.delta).toMatchObject({
    cycles: 4,
    fills: 8,
    idle: -4,
    cashXor: '2.300041225179414653',
    markedXor: '2.300041225179414653',
    feesXor: '0.84',
  });
  expect(JSON.parse(JSON.stringify(result))).toEqual(result);
});

it('charges paid misses and distinguishes pending and open exposure from settled gains', () => {
  const refused = wallet(4, undefined, { accepted: false });
  const before = [wallet(1), wallet(2, '0.5', { drawdownBps: 430 }), wallet(3), refused];
  const after = [
    wallet(1, '-0.100020612589707326', {
      failedBuys: 1,
      failures: 1,
      feesXor: '0.100020612589707326',
      cycles: 0,
      fills: 0,
    }),
    wallet(2, '-1.2', {
      failedSales: 1,
      failures: 1,
      cycles: 0,
      fills: 1,
      open: true,
      pending: true,
      markedXor: '0.3',
      drawdownBps: 620,
    }),
    wallet(3, '0.2', { pending: true }),
    refused,
  ];
  const result = cycleMetrics(before, after, [spot(1, '1', '2'), spot(2), spot(3), spot(4)]);
  expect(result.active).toMatchObject({
    scheduled: 4,
    approved: 3,
    active: 3,
    idle: 0,
    resolved: 1,
    unfinished: 2,
    dual: 0,
    daiOnly: 1,
    open: 1,
    pending: 2,
    failures: 2,
    failedBuys: 1,
    failedSales: 1,
    worstDrawdownBps: 620,
  });
  expect(result.delta).toMatchObject({
    worstDrawdownBps: 190,
    dual: -1,
    cashXor: '-1.600020612589707326',
    markedXor: '-0.100020612589707326',
  });
});

it('removes repeated schedules together and minimizes remaining counts and cash independently', () => {
  const repeat = { scenario: 'alternate', arm: 'candidate' };
  const before = [wallet(3, '1'), wallet(2), wallet(1), wallet(1, undefined, repeat), wallet(4, '0.3')];
  const after = [wallet(3, '0.5'), wallet(2, '2'), wallet(1, '0.125'), wallet(1, '0.125', repeat), wallet(4)];
  const spots = [spot(4), spot(2), spot(3), spot(1)];
  const result = cycleMetrics(before, after, spots);
  expect(result.dates.map((d) => [d.startMs / period, d.dual])).toEqual([
    [1, 2],
    [2, 1],
    [3, 0],
    [4, -1],
  ]);
  expect(result.delta).toMatchObject({ dual: 2, afterFee: 2, cashXor: '1.45' });
  expect(result.withoutOne).toMatchObject({ deletions: 4, dual: 0, afterFee: 0, cashXor: '-0.55' });
  expect(result.withoutPair).toEqual({
    deletions: 3,
    dual: -1,
    afterFee: -1,
    passiveFlatOrDown: -1,
    cashXor: '-0.8',
    markedXor: '-0.8',
  });
  expect(cycleMetrics(before.toReversed(), after.toReversed(), spots.toReversed())).toEqual(result);
});

it('does not bridge a panel change, phase boundary, calendar gap or insufficient history', () => {
  const rows = [wallet(1), wallet(2, undefined, { panel: 'recent' }), wallet(4), wallet(5, undefined, { phase: 1 })];
  const spots = [spot(1), spot(2), spot(4), spot(5)];
  expect(cycleMetrics(rows, rows, spots).withoutPair).toBeNull();
  const two = [wallet(1), wallet(2)];
  expect(cycleMetrics(two, two, spots.slice(0, 2)).withoutPair).toBeNull();
  expect(cycleMetrics([wallet(1)], [wallet(1)], [spot(1)]).withoutOne).toBeNull();
  expect(cycleMetrics([], [], [])).toMatchObject({ dates: [], withoutOne: null, withoutPair: null });
});

it('rejects unmatched wallets, duplicate starts, invalid counts and unpaired prices', () => {
  const base = wallet(1);
  for (const changed of [{ wallet: 1 }, { accepted: false }, { scenario: 'other' }, { phase: 2 }])
    expect(() => cycleMetrics([base], [{ ...base, ...changed }], [spot(1)])).toThrow(/Unpaired/);
  for (const changed of [{ drawdownBps: 10001 }, { failedSales: 1 }, { cycles: -1 }, { cycles: 0.5 }])
    expect(() => cycleMetrics([base], [{ ...base, ...changed }], [spot(1)])).toThrow();
  for (const spots of [[], [spot(2)], [spot(1), spot(1)]]) expect(() => cycleMetrics([base], [base], spots)).toThrow();
  expect(() => cycleMetrics([base, base], [base, base], [spot(1)])).toThrow(/Duplicate/);
});
