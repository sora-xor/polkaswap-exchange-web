// @vitest-environment node
/** Synthetic allocations using the production XOR codec and no market adapters. */
import { expect, it, vi } from 'vitest';
import type { WalletRow } from '../../../../scripts/bots/smart-cohort-metrics';
import { earnings, walletChanges } from '../../../../scripts/bots/smart-wallet-earnings-metrics';

vi.mock('../../../../scripts/bots/super-smart-compare', () => ({}));
vi.mock('../../../../scripts/bots/super-smart-forward', () => ({}));
vi.mock('@/features/bot-trading/quant-loop', () => ({}));
vi.mock('@/features/bot-trading/quant-studio', () => ({}));
vi.mock('@/features/bot-trading/quote-target', () => ({}));

/** Start with an approved wallet, either idle or with one completed trade. */
function wallet(startMs: number, cash?: string, changes: Partial<WalletRow> = {}): WalletRow {
  return {
    startMs,
    panel: 'older',
    phase: 0,
    scenario: 'normal',
    arm: 'control',
    wallet: 0,
    accepted: true,
    cashXor: cash ?? '0',
    markedXor: cash ?? '0',
    feesXor: cash === undefined ? '0' : '0.21',
    cycles: cash === undefined ? 0 : 1,
    fills: cash === undefined ? 0 : 2,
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

it('excludes refusals from approval statistics and separates pending orders, inventory and settled losses', () => {
  const rows = [
    wallet(1, undefined, { accepted: false }),
    wallet(2),
    wallet(3, '0.15'),
    wallet(4, '-0.100020612589707326', {
      feesXor: '0.100020612589707326',
      fills: 0,
      cycles: 0,
      failures: 1,
      failedBuys: 1,
    }),
    wallet(5, '-1.1', { feesXor: '0.11', markedXor: '0.03', fills: 1, cycles: 0, open: true, pending: true }),
    wallet(6, undefined, { pending: true }),
    wallet(7, '-0.04', { pending: true }),
  ];
  expect(earnings(rows)).toMatchObject({
    scheduled: 7,
    approved: 6,
    active: 5,
    idle: 1,
    positive: 1,
    zero: 2,
    negative: 3,
    resolved: 2,
    resolvedPositive: 1,
    resolvedNegative: 1,
    open: 1,
    pending: 3,
    markedPositive: 2,
    markedNegative: 2,
    totalCashXor: '-1.090020612589707326',
    totalMarkedXor: '0.039979387410292674',
    worstCashXor: '-1.1',
    worstMarkedXor: '-0.100020612589707326',
    medianApprovedXor: '-0.02',
    medianActiveXor: '-0.04',
    totalFeesXor: '0.630020612589707326',
    networkFeesXor: '0.600123675538243956',
    poolFeesXor: '0.02989693705146337',
    totalLossXor: '-1.240020612589707326',
    openLossXor: '-1.1',
    pendingOnlyLossXor: '-0.04',
    resolvedLossXor: '-0.100020612589707326',
  });
});

it('counts exactly one extra fee as losing the entire gain and truncates sub-unit median midpoints toward zero', () => {
  const result = earnings([
    wallet(1, '0.100020612589707326'),
    wallet(2, '0.100020612589707327'),
    wallet(3, '0.000000000000000001'),
    wallet(4, '9007199254740993.000000000000000001'),
  ]);
  expect(result).toMatchObject({
    vulnerable: 2,
    positive: 4,
    medianActiveXor: '0.100020612589707326',
    totalCashXor: '9007199254740993.200041225179414655',
  });
  expect(earnings([wallet(1, '-0.000000000000000003'), wallet(2, '0.000000000000000002')]).medianApprovedXor).toBe('0');
});

it('omits whole starts across multiple clocks and wallets, breaking aggregate ties by earliest date', () => {
  const rows = [
    wallet(4, '2'),
    wallet(1, '1'),
    wallet(1, '2', { scenario: 'slow' }),
    wallet(1, '-1', { wallet: 1 }),
    wallet(2, '-3'),
  ];
  const stats = earnings(rows);
  expect(stats).toMatchObject({
    dates: 3,
    bestDates: [
      { startMs: 1, cashXor: '2' },
      { startMs: 4, cashXor: '2' },
    ],
    withoutBestXor: '-1',
    withoutBestTwoXor: '-3',
  });
  expect(earnings(rows.toReversed())).toEqual(stats);
  expect(JSON.parse(JSON.stringify(stats))).toEqual(stats);
});

it('reports empty distributions and unavailable date exclusions without fabricated observations', () => {
  expect(earnings([])).toMatchObject({
    scheduled: 0,
    approved: 0,
    dates: 0,
    bestDates: [],
    totalCashXor: '0',
    medianActiveXor: null,
    medianApprovedXor: null,
    worstCashXor: null,
    withoutBestXor: null,
    withoutBestTwoXor: null,
  });
  expect(earnings([wallet(1)])).toMatchObject({
    medianActiveXor: null,
    medianApprovedXor: '0',
    worstActiveXor: null,
    withoutBestXor: null,
  });
  expect(earnings([wallet(1), wallet(2)])).toMatchObject({ withoutBestXor: '0', withoutBestTwoXor: null });
  expect(walletChanges([], [])).toMatchObject({ approved: 0, better: 0, worse: 0, unchanged: 0, deltaXor: '0' });
});

it('aligns shuffled scenario and wallet pairs, separating less-negative wallets, recoveries and new losses', () => {
  const before = [
    wallet(1, '-2'),
    wallet(1, '-1', { scenario: 'slow' }),
    wallet(1, '2', { wallet: 1 }),
    wallet(2),
    wallet(3, undefined, { accepted: false }),
  ];
  const after = [
    wallet(1, '-1'),
    wallet(1, undefined, { scenario: 'slow' }),
    wallet(1, '-0.000000000000000001', { wallet: 1 }),
    wallet(2),
    wallet(3, undefined, { accepted: false }),
  ];
  expect(walletChanges(before, after.toReversed())).toEqual({
    approved: 4,
    better: 2,
    worse: 1,
    unchanged: 1,
    gainsXor: '2',
    lossesXor: '-2.000000000000000001',
    deltaXor: '-0.000000000000000001',
    baselineNegative: 2,
    improvedNegative: 2,
    rescued: 1,
    newNegative: 1,
  });
});

it('rejects impossible fees, inactive balances, duplicate identities and mismatched comparisons', () => {
  for (const change of [{ feesXor: '0.2' }, { accepted: false }, { cashXor: '1e3' }, { wallet: -1 }, { fills: 0.5 }])
    expect(() => earnings([wallet(1, '0.1', change)])).toThrow();
  expect(() => earnings([wallet(1, undefined, { cashXor: '1' })])).toThrow();
  expect(() => earnings([wallet(1), wallet(1)])).toThrow(/Duplicate/);
  expect(() => walletChanges([wallet(1)], [])).toThrow();
  for (const change of [
    { panel: 'recent' },
    { phase: 1 },
    { scenario: 'slow' },
    { wallet: 1 },
    { accepted: false },
    { startMs: 2 },
  ])
    expect(() => walletChanges([wallet(1)], [wallet(1, undefined, change)])).toThrow(/Unpaired/);
});
