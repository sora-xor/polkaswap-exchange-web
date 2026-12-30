/**
 * Turns a Strategy Studio choice into the workspace's paper-bot contracts. Nothing here signs,
 * saves or starts a bot: the page passes the payload to the established paper flow, and real
 * money still goes through My Bots' own live review and consent.
 *
 * Studio strategies are tuned by hand, so they are offered for paper trading only. Their
 * research record is honest about that: the reported period is the second half, marked as a
 * chronological holdout with `optimized: true`.
 */
import { toCodec } from './amounts';
import { isDynamicPolicy } from './quote-target';
import { QUANT_CAPITAL_XOR } from './quant-loop';
import {
  quantImpactCeilingFrom,
  quantOutputCap,
  quantReplaySnapshot,
  quantResearchSettings,
  quantStrategy,
  type QuantDeployPayload,
} from './quant-deploy';
import { createResearchBot } from './research';
import { STUDIO_DYNAMIC_POLICY, STUDIO_SMART_RECIPE, type StudioReplay } from './quant-studio';
import type { ResearchFeeSnapshot } from './research-fees';
import type { BotAsset, BotDefinition, BotHistory, BotResearchSnapshot } from './types';

const DAY_MS = 86_400_000;
/** Allow a quote target up to two weeks to return its open lot to XOR. Other studies keep one day. */
export const STUDIO_QUOTE_DAYS = 14;

/** Live price-impact ceiling covering every researched fill in both halves. */
export function studioImpactCeiling(replay: StudioReplay, fees?: ResearchFeeSnapshot): string {
  return quantImpactCeilingFrom(
    [
      replay.first.maxImpactPercent,
      replay.second.maxImpactPercent,
      ...replay.first.fills.map((fill) => fill.impactPercent),
      ...replay.second.fills.map((fill) => fill.impactPercent),
    ],
    replay.candidate.exitFloor === 'quote-target' ? fees : undefined,
    replay.candidate.quotePolicy
  );
}

/** Build an idle, credential-free paper template with the studio's exact rules and order size. */
export function createStudioBot(
  asset: BotAsset,
  replay: StudioReplay,
  assets: BotAsset[],
  name: string,
  now: number,
  fees?: ResearchFeeSnapshot
): BotDefinition {
  if (!assets.some((item) => item.address === asset.address)) throw new Error('bots.errors.config');
  // A replay from an earlier release can share the same link and candidate ID.
  const { id, quotePolicy } = replay.candidate;
  if (
    id.startsWith(`studio:${STUDIO_SMART_RECIPE}:`)
      ? quotePolicy !== STUDIO_DYNAMIC_POLICY
      : isDynamicPolicy(quotePolicy)
  )
    throw new Error('bots.errors.strategy');
  const bot = createResearchBot(quantResearchSettings({ asset }, fees), assets, now, quantStrategy(replay.candidate));
  bot.name = name.slice(0, 80);
  bot.policy.maxPriceImpactPercent = studioImpactCeiling(replay, fees);
  // Cap output sells at the research capital valued at the latest archived close; the paper
  // flow replaces this with the same cap at the current quote.
  bot.policy.maxTradeCodec[bot.assetOut.address] = quantOutputCap(QUANT_CAPITAL_XOR, replay.latestClose, bot.assetOut);
  return bot;
}

/** Provenance for the saved paper bot: the second half's exact chained result. */
export function studioResearchSnapshot(
  replay: StudioReplay,
  fees: ResearchFeeSnapshot,
  testedAt: number
): BotResearchSnapshot {
  return quantReplaySnapshot(replay.second, 'holdout', fees, testedAt);
}

/** Everything the page's paper flow needs; the same shape as a ready-made bot's payload. */
export function studioPaperPayload(
  asset: BotAsset,
  replay: StudioReplay,
  assets: BotAsset[],
  name: string,
  fees: ResearchFeeSnapshot,
  denomination: NonNullable<BotHistory['identity']>,
  now: number
): QuantDeployPayload {
  const settings = quantResearchSettings({ asset }, fees);
  if (isDynamicPolicy(replay.candidate.quotePolicy)) {
    if (fees.amountIn !== replay.candidate.amount) throw new Error('bots.errors.quote');
    // Dynamic review uses the maximum, including the additional settled-gain allowance.
    const ceiling = BigInt(toCodec(replay.candidate.amount, 18));
    settings.tradePercent = Number((100n * ceiling) / BigInt(toCodec(QUANT_CAPITAL_XOR, 18)));
  }
  return {
    bot: createStudioBot(asset, replay, assets, name, now, fees),
    settings,
    research: studioResearchSnapshot(replay, fees, now),
    denomination: { ...denomination },
    sessionDurationMs: replay.candidate.exitFloor === 'quote-target' ? STUDIO_QUOTE_DAYS * DAY_MS : DAY_MS,
    cadence: replay.cadence,
  };
}
