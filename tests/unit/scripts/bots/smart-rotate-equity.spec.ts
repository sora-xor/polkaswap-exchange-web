// @vitest-environment node
/** Synthetic wallet paths and seeded timestamps only. Keep the exact XOR codec. */
import { expect, it, vi } from 'vitest';
import type { WalletRow } from '../../../../scripts/bots/smart-cohort-metrics';
import { rotationEquity } from '../../../../scripts/bots/smart-rotate-equity';

vi.mock('../../../../scripts/bots/super-smart-compare', () => ({}));
vi.mock('../../../../scripts/bots/super-smart-forward', () => ({}));
vi.mock('@/features/bot-trading/quant-loop', () => ({}));
vi.mock('@/features/bot-trading/quant-studio', () => ({}));
vi.mock('@/features/bot-trading/quote-target', () => ({}));

const hour = 3600000;

/** Construct an approved idle session or a closed trade with net balance change. */
function row(wallet: number, h = 1, cashXor = '0', change: Partial<WalletRow> = {}): WalletRow {
  const traded = cashXor !== '0';
  return {
    wallet,
    arm: 'fixed',
    scenario: 'synthetic',
    panel: 'older',
    phase: 0,
    startMs: h * hour,
    accepted: true,
    cashXor,
    markedXor: cashXor,
    feesXor: traded ? '0.2' : '0',
    drawdownBps: traded ? 55 : 0,
    fills: traded ? 2 : 0,
    cycles: traded ? 1 : 0,
    open: false,
    pending: false,
    failures: 0,
    failedBuys: 0,
    failedSales: 0,
    collisions: 0,
    collisionMisses: 0,
    ...change,
  };
}

it('includes refusals at zero, pairs shuffled paths by identity and counts a winning group with mostly losers', () => {
  const refused = [0, 1, 2].map((w) => row(w, 2, '0', { accepted: false }));
  const miss = { failures: 1, failedBuys: 1, feesXor: '0.1', fills: 0, cycles: 0, drawdownBps: 101 };
  const fixed = [row(0, 1, '-0.1', miss), row(1, 1, '0.8'), row(2, 1, '-0.1', miss), ...refused];
  const rotated = [...refused, row(2, 1, '0.2'), row(0, 1, '0.2'), row(1, 1, '0.2')].map((r) => ({
    ...r,
    arm: 'rotate',
  }));
  const previous = structuredClone([fixed, rotated]);
  const result = rotationEquity(fixed, rotated, 17);
  expect([fixed, rotated]).toEqual(previous);
  expect(result).toEqual(rotationEquity([...fixed].reverse(), [...rotated].reverse(), 17));
  expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  expect(result).toMatchObject({
    scenario: 'synthetic',
    seed: 17,
    starts: 2,
    walletsPerStart: 3,
    startsWithTies: 0,
    tiedPairs: 0,
    fixed: {
      meanRangeXor: '0.45',
      meanPairGapXor: '0.3',
      firstMinusLastXor: '0.45',
      rankRangeXor: '0.45',
      majorityLosingPositiveStarts: 1,
    },
    rotated: {
      meanRangeXor: '0',
      meanPairGapXor: '0',
      firstMinusLastXor: '0',
      rankRangeXor: '0',
      majorityLosingPositiveStarts: 0,
    },
    delta: {
      meanRangeXor: '-0.45',
      meanPairGapXor: '-0.3',
      firstMinusLastXor: '-0.45',
      rankRangeXor: '-0.45',
      majorityLosingPositiveStarts: -1,
    },
  });
  expect(result.fixed.ranks[0]).toEqual({
    rank: 1,
    paths: 2,
    eligible: 1,
    totalCashXor: '0.8',
    meanCashXor: '0.4',
    wins: 1,
    losses: 0,
    fills: 2,
    failures: 0,
    idle: 0,
    worstDrawdownBps: 55,
  });
  expect(result.fixed.ranks[2]).toMatchObject({
    rank: 3,
    meanCashXor: '-0.05',
    wins: 0,
    losses: 1,
    failures: 1,
    idle: 0,
    worstDrawdownBps: 101,
  });
  expect(result.rotated.ranks.map((r) => r.meanCashXor)).toEqual(['0.1', '0.1', '0.1']);
});

it('distinguishes dispersion within a start from dependence on initial quote rank', () => {
  // Wallet 1 is earlier at hour 1, wallet 0 is earlier at hour 2.
  const fixed = [row(0, 1, '1'), row(1), row(0, 2, '1'), row(1, 2, '0', { pending: true })];
  const result = rotationEquity(fixed, fixed, 17);
  expect(result.fixed).toMatchObject({
    meanRangeXor: '1',
    meanPairGapXor: '1',
    firstMinusLastXor: '0',
    rankRangeXor: '0',
  });
  expect(result.fixed.ranks.map((r) => [r.meanCashXor, r.idle])).toEqual([
    ['0.5', 1],
    ['0.5', 0],
  ]);
});

it('uses wallet index to break equal offsets and counts ties once per unordered pair', () => {
  // At synthetic hour 167, wallets 2 and 3 both draw one second with seed 17.
  const rows = [0, 1, 2, 3, 4].map((i) => row(i, 167, String(i))).reverse();
  const result = rotationEquity(rows, rows, 17);
  expect(result).toMatchObject({
    startsWithTies: 1,
    tiedPairs: 1,
    fixed: { firstMinusLastXor: '-2', rankRangeXor: '4', meanPairGapXor: '2' },
  });
  expect(result.fixed.ranks.map((r) => r.meanCashXor)).toEqual(['2', '3', '0', '1', '4']);
});

it('subtracts integer totals before averaging even across sub-unit display boundaries', () => {
  const fixed = [row(0), row(1, 1, '0.000000000000000002'), row(0, 2), row(1, 2)];
  const rotated = [row(0), row(1, 1, '0.000000000000000001'), row(0, 2), row(1, 2)];
  const result = rotationEquity(fixed, rotated, 17);
  expect(result.fixed.meanRangeXor).toBe('0.000000000000000001');
  expect(result.rotated.meanRangeXor).toBe('0');
  expect(result.delta).toMatchObject({
    meanRangeXor: '0',
    meanPairGapXor: '0',
    firstMinusLastXor: '0',
    rankRangeXor: '0',
  });
});

it('preserves a single base unit at high balances and handles a solo clock without pairs', () => {
  const a = row(0, 1, '9007199254740993.000000000000000001'),
    b = row(1, 1, '9007199254740993');
  expect(rotationEquity([a, b], [a, b], 17).fixed).toMatchObject({
    firstMinusLastXor: '-0.000000000000000001',
    meanPairGapXor: '0.000000000000000001',
  });
  expect(rotationEquity([a], [a], 17)).toMatchObject({
    fixed: { meanRangeXor: '0', meanPairGapXor: null, rankRangeXor: '0' },
    delta: { meanPairGapXor: null },
  });
});

it('rejects invalid clocks, malformed amounts and mismatched or missing paths before ranking', () => {
  const a = row(0);
  expect(() => rotationEquity([a], [a], -1)).toThrow();
  expect(() => rotationEquity([row(10)], [row(10)], 17)).toThrow();
  expect(() => rotationEquity([a, a], [a, a], 17)).toThrow();
  expect(() => rotationEquity([a, row(1)], [a], 17)).toThrow();
  for (const diff of [
    { wallet: 2 },
    { startMs: 0 },
    { scenario: 'second' },
    { phase: 1 },
    { panel: 'recent' },
    { accepted: false },
    { cashXor: '1e2' },
    { markedXor: '0.0000000000000000001' },
    { feesXor: '-0.01' },
  ]) {
    expect(() => rotationEquity([a], [{ ...a, ...diff }], 17)).toThrow();
  }
});
