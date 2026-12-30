/** Read-only geometry for the historical market picker and the four test periods. */
import { fromCodec } from '@/features/bot-trading/amounts';
import type { QuantEquityPoint, QuantMarket, QuantMarketResult } from '@/features/bot-trading/quant-loop';

const HOUR = 3_600_000;

/** Extract just the hourly closes belonging to this verified run. Never extend a chart past its test. */
export function studyCloses(market: QuantMarketResult, history: QuantMarket | null): bigint[] {
  const run = market.walkForward;
  if (!run || !history || history.asset.address !== market.asset.address) return [];
  const first = history.timestamps.indexOf(run.startAt);
  const last = history.timestamps.indexOf(run.endAt);
  if (first < 0 || last <= first || last >= history.closeUnits.length) return [];
  for (let index = first; index <= last; index++) {
    if (history.timestamps[index] !== run.startAt + (index - first) * HOUR || !(history.closeUnits[index] > 0n))
      return [];
  }
  const prices = history.closeUnits.slice(first, last + 1);
  for (const point of run.equity) {
    const close = prices[(point.timestamp - run.startAt) / HOUR];
    if (!close || fromCodec(close.toString(), 36) !== point.price) return [];
  }
  return prices;
}

/**
 * A period without a selected strategy holds exactly the same XOR balance all the way through.
 * Recover only its observed market prices. Never invent intermediate bot valuations in active periods.
 */
export function studyTimeline(market: QuantMarketResult, closes: readonly bigint[]): QuantEquityPoint[] {
  const run = market.walkForward;
  if (!run || !closes.length) return run?.equity ?? [];
  const idle = market.folds.filter((fold) => !fold.family && !fold.trades && !fold.candidateId);
  if (!idle.length) return run.equity;
  const timeline: QuantEquityPoint[] = [];
  for (const [index, point] of run.equity.entries()) {
    timeline.push(point);
    const next = run.equity[index + 1];
    if (
      !next ||
      next.value !== point.value ||
      !idle.some((fold) => point.timestamp === fold.startAt && next.timestamp === fold.endAt)
    )
      continue;
    for (let timestamp = point.timestamp + HOUR; timestamp < next.timestamp; timestamp += HOUR) {
      const close = closes[(timestamp - run.startAt) / HOUR];
      if (!close) return run.equity;
      timeline.push({ timestamp, value: point.value, price: fromCodec(close.toString(), 36) });
    }
  }
  return timeline;
}

/** Project base units directly to hundredths of a pixel. Preserve even a one-unit range. */
function priceScale(prices: readonly bigint[], height: number) {
  let low = prices[0],
    high = low;
  for (const close of prices) {
    if (close < low) low = close;
    if (close > high) high = close;
  }
  return (value: bigint) =>
    high === low ? height / 2 : Number(((high - value) * BigInt(100 * height)) / (high - low)) / 100;
}

/** A 60px market preview keeps both extremes in each horizontal bucket in chronological order. */
export function pricePreview(prices: readonly bigint[]): string {
  if (prices.length < 2) return '';
  const y = priceScale(prices, 20);
  const point = (i: number) => ((i * 60) / (prices.length - 1)).toFixed(2) + ' ' + y(prices[i]);
  const line = ['M' + point(0)];
  const step = Math.ceil(prices.length / 42);
  for (let i = 1; i < prices.length - 1; i += step) {
    let min = i,
      max = i;
    for (let j = i + 1; j < Math.min(i + step, prices.length - 1); j++) {
      if (prices[j] < prices[min]) min = j;
      if (prices[j] > prices[max]) max = j;
    }
    line.push('L' + point(Math.min(min, max)));
    if (min !== max) line.push('L' + point(Math.max(min, max)));
  }
  line.push('L' + point(prices.length - 1));
  return line.join(' ');
}

/** Compact candlesticks show open, high, low and close among each group of recorded hourly closes. */
export function periodCandles(prices: readonly bigint[], from: number, to: number) {
  if (from < 0 || to >= prices.length * HOUR || !Number.isInteger(from / HOUR) || !Number.isInteger(to / HOUR))
    return [];
  const values = prices.slice(from / HOUR, to / HOUR + 1);
  if (values.length < 2) return [];
  const y = priceScale(values, 28);
  const count = Math.min(24, Math.floor(values.length / 2));
  return Array.from({ length: count }, (_, i) => {
    const start = Math.floor((i * values.length) / count);
    const end = Math.floor(((i + 1) * values.length) / count);
    const open = values[start],
      close = values[end - 1];
    let low = open,
      high = open;
    for (let j = start + 1; j < end; j++) {
      if (values[j] < low) low = values[j];
      if (values[j] > high) high = values[j];
    }
    const x = ((i + 0.5) * 100) / count;
    return {
      x,
      high: y(high),
      low: y(low),
      top: Math.min(y(open), y(close)),
      height: Math.max(1.5, Math.abs(y(open) - y(close))),
      tone: close > open ? 'up' : close < open ? 'down' : 'flat',
    };
  });
}

/** Group cells by direction so thousands of exact hourly comparisons need just three SVG paths. */
export function hourMatrix(closes: readonly bigint[]) {
  const rows = closes.length > 960 ? 24 : 12;
  const counts = { up: 0, down: 0, flat: 0 };
  const columns = Math.ceil(closes.length / rows);
  const paths = { up: '', down: '', flat: '' };
  for (const [i, close] of closes.entries()) {
    const previous = closes[i - 1] ?? close;
    const sign = close === previous ? 'flat' : close > previous ? 'up' : 'down';
    if (i > 0) counts[sign]++;
    paths[sign] += 'M' + Math.floor(i / rows) + ' ' + (i % rows) + 'h.78v.78h-.78Z';
  }
  return { rows, columns, paths, counts };
}
