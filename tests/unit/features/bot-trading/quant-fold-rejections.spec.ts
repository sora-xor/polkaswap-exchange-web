// @vitest-environment node
/** Synthetic hourly books exercise the scanner without loading any recorded market history. */
import { expect, it } from 'vitest';
import { parseQuantArchive, runQuantLoop } from '@/features/bot-trading/quant-loop';

/** A 30% dip lasting six hours every 36 hours, followed by a flat market after the chosen cutoff. */
async function scan(dipHours: number) {
  const depth = 100n * 10n ** 18n;
  const archive = parseQuantArchive({
    version: 1,
    kind: 'sora-pool-reserves-hourly',
    genesisHash: '0x' + '11'.repeat(32),
    baseAsset: 'xor',
    generatedAt: 1009 * 3_600_000,
    assets: [{ address: 'unit', symbol: 'UNIT' }],
    rows: Array.from({ length: 1008 }, (_, i) => ({
      timestamp: (i + 1) * 3_600_000,
      denominator: '1',
      metadata: { xor: { symbol: 'XOR', decimals: 18 }, unit: { symbol: 'UNIT', decimals: 18 } },
      pools: { unit: [String(depth), String(i < dipHours && i % 36 < 6 ? (depth * 10n) / 7n : depth)] },
    })),
  });
  const result = await runQuantLoop(archive, { networkFeeXor: '0.1', swapFeePercent: '0.6', slippagePercent: '0.5' });
  return result.markets[0];
}

it('counts a flat strategy only once even when it also has zero profit', async () => {
  const { folds, walkForward } = await scan(0);
  expect(folds).toHaveLength(4);
  for (const fold of folds) {
    expect(fold).toMatchObject({
      candidateId: null,
      robust: 0,
      rejections: { tested: 672, insufficientTrades: 672, unprofitable: 0, inconsistent: 0 },
    });
  }
  expect(walkForward).toMatchObject({ trades: 0, returnPercent: '0.00', drawdownPercent: '0.00' });
});

it('separates the first failed checks before each period even when all test periods see zero trades', async () => {
  const { folds } = await scan(378);
  expect(folds.map((f) => f.robust)).toEqual([162, 162, 0, 0]);
  expect(folds.map((f) => f.rejections?.inconsistent)).toEqual([18, 18, 180, 180]);
  for (const fold of folds) {
    const counts = fold.rejections!;
    expect(counts).toMatchObject({ tested: 672, insufficientTrades: 476, unprofitable: 16 });
    expect(counts.insufficientTrades + counts.unprofitable + counts.inconsistent + fold.robust).toBe(counts.tested);
    expect(fold.trades).toBe(0);
    expect(fold.candidateId !== null).toBe(fold.robust > 0);
  }
});

it('keeps every first-period count and selection unchanged when only later closes change', async () => {
  const [quiet] = (await scan(504)).folds;
  const [active] = (await scan(1008)).folds;
  expect(quiet.trades).toBe(0);
  expect(active.trades).toBeGreaterThan(0);
  expect(quiet.candidateId).toBeTruthy();
  expect(active.candidateId).toBe(quiet.candidateId);
  expect(active.robust).toBe(quiet.robust);
  expect(active.rejections).toEqual(quiet.rejections);
});
