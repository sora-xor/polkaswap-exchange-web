import { describe, expect, it } from 'vitest';

import { averageClose, bucketTrades, visiblePrices, type ChartDataItem } from '@/components/shared/Widget/tradeChart';
import { FPNumber } from '@/lib/substrate/sdk';

describe('trade chart', () => {
  it('averages only real closes within the visible time bounds, even with sparse candles', () => {
    const items: ChartDataItem[] = [
      [0, 1, 0.1, 0.1, 1, 200],
      [10, 2, 0.2, 0.2, 2, 20],
      [100, 3, 0.3, 0.3, 3, 0],
    ];
    expect(averageClose(visiblePrices(items, 0, 10))?.toString()).toBe('0.15');
    expect(averageClose(visiblePrices(items, 25, 75))).toBeNull();
    expect(averageClose(visiblePrices(items, 0, 100))?.toString()).toBe('0.2');
    expect(averageClose(visiblePrices(items, 20, 100))?.toString()).toBe('0.3');
  });

  it('groups same-side trades at calendar boundaries with independent prices and no invented buckets', () => {
    const buy = { timestamp: 1, side: 'buy' as const, amount: FPNumber.ONE, quote: FPNumber.TWO, price: FPNumber.TWO };
    const trades = [
      buy,
      { ...buy, timestamp: 299_999, amount: FPNumber.THREE, quote: new FPNumber(12), price: new FPNumber(4) },
      { ...buy, timestamp: 20, side: 'sell' as const },
      { ...buy, timestamp: 300_000 },
      { ...buy, timestamp: 900_000 },
    ];
    const markers = bucketTrades(trades, 300_000);
    expect([...markers.keys()]).toEqual([0, 1, 3]);
    expect(markers.get(0)?.map((m) => [m.side, m.count, m.amount.toString(), m.price.toString()])).toEqual([
      ['buy', 2, '4', '3.5'],
      ['sell', 1, '1', '2'],
    ]);
    expect(bucketTrades(trades, 900_000).get(0)?.[0].count).toBe(3);
    expect(bucketTrades(trades, 0).size).toBe(0);
    expect(buy.amount.toString()).toBe('1');
  });
});
