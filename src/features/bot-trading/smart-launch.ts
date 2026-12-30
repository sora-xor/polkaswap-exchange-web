/**
 * One fixed Smart session per XOR pair, and the standard XOR/DAI rules that a user can select instead.
 *
 * Smart follows the pair rule (`pair-rule.ts`) on all of its tokens. Its review replays the last 14 days of the chosen
 * pool. Bots that were saved under an older Smart keep the policy that their user approved.
 */
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import { DexId } from '@/lib/substrate/sdk/dex/consts';
import { codec, fromCodec, percent, toCodec } from './amounts';
import type { BotHistoryOptions } from './history';
import {
  PAIR_ASSETS,
  PAIR_BUDGET_XOR,
  PAIR_DAYS,
  PAIR_FEE_RESERVE_XOR,
  PAIR_IMPACT_PERCENT,
  PAIR_MAX_ORDER_XOR,
  PAIR_PROBE_XOR,
  PAIR_SLIPPAGE_PERCENT,
  isPairAsset,
  pairStrategy,
} from './pair-policy';
import { replayPair, type PairReplay } from './pair-replay';
import {
  PAIR_ACTIVE_POLICY,
  PAIR_POLICY,
  PAIR_POOL_FEE_BPS,
  PAIR_SLOW_POLICY,
  PAIR_WINDOW,
  fitsPairMinimum,
  pairExtensionMinimum,
  pairSaleLimit,
  type PairCosts,
  type PairPolicy,
  type PairPool,
} from './pair-rule';
import { quantImpactCeilingFrom, quantResearchSettings, quantStrategy, type QuantDeployPayload } from './quant-deploy';
import { parseQuantArchive, quantCadence } from './quant-loop';
import { practiceComparison } from './quant-practice';
import { assertPaperRoute, practicePaperPayload } from './quant-practice-paper';
import { quantCloseAt, quantNextCloseAt } from './quant-refresh';
import {
  STUDIO_RECIPES,
  STUDIO_SMART_RECIPE,
  normalizeStudioState,
  studioCandidate,
  type StudioRecipeId,
} from './quant-studio';
import { isPracticeDai } from './quote-target';
import { createResearchBot } from './research';
import type { ResearchFeeSnapshot } from './research-fees';
import { assertExperimentEvidence } from './research-runner';
import type { BotAsset, BotDefinition, BotHistory } from './types';

export const LIVE_PRESETS = STUDIO_RECIPES.filter(
  ({ id, positionMode }) => id === STUDIO_SMART_RECIPE || !positionMode
);
/** Only new Smart reviews select v28 by default. Classic and the slow-fill rule are separate choices. */
export const CLASSIC_RECIPE = 'smart-classic';
export const SLOW_RECIPE = 'smart-slow';
export type LaunchRecipeId = StudioRecipeId | typeof CLASSIC_RECIPE | typeof SLOW_RECIPE;
export const LAUNCH_RECIPES: readonly LaunchRecipeId[] = [
  STUDIO_SMART_RECIPE,
  CLASSIC_RECIPE,
  SLOW_RECIPE,
  ...LIVE_PRESETS.filter(({ positionMode }) => !positionMode).map(({ id }) => id),
];
export const LIVE_BASE = 2;
const MAINNET = '0x7e4e32d0feafd4f9c9414b0be86373f9a1efa904809b683453a9af6856d38ad5';

/** Use the same pair policy for the launch card, historical replay and new approval. */
export function launchPairPolicy(id: LaunchRecipeId): PairPolicy | undefined {
  if (id === STUDIO_SMART_RECIPE) return PAIR_ACTIVE_POLICY;
  if (id === CLASSIC_RECIPE) return PAIR_POLICY;
  if (id === SLOW_RECIPE) return PAIR_SLOW_POLICY;
  return undefined;
}

/** A manually chosen standard rule gets the ordinary one-day grant. Smart has a fixed expiry schedule. */
export function launchDays(id: LaunchRecipeId): 1 | 14 {
  return launchPairPolicy(id) ? 14 : 1;
}

/** Text key of a rule's name here. The Studio keeps the Smart rule from before the pairs, under its own name. */
export function launchNameKey(id: LaunchRecipeId): string {
  if (id === CLASSIC_RECIPE) return 'bots.smartPair.classicName';
  if (id === SLOW_RECIPE) return 'bots.smartPair.slowName';
  return id === STUDIO_SMART_RECIPE ? 'bots.smartPair.name' : `bots.studio.recipes.${id}.name`;
}

const HOUR = 3_600_000;
const E18 = 10n ** 18n;

/** Display-only replay context. Only the selected rule enters the saved bot and the wallet request. */
export interface LaunchPayload extends QuantDeployPayload {
  /** A launch hint from the verified opening quote. Never changes a reviewed market. */
  belowMinimumDepth?: true;
  /** Ordinary orders may fit even when the current fees rule out extended entries at this depth. */
  belowExtensionDepth?: true;
  unsoldCodec?: string;
  standard?: Pick<PairReplay, 'returnPercent' | 'drawdownPercent' | 'trades'> & { unsoldCodec?: string };
}

/** Only exact, currently eligible SORA v2 assets can enter the wallet review. */
export function hasLaunchPair(assets: BotAsset[], token: BotAsset = PAIR_ASSETS[0]): boolean {
  return (
    isPairAsset(token) &&
    assets.some(
      ({ address, decimals, symbol }) =>
        address === token.address && decimals === token.decimals && symbol === token.symbol
    ) &&
    assets.some(
      ({ address, decimals, symbol }) => address === XOR.address && decimals === XOR.decimals && symbol === XOR.symbol
    )
  );
}

/** Addresses of the Smart tokens that cannot be traded with the given list of eligible assets. */
export function unavailableLaunchPairs(assets: BotAsset[]): string[] {
  return PAIR_ASSETS.filter((token) => !hasLaunchPair(assets, token)).map(({ address }) => address);
}

interface LaunchSources {
  assets: BotAsset[];
  /** Bundled XOR/DAI archive of the standard rules. */
  history: () => Promise<string>;
  /** Verified hourly closes of any pair, from the same source that a running bot uses. */
  closes: (bot: BotDefinition, options: BotHistoryOptions) => Promise<BotHistory>;
  fees: (bot: BotDefinition, settings: { slippagePercent: string }) => Promise<ResearchFeeSnapshot>;
  now: () => number;
}

/** Both directions must have used the main DEX at a finalized block after the last close, with real network fees. */
function assertLaunchFees(fees: ResearchFeeSnapshot, endAt: number): void {
  if (
    fees.dexId !== DexId.XOR ||
    fees.sellDexId !== DexId.XOR ||
    !fees.finalizedAt ||
    fees.finalizedAt < endAt ||
    !codec(fees.networkFeeCodec) ||
    !codec(fees.sellNetworkFeeCodec) ||
    fees.networkFeeCodec !== toCodec(fees.networkFeeXor, XOR.decimals) ||
    fees.sellNetworkFeeCodec !== toCodec(fees.sellNetworkFeeXor, XOR.decimals)
  )
    throw new Error('bots.errors.quote');
}

/**
 * Reserves behind the fee quote. For a net input `n` the pool pays `T·n/(X+n)`, and its impact is `n/(X+n)`. The
 * quote reports both, so one observation gives the depth without a second read at another block.
 */
export function launchPool(fees: ResearchFeeSnapshot, token: BotAsset): PairPool {
  const net = (codec(toCodec(fees.amountIn, XOR.decimals)) * (10_000n - PAIR_POOL_FEE_BPS)) / 10_000n;
  const impact = codec(toCodec(fees.priceImpactPercent, 18));
  const output = codec(toCodec(fees.amountOut, token.decimals));
  const whole = 100n * E18;
  if (!net || !output || !impact || impact >= whole) throw new Error('bots.errors.quote');
  const xor = (net * (whole - impact)) / impact;
  if (!xor) throw new Error('bots.errors.quote');
  return { xor, token: (output * (xor + net)) / net };
}

/** Validate the same finalized, two-way, one-XOR quote for comparisons and for a full review. */
function checkedLaunchPool(
  fees: ResearchFeeSnapshot,
  bot: BotDefinition,
  denominator: string,
  endAt: number
): PairPool {
  assertLaunchFees(fees, endAt);
  assertPaperRoute(fees, bot.assetIn, bot.assetOut);
  const poolFee = percent(fromCodec(PAIR_POOL_FEE_BPS.toString(), 2));
  for (const fee of [fees.swapFeePercent, fees.sellSwapFeePercent])
    if (percent(fee).sub(poolFee).abs().gt(percent('0.001'))) throw new Error('bots.errors.quote');
  if (
    fees.amountIn !== PAIR_PROBE_XOR ||
    fees.genesisHash !== MAINNET ||
    fees.denominator !== denominator ||
    fees.assetInAddress !== bot.assetIn.address ||
    fees.assetOutAddress !== bot.assetOut.address
  )
    throw new Error('bots.errors.quote');
  return launchPool(fees, bot.assetOut);
}

/** Display-only price impact at the minimum order, ordered before rounding for display. */
export interface LaunchDepth {
  address: string;
  impact: string;
  expiresAt: number;
  /** Only the selected market can appear in the comparison below the minimum size. */
  belowMinimumDepth?: true;
}

/**
 * Probe all eligible Smart pairs once per comparison. No history, account or grant is read.
 * The selected pair supplies a fresh reference even when it is shallow. Only alternatives
 * that can take the minimum order are ranked. A change of pair always requires a new review.
 */
export async function compareLaunchDepth(
  selected: BotAsset,
  identity: NonNullable<BotHistory['identity']>,
  endpoint: string,
  { assets, fees, now }: Pick<LaunchSources, 'assets' | 'fees' | 'now'>
): Promise<LaunchDepth[]> {
  if (
    !hasLaunchPair(assets, selected) ||
    identity.genesisHash !== MAINNET ||
    !/^[1-9]\d{0,119}$/.test(identity.denominator) ||
    !endpoint
  )
    return [];
  const started = now();
  const endAt = quantCloseAt(started);
  const nextClose = quantNextCloseAt(started);
  const pairs = PAIR_ASSETS.filter((asset) => hasLaunchPair(assets, asset));
  if (pairs.length < 2) return [];
  const results = await Promise.allSettled(
    pairs.map(async (asset) => {
      const settings = { ...quantResearchSettings({ asset }), slippagePercent: PAIR_SLIPPAGE_PERCENT };
      const bot = createResearchBot(settings, assets, started, pairStrategy(PAIR_ACTIVE_POLICY));
      const probe = { ...bot, strategy: { ...bot.strategy, amount: PAIR_PROBE_XOR } };
      const quote = await fees(probe, { slippagePercent: PAIR_SLIPPAGE_PERCENT });
      const pool = checkedLaunchPool(quote, probe, identity.denominator, endAt);
      assertExperimentEvidence(probe, { identity, denominationVerified: true, candles: [], missing: 0 }, quote, now());
      const shallow = !fitsPairMinimum(pool);
      if (quote.endpoint !== endpoint || quote.queriedAt < started || (asset.address !== selected.address && shallow))
        return;
      return {
        address: asset.address,
        ...(shallow && { belowMinimumDepth: true as const }),
        impact: codec(toCodec(quote.priceImpactPercent, 18)),
        expiresAt: Math.min(quote.expiresAt, quote.finalizedAt! + 300_000, quote.queriedAt + 300_000, nextClose),
      };
    })
  );
  const completed = now();
  if (completed < started || quantCloseAt(completed) !== endAt) return [];
  const fresh = results.flatMap((result) =>
    result.status === 'fulfilled' && result.value && result.value.expiresAt > completed ? [result.value] : []
  );
  // Never compare a new alternative against the earlier quote used to build the draft.
  if (fresh.length < 2 || !fresh.some(({ address }) => address === selected.address)) return [];
  return fresh
    .sort((a, b) => (a.impact < b.impact ? -1 : a.impact > b.impact ? 1 : 0))
    .map(({ impact, ...quote }) => ({
      ...quote,
      // Round upward to four decimal places so a small positive impact never reads as zero.
      impact: fromCodec(((impact + 10n ** 14n - 1n) / 10n ** 14n).toString(), 4),
    }));
}

/** The Smart review of one pair: its fixed terms, a fresh fee quote and a replay of its last 14 days. */
async function preparePair(
  token: BotAsset,
  name: string,
  sources: LaunchSources,
  policy: PairPolicy
): Promise<LaunchPayload> {
  const { assets, now } = sources;
  const settings = { ...quantResearchSettings({ asset: token }), slippagePercent: PAIR_SLIPPAGE_PERCENT };
  if (settings.capital !== PAIR_BUDGET_XOR || settings.feeBudgetXor !== PAIR_FEE_RESERVE_XOR)
    throw new Error('bots.errors.config');
  const bot = createResearchBot(settings, assets, now(), pairStrategy(policy));
  const hours = PAIR_DAYS * 24 + PAIR_WINDOW - 1;
  const endAt = quantCloseAt(now());
  const history = await sources.closes(bot, {
    startAt: endAt - hours * HOUR,
    endAt,
    interval: 'hour',
    basis: 'xor-pool',
  });
  if (history.identity?.genesisHash !== MAINNET) throw new Error('bots.errors.network');
  if (!history.denominationVerified) throw new Error('bots.errors.denomination');
  if (
    history.missing !== 0 ||
    history.candles.length !== hours ||
    history.candles.some(({ timestamp }, i) => timestamp !== endAt - (hours - 1 - i) * HOUR)
  )
    throw new Error('bots.errors.history');
  const probe = { ...bot, strategy: { ...bot.strategy, amount: PAIR_PROBE_XOR } };
  const fees = await sources.fees(probe, { slippagePercent: PAIR_SLIPPAGE_PERCENT });
  const pool = checkedLaunchPool(fees, probe, history.identity.denominator, endAt);
  const costs: PairCosts = {
    buyFee: codec(fees.networkFeeCodec),
    sellFee: codec(fees.sellNetworkFeeCodec),
    slippageBps: codec(toCodec(PAIR_SLIPPAGE_PERCENT, 2)),
  };
  const startAt = endAt - (PAIR_DAYS * 24 - 1) * HOUR;
  const closes = history.candles.map(({ close }) => codec(toCodec(close, 36)));
  const firstClose = history.candles[0].timestamp;
  const replay = replayPair(closes, firstClose, pool, costs, policy);
  // Compare Smart to Classic on identical observations, depth and fees, without another network request.
  const standard = policy === PAIR_POLICY ? undefined : replayPair(closes, firstClose, pool, costs, PAIR_POLICY);
  const testedAt = now();
  if (testedAt < fees.queriedAt || testedAt >= fees.expiresAt || quantCloseAt(testedAt) !== endAt)
    throw new Error('bots.errors.stale');
  bot.name = name.slice(0, 80);
  bot.policy.maxPriceImpactPercent = PAIR_IMPACT_PERCENT;
  bot.policy.slippagePercent = PAIR_SLIPPAGE_PERCENT;
  bot.policy.maxTradeCodec[token.address] = pairSaleLimit(
    pool,
    codec(toCodec(PAIR_BUDGET_XOR, XOR.decimals))
  ).toString();
  return {
    bot,
    ...(policy === PAIR_ACTIVE_POLICY && !fitsPairMinimum(pool) && { belowMinimumDepth: true as const }),
    ...(policy === PAIR_ACTIVE_POLICY &&
      !fitsPairMinimum(pool, pairExtensionMinimum(costs.buyFee, costs.sellFee)) && {
        belowExtensionDepth: true as const,
      }),
    ...(replay.open ? { unsoldCodec: replay.fills.at(-1)!.outputCodec } : {}),
    ...(standard
      ? {
          standard: {
            returnPercent: standard.returnPercent,
            drawdownPercent: standard.drawdownPercent,
            trades: standard.trades,
            ...(standard.open ? { unsoldCodec: standard.fills.at(-1)!.outputCodec } : {}),
          },
        }
      : {}),
    settings: {
      ...settings,
      ...quantResearchSettings({ asset: token }, fees),
      tradePercent: (Number(PAIR_MAX_ORDER_XOR) / Number(PAIR_BUDGET_XOR)) * 100,
      historyStartAt: startAt,
      historyEndAt: endAt,
      validation: 'none',
      optimize: false,
    },
    denomination: { ...history.identity },
    sessionDurationMs: PAIR_DAYS * 24 * HOUR,
    cadence: quantCadence(replay.fills, startAt, endAt),
    research: {
      version: 1,
      source: 'historical',
      testedAt,
      startAt,
      endAt,
      coverage: 1,
      validation: 'none',
      trainPercent: settings.trainPercent,
      folds: settings.folds,
      optimized: false,
      valuationAsset: 'input',
      returnPercent: replay.returnPercent,
      drawdownPercent: replay.drawdownPercent,
      trades: replay.trades,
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
        finalizedAt: fees.finalizedAt,
        amountIn: fees.amountIn,
        sellAmountIn: fees.sellAmountIn,
      },
    },
  };
}

/**
 * Price only the selected preset on the selected pair. Standard rules exist for DAI only.
 * The template remains unsigned and unallocated until BotsPage completes its normal consent flow.
 */
export async function prepareLaunch(
  id: LaunchRecipeId,
  name: string,
  sources: LaunchSources,
  token: BotAsset = PAIR_ASSETS[0]
): Promise<LaunchPayload> {
  const { assets, now } = sources;
  if (!LAUNCH_RECIPES.includes(id)) throw new Error('bots.errors.strategy');
  if (!hasLaunchPair(assets, token)) throw new Error('bots.errors.config');
  const policy = launchPairPolicy(id);
  if (policy) return preparePair(token, name, sources, policy);
  if (!isPracticeDai(token)) throw new Error('bots.errors.strategy');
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
  assertLaunchFees(fees, archive.endAt);
  const costs = {
    networkFeeXor: fees.networkFeeXor,
    sellNetworkFeeXor: fees.sellNetworkFeeXor,
    swapFeePercent: fees.swapFeePercent,
    sellSwapFeePercent: fees.sellSwapFeePercent,
    slippagePercent: settings.slippagePercent,
  };
  const [row] = practiceComparison(market, days, LIVE_BASE, costs, false, state.recipe).rows;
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
  // A quiet replay has no fill impact. Include both verified quotes in the limit shown for this new live review.
  payload.bot.policy.maxPriceImpactPercent = quantImpactCeilingFrom([row.replay.maxImpactPercent], fees);
  return payload;
}
