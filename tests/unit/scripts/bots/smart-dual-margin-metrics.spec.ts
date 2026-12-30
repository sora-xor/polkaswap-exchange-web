// @vitest-environment node
/** Synthetic spot pairs and wallet receipts only. */
import { expect, it, vi } from 'vitest';
import type { WalletRow } from '../../../../scripts/bots/smart-cohort-metrics';
import { dualOutcomes, type Spot } from '../../../../scripts/bots/smart-dual-margin-metrics';

vi.mock('../../../../scripts/bots/super-smart-compare', () => ({}));
vi.mock('../../../../scripts/bots/super-smart-forward', () => ({}));
vi.mock('@/features/bot-trading/quant-loop', () => ({}));
vi.mock('@/features/bot-trading/quant-studio', () => ({}));
vi.mock('@/features/bot-trading/quote-target', () => ({}));

/** Default to one completed purchase and sale. */
function wallet(startMs: number, cash: string, changes: Partial<WalletRow> = {}): WalletRow {
  return {
    startMs,
    panel: 'older',
    phase: 0,
    scenario: 'normal',
    arm: 'control',
    wallet: 0,
    accepted: true,
    cashXor: cash,
    markedXor: cash,
    feesXor: '0.21',
    cycles: 1,
    fills: 2,
    failures: 0,
    failedBuys: 0,
    failedSales: 0,
    drawdownBps: 0,
    open: false,
    pending: false,
    collisions: 0,
    collisionMisses: 0,
    ...changes,
  };
}

/** Begin at one DAI per XOR and allow either end reserve to change. */
function spot(startMs: number, x = '1', t = '1'): Spot {
  return { startMs, initial: { x: '2', t: '2' }, end: { x, t } };
}

it('separates XOR, DAI and joint gains from idle, refused, pending and marked inventory', () => {
  const idle = { cycles: 0, fills: 0, feesXor: '0' };
  const stats = dualOutcomes(
    [
      wallet(1, '0.2'),
      wallet(2, '0.5'),
      wallet(3, '-0.100020612589707326', {
        cycles: 0,
        fills: 0,
        failures: 1,
        failedBuys: 1,
        feesXor: '0.100020612589707326',
      }),
      wallet(4, '-0.5'),
      wallet(5, '0', idle),
      wallet(6, '-1', { open: true, pending: true, markedXor: '0.5' }),
      wallet(7, '1', { pending: true }),
      wallet(8, '0', { ...idle, accepted: false }),
    ],
    [spot(1), spot(2, '11', '10'), spot(3, '1', '2'), spot(4), spot(5, '1', '2'), spot(6), spot(7)]
  );
  expect(stats).toMatchObject({
    scheduled: 8,
    approved: 7,
    active: 6,
    idle: 1,
    idleDaiGain: 1,
    unresolved: 2,
    unresolvedMarkedDual: 2,
    resolved: 4,
    dual: 1,
    xorOnly: 1,
    daiOnly: 1,
    neither: 1,
    afterFee: 1,
    afterFeeXorOnly: 1,
    afterFeeDaiOnly: 1,
    afterFeeNeither: 1,
    totalMarginXor: '-0.900020612589707326',
    medianMarginXor: '-0.300010306294853663',
    worstMarginXor: '-0.5',
  });
});

it('requires strict wins in both assets before and after exactly one more network charge', () => {
  const stats = dualOutcomes(
    [
      wallet(1, '0.100020612589707326'),
      wallet(2, '0.100020612589707327'),
      wallet(3, '1'),
      wallet(4, '1.100020612589707326'),
      wallet(5, '1.100020612589707327'),
    ],
    [spot(1), spot(2), ...[3, 4, 5].map((n) => spot(n, '11', '10'))]
  );
  expect(stats).toMatchObject({
    dual: 4,
    afterFee: 2,
    xorOnly: 1,
    afterFeeXorOnly: 2,
    afterFeeNeither: 1,
    worstMarginXor: '0',
  });
});

it('retains tiny changes in either direction even when the reported margin rounds to zero', () => {
  const x = '20000000000000000001',
    t = '20000000000000000000';
  const rows = [wallet(1, '0.000000000000000001'), wallet(2, '0'), wallet(3, '0.100020612589707327')];
  const scores = dualOutcomes(rows, [spot(1, x, t), spot(2, x, t), spot(3, x, t)]);
  expect(scores).toMatchObject({
    dual: 2,
    afterFee: 1,
    neither: 1,
    worstMarginXor: '-0.000000000000000001',
    medianMarginXor: '0',
  });
  expect(scores.byDate[0].totalMarginXor).toBe('0');
});

it('deletes repeated schedules together and identifies the worst remaining session count and margin independently', () => {
  const rows = [
    wallet(3, '0.05'),
    wallet(1, '0.05'),
    wallet(1, '0.02', { scenario: 'slow' }),
    wallet(2, '0.5'),
    wallet(3, '-1', { wallet: 1 }),
  ];
  const spots = [spot(1), spot(3), spot(2)];
  const stats = dualOutcomes(rows, spots);
  expect(stats).toMatchObject({
    dual: 4,
    afterFee: 1,
    dualDates: 3,
    afterFeeDates: 1,
    worstWithoutOne: 2,
    worstAfterFeeWithoutOne: 0,
    worstMarginWithoutOneXor: '-0.88',
    byDate: [
      { startMs: 1, resolved: 2, dual: 2, afterFee: 0, totalMarginXor: '0.07' },
      { startMs: 2, resolved: 1, dual: 1, afterFee: 1, totalMarginXor: '0.5' },
      { startMs: 3, resolved: 2, dual: 1, afterFee: 0, totalMarginXor: '-0.95' },
    ],
  });
  expect(dualOutcomes(rows.toReversed(), spots.toReversed())).toEqual(stats);
  expect(JSON.parse(JSON.stringify(stats))).toEqual(stats);
});

it('handles empty calendars and unavailable date deletion without invented margins', () => {
  expect(dualOutcomes([], [])).toMatchObject({
    dual: 0,
    byDate: [],
    medianMarginXor: null,
    worstMarginXor: null,
    totalMarginXor: '0',
    worstWithoutOne: null,
  });
  expect(dualOutcomes([wallet(1, '1')], [spot(1)])).toMatchObject({
    worstWithoutOne: null,
    worstAfterFeeWithoutOne: null,
    worstMarginWithoutOneXor: null,
  });
});

it('rejects missing, malformed or duplicate spots and inconsistent sessions', () => {
  const rows = [wallet(1, '1')];
  for (const rates of [[], [spot(2)], [spot(1), spot(1)], [spot(1, '0')], [spot(1, '1', '1e6')]])
    expect(() => dualOutcomes(rows, rates)).toThrow();
  expect(() => dualOutcomes([...rows, ...rows], [spot(1)])).toThrow(/Duplicate/);
  expect(() => dualOutcomes([wallet(1, '-11')], [spot(1)])).toThrow(/Negative/);
  expect(() => dualOutcomes([wallet(1, '1', { markedXor: '2' })], [spot(1)])).toThrow(/inventory/);
});
