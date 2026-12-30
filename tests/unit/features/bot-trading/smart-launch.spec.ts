// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { isLiveSmart, validateStrategy } from '@/features/bot-trading/engine';
import { validatePolicy } from '@/features/bot-trading/policy';
import { parseQuantArchive, replayQuantCandidate } from '@/features/bot-trading/quant-loop';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
import {
  CLASSIC_RECIPE,
  LAUNCH_RECIPES,
  LIVE_PRESETS,
  SLOW_RECIPE,
  compareLaunchDepth,
  hasLaunchPair,
  launchDays,
  launchNameKey,
  launchPairPolicy,
  launchPool,
  prepareLaunch,
  unavailableLaunchPairs,
} from '@/features/bot-trading/smart-launch';
import type { ResearchFeeSnapshot } from '@/features/bot-trading/research-fees';
import { PAIR_ASSETS } from '@/features/bot-trading/pair-policy';
import { pairBuy, pairPrice, type PairPool } from '@/features/bot-trading/pair-rule';
import { replayPair } from '@/features/bot-trading/pair-replay';
import type { BotAsset, BotDefinition, BotHistory } from '@/features/bot-trading/types';
import capture from '../../../fixtures/bot-trading/xorDaiHourly20261214.json';
import forward from '../../../fixtures/bot-trading/xorDaiSmartForward20261216.json';
import midnight from '../../../fixtures/bot-trading/xorDaiSmart20261216.json';
import { PAIR_POOL } from './pair-fixtures';
import { capturedMarket, smartRiskMarket } from './quant-hourly-market';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const HOUR = 3_600_000;
const endAt = Date.UTC(2026, 11, 15, 14);
const now = endAt + 600_000;
const { xor, asset, genesisHash, denominator } = capture;
const smart = STUDIO_SMART_RECIPE;
const units = (value: string) => toCodec(value, 18);

/** Rebuild the production archive layout from consecutive offline observations, including all 167 warmup hours. */
function archive(pool = capturedMarket('orbit')) {
  const assets = [xor, asset];
  const metadata = Object.fromEntries(assets.map(({ address, symbol, decimals }) => [address, { symbol, decimals }]));
  return {
    version: 1,
    kind: 'sora-pool-reserves-hourly',
    generatedAt: endAt,
    genesisHash,
    assets,
    baseAsset: XOR.address,
    rows: pool.timestamps
      .map((timestamp, i) => ({
        timestamp,
        denominator,
        metadata,
        pools: { [asset.address]: [String(pool.xorReserves[i]), String(pool.tokenReserves[i])] },
      }))
      .slice(-503),
  };
}

/** A finalized two-way cost observation with no agent, account, or signing context. */
function sources(patch: Partial<ResearchFeeSnapshot> = {}) {
  const data = archive();
  const fees = vi.fn(async (bot: BotDefinition): Promise<ResearchFeeSnapshot> => ({
    genesisHash,
    denominator,
    networkFeeXor: '0.1',
    networkFeeCodec: units('0.1'),
    sellNetworkFeeXor: '0.1',
    sellNetworkFeeCodec: units('0.1'),
    amountIn: bot.strategy.amount,
    amountOut: '11.95',
    sellAmountIn: '11.95',
    sellAmountOut: '2.8',
    swapFeePercent: '0.6',
    sellSwapFeePercent: '0.600000000000000012',
    priceImpactPercent: '2.6',
    sellPriceImpactPercent: '2.5',
    blockNumber: 28_734_800,
    blockHash: '0x' + 'bc'.repeat(32),
    endpoint: 'wss://example.test',
    queriedAt: now - 1_000,
    finalizedAt: now - 7_000,
    expiresAt: now + 299_000,
    assetInAddress: XOR.address,
    assetOutAddress: DAI.address,
    dexId: 0,
    sellDexId: 0,
    route: [XOR.address, DAI.address],
    sellRoute: [DAI.address, XOR.address],
    routeFees: [],
    sellRouteFees: [],
    ...patch,
  }));
  const history = vi.fn(async () => JSON.stringify(data));
  const closes = vi.fn(async (): Promise<BotHistory> => {
    throw new Error('bots.errors.history');
  });
  return { assets: [xor, asset], now: () => now, history, closes, fees, data };
}

/** 383 made-up hourly closes at the pool's price with a few drops. They never come from recorded markets. */
function pairHistory(pool: PairPool, drops: Record<number, number> = { 120: 78, 260: 74 }): BotHistory {
  const price = pairPrice(pool);
  return {
    candles: Array.from({ length: 383 }, (_, i) => ({
      timestamp: endAt - (382 - i) * HOUR,
      close: fromCodec(((price * BigInt(drops[i] ?? 100)) / 100n).toString(), 36),
    })),
    missing: 0,
    denominationVerified: true,
    identity: { genesisHash, denominator },
  };
}

/** Launch sources for one pair: a two-way 1 XOR quote in `pool` and its verified closes. */
function pairSources(token: BotAsset, patch: Partial<ResearchFeeSnapshot> = {}, pool = PAIR_POOL) {
  const input = 10n ** 18n;
  const net = (input * 9_940n) / 10_000n;
  const output = fromCodec(pairBuy(pool, input).toString(), 18);
  const impact = fromCodec(((net * 100n * 10n ** 18n) / (pool.xor + net)).toString(), 18);
  const base = sources({
    amountOut: output,
    sellAmountIn: output,
    sellAmountOut: '0.98',
    priceImpactPercent: impact,
    sellPriceImpactPercent: impact,
    assetOutAddress: token.address,
    route: [XOR.address, token.address],
    sellRoute: [token.address, XOR.address],
    ...patch,
  });
  const record = pairHistory(pool);
  const closes = vi.fn(async (): Promise<BotHistory> => record);
  return { ...base, assets: [xor, ...PAIR_ASSETS], closes, record };
}

describe('Smart and manual live launch reviews', () => {
  it('offers the three Smart choices while keeping the older Studio policies out of the live picker', async () => {
    expect(hasLaunchPair([DAI, XOR])).toBe(true);
    expect(LAUNCH_RECIPES.slice(0, 3)).toEqual([smart, CLASSIC_RECIPE, SLOW_RECIPE]);
    expect(launchPairPolicy(smart)).toBe('pair-v28');
    expect(launchPairPolicy(CLASSIC_RECIPE)).toBe('pair-v2');
    expect(launchPairPolicy(SLOW_RECIPE)).toBe('pair-v10-slow');
    expect(launchPairPolicy('dip')).toBeUndefined();
    expect(launchNameKey(smart)).toBe('bots.smartPair.name');
    expect(launchNameKey(CLASSIC_RECIPE)).toBe('bots.smartPair.classicName');
    expect(launchNameKey(SLOW_RECIPE)).toBe('bots.smartPair.slowName');
    expect(launchDays(CLASSIC_RECIPE)).toBe(14);
    expect(launchDays(SLOW_RECIPE)).toBe(14);
    expect(LIVE_PRESETS.filter((recipe) => recipe.positionMode).map(({ id }) => id)).toEqual([smart]);
    expect(launchDays(smart)).toBe(14);
    expect(launchDays('dip')).toBe(1);
    const s = sources();
    for (const id of ['smart', 'super-smart', 'quiet-range', 'two-way'] as const)
      await expect(prepareLaunch(id, 'Legacy', s)).rejects.toThrow('bots.errors.strategy');
    expect(s.history).not.toHaveBeenCalled();
    expect(s.fees).not.toHaveBeenCalled();
  });

  it('flags a shallow pool on a new review without replacing the selected asset or changing Classic', async () => {
    const token = PAIR_ASSETS[3];
    const s = pairSources(token, {}, { ...PAIR_POOL, xor: 8n * 10n ** 18n });
    const active = await prepareLaunch(smart, 'Smart', s, token);
    expect(active.belowMinimumDepth).toBe(true);
    expect(active.bot.assetOut).toEqual(token);
    expect(s.fees).toHaveBeenCalledOnce();
    expect((await prepareLaunch(CLASSIC_RECIPE, 'Classic', s, token)).belowMinimumDepth).toBeUndefined();
    expect((await prepareLaunch(smart, 'Smart', pairSources(token), token)).belowMinimumDepth).toBeUndefined();
  });

  it('compares depth when the ordinary order fits but the fee-adjusted minimum does not', async () => {
    const token = PAIR_ASSETS[1];
    const pool = { xor: BigInt(units('15')), token: BigInt(units('60')) };
    const normal = pairSources(token, {}, pool);
    const active = await prepareLaunch(smart, 'Smart', normal, token);
    expect(active.belowMinimumDepth).toBeUndefined();
    expect(active.belowExtensionDepth).toBe(true);
    expect(active.bot.assetOut).toEqual(token);
    expect((await prepareLaunch(CLASSIC_RECIPE, 'Classic', normal, token)).belowExtensionDepth).toBeUndefined();
    const cheap = pairSources(
      token,
      {
        networkFeeCodec: units('0.05'),
        networkFeeXor: '0.05',
        sellNetworkFeeCodec: units('0.05'),
        sellNetworkFeeXor: '0.05',
      },
      pool
    );
    expect((await prepareLaunch(smart, 'Smart', cheap, token)).belowExtensionDepth).toBeUndefined();
  });

  it('probes the selected pair alongside eligible alternatives and sorts by exact impact before rounding', async () => {
    const [dai, kusd, val, eth] = PAIR_ASSETS;
    const selected = pairSources(eth, { queriedAt: now, priceImpactPercent: '1.000000000000000003' });
    const observations = [
      pairSources(dai, { queriedAt: now, priceImpactPercent: '1.000000000000000002' }),
      pairSources(kusd, { queriedAt: now, priceImpactPercent: '1.000000000000000001' }),
      pairSources(val, { queriedAt: now, priceImpactPercent: '12' }),
      selected,
    ];
    const fees = vi.fn((bot: BotDefinition) =>
      observations[PAIR_ASSETS.findIndex((a) => a.address === bot.assetOut.address)].fees(bot)
    );
    const ranked = await compareLaunchDepth(eth, { genesisHash, denominator }, 'wss://example.test', {
      ...selected,
      fees,
    });
    expect(fees.mock.calls.map(([bot]) => [bot.assetOut.symbol, bot.strategy.amount])).toEqual([
      ['DAI', '1'],
      ['KUSD', '1'],
      ['VAL', '1'],
      ['ETH', '1'],
    ]);
    expect(ranked).toEqual(
      [kusd, dai, eth].map(({ address }) => ({ address, impact: '1.0001', expiresAt: now + 293_000 }))
    );
    expect(selected.closes).not.toHaveBeenCalled();
    expect(selected.history).not.toHaveBeenCalled();
  });

  it('keeps a shallow selection as a reference only and never reuses its old impact when it goes stale', async () => {
    const [dai, kusd, val] = PAIR_ASSETS;
    const reference = pairSources(dai, { queriedAt: now, priceImpactPercent: '12' });
    const other = pairSources(kusd, { queriedAt: now, priceImpactPercent: '1.25' });
    const assets = [xor, dai, kusd, val];
    const identity = { genesisHash, denominator };
    const endpoint = 'wss://example.test';
    const compare = (queriedAt: number) =>
      compareLaunchDepth(dai, identity, endpoint, {
        ...reference,
        assets,
        fees: async (bot) => {
          if (bot.assetOut.address === val.address) throw new Error('bots.errors.quote');
          if (bot.assetOut.address === dai.address) return { ...(await reference.fees(bot)), queriedAt };
          return other.fees(bot);
        },
      });
    expect(await compare(now)).toEqual([
      { address: kusd.address, impact: '1.25', expiresAt: now + 293_000 },
      { address: dai.address, impact: '12', expiresAt: now + 293_000, belowMinimumDepth: true },
    ]);
    expect(await compare(now - 1)).toEqual([]);
    expect(await compareLaunchDepth(dai, identity, endpoint, { ...reference, assets: [xor, dai] })).toEqual([]);
    expect(reference.fees).toHaveBeenCalledTimes(2);
  });

  it('expires every quote at the next published close and rejects a comparison crossing that boundary', async () => {
    const [dai, kusd] = PAIR_ASSETS;
    const publication = endAt + HOUR + 4 * 60_000;
    const started = publication - 1;
    const timing = { queriedAt: started, finalizedAt: started - 7_000, expiresAt: started + 300_000 };
    const first = pairSources(dai, timing);
    const second = pairSources(kusd, timing);
    const compare = (completed: number) =>
      compareLaunchDepth(dai, { genesisHash, denominator }, 'wss://example.test', {
        assets: [xor, dai, kusd],
        now: vi.fn(() => completed).mockReturnValueOnce(started),
        fees: (bot) => (bot.assetOut.address === dai.address ? first : second).fees(bot),
      });
    expect((await compare(started)).map(({ expiresAt }) => expiresAt)).toEqual([publication, publication]);
    expect(await compare(publication)).toEqual([]);
  });

  it('leaves comparison unavailable on invalid denominations, stale quotes, indirect routes or insufficient evidence', async () => {
    const [dai, kusd] = PAIR_ASSETS;
    const s = pairSources(dai, { queriedAt: now });
    const selected = pairSources(kusd, { queriedAt: now });
    const assets = [xor, dai, kusd];
    const endpoint = 'wss://example.test';
    const identity = { genesisHash, denominator };
    for (const invalid of [
      { ...identity, denominator: '0' },
      { ...identity, genesisHash: 'other' },
    ])
      expect(await compareLaunchDepth(kusd, invalid, endpoint, { ...s, assets })).toEqual([]);
    expect(s.fees).not.toHaveBeenCalled();
    for (const patch of [
      { route: [xor.address, 'middle', dai.address] },
      { sellRoute: [dai.address, 'middle', xor.address] },
      { amountIn: '2' },
      { endpoint: 'wss://other.test' },
      { denominator: '0' },
      { assetOutAddress: kusd.address },
      { sellDexId: 1 },
      { finalizedAt: now - 300_000 },
      { queriedAt: now - 1 },
      { expiresAt: now },
      { sellSwapFeePercent: '0' },
    ]) {
      const fees = async (bot: BotDefinition) =>
        bot.assetOut.address === kusd.address ? selected.fees(bot) : { ...(await s.fees(bot)), ...patch };
      expect(await compareLaunchDepth(kusd, identity, endpoint, { ...s, assets, fees }), JSON.stringify(patch)).toEqual(
        []
      );
    }
  });

  describe.each(PAIR_ASSETS)('Smart on XOR/$symbol', (token) => {
    it('defaults to v28 for a new Smart review and uses v2 only for Classic and comparison', async () => {
      const s = pairSources(token);
      for (const [i, candle] of s.record.candles.entries())
        candle.close = (i >= 10 && i < 37) || i === 47 ? '0.25' : '0.3125';
      const standard = await prepareLaunch(CLASSIC_RECIPE, 'Smart Classic', s, token);
      expect(standard.bot.strategy.quotePolicy).toBe('pair-v2');
      const active = await prepareLaunch(LAUNCH_RECIPES[0], 'Smart', s, token);
      expect(standard.research.trades).toBe(0);
      expect(active.research.trades).toBe(2);
      expect(active.standard).toEqual({ returnPercent: '0', drawdownPercent: '0', trades: 0 });
      expect(active.unsoldCodec).toBeUndefined();
      expect(standard.standard).toBeUndefined();
      expect(s.fees).toHaveBeenCalledTimes(2);
      expect(s.closes).toHaveBeenCalledTimes(2);
      expect(active.sessionDurationMs).toBe(336 * HOUR);
      expect(active.bot.strategy).toEqual({ ...standard.bot.strategy, quotePolicy: 'pair-v28' });
      expect(active.bot.policy.maxTradeCodec).toEqual(standard.bot.policy.maxTradeCodec);
      expect(s.fees.mock.calls.at(-1)![0].strategy.quotePolicy).toBe('pair-v28');
      expect(s.history).not.toHaveBeenCalled();
    });

    it('reviews the slow-fill policy against Classic with one pool history and one fee quote', async () => {
      const s = pairSources(token);
      const slow = await prepareLaunch(SLOW_RECIPE, 'Smart · slow fills', s, token);
      expect(slow.bot.assetOut).toEqual(token);
      expect(slow.bot.strategy.quotePolicy).toBe('pair-v10-slow');
      expect(slow.sessionDurationMs).toBe(336 * HOUR);
      expect(s.fees).toHaveBeenCalledTimes(1);
      expect(s.fees.mock.calls[0][0].strategy.quotePolicy).toBe('pair-v10-slow');
      expect(s.closes).toHaveBeenCalledTimes(1);
      expect(s.history).not.toHaveBeenCalled();
      const closes = s.record.candles.map(({ close }) => BigInt(toCodec(close, 36)));
      const pool = launchPool(await s.fees.mock.results[0].value, token);
      const costs = { buyFee: 10n ** 17n, sellFee: 10n ** 17n, slippageBps: 50n };
      for (const policy of ['pair-v10-slow', 'pair-v2'] as const) {
        const { returnPercent, drawdownPercent, trades } = replayPair(
          closes,
          s.record.candles[0].timestamp,
          pool,
          costs,
          policy
        );
        expect(policy === 'pair-v2' ? slow.standard : slow.research).toMatchObject({
          returnPercent,
          drawdownPercent,
          trades,
        });
      }
    });

    it('discloses unsold tokens for each rule without assuming the pool recovers', async () => {
      const s = pairSources(token);
      for (const [i, candle] of s.record.candles.entries()) candle.close = i < 47 ? '0.32' : '0.25';
      const active = await prepareLaunch(smart, 'Smart', s, token);
      expect(active.research.trades).toBe(1);
      expect(active.research.returnPercent).toMatch(/^-/);
      expect(BigInt(active.unsoldCodec!)).toBeGreaterThan(0n);
      expect(active.standard?.unsoldCodec).toBe(active.unsoldCodec);
      expect(s.fees).toHaveBeenCalledTimes(1);
      expect(s.closes).toHaveBeenCalledTimes(1);
    });

    it('reviews 14 days of the chosen pool with the live rule and its fixed limits', async () => {
      const s = pairSources(token);
      const { bot, research, sessionDurationMs, denomination, cadence, settings } = await prepareLaunch(
        smart,
        `Smart · XOR/${token.symbol}`,
        s,
        token
      );
      expect(s.closes).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ assetOut: token }), {
        startAt: endAt - 383 * HOUR,
        endAt,
        interval: 'hour',
        basis: 'xor-pool',
      });
      expect(s.history).not.toHaveBeenCalled();
      expect(s.fees).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ strategy: expect.objectContaining({ amount: '1' }) }),
        { slippagePercent: '0.5' }
      );
      expect(bot).toMatchObject({
        mode: 'paper',
        status: 'idle',
        name: `Smart · XOR/${token.symbol}`,
        assetIn: { address: XOR.address },
        assetOut: { address: token.address },
        strategy: { kind: 'rules', quotePolicy: 'pair-v28', amount: '8' },
        policy: {
          feeBudgetCodec: units('2'),
          maxPriceImpactPercent: '14',
          slippagePercent: '0.5',
          maxTradeCodec: { [XOR.address]: units('8') },
        },
      });
      // Twice the 10 XOR budget at 0.25 XOR per token, up to the rounding of the quote.
      const cap = BigInt(bot.policy.maxTradeCodec[token.address]);
      expect(cap > 79_990n * 10n ** 15n && cap < 80_010n * 10n ** 15n).toBe(true);
      expect(bot.portfolio.holdings).toEqual({ [XOR.address]: units('10'), [token.address]: '0' });
      expect(sessionDurationMs).toBe(336 * HOUR);
      expect(denomination).toEqual({ genesisHash, denominator });
      expect(settings).toMatchObject({ validation: 'none', historyStartAt: endAt - 335 * HOUR, historyEndAt: endAt });

      const fees = await s.fees.mock.results[0].value;
      const replay = replayPair(
        s.record.candles.map(({ close }) => BigInt(toCodec(close, 36))),
        s.record.candles[0].timestamp,
        launchPool(fees, token),
        { buyFee: 10n ** 17n, sellFee: 10n ** 17n, slippageBps: 50n },
        'pair-v28'
      );
      expect(replay.trades).toBe(4);
      expect(research).toMatchObject({
        source: 'historical',
        validation: 'none',
        startAt: endAt - 335 * HOUR,
        endAt,
        coverage: 1,
        returnPercent: replay.returnPercent,
        drawdownPercent: replay.drawdownPercent,
        trades: 4,
        feeObservation: { finalizedAt: now - 7_000, amountIn: '1' },
      });
      expect(cadence.episodes).toBe(2);

      const live: BotDefinition = {
        ...bot,
        mode: 'live',
        extendedSession: true,
        smartDenominator: denomination.denominator,
        account: 'account',
        network: denomination.genesisHash,
        research,
        policy: { ...bot.policy, sessionDurationMs },
      };
      expect(isLiveSmart(live)).toBe(true);
      expect(() => validateStrategy(live)).not.toThrow();
      expect(() => validatePolicy(live)).not.toThrow();
    });
  });

  it('reads the depth of the pool from the fee quote', async () => {
    const token = PAIR_ASSETS[1];
    for (const pool of [PAIR_POOL, { xor: 21n * 10n ** 18n, token: 9_000n * 10n ** 18n }]) {
      const fees = await pairSources(token, {}, pool).fees({ strategy: { amount: '1' } } as BotDefinition);
      const read = launchPool(fees, token);
      for (const side of ['xor', 'token'] as const) {
        const off = read[side] - pool[side];
        expect((off < 0n ? -off : off) * 1_000_000n < pool[side]).toBe(true);
      }
      expect(() => launchPool({ ...fees, priceImpactPercent: '0' }, token)).toThrow('bots.errors.quote');
      expect(() => launchPool({ ...fees, priceImpactPercent: '100' }, token)).toThrow('bots.errors.quote');
      expect(() => launchPool({ ...fees, amountOut: '0' }, token)).toThrow('bots.errors.quote');
    }
  });

  it('shows a review without trades when nothing dropped far enough', async () => {
    const s = pairSources(PAIR_ASSETS[2]);
    s.closes.mockResolvedValue(pairHistory(PAIR_POOL, {}));
    const { research, cadence } = await prepareLaunch(smart, 'Smart', s, PAIR_ASSETS[2]);
    expect(research).toMatchObject({ returnPercent: '0', drawdownPercent: '0', trades: 0 });
    expect(cadence).toMatchObject({ episodes: 0, lastEntryAt: null });
  });

  it('withdraws the Smart review when its quote expires or a new hour closes during the replay', async () => {
    for (const later of [now + 299_000, endAt + HOUR + 5 * 60_000]) {
      const s = pairSources(PAIR_ASSETS[0], { expiresAt: later === now + 299_000 ? later : later + 1 });
      const clock = vi.fn().mockReturnValue(later).mockReturnValueOnce(now).mockReturnValueOnce(now);
      await expect(prepareLaunch(smart, 'Smart', { ...s, now: clock })).rejects.toThrow('bots.errors.stale');
    }
  });

  it('rejects incomplete, shifted, foreign or unverified closes before asking for a quote', async () => {
    const changes: [(record: BotHistory) => void, string][] = [
      [(r) => void r.candles.shift(), 'bots.errors.history'],
      [(r) => (r.missing = 1), 'bots.errors.history'],
      [(r) => r.candles.forEach((candle) => (candle.timestamp -= HOUR)), 'bots.errors.history'],
      [(r) => (r.candles[7].timestamp += 1), 'bots.errors.history'],
      [(r) => (r.denominationVerified = false), 'bots.errors.denomination'],
      [(r) => (r.identity = undefined), 'bots.errors.network'],
      [(r) => (r.identity = { genesisHash: '0x' + 'ff'.repeat(32), denominator }), 'bots.errors.network'],
    ];
    for (const [change, message] of changes) {
      const s = pairSources(PAIR_ASSETS[2]);
      change(s.record);
      await expect(prepareLaunch(smart, 'Smart', s, PAIR_ASSETS[2]), String(change)).rejects.toThrow(message);
      expect(s.fees).not.toHaveBeenCalled();
    }
  });

  it('names the tokens that have no usable pool now', () => {
    const [dai, kusd, val, eth] = PAIR_ASSETS;
    expect(unavailableLaunchPairs([XOR, dai, kusd, val, eth])).toEqual([]);
    expect(unavailableLaunchPairs([XOR, dai, { ...val, decimals: 6 }, eth])).toEqual([kusd.address, val.address]);
    expect(unavailableLaunchPairs([dai, kusd, val, eth])).toHaveLength(4);
  });

  it('rejects tokens outside the list, and standard rules on anything but DAI', async () => {
    const other = { ...PAIR_ASSETS[1], address: '0x' + '12'.repeat(32) };
    const s = pairSources(PAIR_ASSETS[1]);
    expect(hasLaunchPair([...s.assets, other], other)).toBe(false);
    await expect(prepareLaunch(smart, 'Smart', { ...s, assets: [...s.assets, other] }, other)).rejects.toThrow(
      'bots.errors.config'
    );
    await expect(prepareLaunch('dip', 'dip', s, PAIR_ASSETS[1])).rejects.toThrow('bots.errors.strategy');
    await expect(prepareLaunch(smart, 'Smart', { ...s, assets: [xor, asset] }, PAIR_ASSETS[1])).rejects.toThrow(
      'bots.errors.config'
    );
    expect(s.closes).not.toHaveBeenCalled();
    expect(s.fees).not.toHaveBeenCalled();
  });

  it('keeps every older Smart approval on its own reviewed rule', () => {
    const data = archive(smartRiskMarket());
    const { close, fees } = forward;
    expect(forward.previousBlock).toBe(midnight.rows.at(-1)?.blockHash);
    expect(close.timestamp).toBe(data.rows.at(-1)!.timestamp + HOUR);
    expect(close.blockTime).toBeLessThan(close.timestamp);
    expect(close.nextBlockTime).toBeGreaterThanOrEqual(close.timestamp);
    expect(forward.finalizedHeight).toBeGreaterThan(close.blockHeight);
    expect(fees.blockNumber).toBeGreaterThan(close.blockHeight);
    data.rows.push({ ...data.rows.at(-1)!, timestamp: close.timestamp, pools: { [asset.address]: close.pair } });
    data.generatedAt = close.timestamp;

    // Replay each approval against the same reserves and the unrounded network fee.
    const market = parseQuantArchive(data).markets.find((item) => item.asset.address === DAI.address)!;
    const end = market.timestamps.length;
    for (const [quotePolicy, trades, returnPercent, drawdownPercent, input] of [
      ['smart-v12', 8, '13.11', '2.90'],
      ['smart-v13', 8, '10.14', '2.69'],
      ['smart-v14', 8, '9.27', '2.63'],
      ['smart-v15', 8, '8.87', '2.62'],
      ['smart-v16', 8, '8.59', '2.61', '1.25'],
      ['smart-v17', 8, '8.41', '2.59', '1.2375'],
      ['smart-v18', 8, '8.30', '2.58', '1.2325'],
      ['smart-v19', 6, '7.53', '2.76', '1.2125'],
      ['smart-v20', 6, '7.72', '2.55', '1.1875'],
      ['smart-v21', 6, '7.62', '2.55', '1.17875'],
      ['smart-v22', 6, '7.63', '2.55', '1.179921875'],
    ] as const) {
      const approved = replayQuantCandidate(
        market,
        { ...studioCandidate(defaultStudioState(smart)), quotePolicy },
        end - 336,
        end,
        {
          networkFeeXor: fees.networkFeeXor,
          sellNetworkFeeXor: fees.sellNetworkFeeXor,
          swapFeePercent: fees.swapFeePercent,
          sellSwapFeePercent: fees.sellSwapFeePercent,
          slippagePercent: '0.5',
        },
        undefined,
        { impactLimit: 4n, production: { grantHours: 336, quoteMinute: 0 } }
      );
      expect(approved).toMatchObject({ trades, returnPercent, drawdownPercent });
      // The measured network fee can exclude a larger order that would fit at exactly 0.1 XOR.
      if (input !== undefined) expect(approved.fills[0]).toMatchObject({ side: 'buy', input, fee: fees.networkFeeXor });
    }
  });

  it.each([
    ['3', '2.8', '4'],
    ['1', '3.000000000000000001', '5'],
    ['0.8', '1', '2'],
  ])('includes fresh buy and sell impacts of %s and %s in a quiet manual review', async (buy, sell, limit) => {
    const s = sources({ priceImpactPercent: buy, sellPriceImpactPercent: sell });
    for (const row of s.data.rows) row.pools[DAI.address] = [units('80'), units('430')];
    const { bot, research } = await prepareLaunch('dip', 'Dip', s);
    expect(research.trades).toBe(0);
    expect(bot.policy.maxPriceImpactPercent).toBe(limit);
  });

  it('retains the larger replay impact when the quoted market has deepened', async () => {
    const s = sources({ priceImpactPercent: '0.8', sellPriceImpactPercent: '1' });
    for (const row of s.data.rows) row.pools[DAI.address] = [units('80'), units('430')];
    s.data.rows.at(-3)!.pools[DAI.address][0] = units('60');
    const { bot, research } = await prepareLaunch('dip', 'Dip', s);
    expect(research.trades).toBe(1);
    expect(bot.policy.maxPriceImpactPercent).toBe('4');
  });

  it('refuses a manual review when a fresh impact exceeds the maximum allowed limit', async () => {
    const s = sources({ sellPriceImpactPercent: '20.000000000000000001' });
    await expect(prepareLaunch('dip', 'Dip', s)).rejects.toThrow('bots.errors.policy');
  });

  it('honors every manual selection with its own 24-hour replay and no Smart authority', async () => {
    const manual = LIVE_PRESETS.filter(({ id }) => id !== smart);
    expect(manual.some(({ id }) => id === 'dip')).toBe(true);
    for (const { id, build, defaults } of manual) {
      const s = sources();
      const { bot, sessionDurationMs, research } = await prepareLaunch(id, id, s);
      expect(bot.strategy.rules, id).toEqual(build({ ...defaults, amount: 2 }));
      expect(bot.strategy.amount).toBe('2');
      expect(bot.strategy.quotePolicy).toBeUndefined();
      expect(sessionDurationMs).toBe(24 * HOUR);
      expect(research.startAt).toBe(endAt - 23 * HOUR);
      expect(s.fees).toHaveBeenCalledTimes(1);
      const live: BotDefinition = {
        ...bot,
        mode: 'live',
        network: genesisHash,
        account: 'account',
        research,
        policy: { ...bot.policy, sessionDurationMs },
      };
      expect(isLiveSmart(live)).toBe(false);
      expect(() => validateStrategy(live)).not.toThrow();
      expect(() => validatePolicy(live)).not.toThrow();
    }
  });

  it('rejects spoofed assets before fetching the market', async () => {
    for (const assets of [
      [xor],
      [xor, { ...asset, decimals: 6 }],
      [xor, { ...asset, address: 'DAI' }],
      [{ ...xor, symbol: 'OTHER' }, asset],
    ]) {
      const s = sources();
      expect(hasLaunchPair(assets)).toBe(false);
      await expect(prepareLaunch(smart, 'Smart', { ...s, assets })).rejects.toThrow('bots.errors.config');
      expect(s.history).not.toHaveBeenCalled();
    }
  });

  it('rejects another network, a spoofed base, incomplete history or a stale close before quoting', async () => {
    const changes: ((data: ReturnType<typeof archive>) => void)[] = [
      (d) => (d.genesisHash = '0x' + 'ff'.repeat(32)),
      (d) => {
        d.baseAsset = 'other';
        d.rows[0].metadata.other = { symbol: 'XOR', decimals: 18 };
      },
      (d) => d.rows.shift(),
      (d) => d.rows[80].timestamp++,
      (d) => (d.rows[79].denominator = '1'),
      (d) => d.rows.forEach((r) => (r.timestamp -= HOUR)),
      (d) => (d.rows[35].pools[DAI.address] = ['1', '0']),
    ];
    for (const change of changes) {
      const s = sources();
      change(s.data);
      await expect(prepareLaunch('dip', 'dip', s), String(change)).rejects.toThrow();
      expect(s.fees).not.toHaveBeenCalled();
    }
  });

  it('rejects stale, unfinalized, mismatched or unfunded directional fee snapshots', async () => {
    for (const patch of [
      { dexId: 1 },
      { sellDexId: 1 },
      { sellRoute: [DAI.address, 'middle', XOR.address] },
      { networkFeeCodec: '0' },
      { sellNetworkFeeCodec: '1' },
      { sellAmountIn: '2' },
      { amountIn: '3' },
      { denominator: '1' },
      { assetOutAddress: 'spoof' },
      { expiresAt: now },
      { finalizedAt: undefined },
      { finalizedAt: endAt - 1 },
      { queriedAt: now + 1 },
    ]) {
      const { assetOutAddress, ...pairPatch } = patch;
      await expect(prepareLaunch('dip', 'dip', sources(patch)), JSON.stringify(patch)).rejects.toThrow();
      if (assetOutAddress) continue;
      const s = pairSources(PAIR_ASSETS[1], pairPatch);
      await expect(prepareLaunch(smart, 'Smart', s, PAIR_ASSETS[1]), JSON.stringify(patch)).rejects.toThrow();
    }
  });
});
