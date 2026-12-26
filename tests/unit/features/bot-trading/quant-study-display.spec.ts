import { describe, expect, it } from 'vitest';
import { fromCodec } from '@/features/bot-trading/amounts';
import type { QuantMarket, QuantMarketResult } from '@/features/bot-trading/quant-loop';
import {
  hourMatrix,
  periodCandles,
  pricePreview,
  studyCloses,
  studyTimeline,
} from '@/features/bot-trading/quant-study-display';

const hour = 3_600_000;

/** Four closes in a six-hour archive. The first two price moves are smaller than a floating-point ULP. */
function example() {
  const asset = { address: '0xab', symbol: 'VAL', decimals: 18 };
  const closeUnits = [0n, 0n, 2n, 1n, 4n, 0n].map((delta) => 10n ** 36n + delta);
  const history: QuantMarket = {
    asset,
    closeUnits,
    xorReserves: [],
    tokenReserves: [],
    closes: new Float64Array(),
    medianXorDepth: 42,
    timestamps: closeUnits.map((_, index) => index * hour),
  };
  const market: QuantMarketResult = {
    asset,
    status: 'watch',
    medianXorDepth: 42,
    final: null,
    folds: [
      {
        startAt: hour,
        endAt: 4 * hour,
        candidateId: null,
        family: null,
        robust: 0,
        trades: 0,
        returnPercent: '0.00',
        priceChangePercent: '0.00',
      },
    ],
    walkForward: {
      startAt: hour,
      endAt: 4 * hour,
      trades: 0,
      returnPercent: '0.00',
      priceChangePercent: '0.00',
      drawdownPercent: '0.00',
      fills: [],
      equity: [1, 4].map((index) => ({
        timestamp: index * hour,
        value: '10',
        price: fromCodec(closeUnits[index].toString(), 36),
      })),
      cadence: { episodes: 0, daysPerEpisode: null, holdHours: null, lastEntryAt: null },
    },
  };
  return { market, history };
}

describe('Historical study display', () => {
  it('limits the chart to exact closes in the test and fills only proven inactive hours', () => {
    const { market, history } = example();
    const prices = studyCloses(market, history);
    expect(prices).toEqual(history.closeUnits.slice(1, 5));
    const timeline = studyTimeline(market, prices);
    expect(timeline.map((p) => p.timestamp)).toEqual([hour, 2 * hour, 3 * hour, 4 * hour]);
    expect(timeline[1]).toMatchObject({ value: '10', price: '1.' + '0'.repeat(35) + '2' });
    expect(market.walkForward!.equity).toHaveLength(2);
    expect(studyTimeline(market, prices.slice(0, 2))).toBe(market.walkForward!.equity);
    market.folds[0].family = 'trend';
    expect(studyTimeline(market, prices)).toBe(market.walkForward!.equity);
    market.folds[0].family = null;
    market.walkForward!.equity[1].value = '9';
    expect(studyTimeline(market, prices)).toEqual(market.walkForward!.equity);
  });

  it('does not draw prices for another market, invalid hours, changed closes or an absent replay', () => {
    const { market, history } = example();
    expect(studyCloses(market, null)).toEqual([]);
    expect(studyCloses(market, { ...history, asset: { ...history.asset, address: '0xcd' } })).toEqual([]);
    expect(studyCloses(market, { ...history, timestamps: [] })).toEqual([]);
    expect(
      studyCloses(market, { ...history, timestamps: history.timestamps.map((v, i) => (i === 3 ? v + 1 : v)) })
    ).toEqual([]);
    history.closeUnits[1]++;
    expect(studyCloses(market, history)).toEqual([]);
    market.walkForward = null;
    expect(studyCloses(market, history)).toEqual([]);
    expect(studyTimeline(market, [])).toEqual([]);
  });

  it('preserves extremes and chronological order when downsampling the market tabs', () => {
    const values = Array<bigint>(80).fill(10n ** 36n);
    values[1]++;
    values[2]--;
    const line = pricePreview(values);
    expect(line).toMatch(/^M0.00 10 L0.76 0 L1.52 20 /);
    expect(line).toMatch(/L60.00 10$/);
    expect(pricePreview([1n, 1n])).toBe('M0.00 10 L60.00 10');
    expect(pricePreview([])).toBe('');
  });

  it('segments each period into nonoverlapping groups with candle directions from exact closes', () => {
    const { history } = example();
    expect(periodCandles(history.closeUnits, hour, 4 * hour)).toMatchObject([
      { x: 25, high: 14, low: 28, top: 14, height: 14, tone: 'up' },
      { x: 75, high: 0, low: 21, top: 0, height: 21, tone: 'up' },
    ]);
    expect(periodCandles([3n, 2n, 1n, 1n], 0, 3 * hour).map((p) => p.tone)).toEqual(['down', 'flat']);
    expect(periodCandles([], 0, hour)).toEqual([]);
    expect(periodCandles(Array(241).fill(1n), 0, 240 * hour)).toHaveLength(24);
  });

  it('uses one grid cell per observation including unchanged closes and short final columns', () => {
    const { history } = example();
    const hours = hourMatrix(history.closeUnits);
    expect(hours.columns).toBe(1);
    expect(hours.paths.flat.match(/M/g)).toHaveLength(2);
    expect(hours.paths.up.match(/M/g)).toHaveLength(2);
    expect(hours.paths.down.match(/M/g)).toHaveLength(2);
    expect(hourMatrix(Array(504).fill(1n))).toMatchObject({ rows: 12, columns: 42 });
    expect(hourMatrix(Array(2425).fill(1n))).toMatchObject({ rows: 24, columns: 102 });
    expect(hourMatrix([]).columns).toBe(0);
  });
});
