// @vitest-environment node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  QUANT_AMOUNTS,
  QUANT_FOLDS,
  QUANT_LEAF_KINDS,
  createQuantScreenCache,
  generateQuantCandidates,
  parseQuantArchive,
  prefixSums,
  quantCadence,
  quantScreenCosts,
  quantSignalAt,
  replayQuantCandidate,
  runQuantLoop,
  screenQuantReplay,
  screenQuantSeries,
  screenQuantSignals,
  type QuantCandidate,
  type QuantCosts,
  type QuantMarket,
  type QuantProgress,
  type QuantReplayCosts,
} from '@/features/bot-trading/quant-loop';
import {
  evaluateStrategyRules,
  parseStrategyRules,
  requiredRuleCandles,
  type RuleCondition,
  type StrategyRules,
} from '@/features/bot-trading/strategy-rules';
import observedFees from '../../../fixtures/bot-trading/mainnetFees20260914.json';

const XOR = '0x0200000000000000000000000000000000000000000000000000000000000000';
const TOKEN = '0x0200050000000000000000000000000000000000000000000000000000000000';
const THIN = '0x0200090000000000000000000000000000000000000000000000000000000000';
const HOUR = 3_600_000;
const START = Date.UTC(2026, 2, 1, 1);
const E18 = 10n ** 18n;
/** Real finalized costs: 0.100020612589707326 XOR network fee and 0.6% pool fee. */
const COSTS: QuantCosts = {
  networkFeeXor: observedFees.networkFeeXor,
  swapFeePercent: '0.6',
  slippagePercent: '0.5',
};

/** Build a contiguous hourly archive; each price is XOR per token in thousandths. */
function archive(milliPrices: number[], options: { depth?: bigint; thin?: boolean; denominators?: string[] } = {}) {
  const depth = (options.depth ?? 60n) * E18;
  return {
    version: 1,
    kind: 'sora-pool-reserves-hourly',
    genesisHash: `0x${'7e'.repeat(32)}`,
    baseAsset: XOR,
    generatedAt: START + milliPrices.length * HOUR,
    assets: [
      { address: XOR, symbol: 'XOR' },
      { address: TOKEN, symbol: 'PSWAP' },
      ...(options.thin ? [{ address: THIN, symbol: 'XST' }] : []),
    ],
    rows: milliPrices.map((milli, index) => ({
      timestamp: START + index * HOUR,
      denominator: options.denominators?.[index] ?? '1',
      pools: {
        // Token reserve = depth / price, so the pool's spot price is exactly milli / 1000.
        [TOKEN]: [depth.toString(), ((depth * 1000n) / BigInt(milli)).toString()],
        ...(options.thin ? { [THIN]: [(5n * E18).toString(), (5000n * E18).toString()] } : {}),
      },
      metadata: {
        [XOR]: { symbol: 'XOR', decimals: 18 },
        [TOKEN]: { symbol: 'PSWAP', decimals: 18 },
        ...(options.thin ? { [THIN]: { symbol: 'XST', decimals: 18 } } : {}),
      },
    })),
  };
}

/** Flat 1.000 price, a 30% dislocation for twelve hours, then a recovery above the mean. */
function dislocation(hours = 400): number[] {
  return Array.from({ length: hours }, (_value, index) =>
    index >= 200 && index < 212 ? 700 : index >= 212 && index < 230 ? 1100 : 1000
  );
}

const candidate = (id: string) => {
  const found = generateQuantCandidates().find((item) => item.id === id);
  if (!found) throw new Error(`missing candidate ${id}`);
  return found;
};

describe('parseQuantArchive', () => {
  it('rebuilds exact closes and depth from u128 reserves', () => {
    const parsed = parseQuantArchive(archive([1000, 700, 1100]));
    expect(parsed.hours).toBe(3);
    expect(parsed.xor).toEqual({ address: XOR, symbol: 'XOR', decimals: 18 });
    const [market] = parsed.markets;
    expect(market.asset).toEqual({ address: TOKEN, symbol: 'PSWAP', decimals: 18 });
    expect(market.medianXorDepth).toBe(60);
    // close = xorReserve * 10^36 / tokenReserve, floored like the archive history loader.
    market.closeUnits.forEach((close, index) =>
      expect(close).toBe((market.xorReserves[index] * 10n ** 36n) / market.tokenReserves[index])
    );
    expect(market.closes[1]).toBeCloseTo(0.7, 12);
  });

  it('rejects malformed, gapped or re-denominated archives', () => {
    expect(() => parseQuantArchive({ ...archive([1000, 1000]), kind: 'other' })).toThrow('bots.errors.history');
    const gapped = archive([1000, 1000, 1000]);
    gapped.rows[2].timestamp += HOUR;
    expect(() => parseQuantArchive(gapped)).toThrow('bots.errors.history');
    expect(() => parseQuantArchive(archive([1000, 1000], { denominators: ['1', '2'] }))).toThrow('bots.errors.history');
    const overflow = archive([1000, 1000]);
    (overflow.rows[1].pools[TOKEN] as string[])[0] = (1n << 129n).toString();
    expect(() => parseQuantArchive(overflow)).toThrow('bots.errors.history');
  });
});

describe('generateQuantCandidates', () => {
  it('produces unique, canonical rule strategies accepted by the live rule parser', () => {
    const candidates = generateQuantCandidates();
    expect(candidates).toHaveLength(672);
    expect(new Set(candidates.map((item) => item.id)).size).toBe(candidates.length);
    for (const item of candidates) {
      expect(QUANT_AMOUNTS).toContain(item.amount);
      expect(parseStrategyRules(item.rules)).toEqual(item.rules);
    }
    expect(new Set(candidates.map((item) => item.family))).toEqual(
      new Set(['reversion', 'guarded', 'shock', 'trend', 'breakout'])
    );
  });
});

describe('replayQuantCandidate', () => {
  // A single dip triggers a buy at the rebound, then a full exit at the same 60 XOR / 48 PSWAP pool.
  const roundTrip = [...Array<number>(24).fill(1000), 500, 1250, 1250];

  it('fills at the next hour with exact XYK output, fees and the protected fee reserve', () => {
    const parsed = parseQuantArchive(archive(dislocation()));
    const market = parsed.markets[0];
    const replay = replayQuantCandidate(market, candidate('reversion:24/20/5:2'), 0, market.timestamps.length, COSTS);
    const buys = replay.fills.filter((fill) => fill.side === 'buy');
    // 10 XOR capital, 2 XOR protected for fees: four 2 XOR buys fit before the reserve floor.
    expect(buys).toHaveLength(4);
    expect(buys[0].timestamp).toBe(START + 201 * HOUR);
    // Independent constant-product calculation for the first fill at hour 201.
    const x = market.xorReserves[201];
    const t = market.tokenReserves[201];
    const net = (2n * E18 * 994n) / 1000n;
    const out = (((net * t) / (x + net)) * 995n) / 1000n;
    expect(buys[0].output).toBe(`${out / E18}.${(out % E18).toString().padStart(18, '0')}`.replace(/\.?0+$/, ''));
    expect(buys[0].fee).toBe(observedFees.networkFeeXor);
    const sells = replay.fills.filter((fill) => fill.side === 'sell');
    expect(sells.length).toBeGreaterThan(0);
    expect(sells.every((fill) => fill.timestamp > START + 212 * HOUR)).toBe(true);
    expect(Number(replay.returnPercent)).toBeGreaterThan(0);
    expect(Number(replay.maxImpactPercent)).toBeGreaterThan(0);
  });

  it('separates pool deductions from slippage and charges the quoted sell costs on marks and fills', () => {
    const market = parseQuantArchive(archive(roundTrip)).markets[0];
    const rule = candidate('reversion:24/20/5:2');
    const costs: QuantReplayCosts = {
      ...COSTS,
      sellNetworkFeeXor: '0.200000000000000001',
      sellSwapFeePercent: '1.3',
    };
    const closed = replayQuantCandidate(market, rule, 0, roundTrip.length, costs);
    // Gross exit is 1.855415199873182745 XOR. Deduct the 1.3% pool fee before 0.5% slippage.
    expect(closed.fills).toMatchObject([
      { side: 'buy', output: '1.531697747951216363', fee: COSTS.networkFeeXor, swapFeeXor: '0.012' },
      {
        side: 'sell',
        input: '1.531697747951216363',
        output: '1.822138328263457212',
        fee: costs.sellNetworkFeeXor,
        swapFeeXor: '0.024120397598351376',
        pnlPercent: '-22.75',
      },
    ]);
    expect(closed.equity.at(-1)?.value).toBe('9.522117715673749885');
    expect(closed.returnPercent).toBe('-4.77');
    const open = replayQuantCandidate(market, rule, 0, roundTrip.length - 1, costs);
    expect(open.equity.at(-1)?.value).toBe(closed.equity.at(-1)?.value);
    expect(open.trades).toBe(1);
    expect(open.fills).toEqual([closed.fills[0]]);
  });

  it('keeps the symmetric result when sell costs are omitted', () => {
    const market = parseQuantArchive(archive(roundTrip)).markets[0];
    const rule = candidate('reversion:24/20/5:2');
    const replay = replayQuantCandidate(market, rule, 0, roundTrip.length, COSTS);
    expect(replay.fills[1]).toMatchObject({ fee: COSTS.networkFeeXor, swapFeeXor: '0.011132491199239097' });
    expect(replay.equity.at(-1)?.value).toBe('9.635020069951159277');
    expect(replay).toEqual(
      replayQuantCandidate(market, rule, 0, roundTrip.length, {
        ...COSTS,
        sellNetworkFeeXor: COSTS.networkFeeXor,
        sellSwapFeePercent: COSTS.swapFeePercent,
      })
    );
  });

  it.each([
    ['0.2', '1.8', ['buy', 'sell']],
    ['1.7', '0.3', ['buy', 'sell']],
    ['0.2', '1.800000000000000001', ['buy', 'buy']],
  ] as const)(
    'checks the 2 XOR reserve with %s XOR per buy and %s XOR per sell',
    (networkFeeXor, sellNetworkFeeXor, sides) => {
      const market = parseQuantArchive(archive([...roundTrip, 500, 1250, 1250])).markets[0];
      const replay = replayQuantCandidate(market, candidate('reversion:24/20/5:2'), 0, market.timestamps.length, {
        ...COSTS,
        networkFeeXor,
        sellNetworkFeeXor,
      });
      expect(replay.fills.map((fill) => fill.side)).toEqual(sides);
    }
  );

  it('rejects invalid sell fees before replay', () => {
    const market = parseQuantArchive(archive(roundTrip)).markets[0];
    const rule = candidate('reversion:24/20/5:2');
    expect(() => replayQuantCandidate(market, rule, 0, 1, { ...COSTS, sellSwapFeePercent: '100' })).toThrow(
      'bots.errors.policy'
    );
    expect(() => replayQuantCandidate(market, rule, 0, 1, { ...COSTS, sellNetworkFeeXor: '-1' })).toThrow(
      'bots.errors.amount'
    );
  });

  it('never exceeds the 2 XOR network-fee budget', () => {
    // A rising staircase keeps a trend rule signalling on almost every bar.
    const prices = Array.from({ length: 600 }, (_value, index) => 1000 + index * 3 + (index % 2) * 40);
    const market = parseQuantArchive(archive(prices)).markets[0];
    const replay = replayQuantCandidate(market, candidate('trend:24/2:2'), 0, prices.length, COSTS);
    expect(replay.trades).toBeLessThanOrEqual(19);
    const fees = replay.fills.reduce((total, fill) => total + Number(fill.fee), 0);
    expect(fees).toBeLessThanOrEqual(2);
  });

  it('rejects ranges outside the archive', () => {
    const market = parseQuantArchive(archive(dislocation(50))).markets[0];
    expect(() => replayQuantCandidate(market, candidate('reversion:24/20/5:2'), 10, 10, COSTS)).toThrow();
    expect(() => replayQuantCandidate(market, candidate('reversion:24/20/5:2'), 0, 51, COSTS)).toThrow();
  });
});

describe('single-position XOR round trips', () => {
  const rule: QuantCandidate = { ...candidate('reversion:24/20/0:2'), positionMode: 'round-trip' };
  const warm = Array<number>(24).fill(1000);
  const costs = { networkFeeXor: '0.1', swapFeePercent: '0', slippagePercent: '0' };

  it('uses only decision-hour liquidity for entry and still fills into an adverse next hour', () => {
    const prices = [...warm, 500, 1000, 1000];
    const deep = archive(prices);
    const shallow = archive(prices, { depth: 4n });
    const worseFill = parseQuantArchive({ ...deep, rows: deep.rows.slice(0, 25).concat(shallow.rows.slice(25)) });
    const betterFill = parseQuantArchive({ ...deep, rows: shallow.rows.slice(0, 25).concat(deep.rows.slice(25)) });
    const replay = replayQuantCandidate(worseFill.markets[0], rule, 0, prices.length, costs);
    expect(replay.fills).toMatchObject([
      { timestamp: START + 25 * HOUR, side: 'buy', price: '0.5', output: '1.333333333333333333' },
      { timestamp: START + 26 * HOUR, side: 'sell', price: '1', output: '0.999999999999999999' },
    ]);
    expect(replay.equity.at(-1)?.value).toBe('8.799999999999999999');
    // Later improvements in liquidity cannot rescue a signal rejected at the shallow decision close.
    expect(replayQuantCandidate(betterFill.markets[0], rule, 0, prices.length, costs).trades).toBe(0);
    const prefix = replayQuantCandidate(parseQuantArchive(deep).markets[0], rule, 0, 26, costs);
    expect(prefix.fills[0]).toMatchObject({ timestamp: replay.fills[0].timestamp, output: '1.935483870967741935' });
    expect(replay.equity.slice(0, 25)).toEqual(prefix.equity.slice(0, 25));
  });

  it('requires a strictly positive margin after both network fees, swaps and slippage', () => {
    const data = archive([...warm, 500, 1000]);
    // 2 XOR buys 4 tokens in the 36 / 76 pool. Selling 4 pays 1.8 XOR, or 2.25 at the 100/80 recovery.
    data.rows[24].pools[TOKEN] = [(36n * E18).toString(), (76n * E18).toString()];
    const [market] = parseQuantArchive(data).markets;
    const tie = { ...costs, networkFeeXor: '0.125' };
    const cheaper = { ...tie, sellNetworkFeeXor: '0.124999999999999999' };
    const entries = (rates: QuantReplayCosts) => replayQuantCandidate(market, rule, 0, data.rows.length, rates).trades;
    expect(entries(tie)).toBe(0);
    expect(entries(cheaper)).toBe(1);
    expect(entries({ ...cheaper, swapFeePercent: '0.01', sellSwapFeePercent: '0' })).toBe(0);
    expect(entries({ ...cheaper, sellSwapFeePercent: '0.01' })).toBe(0);
    expect(entries({ ...cheaper, slippagePercent: '0.01' })).toBe(0);

    // The fast chart must preserve the exact tie even though both network rates round to 0.125 in Float64.
    const signals = screenQuantSignals(market, rule, createQuantScreenCache());
    for (const [networkFeeXor, expected] of [
      ['0.125', 0],
      ['0.124999999999999999', 1],
    ] as const) {
      const rates = quantScreenCosts({ ...costs, networkFeeXor });
      expect(screenQuantReplay(market, signals, 2, 0, signals.length, rates, undefined, undefined, rule).trades).toBe(
        expected
      );
    }
  });

  it('ignores repeated buys, sells the entire lot and permits a fresh cycle only when flat', () => {
    const prices = [...warm, 500, 500, 500, 1250, 1250, 500, 500, 1250, 1250];
    const [market] = parseQuantArchive(archive(prices, { depth: 30n })).markets;
    const replay = replayQuantCandidate(market, rule, 0, prices.length, costs);
    expect(replay.fills).toMatchObject([
      { side: 'buy', timestamp: START + 25 * HOUR, input: '2', output: '3.75' },
      { side: 'sell', timestamp: START + 28 * HOUR, input: '3.75', output: '4.054054054054054054' },
      { side: 'buy', timestamp: START + 30 * HOUR, input: '2', output: '3.75' },
      { side: 'sell', timestamp: START + 32 * HOUR, input: '3.75', output: '4.054054054054054054' },
    ]);
    expect(replay.equity.at(-1)?.value).toBe('13.708108108108108108');
    const signals = screenQuantSignals(market, rule, createQuantScreenCache());
    const trace = { buys: [], sells: [], value: new Float64Array(prices.length) };
    screenQuantReplay(market, signals, 2, 0, prices.length, quantScreenCosts(costs), trace, undefined, rule);
    expect(trace.buys).toEqual([25, 30]);
    expect(trace.sells).toEqual([28, 32]);
  });

  it('waits for this purchase to recover its cost despite an earlier win, then accepts an adverse next fill', () => {
    const guarded: QuantCandidate = { ...rule, exitFloor: 'lot-cost' };
    const prices = [...warm, 500, 500, 1250, 1250, 500, 1000, 1000, 1250, 500];
    const [market] = parseQuantArchive(archive(prices)).markets;
    const test = replayQuantCandidate(market, guarded, 0, prices.length, costs);
    const control = replayQuantCandidate(market, rule, 0, prices.length, costs);
    const times = test.fills.map((fill) => (fill.timestamp - START) / HOUR);
    expect(times).toEqual([25, 27, 29, 32]);
    expect(control.fills[3].timestamp).toBe(START + 30 * HOUR);
    expect(test.fills[3].pnlPercent).toMatch(/^-/);
    expect(test.fills[3].input).toBe(test.fills[2].output);
    const signals = screenQuantSignals(market, guarded, createQuantScreenCache());
    const trace = { buys: [], sells: [], value: new Float64Array(prices.length) };
    screenQuantReplay(market, signals, 2, 0, prices.length, quantScreenCosts(costs), trace, undefined, guarded);
    expect(trace.sells).toEqual([27, 32]);
  });

  it('accepts exact lot break-even and waits when the directional exit fee is one codec unit higher', () => {
    const guarded: QuantCandidate = { ...rule, exitFloor: 'lot-cost' };
    const data = archive([...warm, 500, 1000, 1200, 1200]);
    // 2 XOR buys exactly two tokens. The following 36 / 30 pool would pay 2.25 XOR.
    data.rows[25].pools[TOKEN] = [(60n * E18).toString(), (62n * E18).toString()];
    for (const i of [26, 27]) data.rows[i].pools[TOKEN] = [(36n * E18).toString(), (30n * E18).toString()];
    const [market] = parseQuantArchive(data).markets;
    const rates = { ...costs, networkFeeXor: '0.1', sellNetworkFeeXor: '0.15' };
    const even = replayQuantCandidate(market, guarded, 0, data.rows.length, rates);
    expect(even.fills[1]).toMatchObject({ side: 'sell', input: '2', output: '2.25', fee: '0.15' });
    expect(even.equity.at(-1)?.value).toBe('10');
    const short = replayQuantCandidate(market, guarded, 0, data.rows.length, {
      ...rates,
      sellNetworkFeeXor: '0.150000000000000001',
    });
    expect(short.trades).toBe(1);
    expect(short.equity.at(-1)?.value).toBe('9.999999999999999999');
  });

  it('freezes the mean at the decision, refuses an inadequate offer and never debits for a missed quote', () => {
    const target: QuantCandidate = { ...rule, exitFloor: 'quote-target', rules: { ...rule.rules, exit: null } };
    // One 1.5 and one 0.5 close make the 24h reference exactly 1 XOR. A purchase needs 2.4 tokens.
    const data = archive([...warm, 500, 800, 950, 950]);
    data.rows[1].pools[TOKEN] = [(60n * E18).toString(), (40n * E18).toString()];
    data.rows[25].pools[TOKEN] = [(60n * E18).toString(), ((744n * E18) / 10n).toString()];
    // The next two offers are 2.3 XOR minus one unit and exactly 2.3 XOR for the whole lot.
    for (const index of [26, 27])
      data.rows[index].pools[TOKEN] = [
        (23n * E18 - (index === 26 ? 1n : 0n)).toString(),
        ((216n * E18) / 10n).toString(),
      ];
    const [market] = parseQuantArchive(data).markets;
    const replay = replayQuantCandidate(market, target, 0, 28, costs);
    expect(replay).toMatchObject({ trades: 2, skippedQuotes: 1, saleMinimum: '2.3' });
    expect(replay.fills).toMatchObject([
      { timestamp: START + 25 * HOUR, side: 'buy', output: '2.4', price: '0.5' },
      { timestamp: START + 27 * HOUR, side: 'sell', input: '2.4', output: '2.3', pnlPercent: '4.76' },
    ]);
    expect(replay.equity.at(-1)?.value).toBe('10.1');
    const partial = replayQuantCandidate(market, target, 0, 27, costs);
    expect(partial.fills).toEqual(replay.fills.slice(0, 1));
    expect(partial.equity.at(-1)?.value).toBe('10.099999999999999999');
    const trace = { buys: [] as number[], sells: [] as number[], value: new Float64Array(28) };
    const screen = screenQuantReplay(
      market,
      screenQuantSignals(market, target, createQuantScreenCache()),
      2,
      0,
      28,
      quantScreenCosts(costs),
      trace,
      undefined,
      target
    );
    expect(screen.trades).toBe(2);
    expect(trace.buys).toEqual([25]);
    expect(trace.sells).toEqual([27]);
    expect(trace.value[27]).toBeCloseTo(10.1);
    data.rows[25].pools[TOKEN][1] = ((744n * E18) / 10n - 1n).toString();
    const declined = replayQuantCandidate(parseQuantArchive(data).markets[0], target, 0, 26, costs);
    expect(declined).toMatchObject({ trades: 0, skippedQuotes: 1, fills: [] });
    expect(declined.equity.at(-1)?.value).toBe('10');
    expect(() => replayQuantCandidate(market, { ...target, positionMode: undefined }, 0, 26, costs)).toThrow(
      'bots.errors.strategy'
    );
  });

  it('passes on DAI lots too large to sell within the opening capital cap', () => {
    const target: QuantCandidate = { ...rule, exitFloor: 'quote-target', rules: { ...rule.rules, exit: null } };
    const data = archive([...warm, 100, 100]);
    data.rows[25].pools[TOKEN] = [(60n * E18).toString(), (310n * E18).toString()];
    const simulate = () => replayQuantCandidate(parseQuantArchive(data).markets[0], target, 0, 26, costs);
    expect(simulate().fills[0].output).toBe('10');
    data.rows[25].pools[TOKEN][1] = (310n * E18 + 31n).toString();
    expect(simulate()).toMatchObject({ trades: 0, skippedQuotes: 1 });
  });

  it('requires space in the fee reserve for the quoted exit before buying', () => {
    const wide: QuantCandidate = { ...candidate('reversion:24/40/10:3'), positionMode: 'round-trip' };
    const prices = [...warm, 500, 500, 1250, 1250];
    const [market] = parseQuantArchive(archive(prices, { depth: 120n })).markets;
    const rates = { ...costs, networkFeeXor: '0.2', sellNetworkFeeXor: '1.8' };
    expect(replayQuantCandidate(market, wide, 0, prices.length, rates).fills).toMatchObject([
      { side: 'buy', fee: '0.2' },
      { side: 'sell', fee: '1.8' },
    ]);
    const over = { ...rates, sellNetworkFeeXor: '1.800000000000000001' };
    expect(replayQuantCandidate(market, wide, 0, prices.length, over).trades).toBe(0);
  });
});

describe('runQuantLoop', () => {
  it('reports progress, gates thin pools and returns deterministic results', async () => {
    const prices = Array.from({ length: 1600 }, (_value, index) =>
      index % 97 >= 80 && index % 97 < 88 ? 690 : index % 97 >= 88 && index % 97 < 96 ? 1120 : 1000
    );
    const parsed = parseQuantArchive(archive(prices, { thin: true }));
    const progress: QuantProgress[] = [];
    const first = await runQuantLoop(parsed, COSTS, { now: 1, onProgress: (item) => progress.push(item) });
    const second = await runQuantLoop(parsed, COSTS, { now: 1 });
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    expect(first.counts.candidates).toBe(672);
    expect(first.markets.find((market) => market.asset.symbol === 'XST')?.status).toBe('thin');
    const pswap = first.markets.find((market) => market.asset.symbol === 'PSWAP')!;
    expect(pswap.folds).toHaveLength(QUANT_FOLDS);
    expect(progress.at(-1)?.phase).toBe('done');
    expect(progress.at(-1)?.completed).toBe(progress.at(-1)?.total);
    for (let index = 1; index < progress.length; index++)
      expect(progress[index].completed).toBeGreaterThanOrEqual(progress[index - 1].completed);
  });

  it('selects each fold without reading later hours', async () => {
    const base = Array.from({ length: 1600 }, (_value, index) =>
      index % 61 >= 50 && index % 61 < 56 ? 700 : 1000 + (index % 7) * 5
    );
    const changed = base.map((price, index) => (index >= 1450 ? 1000 + ((index * 37) % 400) : price));
    const a = await runQuantLoop(parseQuantArchive(archive(base)), COSTS, { now: 1 });
    const b = await runQuantLoop(parseQuantArchive(archive(changed)), COSTS, { now: 1 });
    const foldsA = a.markets[0].folds;
    const foldsB = b.markets[0].folds;
    const cutoff = START + 1450 * HOUR;
    foldsA.forEach((fold, index) => {
      // Every fold is chosen from hours before its start; only folds ending before the change must match fully.
      expect(foldsB[index].candidateId).toBe(fold.startAt <= cutoff ? fold.candidateId : foldsB[index].candidateId);
      if (fold.endAt < cutoff) expect(foldsB[index].returnPercent).toBe(fold.returnPercent);
    });
  });
});

describe('exact signals', () => {
  it('match the live rule engine bar by bar on real PSWAP history', async () => {
    const raw = JSON.parse(
      await readFile(
        path.resolve(__dirname, '../../../../public/bot-history/sora-mainnet-hourly-2026-03-01.json'),
        'utf8'
      )
    );
    const market = parseQuantArchive(raw).markets.find((item) => item.asset.symbol === 'PSWAP')!;
    const prefix = prefixSums(market);
    const candles = market.closeUnits.map((close, index) => {
      const digits = close.toString().padStart(37, '0');
      return { timestamp: market.timestamps[index], close: `${digits.slice(0, -36)}.${digits.slice(-36)}` };
    });
    const sample: QuantCandidate[] = [
      candidate('reversion:96/20/10:2'),
      candidate('guarded:48/15/0/-30:3'),
      candidate('shock:3/18/24/0:2'),
      candidate('breakout:48/24:2'),
    ];
    for (const item of sample) {
      const needed = requiredRuleCandles(item.rules);
      for (let index = 1200; index < 1700; index++) {
        const evaluation = evaluateStrategyRules(item.rules, candles.slice(Math.max(0, index - needed + 1), index + 1));
        const expected = !evaluation.ready ? null : evaluation.exit ? 'sell' : evaluation.entry ? 'buy' : null;
        expect(quantSignalAt(market, prefix, item, index), `${item.id} @ ${index}`).toBe(expected);
      }
    }
  });
});

describe('extended rule kinds', () => {
  /** Real archive markets, parsed once for the bar-by-bar parity checks below. */
  let realMarkets: QuantMarket[] | null = null;
  async function real(symbol: string): Promise<QuantMarket> {
    if (!realMarkets) {
      const raw = JSON.parse(
        await readFile(
          path.resolve(__dirname, '../../../../public/bot-history/sora-mainnet-hourly-2026-03-01.json'),
          'utf8'
        )
      );
      realMarkets = parseQuantArchive(raw).markets;
    }
    return realMarkets.find((item) => item.asset.symbol === symbol)!;
  }
  const exactCandles = (market: QuantMarket) =>
    market.closeUnits.map((close, index) => {
      const digits = close.toString().padStart(37, '0');
      return { timestamp: market.timestamps[index], close: `${digits.slice(0, -36)}.${digits.slice(-36)}` };
    });
  const custom = (id: string, rules: StrategyRules): QuantCandidate => ({
    id,
    family: 'reversion',
    amount: '2',
    rules: parseStrategyRules(rules),
  });
  const group = (operator: 'all' | 'any', conditions: RuleCondition[]) => ({ operator, conditions });
  const t = (kind: string, window: number, direction: 'above' | 'below', threshold: string) =>
    ({ kind, window, direction, threshold }) as RuleCondition;
  const samples: QuantCandidate[] = [
    custom('rsi', {
      version: 1,
      entry: group('all', [t('rsi', 12, 'below', '20')]),
      exit: group('all', [t('deviation', 48, 'above', '5')]),
    }),
    custom('efficiency', {
      version: 1,
      entry: group('all', [t('deviation', 48, 'below', '-15'), t('efficiency', 24, 'below', '40')]),
      exit: group('all', [t('efficiency', 6, 'above', '80')]),
    }),
    custom('drawdown', {
      version: 1,
      entry: group('all', [t('drawdown', 96, 'below', '-25')]),
      exit: group('all', [t('rsi', 6, 'above', '70')]),
    }),
    custom('quantile', {
      version: 1,
      entry: group('all', [{ kind: 'return-quantile', window: 48, direction: 'below', percentile: 5 }]),
      exit: group('all', [{ kind: 'return-quantile', window: 168, direction: 'above', percentile: 90 }]),
    }),
    custom('restoring', {
      version: 1,
      entry: group('all', [t('restoring', 48, 'above', '2'), t('deviation', 24, 'below', '-10')]),
      exit: group('all', [t('restoring', 96, 'below', '1')]),
    }),
    custom('trend-any', {
      version: 1,
      entry: group('any', [{ kind: 'trend', window: 24, direction: 'above' }, t('momentum', 6, 'below', '-12')]),
      exit: group('any', [{ kind: 'trend', window: 96, direction: 'below' }, t('deviation', 48, 'above', '10')]),
    }),
    custom('no-exit', { version: 1, entry: group('all', [t('drawdown', 24, 'below', '-5')]), exit: null }),
  ];

  it('match the live rule engine bar by bar on real VAL, PSWAP and DAI history', async () => {
    for (const symbol of ['VAL', 'PSWAP', 'DAI']) {
      const market = await real(symbol);
      const prefix = prefixSums(market);
      const candles = exactCandles(market);
      for (const item of samples) {
        const needed = requiredRuleCandles(item.rules);
        // Warm-up boundary plus a stretch of ordinary hours.
        const indices = [
          ...Array.from({ length: needed + 4 }, (_value, index) => index),
          ...Array.from({ length: 160 }, (_value, index) => 2400 + index * 3),
        ];
        for (const index of indices) {
          const evaluation = evaluateStrategyRules(
            item.rules,
            candles.slice(Math.max(0, index - needed + 1), index + 1)
          );
          const expected = !evaluation.ready ? null : evaluation.exit ? 'sell' : evaluation.entry ? 'buy' : null;
          expect(quantSignalAt(market, prefix, item, index), `${symbol} ${item.id} @ ${index}`).toBe(expected);
        }
      }
    }
  }, 60_000);

  it('screen in Float64 to the same decision on nearly every bar', async () => {
    const market = await real('PSWAP');
    const prefix = prefixSums(market);
    const cache = createQuantScreenCache();
    for (const item of samples) {
      const screened = screenQuantSignals(market, item, cache);
      let agree = 0;
      for (let index = 0; index < screened.length; index++) {
        const exact = quantSignalAt(market, prefix, item, index);
        const fast = screened[index] === 2 ? 'sell' : screened[index] === 1 ? 'buy' : null;
        if (exact === fast) agree++;
      }
      expect(agree / screened.length, item.id).toBeGreaterThan(0.995);
    }
  });

  it('lists every supported kind and rejects median-deviation leaves', async () => {
    expect(QUANT_LEAF_KINDS).not.toContain('mad');
    const market = await real('PSWAP');
    const mad = custom('mad', {
      version: 1,
      entry: group('all', [t('mad', 24, 'above', '1')]),
      exit: null,
    });
    expect(() => quantSignalAt(market, prefixSums(market), mad, 100)).toThrow('bots.errors.strategy');
    expect(() => screenQuantSignals(market, mad, createQuantScreenCache())).toThrow('bots.errors.strategy');
  });

  it('keeps every Tier 1 memo bounded while thresholds are explored', async () => {
    const market = await real('DAI');
    const cache = createQuantScreenCache();
    for (let window = 2; window <= 200; window++) screenQuantSeries(market, t('rsi', window, 'below', '30'), cache);
    for (let window = 2; window <= 200; window++)
      screenQuantSeries(market, t('drawdown', window, 'below', '-10'), cache);
    expect(cache.series.size).toBeLessThanOrEqual(256);
    for (let step = 0; step < 2100; step++) {
      const rules = custom(`d${step}`, {
        version: 1,
        entry: group('all', [t('deviation', 48, 'below', `-${(step / 100).toFixed(2)}`)]),
        exit: null,
      });
      screenQuantSignals(market, rules, cache);
    }
    expect(cache.leaves.size).toBeLessThanOrEqual(2048);
    expect(cache.signals.size).toBeLessThanOrEqual(2048);
  });

  it("never reuses one market's memo for another market", async () => {
    const pswap = await real('PSWAP');
    const dai = await real('DAI');
    const cache = createQuantScreenCache();
    const item = candidate('reversion:48/15/10:3');
    const first = screenQuantSignals(pswap, item, cache);
    const shared = screenQuantSignals(dai, item, cache);
    expect(cache.market).toBe(dai);
    expect(shared).toEqual(screenQuantSignals(dai, item, createQuantScreenCache()));
    expect(shared).not.toEqual(first);
  });

  it('traces fills and holding time without changing the screened result', async () => {
    const market = await real('PSWAP');
    const cache = createQuantScreenCache();
    const item = candidate('reversion:48/15/10:3');
    const signals = screenQuantSignals(market, item, cache);
    const costs = quantScreenCosts(COSTS);
    const plain = screenQuantReplay(market, signals, 3, 0, market.closes.length, costs);
    const trace = { buys: [] as number[], sells: [] as number[], value: new Float64Array(market.closes.length) };
    const traced = screenQuantReplay(market, signals, 3, 0, market.closes.length, costs, trace);
    expect(traced).toEqual(plain);
    expect(trace.buys.length + trace.sells.length).toBe(plain.trades);
    expect(plain.holding).toBeGreaterThan(0);
    expect(plain.holding).toBeLessThanOrEqual(1);
    expect(trace.value[0]).toBe(10);
  });
});

describe('real archive regression', () => {
  it('finds walk-forward survivors only in deep pools, after real fees', async () => {
    const raw = JSON.parse(
      await readFile(
        path.resolve(__dirname, '../../../../public/bot-history/sora-mainnet-hourly-2026-03-01.json'),
        'utf8'
      )
    );
    const result = await runQuantLoop(parseQuantArchive(raw), COSTS, { now: Date.UTC(2026, 9, 2) });
    const status = Object.fromEntries(result.markets.map((market) => [market.asset.symbol, market.status]));
    expect(status).toMatchObject({ ETH: 'thin', XSTUSD: 'thin', XST: 'thin' });
    const deployable = result.markets.filter((market) => market.status === 'deploy');
    expect(deployable.length).toBeGreaterThan(0);
    for (const market of deployable) {
      expect(Number(market.walkForward!.returnPercent)).toBeGreaterThan(0);
      expect(market.walkForward!.trades).toBeGreaterThanOrEqual(6);
      expect(market.final).not.toBeNull();
      // Walk-forward evidence is blind: it starts after the initial training half.
      expect(market.walkForward!.startAt).toBeGreaterThan(result.archive.startAt);
    }
    expect(result.counts.killed + result.counts.robust).toBe(result.counts.candidates * result.counts.markets);
    // The strategy map holds every candidate of every simulated market, split at the blind start.
    const simulated = result.markets.filter((market) => market.status !== 'thin');
    expect(result.atlas?.map((entry) => entry.market).sort()).toEqual(
      simulated.map((market) => market.asset.symbol).sort()
    );
    for (const atlas of result.atlas ?? []) {
      const market = result.markets.find((item) => item.asset.symbol === atlas.market)!;
      expect(atlas.entries).toHaveLength(result.counts.candidates);
      expect(atlas.splitAt).toBe(market.walkForward!.startAt);
      expect(atlas.entries.filter((entry) => entry.selected).map((entry) => entry.id)).toEqual(
        market.final ? [market.final.candidate.id] : []
      );
      for (const entry of atlas.entries) {
        expect([entry.first, entry.second, entry.drop, entry.holding].every(Number.isFinite)).toBe(true);
        expect(entry.drop).toBeGreaterThanOrEqual(0);
        expect(entry.holding).toBeLessThanOrEqual(100);
      }
    }
  }, 60_000);
});

describe('quantCadence', () => {
  const fill = (hour: number, side: 'buy' | 'sell') => ({
    timestamp: START + hour * HOUR,
    side,
    input: '1',
    output: '1',
    fee: '0.1',
    price: '1',
    pnlPercent: '0.00',
    impactPercent: '1.00',
  });

  it('counts episodes from flat entries and measures each holding span', () => {
    const fills = [
      fill(10, 'buy'),
      fill(11, 'buy'),
      fill(40, 'sell'),
      fill(200, 'buy'),
      fill(209, 'sell'),
      fill(210, 'sell'),
    ];
    const cadence = quantCadence(fills, START, START + 20 * 24 * HOUR);
    expect(cadence).toEqual({
      episodes: 2,
      daysPerEpisode: 10,
      holdHours: { min: 10, max: 30 },
      lastEntryAt: START + 200 * HOUR,
    });
  });

  it('reports no cadence for markets that never traded', () => {
    expect(quantCadence([], START, START + 10 * HOUR)).toEqual({
      episodes: 0,
      daysPerEpisode: null,
      holdHours: null,
      lastEntryAt: null,
    });
  });
});
