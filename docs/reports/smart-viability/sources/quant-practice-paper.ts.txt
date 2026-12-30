/** Hand one reviewed practice replay to the existing paper flow without starting or signing anything. */
import { FPNumber } from '@/lib/substrate/math';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { codec, toCodec } from './amounts';
import { decimalRatio, parseBotPrice } from './engine';
import {
  QUANT_SESSION_DAYS,
  quantImpactCeilingFrom,
  quantResearchSettings,
  quantStrategy,
  type QuantDeployPayload,
} from './quant-deploy';
import { QUANT_CAPITAL_XOR, quantCadence } from './quant-loop';
import { quantCloseAt } from './quant-refresh';
import { STUDIO_AMOUNTS, STUDIO_DYNAMIC_POLICY, STUDIO_SMART_RECIPE } from './quant-studio';
import { isDynamicPolicy, superSmartMaximum } from './quote-target';
import { createResearchBot, type ResearchSettings } from './research';
import { assertExperimentEvidence } from './research-runner';
import type { PracticeRow } from './quant-practice';
import type { ResearchFeeSnapshot } from './research-fees';
import type { BotAsset, BotDefinition, BotHistory } from './types';

const HOUR = 3_600_000;

/** The preset is a fraction of the starting input balance. Never convert the order itself to a JS number. */
function practiceSettings(asset: BotAsset, row: PracticeRow, fees?: ResearchFeeSnapshot): ResearchSettings {
  const size = row.state.values.amount;
  if (!STUDIO_AMOUNTS.some((value) => value === size)) throw new Error('bots.errors.config');
  const dynamic = row.state.recipe === STUDIO_SMART_RECIPE;
  if (dynamic ? row.candidate.quotePolicy !== STUDIO_DYNAMIC_POLICY : isDynamicPolicy(row.candidate.quotePolicy))
    throw new Error('bots.errors.strategy');
  const capital = codec(toCodec(row.capital, row.input.decimals));
  const base = (capital * BigInt(size)) / 10n;
  const trade = codec(toCodec(row.candidate.amount, row.input.decimals));
  if (
    (row.input.address === XOR.address && row.capital !== QUANT_CAPITAL_XOR) ||
    !trade ||
    trade !== (dynamic ? superSmartMaximum(base) : base)
  )
    throw new Error('bots.errors.amount');
  return {
    ...quantResearchSettings({ asset }, fees),
    assetInAddress: row.input.address,
    capital: row.capital,
    tradePercent: size * (dynamic ? 15 : 10),
    historyStartAt: row.startAt,
    historyEndAt: row.endAt,
    validation: 'none',
    optimize: false,
  };
}

/** Require the same public identity and precision used to build the indexed replay. */
function sameAsset(expected: BotAsset, actual?: BotAsset): boolean {
  return (
    actual?.address === expected.address && actual.symbol === expected.symbol && actual.decimals === expected.decimals
  );
}

/** Prepare the exact rule and size for a public fee quote, with a fresh, idle paper ledger. */
export function practiceTemplate(
  asset: BotAsset,
  row: PracticeRow,
  assets: BotAsset[],
  name: string,
  now: number,
  fees?: ResearchFeeSnapshot
): BotDefinition {
  if (!sameAsset(row.output, asset)) throw new Error('bots.errors.config');
  for (const expected of [row.input, row.output, XOR]) {
    const current = assets.find((item) => item.address === expected.address);
    if (!sameAsset(expected, current)) throw new Error('bots.errors.config');
  }
  const bot = createResearchBot(practiceSettings(asset, row, fees), assets, now, quantStrategy(row.candidate));
  bot.name = name.slice(0, 80);
  bot.policy.maxPriceImpactPercent = quantImpactCeilingFrom(
    [row.replay.maxImpactPercent, ...row.replay.fills.map((fill) => fill.impactPercent)],
    row.candidate.exitFloor === 'quote-target' ? fees : undefined,
    row.candidate.quotePolicy
  );
  bot.policy.maxTradeCodec[asset.address] = toCodec(
    decimalRatio(new FPNumber(row.capital, 36), parseBotPrice(row.latestClose)).value.toFixed(asset.decimals, 0),
    asset.decimals
  );
  return bot;
}

/** The quote loader chooses a DEX per direction. Both paths must still match the simulated pair. */
function matchesRoute(dexId: number, route: string[], from: string, to: string): boolean {
  const expected = from === XOR.address || to === XOR.address ? [from, to] : [from, XOR.address, to];
  return (
    Number.isSafeInteger(dexId) &&
    dexId >= 0 &&
    Array.isArray(route) &&
    route.length === expected.length &&
    expected.every((id, i) => route[i] === id)
  );
}

/** Bind both fee observations to the selected route and the same full paper lot. */
export function assertPaperRoute(fees: ResearchFeeSnapshot, input: BotAsset, output: BotAsset): void {
  if (
    !matchesRoute(fees.dexId, fees.route, input.address, output.address) ||
    !matchesRoute(fees.sellDexId, fees.sellRoute, output.address, input.address) ||
    fees.amountOut !== fees.sellAmountIn ||
    !codec(toCodec(fees.sellAmountIn, output.decimals)) ||
    !codec(toCodec(fees.sellAmountOut, input.decimals))
  )
    throw new Error('bots.errors.stale');
}

/** Preserve the single observed window and its directional costs without claiming independent validation. */
export function practicePaperPayload(
  asset: BotAsset,
  row: PracticeRow,
  assets: BotAsset[],
  name: string,
  fees: ResearchFeeSnapshot,
  denomination: NonNullable<BotHistory['identity']>,
  days: (typeof QUANT_SESSION_DAYS)[number],
  now: number
): QuantDeployPayload {
  const sessionDurationMs = days * 24 * HOUR;
  // Both timestamps are included, so a day of hourly closes spans 23 hours.
  if (!QUANT_SESSION_DAYS.includes(days) || row.endAt - row.startAt !== sessionDurationMs - HOUR)
    throw new Error('bots.errors.config');
  if (
    row.endAt !== quantCloseAt(now) ||
    fees.queriedAt < row.endAt ||
    (fees.finalizedAt !== undefined && fees.finalizedAt < row.endAt)
  )
    throw new Error('bots.errors.stale');
  const bot = practiceTemplate(asset, row, assets, name, now, fees);
  // Only the verified archive identity is needed to bind the new quote to this replay.
  assertExperimentEvidence(
    bot,
    { identity: denomination, denominationVerified: true, candles: [], missing: 0 },
    fees,
    now
  );
  assertPaperRoute(fees, row.input, row.output);
  const settings = practiceSettings(asset, row, fees);
  return {
    bot,
    settings,
    denomination: { ...denomination },
    sessionDurationMs,
    cadence: quantCadence(row.replay.fills, row.startAt, row.endAt),
    research: {
      version: 1,
      source: 'historical',
      testedAt: now,
      startAt: row.startAt,
      endAt: row.endAt,
      coverage: 1,
      validation: settings.validation,
      trainPercent: settings.trainPercent,
      folds: settings.folds,
      optimized: settings.optimize,
      returnPercent: row.replay.returnPercent,
      drawdownPercent: row.replay.drawdownPercent,
      trades: row.replay.trades,
      valuationAsset: 'input',
      networkFeeXor: fees.networkFeeXor,
      swapFeePercent: fees.swapFeePercent,
      sellNetworkFeeXor: fees.sellNetworkFeeXor,
      sellSwapFeePercent: fees.sellSwapFeePercent,
      priceImpactPercent: fees.priceImpactPercent,
      sellPriceImpactPercent: fees.sellPriceImpactPercent,
      feeObservation: {
        blockNumber: fees.blockNumber,
        blockHash: fees.blockHash,
        genesisHash: fees.genesisHash,
        endpoint: fees.endpoint,
        queriedAt: fees.queriedAt,
        ...(fees.finalizedAt !== undefined ? { finalizedAt: fees.finalizedAt } : {}),
        amountIn: fees.amountIn,
        sellAmountIn: fees.sellAmountIn,
      },
    },
  };
}
