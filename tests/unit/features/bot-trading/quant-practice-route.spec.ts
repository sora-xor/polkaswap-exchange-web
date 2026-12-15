// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { parseQuantArchive, replayQuantCandidate, type QuantReplayCosts } from '@/features/bot-trading/quant-loop';
import { practiceClose, createPracticeSwap } from '@/features/bot-trading/quant-practice-route';
import { normalizeStudioState, studioCandidate } from '@/features/bot-trading/quant-studio';
import { XOR } from '@/lib/substrate/sdk/assets/consts';

const UNIT = 10n ** 18n;
const HOUR = 3_600_000;
const costs: QuantReplayCosts = {
  networkFeeXor: '0.1',
  swapFeePercent: '0.6',
  sellSwapFeePercent: '1.3',
  slippagePercent: '0.5',
};

/** Distinct token precisions and a dip followed by a rebound to exercise both sides of a direct replay. */
const [a, b] = parseQuantArchive({
  version: 1,
  kind: 'sora-pool-reserves-hourly',
  genesisHash: `0x${'7e'.repeat(32)}`,
  baseAsset: XOR.address,
  generatedAt: 60 * HOUR,
  assets: [{ address: XOR.address }, { address: 'a' }, { address: 'b' }],
  rows: Array.from({ length: 60 }, (_, i) => ({
    timestamp: (i + 1) * HOUR,
    denominator: '1',
    pools: {
      a: [(80n * UNIT).toString(), i === 51 ? '240000000' : i === 52 ? '60000000' : '120000000'],
      b: [(47n * UNIT).toString(), '91000000000'],
    },
    metadata: {
      [XOR.address]: { symbol: 'XOR', decimals: 18 },
      a: { symbol: 'A', decimals: 6 },
      b: { symbol: 'B', decimals: 8 },
    },
  })),
}).markets;
const direct = { inputPool: null, outputPool: a };
const reverse = { inputPool: a, outputPool: null };
const cross = { inputPool: a, outputPool: b };

describe('practiceClose', () => {
  it('composes exact reserves before flooring forward, inverse and cross-token closes', () => {
    expect(practiceClose(direct, 0)).toBe((2n * 10n ** 36n) / 3n);
    expect(practiceClose(reverse, 0)).toBe(15n * 10n ** 35n);
    expect(practiceClose(reverse, 51)).toBe(3n * 10n ** 36n);
    expect(practiceClose(cross, 0)).toBe(77472527472527472527472527472527472n);
    expect(practiceClose({ inputPool: b, outputPool: a }, 0)).toBe(12907801418439716312056737588652482269n);
  });

  it('refuses identical assets, missing or conflicting hours, invalid reserves and unrepresentable prices', () => {
    expect(() => practiceClose({ inputPool: null, outputPool: null }, 0)).toThrow('bots.errors.config');
    expect(() => practiceClose({ inputPool: a, outputPool: { ...a } }, 0)).toThrow('bots.errors.config');
    expect(() => practiceClose(cross, 60)).toThrow('bots.errors.history');
    expect(() => practiceClose(cross, -1)).toThrow('bots.errors.history');
    for (const invalid of [
      { timestamps: [0] },
      { asset: { ...b.asset, decimals: 37 } },
      { xorReserves: [0n] },
      { tokenReserves: [1n << 128n] },
      { xorReserves: [1n], tokenReserves: [10n ** 38n] },
    ]) {
      expect(() => practiceClose({ ...cross, outputPool: { ...b, ...invalid } }, 0)).toThrow('bots.errors.history');
    }
  });
});

describe('createPracticeSwap', () => {
  it('matches the existing XOR-input replay down to the last base unit on every buy and sell', () => {
    const candidate = studioCandidate(normalizeStudioState({ recipe: 'dip', values: { amount: 2 } }));
    const replay = replayQuantCandidate(a, candidate, 0, a.timestamps.length, costs);
    expect(replay.fills.map(({ side }) => side)).toEqual(['buy', 'sell']);
    for (const fill of replay.fills) {
      const index = a.timestamps.indexOf(fill.timestamp);
      const input = BigInt(toCodec(fill.input, fill.side === 'buy' ? XOR.decimals : a.asset.decimals));
      const output = BigInt(toCodec(fill.output, fill.side === 'sell' ? XOR.decimals : a.asset.decimals));
      expect(createPracticeSwap(direct, costs, false)(index, fill.side, input)).toEqual({
        output,
        feeXor: BigInt(toCodec(fill.swapFeeXor!, XOR.decimals)),
        impactPercent: fill.impactPercent,
      });
    }
  });

  it('charges fees on XOR output when buying XOR and on XOR input when selling it', () => {
    expect(createPracticeSwap(reverse, costs, false)(0, 'buy', 3_000_000n)).toEqual({
      output: 1929814634146341462n,
      feeXor: 11707317073170732n,
      impactPercent: '2.44',
    });
    expect(createPracticeSwap(reverse, costs, true)(0, 'sell', 2n * UNIT)).toEqual({
      output: 2875247n,
      feeXor: 26000000000000000n,
      impactPercent: '2.41',
    });
  });

  it('floors each pool fee, applies slippage once and rounds compounded impact up only at the end', () => {
    expect(createPracticeSwap(cross, costs, false)(0, 'buy', 3_000_001n)).toEqual({
      output: 3543549029n,
      feeXor: 36920987616577337n,
      impactPercent: '6.26',
    });
    expect(createPracticeSwap(cross, costs, false)(0, 'sell', 3_500_000_000n)).toEqual({
      output: 2495619n,
      feeXor: 32938296296296297n,
      impactPercent: '5.72',
    });
  });

  it('applies a reviewed cross-token fee once to the gross XOR intermediary', () => {
    expect(createPracticeSwap(cross, costs, true)(0, 'sell', 3_500_000_000n)).toEqual({
      output: 2510367n,
      feeXor: 22629629629629630n,
      impactPercent: '5.73',
    });
    const combined = { ...costs, swapFeePercent: '1.1964' };
    expect(createPracticeSwap(cross, combined, true)(0, 'buy', 3_000_001n)).toEqual(
      createPracticeSwap(cross, { ...costs, sellSwapFeePercent: '0.6' }, false)(0, 'buy', 3_000_001n)
    );
  });

  it('distinguishes a missing sell rate from an explicit zero and preserves dust rounding', () => {
    const order = 3_000_000n;
    const sell = (sellSwapFeePercent?: string) =>
      createPracticeSwap(direct, { ...costs, sellSwapFeePercent }, false)(0, 'sell', order);
    expect(sell()).toEqual(createPracticeSwap(reverse, costs, false)(0, 'buy', order));
    expect(sell('0')).toEqual({ output: 1941463414634146341n, feeXor: 0n, impactPercent: '2.44' });
    expect(createPracticeSwap(direct, costs, false)(0, 'buy', 1n)).toEqual({
      output: 0n,
      feeXor: 1n,
      impactPercent: '0.00',
    });
  });

  it('rejects invalid sizes and deductions', () => {
    for (const amount of [0n, -1n, 1n << 128n]) {
      expect(() => createPracticeSwap(direct, costs, false)(0, 'buy', amount)).toThrow('bots.errors.amount');
    }
    for (const invalid of [{ swapFeePercent: '100' }, { slippagePercent: '120' }]) {
      expect(() => createPracticeSwap(cross, { ...costs, ...invalid }, false)(0, 'buy', 1n)).toThrow(
        'bots.errors.policy'
      );
    }
    expect(() => createPracticeSwap(cross, { ...costs, sellSwapFeePercent: '-1' }, true)(0, 'sell', 1n)).toThrow(
      'bots.errors.amount'
    );
  });
});
