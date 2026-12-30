/**
 * Turns a Quant Loop selection into the workspace's existing bot, research and signal
 * contracts. Nothing here signs, saves or starts a bot: the page passes these values
 * to the established paper flow or to the live funding review and consent dialog.
 */
import { FPNumber } from '@/lib/substrate/math';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { percent, toCodec } from './amounts';
import { copyStrategyConfig, decimalRatio, parseBotPrice, requiredStrategyCandles } from './engine';
import { PLAYGROUND_DEFAULT_SETTINGS } from './playground';
import {
  MAX_IMPACT_CEILING,
  QUANT_CAPITAL_XOR,
  QUANT_FEE_BUDGET_XOR,
  QUANT_FOLDS,
  QUANT_TRAIN_PERCENT,
} from './quant-loop';
import { usesStagedExits } from './quote-target';
import { createResearchBot, type ResearchSettings } from './research';
import { researchFeeEvidence } from './research-snapshot';
import { evaluateStrategyRules } from './strategy-rules';
import type { QuantCadence, QuantCandidate, QuantLoopResult, QuantMarketResult } from './quant-loop';
import type { ResearchFeeSnapshot } from './research-fees';
import type { BotAsset, BotCandle, BotDefinition, BotHistory, BotResearchSnapshot, StrategyConfig } from './types';

/** One SORA block; rules still decide once per completed hourly close. */
const BLOCK_MS = 6_000;
const HOUR = 3_600_000;

/** Session lengths a user may grant a Quant Loop bot, in days. */
export const QUANT_SESSION_DAYS = [1, 3, 7, 14] as const;

/** Everything the page needs to open the existing paper or live review for a selection. */
export interface QuantDeployPayload {
  bot: BotDefinition;
  settings: ResearchSettings;
  research: BotResearchSnapshot;
  denomination: NonNullable<BotHistory['identity']>;
  /** User-chosen live session; the review rejects anything outside one hour to 14 days. */
  sessionDurationMs: number;
  /** Blind-test trading frequency and holding time, shown before consent. */
  cadence: QuantCadence;
}

/** Live signal states shown on a market card. */
export type QuantSignalState = 'entry' | 'exit' | 'neutral' | 'warmup' | 'unavailable';

export interface QuantSignal {
  state: QuantSignalState;
  /** Completed close the signal used, or null when no observation was available. */
  observedAt: number | null;
  /** First deviation leaf of the entry rule: current distance from the mean and the trigger. */
  deviation: { value: string; threshold: string; window: number } | null;
  source: 'live' | 'archive';
}

/** Rules strategy with the exact researched order size and one-block cadence. */
export function quantStrategy(candidate: QuantCandidate): StrategyConfig {
  return copyStrategyConfig({
    kind: 'rules',
    amount: candidate.amount,
    intervalMs: BLOCK_MS,
    threshold: '',
    direction: 'below',
    fastWindow: PLAYGROUND_DEFAULT_SETTINGS.fastWindow,
    slowWindow: PLAYGROUND_DEFAULT_SETTINGS.slowWindow,
    prompt: '',
    rules: candidate.rules,
    ...(candidate.positionMode ? { positionMode: candidate.positionMode } : {}),
    ...(candidate.exitFloor ? { exitFloor: candidate.exitFloor } : {}),
    ...(candidate.quotePolicy !== undefined ? { quotePolicy: candidate.quotePolicy } : {}),
  });
}

/** Research settings matching the loop: XOR capital including its protected fee reserve. */
export function quantResearchSettings(
  market: Pick<QuantMarketResult, 'asset'>,
  fees?: ResearchFeeSnapshot
): ResearchSettings {
  return {
    ...PLAYGROUND_DEFAULT_SETTINGS,
    preset: 'dca',
    capital: QUANT_CAPITAL_XOR,
    tradePercent: 20,
    intervalHours: 1,
    intervalBlocks: 1,
    assetInAddress: XOR.address,
    assetOutAddress: market.asset.address,
    feeBudgetXor: QUANT_FEE_BUDGET_XOR,
    networkFeeXor: fees?.networkFeeXor ?? '',
    swapFeePercent: fees?.swapFeePercent ?? '',
    sellNetworkFeeXor: fees?.sellNetworkFeeXor ?? '',
    sellSwapFeePercent: fees?.sellSwapFeePercent ?? '',
    priceImpactPercent: fees?.priceImpactPercent,
    sellPriceImpactPercent: fees?.sellPriceImpactPercent,
    validation: 'walk-forward',
    trainPercent: QUANT_TRAIN_PERCENT,
    folds: QUANT_FOLDS,
    optimize: false,
    slippagePercent: '0.5',
  };
}

/**
 * Live price-impact ceiling: the largest impact the researched fills needed, rounded up
 * with one point of headroom and bounded. A tighter default (1%) would block every
 * researched trade in these pools; a looser one would admit trades the study never made.
 */
export function quantImpactCeiling(market: QuantMarketResult): string {
  return quantImpactCeilingFrom(
    [
      market.final?.train.maxImpactPercent ?? '0',
      ...(market.walkForward?.fills ?? []).map((fill) => fill.impactPercent),
    ],
    undefined,
    market.final?.candidate.quotePolicy
  );
}

/**
 * Largest researched impact, rounded up with one point of headroom within 2–20%.
 * A quiet paper test may have zero fills. Include both reviewed directions for a
 * fixed quote target so the first order is not already outside its policy at creation.
 */
export function quantImpactCeilingFrom(
  impacts: readonly string[],
  paperQuote?: ResearchFeeSnapshot,
  policy?: QuantCandidate['quotePolicy']
): string {
  const cap = usesStagedExits(policy) ? 5 : MAX_IMPACT_CEILING;
  const observed = impacts.reduce((largest, value) => Math.max(largest, Math.ceil(Number(value))), 0);
  const ceiling = Math.min(cap, Math.max(2, observed + 1));
  if (!paperQuote) return String(ceiling);
  let reviewed = BigInt(ceiling);
  for (const impact of [paperQuote.priceImpactPercent, paperQuote.sellPriceImpactPercent]) {
    const roundedUp = BigInt(percent(impact, String(MAX_IMPACT_CEILING)).value.toFixed(0, 0));
    if (roundedUp >= reviewed) reviewed = roundedUp + 1n;
  }
  return String(reviewed > BigInt(cap) ? cap : reviewed);
}

/** Value the input capital at the most recent close, rounding up to a whole output base unit. */
export function quantOutputCap(capital: string, close: string, asset: BotAsset): string {
  const quantity = decimalRatio(new FPNumber(capital, 36), parseBotPrice(close));
  return toCodec(quantity.value.toFixed(asset.decimals, 0), asset.decimals);
}

/** Build an idle, credential-free template that the existing paper or live flow can review. */
export function createQuantBot(
  market: QuantMarketResult,
  assets: BotAsset[],
  name: string,
  now: number,
  fees?: ResearchFeeSnapshot
): BotDefinition {
  if (market.status !== 'deploy' || !market.final) throw new Error('bots.errors.config');
  const bot = createResearchBot(
    quantResearchSettings(market, fees),
    assets,
    now,
    quantStrategy(market.final.candidate)
  );
  bot.name = name.slice(0, 80);
  bot.policy.maxPriceImpactPercent = quantImpactCeiling(market);
  // Like a Lab study, cap output sells at the research capital valued at the latest archived close.
  // Paper and live preparation replace this with the same cap at the current quote.
  const close = market.walkForward?.equity.at(-1)?.price;
  if (!close) throw new Error('bots.errors.history');
  bot.policy.maxTradeCodec[bot.assetOut.address] = quantOutputCap(QUANT_CAPITAL_XOR, close, bot.assetOut);
  return bot;
}

/**
 * Compact provenance for the saved bot. Every metric is the chained walk-forward
 * out-of-sample result, so the period starts where blind evaluation started.
 */
export function quantResearchSnapshot(
  result: QuantLoopResult,
  market: QuantMarketResult,
  fees: ResearchFeeSnapshot,
  testedAt: number
): BotResearchSnapshot {
  const walkForward = market.walkForward;
  if (market.status !== 'deploy' || !walkForward) throw new Error('bots.errors.config');
  return quantReplaySnapshot(walkForward, 'walk-forward', fees, testedAt);
}

/** Record just the tested period of a tuned strategy, excluding training trades and equity history. */
export function quantReplaySnapshot(
  period: Pick<BotResearchSnapshot, 'startAt' | 'endAt' | 'returnPercent' | 'drawdownPercent' | 'trades'>,
  validation: 'walk-forward' | 'holdout',
  fees: ResearchFeeSnapshot,
  testedAt: number
): BotResearchSnapshot {
  return {
    version: 1,
    source: 'historical',
    testedAt,
    startAt: period.startAt,
    endAt: period.endAt,
    coverage: 1,
    validation,
    trainPercent: QUANT_TRAIN_PERCENT,
    folds: QUANT_FOLDS,
    optimized: true,
    returnPercent: period.returnPercent,
    drawdownPercent: period.drawdownPercent,
    trades: period.trades,
    valuationAsset: 'input',
    ...researchFeeEvidence(fees),
  };
}

/** The archive's chain identity; the live review rejects a different network or denomination. */
export function quantDenomination(result: QuantLoopResult): NonNullable<BotHistory['identity']> {
  return { genesisHash: result.archive.genesisHash, denominator: result.archive.denominator };
}

/** Request window for the latest completed closes a candidate's rules need. */
export function quantSignalWindow(candidate: QuantCandidate, now: number): { startAt: number; endAt: number } {
  const endAt = Math.floor(now / HOUR) * HOUR;
  const needed = requiredStrategyCandles(quantStrategy(candidate));
  return { startAt: endAt - (needed + 48) * HOUR, endAt };
}

/**
 * Evaluate the exact live rule on completed closes, as a running bot would. The gauge
 * reads the first deviation leaf so users see how far the market is from its trigger.
 */
export function evaluateQuantSignal(
  candidate: QuantCandidate,
  candles: readonly BotCandle[],
  source: QuantSignal['source']
): QuantSignal {
  if (!candles.length) return { state: 'unavailable', observedAt: null, deviation: null, source };
  const needed = requiredStrategyCandles(quantStrategy(candidate));
  const evaluation = evaluateStrategyRules(candidate.rules, candles.slice(-needed));
  const index = candidate.rules.entry.conditions.findIndex((leaf) => leaf.kind === 'deviation');
  const leaf = candidate.rules.entry.conditions[index];
  const evidence = index >= 0 ? evaluation.entryConditions[index] : undefined;
  const deviation =
    leaf && leaf.kind === 'deviation' && evidence?.ready && evidence.value !== null && evidence.threshold !== null
      ? { value: evidence.value, threshold: evidence.threshold, window: leaf.window }
      : null;
  const state: QuantSignalState = !evaluation.ready
    ? 'warmup'
    : evaluation.exit
      ? 'exit'
      : evaluation.entry
        ? 'entry'
        : 'neutral';
  return { state, observedAt: candles[candles.length - 1].timestamp, deviation, source };
}

/** Exact archived closes for a market, formatted like the archive history loader. */
export function quantArchiveCandles(closeUnits: readonly bigint[], timestamps: readonly number[]): BotCandle[] {
  return closeUnits.map((close, index) => {
    const digits = close.toString().padStart(37, '0');
    const fraction = digits.slice(-36).replace(/0+$/, '');
    return { timestamp: timestamps[index], close: `${digits.slice(0, -36)}${fraction ? `.${fraction}` : ''}` };
  });
}
