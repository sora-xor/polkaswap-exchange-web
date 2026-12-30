/** One fixed Smart session and the standard rules a user can explicitly select instead. */
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import { DexId } from '@/lib/substrate/sdk/dex/consts';
import { codec, toCodec } from './amounts';
import { quantResearchSettings, quantStrategy, type QuantDeployPayload } from './quant-deploy';
import { parseQuantArchive, quantCadence, replayQuantCandidate } from './quant-loop';
import { practiceComparison } from './quant-practice';
import { practicePaperPayload } from './quant-practice-paper';
import { quantCloseAt } from './quant-refresh';
import {
  STUDIO_RECIPES,
  STUDIO_SMART_RECIPE,
  normalizeStudioState,
  studioCandidate,
  type StudioRecipeId,
} from './quant-studio';
import { isPracticeDai, usesResilientRules } from './quote-target';
import { createResearchBot } from './research';
import type { ResearchFeeSnapshot } from './research-fees';
import type { BotAsset, BotDefinition } from './types';

export const LIVE_PRESETS = STUDIO_RECIPES.filter(
  ({ id, positionMode }) => id === STUDIO_SMART_RECIPE || !positionMode
);
export const LIVE_BASE = 2;
const MAINNET = '0x7e4e32d0feafd4f9c9414b0be86373f9a1efa904809b683453a9af6856d38ad5';

/** A manually chosen standard rule gets the ordinary one-day grant. Smart has a fixed expiry schedule. */
export function launchDays(id: StudioRecipeId): 1 | 14 {
  return id === STUDIO_SMART_RECIPE ? 14 : 1;
}

/** Only exact, currently eligible SORA v2 assets can enter the wallet review. */
export function hasLaunchPair(assets: BotAsset[]): boolean {
  return (
    assets.some(isPracticeDai) &&
    assets.some(
      ({ address, decimals, symbol }) => address === XOR.address && decimals === XOR.decimals && symbol === XOR.symbol
    )
  );
}

interface LaunchSources {
  assets: BotAsset[];
  history: () => Promise<string>;
  fees: (bot: BotDefinition, settings: { slippagePercent: string }) => Promise<ResearchFeeSnapshot>;
  now: () => number;
}

/**
 * Price only the selected preset. A fresh two-way quote covers the maximum, never the smaller base.
 * The template remains unsigned and unallocated until BotsPage completes its normal consent flow.
 */
export async function prepareLaunch(
  id: StudioRecipeId,
  name: string,
  sources: LaunchSources
): Promise<QuantDeployPayload> {
  const { assets, now } = sources;
  if (!LIVE_PRESETS.some((recipe) => recipe.id === id)) throw new Error('bots.errors.strategy');
  if (!hasLaunchPair(assets)) throw new Error('bots.errors.config');
  const days = launchDays(id);
  const state = normalizeStudioState({ recipe: id, values: { amount: LIVE_BASE } });
  const candidate = studioCandidate(state);
  const settings = quantResearchSettings({ asset: DAI });
  const template = createResearchBot(settings, assets, now(), quantStrategy(candidate));
  const archive = parseQuantArchive(JSON.parse(await sources.history()) as unknown);
  if (archive.genesisHash !== MAINNET || archive.xor.address !== XOR.address) throw new Error('bots.errors.network');
  const market = archive.markets.find((m) => isPracticeDai(m.asset));
  if (!market || archive.hours < 336 + 167 || archive.endAt !== quantCloseAt(now()))
    throw new Error('bots.errors.history');
  const fees = await sources.fees(template, { slippagePercent: settings.slippagePercent });
  if (
    fees.dexId !== DexId.XOR ||
    fees.sellDexId !== DexId.XOR ||
    !fees.finalizedAt ||
    fees.finalizedAt < archive.endAt ||
    !codec(fees.networkFeeCodec) ||
    !codec(fees.sellNetworkFeeCodec) ||
    fees.networkFeeCodec !== toCodec(fees.networkFeeXor, XOR.decimals) ||
    fees.sellNetworkFeeCodec !== toCodec(fees.sellNetworkFeeXor, XOR.decimals)
  )
    throw new Error('bots.errors.quote');
  const costs = {
    networkFeeXor: fees.networkFeeXor,
    sellNetworkFeeXor: fees.sellNetworkFeeXor,
    swapFeePercent: fees.swapFeePercent,
    sellSwapFeePercent: fees.sellSwapFeePercent,
    slippagePercent: settings.slippagePercent,
  };
  const [row] = practiceComparison(market, days, LIVE_BASE, costs, false, id).rows;
  if (
    !row ||
    row.state.recipe !== id ||
    row.candidate.id !== candidate.id ||
    row.candidate.quotePolicy !== candidate.quotePolicy ||
    row.candidate.amount !== fees.amountIn
  )
    throw new Error('bots.errors.strategy');
  const payload = practicePaperPayload(
    market.asset,
    row,
    assets,
    name,
    fees,
    { genesisHash: archive.genesisHash, denominator: archive.denominator },
    days,
    now()
  );
  if (!usesResilientRules(candidate.quotePolicy)) return payload;

  // Freeze the reviewed limit from the original study and quote. Repricing a smaller
  // order may change historical fills, but must never alter the limit being approved.
  const end = market.timestamps.length;
  const grantHours = days * 24;
  const replay = replayQuantCandidate(market, candidate, end - grantHours, end, costs, undefined, {
    production: { grantHours, quoteMinute: 0 },
    impactLimit: BigInt(payload.bot.policy.maxPriceImpactPercent),
  });
  const testedAt = now();
  if (testedAt < fees.queriedAt || testedAt >= fees.expiresAt || quantCloseAt(testedAt) !== row.endAt)
    throw new Error('bots.errors.stale');
  return {
    ...payload,
    cadence: quantCadence(replay.fills, row.startAt, row.endAt),
    research: {
      ...payload.research,
      testedAt,
      returnPercent: replay.returnPercent,
      drawdownPercent: replay.drawdownPercent,
      trades: replay.trades,
    },
  };
}
