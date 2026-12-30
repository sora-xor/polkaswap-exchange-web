// @vitest-environment node
import { isSmartPolicy } from '@/features/bot-trading/quote-target';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  QUANT_FOLDS,
  chainQuantReplays,
  createQuantScreenCache,
  exactSignals,
  generateQuantCandidates,
  parseQuantArchive,
  quantScreenCosts,
  replayQuantCandidate,
  runQuantLoop,
  screenQuantReplay,
  type QuantCosts,
  type QuantMarket,
} from '@/features/bot-trading/quant-loop';
import {
  STUDIO_AMOUNTS,
  STUDIO_GRID_BUDGET,
  STUDIO_OUTCOMES,
  STUDIO_RECIPES,
  decodeStudioLink,
  defaultStudioState,
  encodeStudioLink,
  normalizeStudioState,
  snapToGrid,
  studioCandidate,
  studioCandidateId,
  studioGrid,
  studioGridValues,
  studioLandscape,
  studioPeriods,
  studioRecipe,
  studioReplay,
  studioSeries,
  studioStateFromCandidateId,
  createStudioEngine,
  type StudioState,
} from '@/features/bot-trading/quant-studio';
import { parseStrategyRules, requiredRuleCandles } from '@/features/bot-trading/strategy-rules';
import observedFees from '../../../fixtures/bot-trading/mainnetFees20260914.json';

// The archive uses the actual asset IDs checked by Smart's pair guard.
vi.unmock('@/lib/substrate/sdk/assets/consts');

const COSTS: QuantCosts = { networkFeeXor: observedFees.networkFeeXor, swapFeePercent: '0.6', slippagePercent: '0.5' };

let markets: QuantMarket[] = [];
let archiveRaw: unknown;
const market = (symbol: string) => markets.find((item) => item.asset.symbol === symbol)!;

beforeAll(async () => {
  const raw = JSON.parse(
    await readFile(
      path.resolve(__dirname, '../../../../public/bot-history/sora-mainnet-hourly-2026-03-01.json'),
      'utf8'
    )
  );
  archiveRaw = raw;
  markets = parseQuantArchive(raw).markets;
});

/** Every parameter swept at its extremes and through its grid, others at defaults. */
function sweepStates(recipeId: string): StudioState[] {
  const recipe = studioRecipe(recipeId);
  const states: StudioState[] = [defaultStudioState(recipe.id)];
  const low: Record<string, number> = {};
  const high: Record<string, number> = {};
  for (const param of recipe.params) {
    low[param.key] = param.values[0];
    high[param.key] = param.values[param.values.length - 1];
    for (const value of param.values)
      states.push({ recipe: recipe.id, values: { ...recipe.defaults, [param.key]: value } });
  }
  states.push({ recipe: recipe.id, values: low }, { recipe: recipe.id, values: high });
  return states;
}

describe('studio recipes', () => {
  it('declare ascending grids, known axes and lines, and defaults on the grid', () => {
    expect(new Set(STUDIO_RECIPES.map((recipe) => recipe.id)).size).toBe(STUDIO_RECIPES.length);
    for (const recipe of STUDIO_RECIPES) {
      const keys = recipe.params.map((param) => param.key);
      expect(keys).toContain('amount');
      expect(recipe.params.find((param) => param.key === 'amount')!.values).toEqual(STUDIO_AMOUNTS);
      for (const param of recipe.params) {
        expect(
          [...param.values].sort((a, b) => a - b),
          `${recipe.id}.${param.key}`
        ).toEqual([...param.values]);
        expect(param.values, `${recipe.id}.${param.key} default`).toContain(recipe.defaults[param.key]);
      }
      expect(keys).toEqual(expect.arrayContaining([...recipe.axes]));
      for (const line of [recipe.buyLine, recipe.sellLine]) if (line) expect(keys).toContain(line.param);
    }
  });

  it('build canonical live rules across every parameter range', () => {
    for (const recipe of STUDIO_RECIPES) {
      for (const state of sweepStates(recipe.id)) {
        const candidate = studioCandidate(state);
        expect(parseStrategyRules(candidate.rules), candidate.id).toEqual(candidate.rules);
        expect(requiredRuleCandles(candidate.rules)).toBeGreaterThan(0);
        expect(requiredRuleCandles(candidate.rules)).toBeLessThanOrEqual(202);
      }
    }
  });

  it('snap off-grid values, drop unknown keys and reject unknown recipes', () => {
    const state = normalizeStudioState({ recipe: 'dip', values: { window: 50, buy: 16.4, extra: 9, amount: 7 } });
    expect(state.values).toEqual({ window: 48, buy: 17.5, sell: 10, amount: 3 });
    expect(snapToGrid({ key: 'x', unit: 'percent', values: [10, 20] }, 15)).toBe(10);
    expect(() => normalizeStudioState({ recipe: 'martingale' })).toThrow('bots.errors.config');
    expect(studioCandidateId(defaultStudioState('dip'))).toBe('studio:dip:48/15/10:3');
  });

  it('open every ready-made Quant Loop candidate with exactly the same rules', () => {
    for (const candidate of generateQuantCandidates()) {
      const state = studioStateFromCandidateId(candidate.id);
      expect(state, candidate.id).not.toBeNull();
      const studio = studioCandidate(state!);
      expect(studio.rules, candidate.id).toEqual(candidate.rules);
      expect(studio.amount).toBe(candidate.amount);
    }
    expect(studioStateFromCandidateId('reversion:50/15/10:3')).toBeNull();
    expect(studioStateFromCandidateId('martingale:1/2:3')).toBeNull();
  });

  it('round-trip bounded deep links and refuse malformed ones', () => {
    const state = normalizeStudioState({ recipe: 'rare-drop', values: { buy: 12.5, percentile: 5 } });
    const link = encodeStudioLink('PSWAP', state);
    expect(link).toBe('PSWAP~rare-drop~48_12.5_10_168_5~3');
    expect(decodeStudioLink(link)).toEqual({ market: 'PSWAP', state });
    expect(decodeStudioLink('PSWAP~rare-drop~48_13_10_168_5~3')).toBeNull();
    expect(decodeStudioLink('PSWAP~dip~48_15~3')).toBeNull();
    expect(decodeStudioLink('<script>~dip~48_15_10~3')).toBeNull();
    expect(decodeStudioLink(`PSWAP~dip~${'1'.repeat(200)}~3`)).toBeNull();
    expect(decodeStudioLink(42)).toBeNull();
  });

  it.each(['smart', 'super-smart', 'super-smart-flex'] as const)(
    'opens %s with the same order, quote policy and range window as Practice',
    (id) => {
      const state = defaultStudioState(id);
      expect(studioCandidate(state)).toMatchObject({
        id: 'studio:' + id + ':168/50:2',
        amount: id === 'super-smart-flex' ? '3' : '2',
        positionMode: 'round-trip',
        exitFloor: 'quote-target',
        quotePolicy: id === 'super-smart-flex' ? 'smart-v22' : id,
      });
      expect(decodeStudioLink(encodeStudioLink('DAI', state))).toEqual({ market: 'DAI', state });
      expect(decodeStudioLink(encodeStudioLink('PSWAP', state))).toBeNull();
      if (id === 'super-smart-flex') {
        expect(encodeStudioLink('DAI', state)).toBe('DAI~super-smart-flex~168_50~2');
        expect(decodeStudioLink('DAI~super-smart-pulse~168_50~2')).toBeNull();
        expect(decodeStudioLink('DAI~super-smart-guarded~168_50~2')).toBeNull();
        expect(decodeStudioLink('DAI~super-smart-curve~168_50~2')).toBeNull();
        expect(decodeStudioLink('DAI~super-smart-orbit~168_50~2')).toBeNull();
      }
      expect(() => studioReplay(market('PSWAP'), state, COSTS)).toThrow('bots.errors.strategy');
    }
  );
});

describe('studio periods', () => {
  it('split the second half exactly like the Quant Loop folds', async () => {
    const pswap = market('PSWAP');
    const periods = studioPeriods(pswap);
    expect(periods.first).toHaveLength(QUANT_FOLDS);
    expect(periods.second).toHaveLength(QUANT_FOLDS);
    expect(periods.first[0][0]).toBe(0);
    expect(periods.first.at(-1)![1]).toBe(periods.split);
    expect(periods.second[0][0]).toBe(periods.split);
    expect(periods.second.at(-1)![1]).toBe(pswap.closes.length);
    const raw = JSON.parse(
      await readFile(
        path.resolve(__dirname, '../../../../public/bot-history/sora-mainnet-hourly-2026-03-01.json'),
        'utf8'
      )
    );
    const loop = await runQuantLoop(parseQuantArchive(raw), COSTS, { now: Date.UTC(2026, 9, 2) });
    const folds = loop.markets.find((item) => item.asset.symbol === 'PSWAP')!.folds;
    expect(periods.second.map(([from, to]) => [pswap.timestamps[from], pswap.timestamps[to - 1]])).toEqual(
      folds.map((fold) => [fold.startAt, fold.endAt])
    );
  });
});

describe('studioReplay', () => {
  it('chains exact replays of each period and reports both halves', () => {
    const pswap = market('PSWAP');
    const state = defaultStudioState('dip');
    const replay = studioReplay(pswap, state, COSTS);
    const periods = studioPeriods(pswap);
    const manual = periods.second.map(([from, to]) =>
      replayQuantCandidate(pswap, studioCandidate(state), from, to, COSTS)
    );
    const chained = chainQuantReplays(manual);
    expect(replay.second.returnPercent).toBe(chained.returnPercent);
    expect(replay.second.drawdownPercent).toBe(chained.drawdownPercent);
    expect(replay.second.trades).toBe(manual.reduce((total, item) => total + item.trades, 0));
    expect(replay.second.fills).toEqual(manual.flatMap((item) => item.fills));
    expect(replay.splitAt).toBe(pswap.timestamps[periods.split]);
    expect(replay.second.startAt).toBe(replay.splitAt);
    expect(replay.first.endAt).toBe(pswap.timestamps[periods.split - 1]);
    expect(replay.first.holdPercent).toMatch(/^-?\d+\.\d{2}$/);
    expect(replay.cadence.episodes).toBeGreaterThan(0);
    expect(Number(replay.latestClose)).toBeGreaterThan(0);
    expect(studioReplay(pswap, state, COSTS)).toEqual(replay);
  });

  it('keeps short-lived hourly drawdowns in both halves when chaining quote strategies', () => {
    const dai = market('DAI');
    const periods = studioPeriods(dai);
    for (const id of [
      'two-way',
      'rebound-target',
      'range-switch',
      'active-range',
      'smart',
      'super-smart',
      'super-smart-flex',
      'recovery-range',
      'recovery-swing',
      'quiet-range',
      'quiet-swing',
      'rebound-range',
      'rebound-swing',
      'momentum-range',
      'momentum-swing',
      'reserve-range',
      'reserve-swing',
      'session-pulse',
      'session-swing',
      'swing-premium',
      'swing-return',
    ] as const) {
      const state = defaultStudioState(id);
      const result = studioReplay(dai, state, COSTS);
      for (const half of ['first', 'second'] as const) {
        for (const [start, end] of periods[half]) {
          const fold = replayQuantCandidate(dai, result.candidate, start, end, COSTS);
          expect(Number(result[half].drawdownPercent)).toBeGreaterThanOrEqual(Number(fold.drawdownPercent));
        }
      }
    }
  });

  // A complete landscape spans dozens of exact replays. Give each market and recipe a
  // separate assertion so one expensive combination cannot hide the other results.
  const comparisons = [
    'dip',
    'oversold',
    'rare-drop',
    'rebound',
    'exhaustion',
    'turn',
    'base',
    'daily',
    'patient',
    'smart',
    'super-smart',
    'super-smart-flex',
    'recovery-range',
    'recovery-swing',
    'quiet-range',
    'quiet-swing',
    'rebound-range',
    'rebound-swing',
    'momentum-range',
    'momentum-swing',
    'reserve-range',
    'reserve-swing',
    'session-pulse',
    'session-swing',
    'swing-premium',
    'swing-return',
    'range-switch',
    'active-range',
    'two-way',
    'rebound-target',
  ] as const;
  for (const symbol of ['PSWAP', 'DAI']) {
    it.each(comparisons.filter((id) => symbol === 'DAI' || !isSmartPolicy(id)))(
      'agrees with the Tier 1 landscape for ' + symbol + ' %s to well under a percentage point',
      (id) => {
        const cache = createQuantScreenCache();
        const costs = quantScreenCosts(COSTS);
        const state = defaultStudioState(id);
        const landscape = studioLandscape(market(symbol), state, costs, cache);
        const cell =
          landscape.ys.indexOf(state.values[landscape.yKey]) * landscape.xs.length +
          landscape.xs.indexOf(state.values[landscape.xKey]);
        const exact = studioReplay(market(symbol), state, COSTS);
        expect(
          Math.abs(landscape.first[cell] * 100 - Number(exact.first.returnPercent)),
          `${symbol} ${id}`
        ).toBeLessThan(0.5);
        expect(
          Math.abs(landscape.second[cell] * 100 - Number(exact.second.returnPercent)),
          `${symbol} ${id}`
        ).toBeLessThan(0.5);
      }
    );
  }
});

describe('studio views', () => {
  it('matches independent integer-ledger screens at each Smart ceiling', () => {
    const source = market('DAI');
    const dai = {
      ...source,
      closes: source.closes.slice(-480),
      closeUnits: source.closeUnits.slice(-480),
      timestamps: source.timestamps.slice(-480),
      xorReserves: source.xorReserves.slice(-480),
      tokenReserves: source.tokenReserves.slice(-480),
    };
    const costs = quantScreenCosts(COSTS);
    const state = defaultStudioState('super-smart-flex');
    const grid = studioGrid(dai, state, costs, createQuantScreenCache());
    const { first, second } = studioPeriods(dai);
    const width = grid.columns.length;
    let trades = 0;
    for (let offset = 0; offset < grid.data.length; offset += width) {
      const [window, ceiling, amount] = grid.data.slice(offset, offset + 3);
      const candidate = studioCandidate({ recipe: state.recipe, values: { window, ceiling, amount } });
      const signals = exactSignals(dai, candidate);
      const halves = [first, second].map((periods) => {
        const chain = { multiplier: 1, peak: 1, mdd: 0 };
        let held = 0;
        let count = 0;
        for (const [from, to] of periods) {
          const result = screenQuantReplay(dai, signals, amount, from, to, costs, undefined, chain, candidate);
          held += result.holding * (to - from);
          count += result.trades;
        }
        return { ...chain, held, count };
      });
      const [a, b] = halves;
      trades += a.count + b.count;
      expect(grid.data.slice(offset + 3, offset + width), candidate.id).toEqual(
        Float32Array.of(
          a.multiplier - 1,
          b.multiplier - 1,
          Math.max(a.mdd, b.mdd),
          (a.held + b.held) / dai.closes.length,
          a.count + b.count
        )
      );
    }
    expect(trades).toBeGreaterThan(0);
  });

  it('shares Smart screens only while the tighter ceiling admits every buy and the archive and fees match', async () => {
    const source = market('DAI');
    const flat = { ...source, closes: new Float64Array(256).fill(1), closeUnits: Array<bigint>(256).fill(10n ** 36n) };
    const cache = createQuantScreenCache();
    const state = defaultStudioState('super-smart-flex');
    const costs = quantScreenCosts(COSTS);
    // The flat market lies exactly at the zero ceiling. A positive ceiling lets this order through.
    const ledger = vi.spyOn(await import('@/features/bot-trading/quant-loop'), 'screenQuantReplay');
    ledger.mockImplementation((_, signals, _amount, from, to, _costs, trace) => {
      const buy = from <= 192 && to > 192 && signals[192] === 1;
      if (buy) trace?.buys.push(192);
      return { ret: 0, mdd: 0, holding: 0, trades: Number(buy) };
    });
    try {
      const landscape = studioLandscape(flat, state, costs, cache);
      expect(Array.from(landscape.trades)).toEqual([...Array(5).fill(0), ...Array(25).fill(1)]);
      // Two outcomes per window, with four independent periods in each half.
      expect(ledger).toHaveBeenCalledTimes(5 * 2 * 8);
      const grid = studioGrid(flat, state, costs, cache);
      expect(ledger).toHaveBeenCalledTimes(5 * 2 * 8 * 3);
      const width = grid.columns.length;
      expect(Array.from(grid.data.slice(0, 3))).toEqual([96, 0, 1]);
      expect(Array.from(grid.data.slice(-width, -width + 3))).toEqual([192, 50, 3]);
      for (let offset = 0; offset < grid.data.length; offset += width)
        expect(grid.data[offset + width - 1]).toBe(Number(grid.data[offset + 1] > 0));

      ledger.mockClear();
      studioLandscape(flat, state, costs, cache);
      expect(ledger).not.toHaveBeenCalled();
      const directional = { ...COSTS, sellNetworkFeeXor: '0.15' };
      studioLandscape(flat, state, quantScreenCosts(directional), cache);
      expect(ledger).toHaveBeenCalledTimes(5 * 2 * 8);
      studioLandscape({ ...flat }, state, quantScreenCosts(directional), cache);
      expect(ledger).toHaveBeenCalledTimes(5 * 2 * 8 * 2);
    } finally {
      ledger.mockRestore();
    }
  });

  it('sweep a landscape over the recipe axes with every other value fixed', () => {
    const state = normalizeStudioState({ recipe: 'drop', values: { sell: 5 } });
    const landscape = studioLandscape(market('DAI'), state, quantScreenCosts(COSTS), createQuantScreenCache());
    expect([landscape.xKey, landscape.yKey]).toEqual(['hours', 'drop']);
    expect(landscape.first).toHaveLength(landscape.xs.length * landscape.ys.length);
    expect([...landscape.first, ...landscape.second, ...landscape.drop].every(Number.isFinite)).toBe(true);
  });

  it('pack a thinned grid within budget that keeps the current values', () => {
    for (const recipe of STUDIO_RECIPES) {
      const state = defaultStudioState(recipe.id);
      const lists = studioGridValues(state);
      const rows = lists.reduce((total, list) => total * list.length, 1);
      expect(rows, recipe.id).toBeLessThanOrEqual(STUDIO_GRID_BUDGET);
      recipe.params.forEach((param, index) => expect(lists[index]).toContain(state.values[param.key]));
    }
    const grid = studioGrid(
      market('PSWAP'),
      defaultStudioState('trend'),
      quantScreenCosts(COSTS),
      createQuantScreenCache()
    );
    expect(grid.columns).toEqual(['window', 'lead', 'exit', 'amount', ...STUDIO_OUTCOMES]);
    expect(grid.data).toHaveLength(grid.rows * grid.columns.length);
    expect([...grid.data].every(Number.isFinite)).toBe(true);
  });

  it('return chart series with shared panels and a relative trace for both halves', () => {
    const costs = quantScreenCosts(COSTS);
    const cache = createQuantScreenCache();
    const dip = studioSeries(market('PSWAP'), defaultStudioState('dip'), costs, cache);
    expect(dip.shared).toBe(true);
    expect(dip.sell).toBeNull();
    expect(dip.buy).toHaveLength(dip.price.length);
    expect(dip.trace.value[0]).toBe(1);
    expect(dip.trace.value[dip.split]).toBe(1);
    const drop = studioSeries(market('PSWAP'), defaultStudioState('drop'), costs, cache);
    expect(drop.shared).toBe(false);
    expect(drop.sell).toHaveLength(drop.price.length);
    const breakout = studioSeries(market('PSWAP'), defaultStudioState('breakout'), costs, cache);
    expect(breakout.buy).toBeNull();
    expect(breakout.sell).toBeNull();
  });
});

describe('createStudioEngine', () => {
  const job = (
    type: 'landscape' | 'series' | 'replay' | 'probe',
    market = 'PSWAP',
    state = defaultStudioState('dip')
  ) => ({ type, market, state, costs: COSTS }) as const;

  it('describes the archive and which markets are deep enough to study', () => {
    const engine = createStudioEngine(parseQuantArchive(archiveRaw));
    const tradable = Object.fromEntries(engine.info.markets.map((item) => [item.symbol, item.tradable]));
    expect(tradable).toMatchObject({ VAL: true, PSWAP: true, DAI: true, ETH: false, XST: false, XSTUSD: false });
    const pswap = market('PSWAP');
    expect(engine.info.splitAt).toBe(pswap.timestamps[studioPeriods(pswap).split]);
    expect(engine.info.hours).toBe(pswap.closes.length);
  });

  it('answers each job type, memoises landscapes and probes, and rejects thin markets and bad costs', () => {
    const engine = createStudioEngine(parseQuantArchive(archiveRaw));
    const landscape = engine.run(job('landscape'));
    expect(landscape.type).toBe('landscape');
    // Moving along the landscape axes reuses the same slice.
    const moved = normalizeStudioState({ recipe: 'dip', values: { window: 96, buy: 25 } });
    expect(engine.run(job('landscape', 'PSWAP', moved))).toBe(landscape);
    expect(engine.run(job('series')).type).toBe('series');
    const replay = engine.run(job('replay'));
    expect(replay.type === 'replay' && replay.replay.candidate.id).toBe('studio:dip:48/15/10:3');
    const probe = engine.run(job('probe'));
    expect(engine.run(job('probe'))).toBe(probe);
    expect(() => engine.run(job('replay', 'ETH'))).toThrow('bots.errors.config');
    expect(() => engine.run(job('replay', 'NOPE'))).toThrow('bots.errors.config');
    expect(() => engine.run({ ...job('replay'), costs: { ...COSTS, swapFeePercent: '100' } })).toThrow(
      'bots.errors.config'
    );
    expect(() => engine.run({ ...job('replay'), costs: { ...COSTS, networkFeeXor: '-1' } })).toThrow(
      'bots.errors.config'
    );
  });

  it('builds grids in steps so other jobs can run in between, then serves them from memory', () => {
    const engine = createStudioEngine(parseQuantArchive(archiveRaw));
    const state = defaultStudioState('trend');
    const builder = engine.grid({ type: 'grid', market: 'DAI', state, costs: COSTS });
    let steps = 0;
    let grid = builder.step(100);
    while (!grid) {
      steps++;
      expect(engine.run(job('probe', 'DAI')).type).toBe('probe');
      grid = builder.step(100);
    }
    expect(steps).toBeGreaterThan(2);
    const direct = studioGrid(market('DAI'), state, quantScreenCosts(COSTS), createQuantScreenCache());
    expect(grid.columns).toEqual(direct.columns);
    expect(Array.from(grid.data)).toEqual(Array.from(direct.data));
    const again = engine.grid({ type: 'grid', market: 'DAI', state, costs: COSTS });
    expect(again.step(1)).toBe(grid);
  });
});
