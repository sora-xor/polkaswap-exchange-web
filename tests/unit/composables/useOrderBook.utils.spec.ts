import { describe, expect, it, vi } from 'vitest';

import { FPNumber } from '@/lib/substrate/sdk';
import { PriceVariant } from '@/lib/substrate/liquidity-proxy';

import { LimitOrderType } from '@/consts';
import {
  createFillPriceHandler,
  formatOrderRows,
  runOrderBookSubscription,
  type OrderBookPriceVolumeAggregated,
} from '@/composables/useOrderBook.utils';

describe('useOrderBook.utils', () => {
  describe('formatOrderRows', () => {
    it('preserves low ticks, lot units and adjacent prices in decimal-comma locales', () => {
      const decimal = FPNumber.DELIMITERS_CONFIG.decimal;
      FPNumber.DELIMITERS_CONFIG.decimal = ',';
      try {
        const rows = formatOrderRows({
          orders: [
            [new FPNumber('0.00000001'), new FPNumber('1.000000001')],
            [new FPNumber('0.00000002'), new FPNumber('2')],
          ],
          tickSize: new FPNumber('0.00000001'),
          stepLotSize: new FPNumber('0.000000001'),
          selectedStep: '0.00000001',
        });
        expect(rows[0]).toMatchObject({ price: '0.00000001', amount: '1.000000001', total: '0.00000001000000001' });
        expect(rows[1].price).toBe('0.00000002');
      } finally {
        FPNumber.DELIMITERS_CONFIG.decimal = decimal;
      }
    });

    it('shows a positive total below one tick for a fractional lot', () => {
      const [row] = formatOrderRows({
        orders: [[new FPNumber('0.01'), new FPNumber('0.1')]],
        tickSize: new FPNumber('0.01'),
        stepLotSize: new FPNumber('0.1'),
        selectedStep: '0.01',
      });
      expect(row.total).toBe('0.001');
    });

    it('retains fractional aggregated totals below the tick', () => {
      const [row] = formatOrderRows({
        orders: [[new FPNumber('0.02'), new FPNumber('0.2'), new FPNumber('0.003')]],
        tickSize: new FPNumber('0.01'),
        stepLotSize: new FPNumber('0.1'),
        selectedStep: '0.1',
      });
      expect(row.total).toBe('0.003');
    });

    it('retains order values beyond binary floating-point precision', () => {
      const [row] = formatOrderRows({
        orders: [[new FPNumber('9007199254740993.01'), FPNumber.ONE]],
        tickSize: new FPNumber('0.01'),
        stepLotSize: FPNumber.ONE,
        selectedStep: '0.01',
      });
      expect(row).toMatchObject({ price: '9007199254740993.01', total: '9007199254740993.01' });
    });

    it('normalises order book entries using tick/lot precision', () => {
      const rows = formatOrderRows({
        orders: [
          [new FPNumber(10), new FPNumber(2), new FPNumber(20)],
          [new FPNumber(11), new FPNumber(1), new FPNumber(31)],
        ] as unknown as OrderBookPriceVolumeAggregated[],
        tickSize: 0.01,
        stepLotSize: 0.001,
        selectedStep: '0.01',
      });

      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({
        price: '10.00',
        amount: '2.000',
        total: '20.00',
        filled: 100,
      });
      expect(rows[1]).toMatchObject({
        price: '11.00',
        amount: '1.000',
        total: '11.00',
        filled: 50,
      });
    });

    it('falls back to aggregated totals when the selected step differs from tick size', () => {
      const rows = formatOrderRows({
        orders: [
          [new FPNumber(10.5), new FPNumber(3), new FPNumber(45)],
          [new FPNumber(9.5), new FPNumber(1.1), new FPNumber(55)],
        ] as unknown as OrderBookPriceVolumeAggregated[],
        tickSize: 0.01,
        stepLotSize: 0.001,
        selectedStep: '0.001',
      });

      expect(rows[0].total).toBe('45.00');
      expect(rows[1].total).toBe('55.00');
    });

    it('omits rows with zero amounts', () => {
      const rows = formatOrderRows({
        orders: [
          [new FPNumber(10), new FPNumber(0), new FPNumber(0)],
          [new FPNumber(11), new FPNumber(1), new FPNumber(11)],
        ] as unknown as OrderBookPriceVolumeAggregated[],
        tickSize: 0.01,
        stepLotSize: 0.001,
        selectedStep: '0.01',
      });

      expect(rows).toHaveLength(1);
      expect(rows[0].price).toBe('11.00');
    });
  });

  describe('createFillPriceHandler', () => {
    it.each(['0.00000001', '9007199254740993.01'])('fills the exact limit price %s', (price) => {
      const setQuoteValue = vi.fn();
      createFillPriceHandler(LimitOrderType.limit, { setSide: vi.fn(), setQuoteValue })(price, PriceVariant.Buy);
      expect(setQuoteValue).toHaveBeenCalledWith(price);
    });

    it('updates store callbacks for limit orders', () => {
      const setSide = vi.fn();
      const setQuoteValue = vi.fn();
      const handler = createFillPriceHandler(LimitOrderType.limit, { setSide, setQuoteValue });

      handler('12.34', PriceVariant.Buy);

      expect(setSide).toHaveBeenCalledWith(PriceVariant.Buy);
      expect(setQuoteValue).toHaveBeenCalledWith('12.34');
    });

    it('ignores clicks for market orders', () => {
      const setSide = vi.fn();
      const setQuoteValue = vi.fn();
      const handler = createFillPriceHandler(LimitOrderType.market, { setSide, setQuoteValue });

      handler('99.99', PriceVariant.Sell);

      expect(setSide).not.toHaveBeenCalled();
      expect(setQuoteValue).not.toHaveBeenCalled();
    });
  });

  describe('runOrderBookSubscription', () => {
    it('wraps the order book subscribe call with loader hooks', async () => {
      const calls: string[] = [];
      const withLoading = vi.fn(async (handler: () => Promise<void>) => {
        calls.push('widget-loading');
        await handler();
      });
      const withParentLoading = vi.fn(async (handler: () => Promise<void>) => {
        calls.push('parent-loading');
        await handler();
      });
      const subscribe = vi.fn(async () => {
        calls.push('subscribe');
      });

      await runOrderBookSubscription({ withLoading, withParentLoading, subscribe });

      expect(withLoading).toHaveBeenCalledTimes(1);
      expect(withParentLoading).toHaveBeenCalledTimes(1);
      expect(subscribe).toHaveBeenCalledTimes(1);
      expect(calls).toEqual(['widget-loading', 'parent-loading', 'subscribe']);
    });
  });
});
