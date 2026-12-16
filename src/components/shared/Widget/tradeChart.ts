import { FPNumber } from '@/lib/substrate/sdk';
import { CHART_PRICE_PRECISION, chartPriceRatio } from '@/utils/fp';

import type { ChartTrade } from '@/indexer/queries/asset/tradeHistory';
import type { OCLH } from '@/types/chart';

export type ChartDataItem = [number, ...OCLH, number];

/** ECharts zoom percentages select time, which can include gaps between real observations. */
export function visiblePrices(items: readonly ChartDataItem[], start: number, end: number) {
  if (!items.length || (start === 0 && end === 100)) return items;
  const first = items[0][0];
  const span = items[items.length - 1][0] - first;
  const from = first + (span * start) / 100;
  const to = first + (span * end) / 100;
  return items.filter(([time]) => time >= from && time <= to);
}

/** Arithmetic mean of observed closes in chart units, with no volume or gap weighting. */
export function averageClose(items: readonly ChartDataItem[]): FPNumber | null {
  if (!items.length) return null;
  const sum = items.reduce((total, [, , close]) => total.add(close), new FPNumber(0, CHART_PRICE_PRECISION));
  const average = chartPriceRatio(sum, new FPNumber(items.length));
  return FPNumber.gt(average, FPNumber.ZERO) ? average : null;
}

interface TradeMarker extends ChartTrade {
  count: number;
}

/** Match calendar intervals, even when the snapshot timestamp is the last block in that interval. */
export function bucketTrades(trades: readonly ChartTrade[], intervalMs: number): Map<number, TradeMarker[]> {
  const buckets = new Map<number, TradeMarker[]>();
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) return buckets;
  for (const trade of trades) {
    const bucket = Math.floor(trade.timestamp / intervalMs);
    const markers = buckets.get(bucket) ?? [];
    const marker = markers.find((item) => item.side === trade.side);
    if (marker) {
      marker.count++;
      marker.quote = marker.quote.add(trade.quote);
      marker.amount = marker.amount.add(trade.amount);
      marker.price = chartPriceRatio(marker.quote, marker.amount);
    } else {
      markers.push({ ...trade, count: 1 });
    }
    buckets.set(bucket, markers);
  }
  return buckets;
}
