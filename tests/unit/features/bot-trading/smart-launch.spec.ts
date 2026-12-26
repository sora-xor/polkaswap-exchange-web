// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { isLiveSmart, validateStrategy } from '@/features/bot-trading/engine';
import { validatePolicy } from '@/features/bot-trading/policy';
import { parseQuantArchive, replayQuantCandidate } from '@/features/bot-trading/quant-loop';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
import {
  LIVE_PRESETS,
  hasLaunchPair,
  launchDays,
  launchPool,
  prepareLaunch,
  unavailableLaunchPairs,
} from '@/features/bot-trading/smart-launch';
import type { ResearchFeeSnapshot } from '@/features/bot-trading/research-fees';
import { PAIR_ASSETS } from '@/features/bot-trading/pair-policy';
import { pairBuy, pairPrice, type PairPool } from '@/features/bot-trading/pair-rule';
import { replayPair } from '@/features/bot-trading/pair-replay';
import type { BotAsset, BotDefinition, BotHistory } from '@/features/bot-trading/types';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const HOUR = 3_600_000;
const endAt = Date.UTC(2026, 11, 15, 14);
const now = endAt + 600_000;
const genesisHash = '0x7e4e32d0feafd4f9c9414b0be86373f9a1efa904809b683453a9af6856d38ad5';
const denominator = '1000000';
const [xor, asset] = [XOR, DAI].map(({ address, symbol, decimals }) => ({ address, symbol, decimals }));
const PAIR_POOL: PairPool = { xor: 200n * 10n ** 18n, token: 800n * 10n ** 18n };
const smart = STUDIO_SMART_RECIPE;
const units = (value: string) => toCodec(value, 18);

/** Synthetic 14-day market with all 167 warmup hours and one two-hour dip in the review window. */
function archive() {
  const assets = [xor, asset];
  const metadata = Object.fromEntries(assets.map(({ address, symbol, decimals }) => [address, { symbol, decimals }]));
  return {
    version: 1,
    kind: 'sora-pool-reserves-hourly',
    generatedAt: endAt,
    genesisHash,
    assets,
    baseAsset: XOR.address,
    rows: Array.from({ length: 503 }, (_, i) => ({
      timestamp: endAt - (502 - i) * HOUR,
      denominator,
      metadata,
      pools: { [asset.address]: [units(i === 200 || i === 201 ? '140' : '200'), units('800')] },
    })),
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
  it('offers one Smart revision and only standard rules for manual selection', async () => {
    expect(hasLaunchPair([DAI, XOR])).toBe(true);
    expect(LIVE_PRESETS.filter((recipe) => recipe.positionMode).map(({ id }) => id)).toEqual([smart]);
    expect(launchDays(smart)).toBe(14);
    expect(launchDays('dip')).toBe(1);
    const s = sources();
    for (const id of ['smart', 'super-smart', 'quiet-range', 'two-way'] as const)
      await expect(prepareLaunch(id, 'Legacy', s)).rejects.toThrow('bots.errors.strategy');
    expect(s.history).not.toHaveBeenCalled();
    expect(s.fees).not.toHaveBeenCalled();
  });

  describe.each(PAIR_ASSETS)('Smart on XOR/$symbol', (token) => {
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
        strategy: { kind: 'rules', quotePolicy: 'pair-v1', amount: '8' },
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
        { buyFee: 10n ** 17n, sellFee: 10n ** 17n, slippageBps: 50n }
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
    const market = parseQuantArchive(archive()).markets.find((item) => item.asset.address === DAI.address)!;
    const end = market.timestamps.length;
    // One base unit above 0.1 XOR rules out the next grid step at each revision's cash limit.
    const fees = {
      networkFeeXor: '0.100000000000000001',
      sellNetworkFeeXor: '0.100000000000000002',
      swapFeePercent: '0.6',
      sellSwapFeePercent: '0.6',
      slippagePercent: '0.5',
    };
    for (const [quotePolicy, input] of [
      ['smart-v12', '1.625'],
      ['smart-v13', '1.375'],
      ['smart-v14', '1.3'],
      ['smart-v15', '1.275'],
      ['smart-v16', '1.25'],
      ['smart-v17', '1.2375'],
      ['smart-v18', '1.2325'],
      ['smart-v19', '1.2125'],
      ['smart-v20', '1.1875'],
      ['smart-v21', '1.17875'],
      ['smart-v22', '1.179921875'],
    ] as const) {
      const approved = replayQuantCandidate(
        market,
        { ...studioCandidate(defaultStudioState(smart)), quotePolicy },
        end - 336,
        end,
        fees,
        undefined,
        { impactLimit: 4n, production: { grantHours: 336, quoteMinute: 0 } }
      );
      expect.soft(approved.trades, quotePolicy).toBe(2);
      expect.soft(approved.fills[0], quotePolicy).toMatchObject({ side: 'buy', input, fee: fees.networkFeeXor });
      expect.soft(approved.fills[1], quotePolicy).toMatchObject({ side: 'sell', fee: fees.sellNetworkFeeXor });
    }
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
