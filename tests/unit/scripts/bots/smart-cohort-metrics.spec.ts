// @vitest-environment node
/** Synthetic allocations only. Use the production XOR codec but isolate all
 * market imports, including the replay helpers' static dependencies.
 */
import { expect, it, vi } from 'vitest';
import { cohortComparison, cohortMetrics, type WalletRow } from '../../../../scripts/bots/smart-cohort-metrics';

vi.mock('../../../../scripts/bots/super-smart-compare', () => ({}));
vi.mock('../../../../scripts/bots/super-smart-forward', () => ({}));
vi.mock('@/features/bot-trading/quant-loop', () => ({}));
vi.mock('@/features/bot-trading/quant-studio', () => ({}));
vi.mock('@/features/bot-trading/quote-target', () => ({}));

/** An approved, idle allocation. Wallet identifiers repeat across starts. */
function row(startMs: number, wallet: number, overrides: Partial<WalletRow> = {}): WalletRow {
  return {
    arm: 'control',
    scenario: 'delay',
    panel: startMs < 3 ? 'older' : 'recent',
    phase: 0,
    startMs,
    wallet,
    accepted: true,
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
    ...overrides,
  };
}

/** Synthetic completed trade, with both balances already net of fees. */
function closed(cashXor: string): Partial<WalletRow> {
  return { cashXor, markedXor: cashXor, feesXor: '0.2', fills: 2, cycles: 1, drawdownBps: 10 };
}
const miss = {
  feesXor: '0.1',
  cashXor: '-0.1',
  markedXor: '-0.1',
  drawdownBps: 100,
  failures: 1,
  failedBuys: 1,
  collisions: 1,
  collisionMisses: 1,
};

it('keeps refusals in averages, counts active and idle approvals, and separates open exposure and fee losses', () => {
  const rows = [
    row(1, 0, closed('2.4')),
    row(1, 1, miss),
    row(1, 2),
    row(1, 3, { pending: true }),
    row(2, 0, {
      cashXor: '-1.1',
      markedXor: '0.1',
      open: true,
      fills: 1,
      feesXor: '0.3',
      drawdownBps: 1234,
      failures: 1,
      failedSales: 1,
      collisions: 2,
    }),
    row(2, 1),
    row(2, 2),
    row(2, 3),
    ...[0, 1, 2, 3].map((i) => row(3, i, { accepted: false })),
  ];
  const summary = cohortMetrics(rows);
  expect(summary).toMatchObject({
    scenario: 'delay',
    arm: 'control',
    grants: 3,
    acceptedGrants: 2,
    refusedGrants: 1,
    walletsPerGrant: 4,
    wallets: 12,
    accepted: 8,
    refused: 4,
    active: 4,
    idle: 4,
    feeOnly: 1,
    filledWallets: 2,
    cashWins: 1,
    cashLosses: 2,
    cashTies: 9,
    markedWins: 2,
    markedLosses: 1,
    markedTies: 9,
    totalCashXor: '1.2',
    meanCashXor: '0.1',
    medianCashXor: '0',
    totalMarkedXor: '2.4',
    meanMarkedXor: '0.2',
    medianMarkedXor: '0',
    totalFeesXor: '0.6',
    meanFeesXor: '0.05',
    fills: 3,
    cycles: 1,
    failures: 2,
    failedBuys: 1,
    failedSales: 1,
    collisions: 3,
    collisionMisses: 1,
    open: 1,
    pending: 1,
    worstDrawdownBps: 1234,
    worstWallet: 1,
    worstWalletMeanCashXor: '-0.033333333333333333',
    unprofitableWalletsInWinningGrants: 3,
    winningGrants: [
      {
        startMs: 1,
        panel: 'older',
        phase: 0,
        totalCashXor: '2.3',
        winningWallets: 1,
        losingWallets: 1,
        unprofitableWallets: 3,
        profitablePct: 25,
        unprofitablePct: 75,
      },
    ],
  });
  expect(cohortMetrics([...rows].reverse())).toEqual(summary);
  expect(JSON.parse(JSON.stringify(summary))).toEqual(summary);
});
it('uses signed exact XOR including very small changes and both median conventions', () => {
  const a = row(1, 0, closed('-0.000000000000000003')),
    b = row(1, 1, closed('0.000000000000000002'));
  expect(cohortMetrics([a, b])).toMatchObject({
    meanCashXor: '0',
    medianCashXor: '0',
    totalCashXor: '-0.000000000000000001',
    winningGrants: [],
  });
  const huge = row(1, 2, closed('9007199254740993.000000000000000001'));
  expect(cohortMetrics([huge, b, a])).toMatchObject({
    totalCashXor: '9007199254740993',
    medianCashXor: b.cashXor,
    medianMarkedXor: b.markedXor,
  });
});
it('pairs shuffled wallets and requires all strict gains while allowing unchanged marked gains and open count', () => {
  const base = [1, 2, 3].flatMap((i) => [row(i, 0, miss), row(i, 1)]);
  const after = base.map((r) => row(r.startMs, r.wallet, { ...closed('0.1'), arm: 'candidate' }));
  const prior = structuredClone(after);
  const result = cohortComparison([...base].reverse(), after);
  expect(after).toEqual(prior);
  expect(result).toMatchObject({
    passed: true,
    failed: [],
    cash: { grants: 3, wallets: 6, wins: 3, ties: 0, losses: 0, leaveOneOutMinXor: '0.15', leaveOneOutMaxXor: '0.15' },
    delta: {
      active: 3,
      idle: -3,
      feeOnly: -3,
      fills: 12,
      filledWallets: 6,
      cycles: 6,
      failures: -3,
      failedBuys: -3,
      failedSales: 0,
      worstDrawdownBps: -90,
      open: 0,
      pending: 0,
      collisions: -3,
      collisionMisses: -3,
      totalFeesXor: '0.9',
      meanFeesXor: '0.15',
      meanCashXor: '0.15',
      meanMarkedXor: '0.15',
      totalCashXor: '0.9',
      totalMarkedXor: '0.9',
    },
  });
  expect(cohortComparison(after, after).failed).toEqual([
    'moreCash',
    'moreFills',
    'fewerIdle',
    'fewerFailures',
    'lowerDrawdown',
    'positiveWithoutAnyStart',
  ]);
  const worse = after.map((r) => ({ ...r, markedXor: '-0.05' }));
  expect(cohortComparison(base, worse).passed).toBe(true);
  worse[0].markedXor = '-0.050000000000000001';
  worse[0].open = true;
  expect(cohortComparison(base, worse).failed).toEqual(['noMoreOpen', 'nonWorseMarked']);
  expect(
    cohortComparison(
      base,
      after.map((r) => ({ ...r, cashXor: '-0.01' }))
    ).failed
  ).toEqual(['positiveCash']);
});
it('removes every wallet of a shared start and reports cash sensitivity within each panel', () => {
  const cash = [
    ['5', '3'],
    ['-2', '1'],
    ['-1', '1'],
  ];
  const base = cash.flatMap((pair, i) => pair.map((_, j) => row(i + 1, j)));
  const after = base.map((r) => row(r.startMs, r.wallet, { arm: 'other', ...closed(cash[r.startMs - 1][r.wallet]) }));
  const result = cohortComparison(base, after);
  expect(result.cash).toMatchObject({
    wins: 1,
    ties: 1,
    losses: 1,
    omittedBestStartMs: 1,
    positiveWithoutAnyStart: false,
    leaveOneOutMinXor: '-0.25',
    leaveOneOutMaxXor: '2',
  });
  expect(result.panels).toMatchObject([
    { panel: 'older', grants: 2, wins: 1, losses: 1, meanCashXor: '1.75', leaveOneOutMinXor: '-0.5' },
    { panel: 'recent', grants: 1, ties: 1, leaveOneOutMinXor: null, leaveOneOutMaxXor: null },
  ]);
  expect(result.criteria).toMatchObject({ moreCash: true, positiveCash: true, positiveWithoutAnyStart: false });
  expect(cohortComparison(base.slice(0, 2), after.slice(0, 2)).cash).toMatchObject({
    grants: 1,
    leaveOneOutMinXor: null,
    positiveWithoutAnyStart: false,
  });
});
it('tests gain before display rounding and includes unchanged refused starts as ties', () => {
  const base = [1, 2, 3].flatMap((i) => [0, 1].map((j) => row(i, j, { accepted: i !== 3 })));
  const after = base.map((r) => (!r.accepted || r.wallet ? r : { ...r, ...closed('0.000000000000000001') }));
  expect(cohortComparison(base, after)).toMatchObject({
    candidate: { meanCashXor: '0', totalCashXor: '0.000000000000000002' },
    cash: { wins: 2, ties: 1, leaveOneOutMinXor: '0', positiveWithoutAnyStart: true },
    criteria: { positiveCash: true, moreCash: true },
  });
});
it('rejects corrupted amounts, unsafe counts, inconsistent statuses and fees on refusals', () => {
  expect(() => cohortMetrics([])).toThrow(/Empty/);
  for (const change of [
    { arm: '' },
    { panel: ' ' },
    { pending: 1 as unknown as boolean },
    { feesXor: '-0.1' },
    { cashXor: '1e2' },
    { markedXor: '0.0000000000000000001' },
    { accepted: false, feesXor: '0.1' },
    { accepted: false, pending: true },
    { accepted: false, cashXor: '1' },
    { accepted: false, collisions: 1 },
    { wallet: -1 },
    { drawdownBps: 10001 },
    { startMs: NaN },
    { phase: 0.5 },
    { failures: 1 },
    { failedSales: 1 },
    { collisionMisses: 1 },
    { fills: 2 ** 53 },
  ])
    expect(() => cohortMetrics([row(1, 0, change)])).toThrow();
  expect(() => cohortMetrics([row(1, 0, { fills: Number.MAX_SAFE_INTEGER }), row(1, 1, { fills: 1 })])).toThrow(
    /Unsafe/
  );
});
it('rejects duplicated or missing rows and mismatched approvals, identities or calendars before pairing', () => {
  const base = [row(1, 0), row(1, 1)];
  for (const diff of [{ phase: 1 }, { panel: 'other' }, { accepted: false }, { arm: 'other' }, { scenario: 'direct' }])
    expect(() => cohortMetrics([base[0], { ...base[1], ...diff }])).toThrow();
  expect(() => cohortMetrics([base[0], base[0]])).toThrow(/duplicate/);
  expect(() => cohortMetrics([...base, row(2, 0)])).toThrow(/Missing/);
  for (const diff of [{ phase: 1 }, { panel: 'other' }, { accepted: false }, { startMs: 2 }, { scenario: 'direct' }])
    expect(() =>
      cohortComparison(
        base,
        base.map((r) => ({ ...r, ...diff }))
      )
    ).toThrow();
  expect(() => cohortComparison(base, [row(1, 0), row(1, 2)])).toThrow(/wallet identities/);
  expect(() => cohortComparison(base, [...base, row(2, 0), row(2, 1)])).toThrow(/calendars/);
});
