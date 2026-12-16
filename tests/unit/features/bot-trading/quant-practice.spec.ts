// @vitest-environment node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import {
  parseQuantArchive,
  replayQuantCandidate,
  type QuantMarket,
  type QuantReplayCosts,
} from '@/features/bot-trading/quant-loop';
import {
  practiceComparison,
  practiceSizes,
  practiceTraces,
  type PracticeRow,
} from '@/features/bot-trading/quant-practice';
import { STUDIO_RECIPES, studioCandidate } from '@/features/bot-trading/quant-studio';

const HOUR = 3_600_000;
const START = Date.UTC(2026, 2, 1);
const UNIT = 10n ** 18n;
const COSTS: QuantReplayCosts = {
  networkFeeXor: '0.2',
  sellNetworkFeeXor: '0.3',
  swapFeePercent: '0.6',
  sellSwapFeePercent: '1.3',
  slippagePercent: '0.5',
};

/** Each hour holds 60 XOR against the specified token reserves. 120, 60 and 48 imply 0.5, 1 and 1.25 XOR. */
function market(reserves: number[]): QuantMarket {
  const metadata = { xor: { symbol: 'XOR', decimals: 18 }, token: { symbol: 'PSWAP', decimals: 18 } };
  return parseQuantArchive({
    version: 1,
    kind: 'sora-pool-reserves-hourly',
    genesisHash: `0x${'7e'.repeat(32)}`,
    baseAsset: 'xor',
    generatedAt: START + reserves.length * HOUR,
    assets: [{ address: 'xor' }, { address: 'token' }],
    rows: reserves.map((tokens, index) => ({
      timestamp: START + index * HOUR,
      denominator: '1',
      pools: { token: [(60n * UNIT).toString(), (BigInt(tokens) * UNIT).toString()] },
      metadata,
    })),
  }).markets[0];
}

describe('practiceComparison', () => {
  it('runs all eleven default recipes on the same PSWAP window with the selected order and both fee quotes', async () => {
    const raw = await readFile(
      path.resolve(__dirname, '../../../../public/bot-history/sora-mainnet-hourly-2026-03-01.json'),
      'utf8'
    );
    const pswap = parseQuantArchive(JSON.parse(raw)).markets.find(({ asset }) => asset.symbol === 'PSWAP')!;
    const end = pswap.timestamps.length;
    const start = end - 14 * 24;
    const { rows, holdPercent } = practiceComparison(pswap, 14, 3, COSTS);
    expect(holdPercent).toBe('-32.72');
    expect(rows).toHaveLength(11);
    const original = STUDIO_RECIPES.filter((recipe) => !recipe.positionMode);
    expect(rows.map(({ state }) => state.recipe)).toEqual(original.map(({ id }) => id));
    for (const [index, row] of rows.entries()) {
      const recipe = original[index];
      const state = { recipe: recipe.id, values: { ...recipe.defaults, amount: 3 } };
      const candidate = studioCandidate(state);
      const replay = replayQuantCandidate(pswap, candidate, start, end, COSTS);
      expect(row.state).toEqual(state);
      expect(row.candidate).toEqual(candidate);
      expect(row.startAt).toBe(pswap.timestamps[start]);
      expect(row.endAt).toBe(pswap.timestamps[end - 1]);
      expect(row.latestClose).toBe('0.000053699714007722369637189751776029');
      expect(row.replay).toEqual(replay);
      const buys = replay.fills.filter(({ side }) => side === 'buy').length;
      const sells = replay.fills.filter(({ side }) => side === 'sell').length;
      expect(buys).toBeGreaterThan(0);
      expect(sells).toBeGreaterThan(0);
      expect(row.replay.trades).toBe(buys + sells);
      const network = (BigInt(buys) * 2n + BigInt(sells) * 3n) * (UNIT / 10n);
      const pool = replay.fills.reduce((sum, fill) => sum + BigInt(toCodec(fill.swapFeeXor!, 18)), 0n);
      expect(BigInt(toCodec(row.networkFees, 18))).toBe(network);
      expect(BigInt(toCodec(row.swapFees, 18))).toBe(pool);
      expect(network).toBeLessThanOrEqual(2n * UNIT);
    }
  });

  it('warms the 48-hour dip rule before a one-day session without carrying in orders, fees or inventory', () => {
    const prices = market([...Array<number>(48).fill(60), 120, 120, ...Array<number>(23).fill(48)]);
    const { rows, holdPercent } = practiceComparison(prices, 1, 2, COSTS);
    const dip = rows.find(({ state }) => state.recipe === 'dip')!;
    expect(holdPercent).toBe('150.00');
    expect(dip.startAt).toBe(START + 49 * HOUR);
    expect(dip.replay.equity[0]).toEqual({ timestamp: dip.startAt, value: '10' });
    expect(dip.replay.fills).toMatchObject([
      { timestamp: dip.startAt + HOUR, side: 'buy', input: '2', fee: '0.2', swapFeeXor: '0.012' },
      { timestamp: dip.startAt + 2 * HOUR, side: 'sell', fee: '0.3', swapFeeXor: '0.024120397598351376' },
    ]);
    expect(dip.networkFees).toBe('0.5');
    expect(dip.swapFees).toBe('0.036120397598351376');
    expect(dip.replay.equity.at(-1)?.value).toBe('9.322138328263457212');
    expect(dip.replay.xorBalance).toBeUndefined();
    expect(dip.replay.returnPercent).toBe('-6.77');
  });

  it('spends just one 2 XOR network reserve even when daily dips continue for two weeks', () => {
    const day = [120, 48, 48, ...Array<number>(21).fill(60)];
    const prices = market([...Array<number>(200).fill(60), ...Array.from({ length: 14 }, () => day).flat()]);
    const { rows } = practiceComparison(prices, 14, 2, COSTS);
    const dip = rows.find(({ state }) => state.recipe === 'dip')!;
    expect(dip.replay.trades).toBe(8);
    expect(dip.replay.fills.at(-1)?.timestamp).toBe(dip.startAt + (3 * 24 + 2) * HOUR);
    expect(dip.networkFees).toBe('2');
    expect(dip.swapFees).toBe('0.144481590393405504');
    expect(dip.replay.equity.at(-1)?.value).toBe('7.288553313053828848');
  });

  it('marks the cost of an open position without counting a hypothetical sale in fees or swaps', () => {
    const prices = market([...Array<number>(200).fill(60), 120, 48]);
    const { rows } = practiceComparison(prices, 3, 2, COSTS);
    const dip = rows.find(({ state }) => state.recipe === 'dip')!;
    expect(dip.replay.trades).toBe(1);
    expect(dip.networkFees).toBe('0.2');
    expect(dip.swapFees).toBe('0.012');
    expect(dip.replay.equity.at(-1)?.value).toBe('9.322138328263457212');
    expect(dip.replay.xorBalance).toBe('7.8');
  });

  it('shows zero costs and unchanged capital for every inactive rule', () => {
    const { rows, holdPercent } = practiceComparison(market(Array<number>(400).fill(60)), 7, 1, COSTS);
    expect(holdPercent).toBe('0.00');
    for (const row of rows) {
      expect(row.candidate.amount).toBe('1');
      expect(row.networkFees).toBe('0');
      expect(row.swapFees).toBe('0');
      expect(row.replay).toMatchObject({ trades: 0, fills: [], returnPercent: '0.00', drawdownPercent: '0.00' });
      expect(row.replay.equity.every(({ value }) => value === '10')).toBe(true);
    }
  });

  it('preserves a zero sell fee quote on a completed sale', () => {
    const prices = market([...Array<number>(70).fill(60), 120, 48, 48]);
    const { rows } = practiceComparison(prices, 1, 2, {
      ...COSTS,
      sellNetworkFeeXor: '0',
      sellSwapFeePercent: '0',
    });
    const dip = rows.find(({ state }) => state.recipe === 'dip')!;
    expect(dip.replay.trades).toBe(2);
    expect(dip.replay.fills[1]).toMatchObject({ side: 'sell', fee: '0', swapFeeXor: '0' });
    expect(dip.networkFees).toBe('0.2');
    expect(dip.swapFees).toBe('0.012');
  });

  it('rejects unsupported durations and sizes, invalid costs and incomplete or thin markets', () => {
    const base = market(Array<number>(72).fill(60));
    expect(() => practiceComparison(base, 2 as never, 1, COSTS)).toThrow('bots.errors.config');
    expect(() => practiceComparison(base, 1, 4 as never, COSTS)).toThrow('bots.errors.config');
    expect(() => practiceComparison(base, 1, 1, { ...COSTS, sellSwapFeePercent: '100' })).toThrow('bots.errors.policy');
    expect(() => practiceComparison(base, 7, 1, COSTS)).toThrow('bots.errors.history');
    for (const invalid of [
      { medianXorDepth: 19.99 },
      { asset: { ...base.asset, decimals: 37 } },
      { timestamps: new Array<number>(base.timestamps.length) },
      { tokenReserves: base.tokenReserves.map((n, i) => (i === 12 ? 0n : n)) },
      { closeUnits: base.closeUnits.map((n, i) => (i === 24 ? 0n : n)) },
      { medianXorDepth: Number.NaN },
      { timestamps: base.timestamps.map((t, i) => (i === 4 ? t + HOUR : t)) },
      { closeUnits: base.closeUnits.slice(1) },
      { xorReserves: base.xorReserves.slice(1) },
      { tokenReserves: base.tokenReserves.slice(1) },
    ]) {
      expect(() => practiceComparison({ ...base, ...invalid }, 1, 1, COSTS)).toThrow('bots.errors.history');
    }
  });
});

describe('indexed input and output selection', () => {
  it('sizes each order in the input precision from the latest close and floors to two significant digits', () => {
    expect(practiceSizes(null)).toEqual({
      capital: '10',
      orders: [
        { size: 1, amount: '1' },
        { size: 2, amount: '2' },
        { size: 3, amount: '3' },
      ],
    });
    const source = market([100, 234]);
    expect(practiceSizes(source)).toEqual({
      capital: '39',
      orders: [
        { size: 1, amount: '3.9' },
        { size: 2, amount: '7.8' },
        { size: 3, amount: '11.7' },
      ],
    });
    const small = { ...source, asset: { ...source.asset, decimals: 6 }, tokenReserves: [1n, 154199n] };
    expect(practiceSizes(small).orders.map((x) => x.amount)).toEqual(['0.0025', '0.005', '0.0075']);
    expect(() => practiceSizes({ ...small, tokenReserves: [1n, 59n] })).toThrow('bots.errors.amount');
    expect(() => practiceSizes({ ...small, tokenReserves: [1n, 10n ** 30n] })).toThrow('bots.errors.amount');
  });

  it('fills both pool legs on the next close and charges the combined reviewed fee once per trade', () => {
    const inputPool = market(Array<number>(73).fill(60));
    const outputPool = market([...Array<number>(70).fill(60), 120, 48, 48]);
    outputPool.asset = { ...outputPool.asset, address: 'second', symbol: 'SECOND' };
    const result = practiceComparison({ inputPool, outputPool }, 1, 2, COSTS, true);
    const row = result.rows[0];
    expect(row).toMatchObject({
      input: inputPool.asset,
      output: outputPool.asset,
      capital: '10',
      initialValue: '12',
      latestClose: '1.25',
      networkFees: '0.5',
      swapFees: '0.035002003620767134',
    });
    expect(row.replay.fills).toMatchObject([
      {
        timestamp: inputPool.timestamps[71],
        side: 'buy',
        price: '0.5',
        input: '2',
        output: '1.483823216853159966',
        fee: '0.2',
      },
      {
        timestamp: inputPool.timestamps[72],
        side: 'sell',
        price: '1.25',
        input: '1.483823216853159966',
        output: '1.716103451729427985',
        fee: '0.3',
      },
    ]);
    expect(row.replay.equity.at(-1)?.value).toBe('11.216103451729427985');
    expect(row.replay.returnPercent).toBe('-6.53');
    expect(result.estimatedOutput).toBe('1.483823216853159966');
    expect(result.holdStartingPercent).toBe('0.00');
    expect(result.holdPercent).toBe('25.00');
    expect(practiceTraces(result.rows).every((path) => path.startsWith('M0 18'))).toBe(true);
  });

  it('never sells the XOR fee reserve and revalues the unchanged allocation when there are no fills', () => {
    const inputPool = market([...Array<number>(70).fill(60), 30, 75, 75, 60]);
    const row = practiceComparison({ inputPool, outputPool: null }, 1, 2, COSTS).rows[0];
    expect(row.replay.fills).toMatchObject([
      { side: 'buy', price: '0.5', input: '2', output: '1.541345454545454544' },
      { side: 'sell', price: '1.25', input: '1.541345454545454544', output: '1.845337990106888425' },
    ]);
    expect(row.replay.equity.at(-1)?.value).toBe('11.345337990106888425');
    const idle = market([...Array<number>(70).fill(60), 66]);
    const comparison = practiceComparison({ inputPool: idle, outputPool: null }, 1, 1, COSTS);
    expect(comparison.holdStartingPercent).toBe('1.53');
    expect(comparison.rows[0].replay).toMatchObject({ trades: 0, returnPercent: comparison.holdStartingPercent });
    expect(comparison.rows[0].networkFees).toBe('0');
    expect(comparison.rows[0].replay.equity.at(-1)?.value).toBe('13.2');
  });

  it('keeps fees inside the budget and charges a hypothetical exit only to the open inventory mark', () => {
    const inputPool = market([...Array<number>(70).fill(60), 30, 75, 75, 60]);
    const expensive = { ...COSTS, networkFeeXor: '2', sellNetworkFeeXor: '0.1' };
    const row = practiceComparison({ inputPool, outputPool: null }, 1, 2, expensive).rows[0];
    expect(row.replay.trades).toBe(1);
    expect(row.networkFees).toBe('2');
    expect(row.swapFees).toBe('0.009350649350649351');
    const withFreeExit = practiceComparison({ inputPool, outputPool: null }, 1, 2, {
      ...expensive,
      sellNetworkFeeXor: '0',
    }).rows[0];
    expect(withFreeExit.replay.trades).toBe(2);
    expect(withFreeExit.networkFees).toBe('2');
  });

  it('refuses the same asset, a thin pool or a misaligned second pool instead of simulating a partial pair', () => {
    const inputPool = market(Array<number>(72).fill(60));
    const other = { ...inputPool, asset: { ...inputPool.asset, address: 'other' } };
    const run = (outputPool: QuantMarket) => practiceComparison({ inputPool, outputPool }, 1, 1, COSTS);
    expect(() => run(inputPool)).toThrow('bots.errors.config');
    expect(() => practiceComparison({ inputPool: null, outputPool: null }, 1, 1, COSTS)).toThrow('bots.errors.config');
    expect(() => run({ ...other, medianXorDepth: 19 })).toThrow('bots.errors.history');
    expect(() => run({ ...other, timestamps: other.timestamps.map((t) => t + HOUR) })).toThrow('bots.errors.history');
    expect(() => run({ ...other, tokenReserves: other.tokenReserves.slice(1) })).toThrow('bots.errors.history');
  });
});

describe('practiceTraces', () => {
  it('uses one symmetric scale across all rules, keeping the zero-return line fixed', () => {
    const [row] = practiceComparison(market(Array<number>(48).fill(60)), 1, 1, COSTS).rows;
    const trace = (...values: string[]): PracticeRow => ({
      ...row,
      replay: { ...row.replay, equity: values.map((value, i) => ({ value, timestamp: row.startAt + i * HOUR })) },
    });
    expect(practiceTraces([trace('10', '11', '12'), trace('10', '9', '9.5'), trace('10', '10', '10')])).toEqual([
      'M0 18L60 10L120 2',
      'M0 18L60 26L120 22',
      'M0 18L60 18L120 18',
    ]);
    expect(practiceTraces([trace('10', '10.05'), trace('10')])).toEqual(['M0 18L120 10', 'M0 18']);
    expect(practiceTraces([])).toEqual([]);
  });
});
