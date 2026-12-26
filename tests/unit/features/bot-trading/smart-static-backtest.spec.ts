// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { runBacktest } from '@/features/bot-trading/engine';
import type { BacktestTrade } from '@/features/bot-trading/types';
import { smartCandles, smartExecutionBot } from './smart-execution-fixtures';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const now = Date.UTC(2026, 11, 15, 14, 10);
const hour = 3_600_000;
const signals = smartCandles(now);
const start = signals[signals.length - 1].timestamp;
const history = {
  candles: [
    ...signals,
    ...Array.from({ length: 168 }, (_, index) => ({
      timestamp: start + (index + 1) * hour,
      close: index === 0 ? '1' : '3',
    })),
  ],
  denominationVerified: true,
  missing: 0,
};
const terms = {
  slippagePercent: '0.5',
  feeCodec: toCodec('0.1', 18),
  sellFeeCodec: toCodec('0.1', 18),
  swapFeePercent: '0.6',
  sellSwapFeePercent: '0.6',
  priceImpactPercent: '2.573419138620474275',
  sellPriceImpactPercent: '2.508855764223562085',
  sellAmountIn: '3',
};

/** Record only accepted paper fills from the saved-bot backtest. */
function backtest(policy: 'smart-v10' | 'smart-v11' | 'smart-v12', options: Partial<typeof terms> = {}) {
  const bot = smartExecutionBot(now);
  bot.strategy.quotePolicy = policy;
  const trades: BacktestTrade[] = [];
  const result = runBacktest(bot, history, { ...terms, ...options, onTrade: (trade) => trades.push(trade) });
  return { trades, result, bot };
}

describe('Smart close-only backtest impact', () => {
  it.each([
    ['smart-v11', '1.875', '1824314180147623407', '5329502531077416677', '1676500843692472225'],
    ['smart-v12', '1.65', '1608531299484180102', '4707699894309034072', '1469233298103011357'],
  ] as const)('re-prices the smaller %s order on both sides', (policy, amount, dai, xor, mark) => {
    const { trades, result, bot } = backtest(policy);
    expect(trades.map((trade) => trade.action)).toEqual(['buy', 'sell']);
    expect(bot.portfolio.trades).toBe(0);
    expect(result.trades).toBe(2);
    expect(trades[0]).toMatchObject({ amount, outputCodec: dai });
    expect(trades[1]).toMatchObject({ inputCodec: dai, outputCodec: xor });
    expect(result.equity.find((point) => point.timestamp === trades[0].timestamp)?.liquidation).toMatchObject({
      heldDaiCodec: dai,
      creditedXorCodec: mark,
    });
  });

  it('still rejects excess entry impact and marks an oversized sale as blocked', () => {
    expect(backtest('smart-v11', { priceImpactPercent: '5' }).trades).toHaveLength(0);
    const { trades, result } = backtest('smart-v12', { sellAmountIn: '0.1' });
    expect(trades.map((trade) => trade.action)).toEqual(['buy']);
    expect(result.equity.at(-1)?.liquidation).toMatchObject({
      heldDaiCodec: trades[0].outputCodec,
      creditedXorCodec: '0',
    });
    expect(() => backtest('smart-v12', { sellAmountIn: '0' })).toThrow('bots.errors.quote');
  });

  it.each([
    ['smart-v11', '2.52'],
    ['smart-v12', '2.65'],
  ] as const)('lets a %s repeat consult the preceding complete window on a dip', (policy, price) => {
    const candles = [
      ...signals,
      ...Array.from({ length: 338 }, (_, index) => {
        let close = '3';
        if (index === 0) close = '1';
        else if (policy === 'smart-v12' && index <= 133) close = '3.3';
        else if (index === 169) close = '2.85';
        else if (index === 170) close = price;
        return { timestamp: start + (index + 1) * hour, close };
      }),
    ];
    const bot = smartExecutionBot(now);
    bot.strategy.quotePolicy = policy;
    const buys: number[] = [];
    runBacktest(
      bot,
      { ...history, candles },
      {
        ...terms,
        onTrade: (trade) => {
          if (trade.action === 'buy') buys.push((trade.timestamp - start) / hour);
        },
      }
    );
    expect(buys).toEqual([1, 171]);
  });

  it('keeps fixed reverse impact without its input and leaves earlier policies unchanged', () => {
    const { trades } = backtest('smart-v11', { sellAmountIn: undefined });
    const unchanged = backtest('smart-v11', { sellAmountIn: '1.824314180147623407' });
    expect(trades).toEqual(unchanged.trades);
    const old = backtest('smart-v10');
    expect(old.trades).toHaveLength(2);
    expect(backtest('smart-v10', { sellAmountIn: '0.1' }).trades).toEqual(old.trades);
  });
});
