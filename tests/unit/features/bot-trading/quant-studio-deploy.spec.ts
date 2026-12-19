// @vitest-environment node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import { toCodec } from '@/features/bot-trading/amounts';
import { parseQuantArchive, type QuantCosts, type QuantMarket } from '@/features/bot-trading/quant-loop';
import {
  defaultStudioState,
  normalizeStudioState,
  studioReplay,
  studioCandidate,
  type StudioReplay,
} from '@/features/bot-trading/quant-studio';
import {
  createStudioBot,
  studioImpactCeiling,
  studioPaperPayload,
  studioResearchSnapshot,
} from '@/features/bot-trading/quant-studio-deploy';
import type { ResearchFeeSnapshot } from '@/features/bot-trading/research-fees';
import type { BotAsset } from '@/features/bot-trading/types';
import observedFees from '../../../fixtures/bot-trading/mainnetFees20260914.json';

// The archived DAI market uses the real SDK asset ID.
vi.unmock('@/lib/substrate/sdk/assets/consts');

const COSTS: QuantCosts = { networkFeeXor: observedFees.networkFeeXor, swapFeePercent: '0.6', slippagePercent: '0.5' };
const FEES = {
  networkFeeXor: observedFees.networkFeeXor,
  swapFeePercent: '0.6',
  sellNetworkFeeXor: observedFees.networkFeeXor,
  sellSwapFeePercent: '0.6',
  priceImpactPercent: '5',
  sellPriceImpactPercent: '5',
  queriedAt: Date.UTC(2026, 9, 3, 1),
  blockNumber: 1,
  blockHash: `0x${'ab'.repeat(32)}`,
  genesisHash: `0x${'7e'.repeat(32)}`,
  endpoint: 'wss://ws.mof.sora.org',
  amountIn: '3',
  sellAmountIn: '100',
} as ResearchFeeSnapshot;
const NOW = Date.UTC(2026, 9, 3, 2);

let replay: StudioReplay;
let dai: QuantMarket;
let token: BotAsset;
let assets: BotAsset[];

beforeAll(async () => {
  const raw = JSON.parse(
    await readFile(
      path.resolve(__dirname, '../../../../public/bot-history/sora-mainnet-hourly-2026-03-01.json'),
      'utf8'
    )
  );
  const markets = parseQuantArchive(raw).markets;
  const market = markets.find((item) => item.asset.symbol === 'PSWAP')!;
  dai = markets.find((item) => item.asset.address === DAI.address)!;
  token = market.asset;
  assets = [{ address: XOR.address, symbol: 'XOR', decimals: 18 }, token];
  replay = studioReplay(market, defaultStudioState('dip'), COSTS);
});

describe('studio paper bots', () => {
  it('reviews both directions for a quote target even if the historical samples were idle', () => {
    const empty = { ...replay.first, fills: [], trades: 0, maxImpactPercent: '0.00' };
    const study = { ...replay, candidate: studioCandidate(defaultStudioState('two-way')), first: empty, second: empty };
    expect(studioImpactCeiling(study)).toBe('2');
    expect(
      createStudioBot(token, study, assets, 'Paper', NOW, {
        ...FEES,
        priceImpactPercent: '2.52',
        sellPriceImpactPercent: '2.01',
      }).policy.maxPriceImpactPercent
    ).toBe('4');
    expect(studioImpactCeiling(study, { ...FEES, sellPriceImpactPercent: '20' })).toBe('20');
    expect(() => studioImpactCeiling(study, { ...FEES, sellPriceImpactPercent: '20.000000000000000001' })).toThrow(
      'bots.errors.policy'
    );
  });

  it('build an idle paper template with the exact rules, order size and a researched impact ceiling', () => {
    const bot = createStudioBot(token, replay, assets, 'Buy the dip · PSWAP', NOW, FEES);
    expect(bot.mode).toBe('paper');
    expect(bot.status).toBe('idle');
    expect(bot.strategy.kind).toBe('rules');
    expect(bot.strategy.rules).toEqual(replay.candidate.rules);
    expect(bot.strategy.amount).toBe('3');
    expect(bot.assetOut.address).toBe(token.address);
    const impacts = [...replay.first.fills, ...replay.second.fills].map((fill) =>
      Math.ceil(Number(fill.impactPercent))
    );
    expect(Number(bot.policy.maxPriceImpactPercent)).toBe(Math.min(20, Math.max(2, Math.max(...impacts) + 1)));
    expect(studioImpactCeiling(replay)).toBe(bot.policy.maxPriceImpactPercent);
    // Output sells are capped at the 10 XOR research capital valued at the latest archived close.
    const expected = toCodec((10 / Number(replay.latestClose)).toFixed(0), 18);
    expect(Number(bot.policy.maxTradeCodec[token.address]) / Number(expected)).toBeCloseTo(1, 4);
    expect(() => createStudioBot({ ...token, address: '0xmissing' }, replay, assets, 'x', NOW)).toThrow(
      'bots.errors.config'
    );
  });

  it('record the second half as a tuned chronological holdout', () => {
    const snapshot = studioResearchSnapshot(replay, FEES, NOW);
    expect(snapshot).toMatchObject({
      version: 1,
      source: 'historical',
      validation: 'holdout',
      optimized: true,
      trainPercent: 50,
      folds: 4,
      coverage: 1,
      startAt: replay.second.startAt,
      endAt: replay.second.endAt,
      returnPercent: replay.second.returnPercent,
      drawdownPercent: replay.second.drawdownPercent,
      trades: replay.second.trades,
      valuationAsset: 'input',
    });
    expect(snapshot.endAt).toBeLessThanOrEqual(snapshot.testedAt);
    expect(snapshot.feeObservation?.blockHash).toBe(FEES.blockHash);
  });

  it('assemble the same payload shape as a ready-made bot, for the one-day paper flow', () => {
    const state = normalizeStudioState({ recipe: 'dip', values: { amount: 3 } });
    const payload = studioPaperPayload(
      token,
      replay,
      assets,
      'Buy the dip · PSWAP',
      FEES,
      { genesisHash: FEES.genesisHash, denominator: '100' },
      NOW
    );
    expect(payload.bot.strategy.rules).toEqual(replay.candidate.rules);
    expect(payload.settings.assetOutAddress).toBe(token.address);
    expect(payload.research.validation).toBe('holdout');
    expect(payload.denomination).toEqual({ genesisHash: FEES.genesisHash, denominator: '100' });
    expect(payload.sessionDurationMs).toBe(86_400_000);
    expect(payload.cadence).toEqual(replay.cadence);
    expect(state.values.amount).toBe(3);
  });

  it.each(['smart', 'super-smart', 'super-smart-flex'] as const)(
    'keeps the %s policy and order on the idle XOR to DAI paper template',
    (id) => {
      const amount = id === 'super-smart-flex' ? '3' : '2';
      const study = studioReplay(dai, defaultStudioState(id), COSTS);
      const payload = studioPaperPayload(
        DAI,
        study,
        [...assets, DAI],
        'Paper',
        { ...FEES, amountIn: amount, assetInAddress: XOR.address, assetOutAddress: DAI.address },
        { genesisHash: FEES.genesisHash, denominator: '100' },
        NOW
      );
      if (id === 'super-smart-flex') expect(payload.settings.tradePercent).toBe(30);
      expect(payload.sessionDurationMs).toBe(14 * 86_400_000);
      expect(payload.bot).toMatchObject({
        mode: 'paper',
        status: 'idle',
        assetIn: { address: XOR.address },
        assetOut: { address: DAI.address },
        strategy: {
          amount,
          positionMode: 'round-trip',
          exitFloor: 'quote-target',
          quotePolicy: id === 'super-smart-flex' ? 'smart-v22' : id,
        },
      });
    }
  );

  it('requires a replay of the current Dynamic policy before quoting or saving a new Studio bot', () => {
    const study = { ...replay, candidate: studioCandidate(defaultStudioState('super-smart-flex')) };
    for (const quotePolicy of [
      'smart-v13',
      'smart-v12',
      'smart-v11',
      'smart-v10',
      'smart-v9',
      'smart-v8',
      'smart-v7',
      'smart-v6',
      'smart-v5',
      'smart-v4',
      'smart-v3',
      'smart-v2',
      'super-smart-orbit',
      'super-smart-curve',
      'super-smart-guarded',
      'super-smart-pulse',
      'super-smart-edge',
      'super-smart-flex',
      undefined,
    ] as const) {
      const old = { ...study, candidate: { ...study.candidate, quotePolicy } };
      expect(() => createStudioBot(DAI, old, [...assets, DAI], 'Paper', NOW)).toThrow('bots.errors.strategy');
      expect(() =>
        studioPaperPayload(
          DAI,
          old,
          [...assets, DAI],
          'Paper',
          FEES,
          { genesisHash: FEES.genesisHash, denominator: '100' },
          NOW
        )
      ).toThrow('bots.errors.strategy');
    }
  });

  it.each([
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
    'active-range',
    'range-switch',
    'two-way',
    'rebound-target',
    'daily',
    'patient',
  ] as const)('requests the longer paper window only for quote targets on %s', (recipe) => {
    const study = { ...replay, candidate: studioCandidate(defaultStudioState(recipe)) };
    const payload = studioPaperPayload(
      token,
      study,
      assets,
      'Paper',
      FEES,
      { genesisHash: FEES.genesisHash, denominator: '100' },
      NOW
    );
    expect(payload.sessionDurationMs).toBe((recipe === 'daily' || recipe === 'patient' ? 1 : 14) * 86_400_000);
    expect(payload.bot).toMatchObject({ mode: 'paper', status: 'idle', sessionExpiresAt: 0 });
  });
});
