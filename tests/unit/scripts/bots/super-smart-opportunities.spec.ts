// @vitest-environment node
/** The opportunity audit reads retained observations only. */
import { describe, expect, it, vi } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import type { QuantMarket } from '@/features/bot-trading/quant-loop';
import { createPracticeSwap } from '@/features/bot-trading/quant-practice-route';
import { comparisonPanels } from '../../../../scripts/bots/super-smart-compare';
import { idleOpportunities, relaxedTrip, reviewedCap } from '../../../../scripts/bots/super-smart-opportunities';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const UNIT = 10n ** 18n;
const { older } = comparisonPanels(true);
const units = (value: string) => BigInt(toCodec(value, 18));

/** Extract exactly one reviewed start and its prior, with no future observations. */
function oneWeek(startUtc: string): QuantMarket {
  const start = older.timestamps.indexOf(Date.parse(startUtc));
  expect(start).toBeGreaterThanOrEqual(167);
  const from = start - 167;
  const to = start + 168;
  return {
    ...older,
    timestamps: older.timestamps.slice(from, to),
    xorReserves: older.xorReserves.slice(from, to),
    tokenReserves: older.tokenReserves.slice(from, to),
    closeUnits: older.closeUnits.slice(from, to),
    closes: older.closes.slice(from, to),
  };
}

describe('Curve idle-week hindsight bounds', () => {
  it('matches exhaustive atom searches on flat, falling, capped and interior-optimum curves', () => {
    const buy = { x: 2500n, y: 7100n };
    for (const x of [100n, 2500n, 2600n, 4000n, 19000n, 40000n]) {
      const sell = { x, y: 7100n };
      for (const fee of [0n, 3n, 200n]) {
        let best = 0n;
        for (let order = 1n; order <= 2000n; order++) {
          // Keep the purchased DAI as an unfloored fraction until the final payout.
          const numerator = order * 994n * buy.y * 995n;
          const denominator = (buy.x * 1000n + order * 994n) * 1000n;
          const out = (numerator * x * 994n * 995n) / ((denominator * sell.y + numerator) * 1000000n);
          const net = out - order - fee;
          if (net > best) best = net;
        }
        expect(relaxedTrip(buy, sell, 2000n, fee)).toBe(best);
      }
    }
    expect(relaxedTrip(buy, buy, 0n)).toBe(0n);
    expect(() => relaxedTrip(buy, buy, 3n * UNIT + 1n)).toThrow();
    expect(() => relaxedTrip({ ...buy, y: 0n }, buy)).toThrow();
  });

  it('inverts both rounded swaps and expansion impact at the last admissible atom', () => {
    for (const [x, y, limit, inventory] of [
      [1000n, 1000n, 20n, 10n],
      [80n, 1000n, 20n, 10n],
      [60n, 1000n, 20n, 10n],
      [30n, 1000n, 3n, 10n],
      [100n, 25n, 4n, 10n],
      [100n, 1000n, 20n, 1n],
      [100n, 1000n, 20n, 0n],
      [100n, 5n, 20n, 10n],
    ]) {
      const buy = { x: x * UNIT, y: 163n * UNIT };
      const sell = { x: 100n * UNIT, y: y * UNIT };
      const lotCap = inventory * UNIT;
      const cap = reviewedCap(buy, sell, limit, lotCap);
      const admitted = (order: bigint) => {
        const net = (order * 994n) / 1000n;
        const lot = (((net * buy.y) / (buy.x + net)) * 995n) / 1000n;
        return (
          order <= 3n * UNIT &&
          net * 10000n <= 85n * limit * (buy.x + net) &&
          net * 10000n <= 1499n * (buy.x + net) &&
          (order <= 2n * UNIT || net * 40n <= buy.x + net) &&
          lot <= lotCap &&
          lot * 100n <= limit * (sell.y + lot) &&
          lot * 10000n <= 1499n * (sell.y + lot)
        );
      };
      expect(admitted(cap)).toBe(true);
      expect(admitted(cap + 1n)).toBe(false);
    }
    const tiny = { x: 1n, y: 1n };
    expect(() => reviewedCap(tiny, tiny, 21n, 0n)).toThrow();
  });

  it('separates immediate purchases, the final 12 hours and flat unprofitable paths', () => {
    const early = [...idleOpportunities(oneWeek('2026-08-08T21:00Z'))];
    expect(early).toHaveLength(1);
    expect(early[0]).toMatchObject({
      anyHourUpperXor: '0.047068035205094102',
      laggedUpperXor: '0',
      firstExitNetXor: '0',
    });
    const [late] = idleOpportunities(oneWeek('2026-08-23T15:00Z'));
    expect(late).toMatchObject({
      laggedUpperXor: '0.066539523257124362',
      timedUpperXor: '0',
      reviewedUpperXor: '0',
    });
    const [none] = idleOpportunities(oneWeek('2026-08-08T22:00Z'));
    expect(none.anyHourUpperXor).toBe('0');
    expect(none.best2BuyUtc).toBe('');
    expect([...idleOpportunities(oneWeek('2026-08-08T20:00Z'))]).toEqual([]);
  });

  it('distinguishes an exact profitable fill from an exit Curve would decline', () => {
    const [row] = idleOpportunities(oneWeek('2026-07-14T01:00Z'));
    expect(row).toMatchObject({
      reviewPct: '5',
      timedUpperXor: '0.136951861847903853',
      reviewedUpperXor: '0.086227634848512428',
      best2Xor: '0.079276408588548718',
      firstExitNetXor: '0',
      profitableEntryHours: 0,
    });
  });

  it('cross-checks the chosen opening and first sale against exact practice quotes', () => {
    const market = oneWeek('2026-03-21T18:00Z');
    const [row] = idleOpportunities(market);
    expect(row).toMatchObject({
      firstExitSizeXor: '2',
      firstExitBuyUtc: '2026-03-26T07:00:00.000Z',
      firstExitSellUtc: '2026-03-26T13:00:00.000Z',
      firstExitNetXor: '0.447645972218101669',
    });
    const swap = createPracticeSwap(
      { inputPool: null, outputPool: market },
      { networkFeeXor: '0.100020612589707326', swapFeePercent: '0.6', slippagePercent: '0.5' },
      false
    );
    const order = units(row.firstExitSizeXor);
    const buy = swap(market.timestamps.indexOf(Date.parse(row.firstExitBuyUtc)), 'buy', order);
    const sell = swap(market.timestamps.indexOf(Date.parse(row.firstExitSellUtc)), 'sell', buy.output);
    expect(sell.output - order - 200041225179414652n).toBe(units(row.firstExitNetXor));
    expect(units(row.firstExitNetXor)).toBeLessThanOrEqual(units(row.reviewedUpperXor));
  });
});
