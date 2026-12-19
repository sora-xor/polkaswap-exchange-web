import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import { toCodec } from '@/features/bot-trading/amounts';
import { quantStrategy } from '@/features/bot-trading/quant-deploy';
import { defaultStudioState, studioCandidate } from '@/features/bot-trading/quant-studio';
import type { BotCandle, BotDefinition, BotOrder } from '@/features/bot-trading/types';
import { executionBot, executionOrder } from './execution-fixtures';

const HOUR = 3_600_000;
const GENESIS = '0x7e4e32d0feafd4f9c9414b0be86373f9a1efa904809b683453a9af6856d38ad5';

/** Canonical 14-day Smart session with a fresh mainnet review, no trades and no real signing authority. */
export function smartExecutionBot(at: number): BotDefinition {
  const endAt = Math.floor((at - 240_000) / HOUR) * HOUR;
  const initial = { [XOR.address]: toCodec('10', 18), [DAI.address]: '0' };
  const asset = ({ address, symbol, decimals }: BotDefinition['assetIn']) => ({ address, symbol, decimals });
  return {
    ...executionBot(),
    network: GENESIS,
    createdAt: at,
    extendedSession: true,
    smartDenominator: '100000000000000000000000000000000000000',
    sessionExpiresAt: at + 336 * HOUR,
    assetIn: asset(XOR),
    assetOut: asset(DAI),
    strategy: quantStrategy(studioCandidate(defaultStudioState('super-smart-flex'))),
    policy: {
      maxTradeCodec: { [XOR.address]: toCodec('3', 18), [DAI.address]: toCodec('5', 18) },
      slippagePercent: '0.5',
      maxPriceImpactPercent: '4',
      feeAsset: asset(XOR),
      feeBudgetCodec: toCodec('2', 18),
      sessionDurationMs: 336 * HOUR,
    },
    portfolio: { initial, holdings: { ...initial }, feesPaidCodec: '0', trades: 0 },
    research: {
      version: 1,
      source: 'historical',
      testedAt: at,
      startAt: endAt - 335 * HOUR,
      endAt,
      coverage: 1,
      validation: 'none',
      trainPercent: 50,
      folds: 4,
      optimized: false,
      valuationAsset: 'input',
      returnPercent: '0',
      drawdownPercent: '0',
      trades: 0,
      networkFeeXor: '0.1',
      sellNetworkFeeXor: '0.1',
      swapFeePercent: '0.6',
      sellSwapFeePercent: '0.6',
      priceImpactPercent: '2.5',
      sellPriceImpactPercent: '2.5',
      feeObservation: {
        blockNumber: 28_000_000,
        blockHash: '0x' + 'ab'.repeat(32),
        genesisHash: GENESIS,
        endpoint: 'wss://example.test',
        queriedAt: at - 1_000,
        finalizedAt: at - 7_000,
        amountIn: '3',
        sellAmountIn: '1.45',
      },
    },
  };
}

/** Seed the finalized purchase paired with a manually constructed open live lot. */
export function smartBuyReceipt(bot: BotDefinition): BotOrder {
  const p = bot.portfolio;
  return {
    ...executionOrder(),
    id: 'prior-buy',
    intentId: 'prior-buy',
    botId: bot.id,
    account: bot.account,
    network: bot.network,
    inputAsset: bot.assetIn.address,
    outputAsset: bot.assetOut.address,
    inputCodec: p.openLotPrincipalCodec!,
    minOutputCodec: p.holdings[bot.assetOut.address],
    outputCodec: p.holdings[bot.assetOut.address],
    actualFeeCodec: p.openLotFeeCodec,
    status: 'confirmed',
    createdAt: p.openLotBlockTime!,
    txHash: '0x' + 'a'.repeat(64),
    signedEnvelopeDigest: 'b'.repeat(64),
    finalized: {
      blockHash: '0x' + 'c'.repeat(64),
      blockNumber: 42,
      extrinsicIndex: 1,
      blockTimestamp: p.openLotBlockTime,
    },
  };
}

/** A quiet discount sizing a v7 opening at 2.1 XOR and earlier versions at 2.35 XOR with 1% impact. */
export function smartCandles(at: number): BotCandle[] {
  const end = Math.floor(at / HOUR) * HOUR;
  return Array.from({ length: 168 }, (_, i) => ({
    timestamp: end - (167 - i) * HOUR,
    close: i >= 144 ? '2' : i % 2 ? '2.4' : '2.5',
  }));
}
