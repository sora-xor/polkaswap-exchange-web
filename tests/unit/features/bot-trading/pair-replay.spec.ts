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
  it('shows the penultimate-day opportunity only on a new approval with more than 24 hours left', () => {
    const history = [
      ...Array<bigint>(24).fill(at(140)),
      ...Array<bigint>(23).fill(at(115)),
      at(100),
      ...Array<bigint>(24).fill(at(140)),
    ];
    expect(replayPair(history, 0, PAIR_POOL, costs, 'pair-v14')).toMatchObject({ trades: 2, open: false });
    expect(replayPair(history.slice(0, -1), 0, PAIR_POOL, costs, 'pair-v14').trades).toBe(0);
    expect(replayPair(history, 0, PAIR_POOL, costs, 'pair-v13').trades).toBe(0);
  });
  it.each([
    'pair-v6',
    'pair-v7',
    'pair-v8',
    'pair-v9',
    'pair-v10',
    'pair-v11',
    'pair-v12',
    'pair-v13',
    'pair-v14',
    'pair-v15',
    'pair-v16',
    'pair-v17',
    'pair-v18',
    'pair-v19',
    'pair-v20',
    'pair-v21',
    'pair-v22',
    'pair-v23',
    'pair-v24',
    'pair-v25',
    'pair-v26',
    'pair-v27',
    'pair-v28',
  ] as const)('uses the opening dip only once across two identical price windows in a %s review', (policy) => {
    const history = closes();
    for (const i of [WARM_UP, WARM_UP + 72]) {
      history[i - 2] = at(140);
      history[i - 1] = at(120);
      history[i + 1] = at(140);
      history[i + 2] = at(140);
    }
    const result = replayPair(history, 0, PAIR_POOL, costs, policy);
    expect(result.fills.slice(0, 2).map(({ side, timestamp }) => [side, timestamp / HOUR])).toEqual([
      ['buy', WARM_UP],
      ['sell', WARM_UP + 1],
    ]);
    expect(result.fills.some((fill) => fill.timestamp === (WARM_UP + 72) * HOUR)).toBe(false);
  });

  it('avoids an unsold position after a failed bounce while preserving the saved v6 replay', () => {
    const history = closes();
    history[0] = at(104);
    history.fill(at(155), 1, 24);
    history.fill(at(145), 24, 36);
    history.fill(at(132), 36, 42);
    history.fill(at(120), 42, 46);
    history[46] = at(130);
    expect(replayPair(history, 0, PAIR_POOL, costs, 'pair-v6')).toMatchObject({ trades: 1, open: true });
    expect(replayPair(history, 0, PAIR_POOL, costs, 'pair-v7')).toMatchObject({ trades: 0, open: false });
    expect(replayPair(history, 0, PAIR_POOL, costs, 'pair-v8')).toMatchObject({ trades: 0, open: false });
    expect(replayPair(history, 0, PAIR_POOL, costs, 'pair-v9')).toMatchObject({ trades: 0, open: false });
  });

  it('uses the remaining session time for an early recovery and waits one hour on a new high', () => {
    const history = [at(100), ...Array<bigint>(46).fill(at(112)), at(100), ...Array<bigint>(335).fill(at(130))];
    expect(replayPair(history, 0, PAIR_POOL, costs, 'pair-v4').trades).toBe(0);
    const active = replayPair(history, 0, PAIR_POOL, costs, 'pair-v5');
    expect(active.fills.map(({ side, timestamp }) => [side, timestamp / HOUR])).toEqual([
      ['buy', 47],
      ['sell', 49],
    ]);
    expect(replayPair(history.slice(0, 47 + 144), 0, PAIR_POOL, costs, 'pair-v5').trades).toBe(0);
  });

  it('closes two consecutive pullbacks in one Active review and pays for four swaps', () => {
    const history = closes();
    history.fill(at(125), 48, 58);
    history.fill(at(125), 85, 95);
    history.fill(at(125), 96);
    const replay = replayPair(history, 0, PAIR_POOL, costs, 'pair-v4');
    expect(replay).toMatchObject({ trades: 4, open: false });
    expect(replay.fills.map(({ timestamp }) => timestamp / HOUR)).toEqual([58, 85, 95, 96]);
    for (const i of [0, 2]) {
      const [buy, sell] = replay.fills.slice(i, i + 2);
      expect(buy.side).toBe('buy');
      expect(sell.side).toBe('sell');
      expect(sell.inputCodec).toBe(buy.outputCodec);
      expect((BigInt(sell.outputCodec) - costs.sellFee) * 100n).toBeGreaterThanOrEqual(
        (BigInt(buy.inputCodec) + costs.buyFee) * 103n
      );
    }
  });

  it('completes an extra recovery trade only under the selected active terms', () => {
    const history = closes();
    history.fill(at(125), WARM_UP - 14, WARM_UP);
    history.fill(at(125), WARM_UP + 1);
    expect(replayPair(history, 0, PAIR_POOL, costs).trades).toBe(0);
    const replay = replayPair(history, 0, PAIR_POOL, costs, 'pair-v3');
    expect(replay).toMatchObject({ trades: 2, open: false });
    const [buy, sell] = replay.fills;
    expect(buy.inputCodec).toBe('3460000000000000000');
    expect(sell.inputCodec).toBe(buy.outputCodec);
    expect(BigInt(sell.outputCodec) - costs.sellFee).toBeGreaterThanOrEqual(
      ((BigInt(buy.inputCodec) + costs.buyFee) * 103n) / 100n
    );
  });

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

  it('prices a deep dip with the same reviewed token ceiling as the live order', () => {
    const deep = { xor: 400n * E18, token: 1_600n * E18 };
    const result = replayPair(closes({ 100: 35 }), 0, deep, costs);
    expect(result).toMatchObject({ trades: 2, open: false });
    const dip = pairPoolAt(deep, at(35));
    const spent = BigInt(result.fills[0].inputCodec);
    const limit = (80n * E18 * 98n) / 100n;
    expect(spent).toBeLessThan(8n * E18);
    expect(pairBuy(dip, spent)).toBeLessThanOrEqual(limit);
    expect(pairBuy(dip, spent + E18 / 100n)).toBeGreaterThan(limit);
    expect(result.fills[1].inputCodec).toBe(result.fills[0].outputCodec);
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
