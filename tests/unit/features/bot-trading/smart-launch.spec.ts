// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import { toCodec } from '@/features/bot-trading/amounts';
import { isLiveSmart, validateStrategy } from '@/features/bot-trading/engine';
import { validatePolicy } from '@/features/bot-trading/policy';
import { STUDIO_SMART_RECIPE } from '@/features/bot-trading/quant-studio';
import { LIVE_PRESETS, hasLaunchPair, launchDays, prepareLaunch } from '@/features/bot-trading/smart-launch';
import type { ResearchFeeSnapshot } from '@/features/bot-trading/research-fees';
import type { BotDefinition } from '@/features/bot-trading/types';
import capture from '../../../fixtures/bot-trading/xorDaiHourly20261214.json';
import { capturedMarket } from './quant-hourly-market';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const HOUR = 3_600_000;
const endAt = Date.UTC(2026, 11, 15, 14);
const now = endAt + 600_000;
const { xor, asset, genesisHash, denominator } = capture;
const smart = STUDIO_SMART_RECIPE;
const units = (value: string) => toCodec(value, 18);

/** Rebuild the production archive layout from consecutive offline observations, including all 167 warmup hours. */
function archive() {
  const pool = capturedMarket('orbit');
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
  return { assets: [xor, asset], now: () => now, history, fees, data };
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

  it('prices the 3 XOR maximum once, preserving 10 XOR including the 2 XOR reserve and the 14-day review', async () => {
    const s = sources();
    const { bot, research, sessionDurationMs, denomination } = await prepareLaunch(smart, 'Smart', s);
    expect(s.fees).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ strategy: expect.objectContaining({ amount: '3' }) }),
      { slippagePercent: '0.5' }
    );
    expect(bot).toMatchObject({
      mode: 'paper',
      status: 'idle',
      name: 'Smart',
      strategy: { kind: 'rules', amount: '3', quotePolicy: 'super-smart-orbit', positionMode: 'round-trip' },
      policy: { feeBudgetCodec: units('2'), maxTradeCodec: { [XOR.address]: units('3') } },
    });
    expect(bot.portfolio.holdings).toEqual({ [XOR.address]: units('10'), [DAI.address]: '0' });
    expect(bot.portfolio.trades).toBe(0);
    expect(sessionDurationMs).toBe(336 * HOUR);
    expect(research).toMatchObject({
      startAt: endAt - 335 * HOUR,
      endAt,
      coverage: 1,
      source: 'historical',
      valuationAsset: 'input',
      sellSwapFeePercent: '0.600000000000000012',
      feeObservation: { finalizedAt: now - 7_000, amountIn: '3' },
    });
    expect(denomination).toEqual({ genesisHash, denominator });
    expect(isLiveSmart(bot)).toBe(false);
    expect(() => validateStrategy({ ...bot, mode: 'live' })).toThrow();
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
    expect(() => validatePolicy(live)).not.toThrow();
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
      await expect(prepareLaunch(smart, 'Smart', s), String(change)).rejects.toThrow();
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
      { amountIn: '2' },
      { denominator: '1' },
      { assetOutAddress: 'spoof' },
      { expiresAt: now },
      { finalizedAt: undefined },
      { finalizedAt: endAt - 1 },
      { queriedAt: now + 1 },
    ]) {
      await expect(prepareLaunch(smart, 'Smart', sources(patch)), JSON.stringify(patch)).rejects.toThrow();
    }
  });
});
