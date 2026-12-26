import { describe, expect, it } from 'vitest';
import { replayPair } from '@/features/bot-trading/pair-replay';
import { PAIR_WINDOW, pairBuy, pairPoolAt, pairPrice, type PairCosts } from '@/features/bot-trading/pair-rule';
import { PAIR_POOL } from './pair-fixtures';

const HOUR = 3_600_000;
const E18 = 10n ** 18n;
/** Closes before the first scored hour. They only fill the average. */
const WARM_UP = PAIR_WINDOW - 1;
const costs: PairCosts = { buyFee: E18 / 10n, sellFee: E18 / 10n, slippageBps: 50n };
const base = pairPrice(PAIR_POOL);
const at = (percent: number) => (base * BigInt(percent)) / 100n;
/** Hourly closes for 14 days and their first average, at one price, with some of the scored hours replaced. */
const closes = (changes: Record<number, number> = {}) =>
  Array.from({ length: 336 + WARM_UP }, (_, i) => at(changes[i - WARM_UP] ?? 100));

describe('Smart pair replay', () => {
  it('does nothing in a flat market', () => {
    expect(replayPair(closes(), 0, PAIR_POOL, costs)).toEqual({
      returnPercent: '0',
      drawdownPercent: '0',
      trades: 0,
      fills: [],
      open: false,
    });
  });

  it('buys a sharp drop once, sells at the average and counts every fee', () => {
    const start = Date.UTC(2026, 10, 1);
    const result = replayPair(closes({ 100: 78, 101: 80 }), start, PAIR_POOL, costs);
    expect(result.fills.map(({ side, timestamp }) => [side, (timestamp - start) / HOUR - WARM_UP])).toEqual([
      ['buy', 100],
      ['sell', 102],
    ]);
    const [buy, sell] = result.fills;
    // The purchase gets the least that its slippage allows.
    const least = (pairBuy(pairPoolAt(PAIR_POOL, at(78)), BigInt(buy.inputCodec)) * 9_950n) / 10_000n;
    expect(buy.outputCodec).toBe(least.toString());
    expect(sell.inputCodec).toBe(buy.outputCodec);
    const gain = BigInt(sell.outputCodec) - BigInt(buy.inputCodec) - costs.buyFee - costs.sellFee;
    // The target is 3% of what was paid, and the result is rounded down to two decimals.
    expect(gain * 100n).toBeGreaterThanOrEqual(3n * (BigInt(buy.inputCodec) + costs.buyFee));
    expect(result.returnPercent).toBe((Number((gain * 10_000n) / (10n * E18)) / 100).toString());
    expect(Number(result.drawdownPercent)).toBeGreaterThan(0);
    expect(result).toMatchObject({ trades: 2, open: false });
  });

  it('keeps a position that never recovers and shows its loss at what a sale would pay', () => {
    const fall = Object.fromEntries(Array.from({ length: 236 }, (_, i) => [100 + i, 70]));
    const result = replayPair(closes(fall), 0, PAIR_POOL, costs);
    expect(result).toMatchObject({ trades: 1, open: true });
    expect(result.returnPercent).toMatch(/^-\d+(\.\d{1,2})?$/);
    expect(Number(result.drawdownPercent)).toBeGreaterThanOrEqual(-Number(result.returnPercent) - 0.01);
  });

  it('never spends more than 8 XOR in one order, even after gains in a deep pool', () => {
    const deep = { xor: PAIR_POOL.xor * 50n, token: PAIR_POOL.token * 50n };
    const drops = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [30 * (i + 1), 60]));
    const buys = replayPair(closes(drops), 0, deep, costs).fills.filter(({ side }) => side === 'buy');
    expect(buys).toHaveLength(6);
    expect(new Set(buys.map(({ inputCodec }) => inputCodec))).toEqual(new Set([(8n * E18).toString()]));
  });

  it('opens nothing in the last 48 hours', () => {
    const last = 336 - 48;
    expect(replayPair(closes({ [last - 1]: 75 }), 0, PAIR_POOL, costs).trades).toBeGreaterThan(0);
    expect(replayPair(closes({ [last]: 75 }), 0, PAIR_POOL, costs).trades).toBe(0);
  });

  it('stops when the fee reserve cannot pay for another round trip', () => {
    const drops = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [30 * (i + 1), 60]));
    const dear = { ...costs, buyFee: E18 / 2n, sellFee: E18 / 2n };
    expect(replayPair(closes(drops), 0, PAIR_POOL, dear).trades).toBe(2);
    expect(replayPair(closes(drops), 0, PAIR_POOL, costs).trades).toBe(18);
  });

  it('stays out when the network fees eat the recovery', () => {
    const dear = { ...costs, buyFee: E18 / 2n, sellFee: E18 / 2n };
    expect(replayPair(closes({ 100: 78 }), 0, PAIR_POOL, costs).trades).toBe(2);
    expect(replayPair(closes({ 100: 78 }), 0, PAIR_POOL, dear).trades).toBe(0);
  });

  it('refuses a history without a scored hour', () => {
    expect(() => replayPair(closes().slice(0, PAIR_WINDOW), 0, PAIR_POOL, costs)).toThrow('bots.errors.history');
  });
});
