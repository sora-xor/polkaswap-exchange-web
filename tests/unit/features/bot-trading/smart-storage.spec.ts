import { describe, it, expect, vi } from 'vitest';
vi.unmock('@/lib/substrate/sdk/assets/consts');
import { toCodec } from '@/features/bot-trading/amounts';
import { assertSmartAllocation, reserveOrder, saveBotRecord, settleOrder } from '@/features/bot-trading/storage';
import type { BotOrder } from '@/features/bot-trading/types';
import { smartExecutionBot } from './smart-execution-fixtures';
import { executionOrder } from './execution-fixtures';

const units = (amount: string) => toCodec(amount, 18);

describe('Smart durable execution', () => {
  it('binds the exact approved snapshot and cannot extend or reactivate a session', () => {
    const next = smartExecutionBot(Date.now());
    const idle = { ...structuredClone(next), status: 'idle' as const, sessionExpiresAt: 0 };
    const paused = { ...structuredClone(next), status: 'paused' as const };
    expect(() => assertSmartAllocation(idle, next, structuredClone(idle))).not.toThrow();
    expect(() => assertSmartAllocation(paused, next, structuredClone(paused))).not.toThrow();
    expect(() => assertSmartAllocation(paused, next, next)).toThrow('session');
    expect(() => assertSmartAllocation(undefined, next, idle)).toThrow('session');
    expect(() => assertSmartAllocation(paused, next)).toThrow('session');
    const stopped = { ...paused, status: 'stopped' as const };
    expect(() => assertSmartAllocation(stopped, next, stopped)).toThrow('session');
    for (const change of [
      { sessionExpiresAt: next.sessionExpiresAt + 10000 },
      { smartDenominator: '1' },
      { state: { ...next.state, lastTradeAt: 100 } },
      { portfolio: { ...next.portfolio, trades: 1 } },
    ]) {
      expect(() => assertSmartAllocation(paused, { ...next, ...change }, paused)).toThrow('session');
    }
  });

  it('keeps failed fees and the full lot, and never lets a delayed signal erase a fill or lower the peak', () => {
    const bot = smartExecutionBot(Date.now());
    const { address: xor } = bot.assetIn;
    const { address: dai } = bot.assetOut;
    const ledger = { bots: [bot], orders: [] as BotOrder[] };
    const balances = { [xor]: units('20'), [dai]: units('5') };
    const reserve = (id: string, buy: boolean, amount: string) =>
      reserveOrder(
        ledger,
        {
          ...executionOrder(),
          id,
          intentId: id,
          network: bot.network,
          inputAsset: buy ? xor : dai,
          outputAsset: buy ? dai : xor,
          minOutputCodec: '1',
          inputCodec: units(amount),
        },
        balances
      );
    const settle = (id: string, output?: string) =>
      settleOrder(ledger, id, {
        success: !!output,
        actualFeeCodec: units('0.01'),
        outputCodec: units(output ?? '0'),
      });
    reserve('failed-buy', true, '2.35');
    settle('failed-buy');
    expect(bot.portfolio.failedFeesCodec).toBe(units('0.01'));
    const before = structuredClone(bot);
    reserve('buy', true, '2.35');
    settle('buy', '1.21');
    expect(bot.portfolio.openLotFeeCodec).toBe(units('0.01'));
    expect(bot.portfolio.openLotPrincipalCodec).toBe(units('2.35'));
    expect(() => saveBotRecord(ledger, before)).toThrow('stale');
    expect(() => reserve('double', true, '2')).toThrow('policy');
    expect(() => reserve('partial', false, '1.2')).toThrow('policy');
    reserve('failed-sell', false, '1.21');
    settle('failed-sell');
    expect(bot.portfolio.openLotFailedFeesCodec).toBe(units('0.01'));
    reserve('sell', false, '1.21');
    settle('sell', '2.6');
    settle('sell', '2.6');
    expect(bot.portfolio).toMatchObject({
      feesPaidCodec: units('0.04'),
      failedFeesCodec: units('0.02'),
      trades: 2,
      guardPeakCodec: units('10.21'),
      holdings: { [xor]: units('10.21'), [dai]: '0' },
    });
    expect(bot.portfolio.openLotPrincipalCodec).toBeUndefined();
    expect(bot.portfolio.openLotFeeCodec).toBeUndefined();
    expect(bot.portfolio.openLotFailedFeesCodec).toBeUndefined();
    const chart = structuredClone(bot);
    chart.portfolio.guardPeakCodec = units('10.5');
    const forged = structuredClone(chart);
    forged.portfolio.holdings[xor] = units('30');
    expect(() => saveBotRecord(ledger, forged)).toThrow('stale');
    saveBotRecord(ledger, chart);
    expect(ledger.bots[0].portfolio.guardPeakCodec).toBe(units('10.5'));
    expect(() => saveBotRecord(ledger, bot)).toThrow('stale');
  });
});
