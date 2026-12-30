import { FPNumber } from '@/lib/substrate/math';
import { Consts, LiquiditySourceTypes } from '@/lib/substrate/liquidity-proxy/consts';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { DexId } from '@/lib/substrate/sdk/dex/consts';
import type { AgentNodeStatus, AgentSwapPlan, AgentSwapQuote, PolkaswapAgentApi } from '@/features/agent-trading/types';
import { codec, fromCodec, percent, toCodec } from './amounts';
import { decimalRatio, hasStagedExitTime, parseBotPrice, smartSaleAllowed } from './engine';
import { impactBps } from './guarded-order';
import {
  canFundLiquidation,
  canSplitSale,
  liquidationMark,
  partialInput,
  saleBand,
  validStagedHolding,
  type LiquidationMark,
} from './liquidation';
import { isPairAsset } from './pair-policy';
import { assertMarketQuote, assertSmartRoute, maySplitSale, passesPaperQuotePolicy } from './policy';
import {
  isLivePolicy,
  isPairPolicy,
  isPracticeDai,
  isSuperSmartPolicy,
  usesGuardedRules,
  usesDepthExits,
  usesStagedExits,
} from './quote-target';
import type { BotAsset, BotCandle, BotDefinition } from './types';

const TIMEOUT_MS = 5000;

/**
 * A paper sale leaves the real XYK pool untouched. Price all DAI sold from this lot ahead of
 * the next portion on its freshly quoted curve. With input q and impact i, the DAI reserve
 * is t = q(1-i)/i. Rounding impact up and t down reduces the credit. Live reserves already
 * reflect actual fills. Keep the SDK quote and impact checks intact in both modes.
 */
export function paperSaleMinimum(bot: BotDefinition, quote: AgentSwapQuote): string {
  const p = bot.portfolio;
  if (bot.mode !== 'paper' || !usesDepthExits(bot.strategy.quotePolicy) || p.openLotDaiCodec === undefined)
    return quote.minMaxCodec;
  if (!validStagedHolding(bot)) throw new Error('bots.errors.quote');
  assertSmartRoute(bot, { action: 'sell', amount: quote.amountIn, reason: 'bots.rules.exitMatch' }, quote);
  const input = codec(quote.amountInMeta.codec);
  const held = codec(p.holdings[bot.assetOut.address]);
  const sold = codec(p.openLotDaiCodec) - held;
  const ideal = codec(quote.amountWithoutImpactMeta.codec);
  const output = codec(quote.amountOutMeta.codec);
  const minimum = codec(quote.minMaxCodec);
  const impact = impactBps(ideal - output, ideal);
  if (!impact || input > held || !minimum || minimum > output) throw new Error('bots.errors.quote');
  const reserve = (input * (10000n - impact)) / impact;
  if (!reserve) throw new Error('bots.errors.quote');
  // Earlier sales reduce XOR reserves by t/(t+sold) and increase the input reserve by sold.
  return ((minimum * reserve * (reserve + input)) / ((reserve + sold) * (reserve + input + sold))).toString();
}

/** Validate the plan and fee independently of the sale size, impact ceiling and voluntary target. */
function salePlan(bot: BotDefinition, plan: AgentSwapPlan, node: AgentNodeStatus, now: number, input: bigint) {
  assertNode(node, bot);
  const amount = fromCodec(input.toString(), bot.assetOut.decimals);
  const { quote, network, fees } = plan;
  const fee = fees[0];
  if (
    plan.mode !== 'unsigned' ||
    plan.requiresWallet !== false ||
    plan.canExecute !== false ||
    !Number.isSafeInteger(now) ||
    !Number.isSafeInteger(plan.plannedAt) ||
    !Number.isSafeInteger(plan.expiresAt) ||
    plan.plannedAt < 0 ||
    plan.plannedAt > now ||
    plan.expiresAt <= now ||
    network.genesisHash !== bot.network ||
    network.genesisHash !== node.genesisHash ||
    network.runtimeSpecVersion !== node.runtimeSpecVersion ||
    !Number.isSafeInteger(network.blockNumber) ||
    network.blockNumber < 1 ||
    network.blockNumber > node.blockNumber ||
    fees.length !== 1 ||
    !['static', 'payment-info', 'finalized-runtime'].includes(fee.source) ||
    fee.asset.address !== XOR.address ||
    fee.asset.decimals !== XOR.decimals ||
    !codec(fee.amountCodec) ||
    toCodec(fee.amount, XOR.decimals) !== fee.amountCodec ||
    quote.raw.amount !== quote.amountOutMeta.codec ||
    quote.raw.amountWithoutImpact !== quote.amountWithoutImpactMeta.codec
  )
    throw new Error('bots.errors.quote');
  assertMarketQuote(quote, bot.assetOut, bot.assetIn, amount);
  const magnitude = quote.priceImpact.replace(/^-/, '');
  const impact = percent(magnitude);
  const ideal = codec(quote.raw.amountWithoutImpact);
  // SDK output impact is rounded away from zero. An understated impact cannot justify a sale.
  if (
    codec(quote.raw.amount) > ideal ||
    (ideal - codec(quote.raw.amount)) * 100n * 10n ** 18n > ideal * codec(impact.toCodecString())
  )
    throw new Error('bots.errors.quote');
  return { amount, magnitude, sellFee: codec(fee.amountCodec), minimum: codec(paperSaleMinimum(bot, quote)) };
}

/** An invalid full quote must never authorize a smaller order. Both plans must still be current at valuation. */
export function maySplitPlan(bot: BotDefinition, plan: AgentSwapPlan, node: AgentNodeStatus, now: number): boolean {
  try {
    if (!canSplitSale(bot) || plan.warnings.some((warning) => warning.severity === 'critical')) return false;
    const { magnitude } = salePlan(bot, plan, node, now, codec(bot.portfolio.holdings[bot.assetOut.address]));
    if (!maySplitSale(bot, plan.quote)) return false;
    const input = partialInput(bot, magnitude);
    return input > 0n && hasStagedExitTime(bot, input, now);
  } catch {
    return false;
  }
}

/**
 * Price one existing position without accessing a wallet. Credit a partial only from its own quote
 * after a verified full-size impact breach. Nothing is assumed about the next quote or the remainder.
 */
export function paperLiquidation(
  bot: BotDefinition,
  plan: AgentSwapPlan,
  node: AgentNodeStatus,
  now: number,
  fullPlan?: AgentSwapPlan
): LiquidationMark {
  const held = codec(bot.portfolio.holdings[bot.assetOut.address] ?? '0');
  if (!held) return liquidationMark(held);
  try {
    if (
      fullPlan &&
      (!maySplitPlan(bot, fullPlan, node, now) ||
        plan.plannedAt < fullPlan.plannedAt ||
        plan.network.blockNumber < fullPlan.network.blockNumber)
    )
      return liquidationMark(held);
    const fullSaleImpactPercent = fullPlan?.quote.priceImpact.replace(/^-/, '');
    const input = fullPlan ? partialInput(bot, fullSaleImpactPercent) : held;
    const { amount, magnitude, sellFee, minimum } = salePlan(bot, plan, node, now, input);
    const allowed =
      passesPaperQuotePolicy(
        bot,
        { action: 'sell', amount, reason: 'bots.rules.exitMatch', fullSaleImpactPercent },
        plan.quote
      ) &&
      (usesStagedExits(bot.strategy.quotePolicy)
        ? smartSaleAllowed(bot, input, minimum, sellFee, magnitude, fullSaleImpactPercent, now)
        : canFundLiquidation(bot, held, sellFee) && saleBand(bot, magnitude) === 'ordinary') &&
      !plan.warnings.some((warning) => warning.severity === 'critical');
    return liquidationMark(held, minimum, sellFee, allowed, input);
  } catch {
    return liquidationMark(held);
  }
}

/** Keep a read-only quote tied to one connected runtime and finalized-history identity. */
function assertNode(node: AgentNodeStatus, bot: BotDefinition, previous?: AgentNodeStatus): void {
  if (
    !node.connected ||
    !node.endpoint ||
    !node.genesisHash ||
    !Number.isSafeInteger(node.blockNumber) ||
    node.blockNumber < 1 ||
    !Number.isSafeInteger(node.runtimeSpecVersion) ||
    node.runtimeSpecVersion < 1 ||
    (bot.mode === 'live' && bot.network !== node.genesisHash) ||
    (previous &&
      (node.genesisHash !== previous.genesisHash ||
        node.endpoint !== previous.endpoint ||
        node.runtimeSpecVersion !== previous.runtimeSpecVersion ||
        node.blockNumber < previous.blockNumber))
  ) {
    throw new Error('bots.errors.stale');
  }
}

/**
 * XYK's no-impact token amount already excludes the input fee. Use the matching net
 * XOR numerator for running Smart marks, leaving creation caps unchanged. A pair policy
 * also gets the pool's reserves, which its size depends on.
 */
function marketInput(
  bot: BotDefinition,
  quote: AgentSwapQuote
): { input: FPNumber; guardedImpactPercent?: string; pool?: BotCandle['pool'] } {
  const gross = parseBotPrice(quote.amountIn);
  const pair = isPairPolicy(bot.strategy.quotePolicy);
  const isToken = pair ? isPairAsset : isPracticeDai;
  const isXor = (asset: BotAsset) =>
    asset.address === XOR.address && asset.decimals === XOR.decimals && asset.symbol === XOR.symbol;
  if (
    (bot.mode !== 'paper' && !(bot.mode === 'live' && isLivePolicy(bot.strategy.quotePolicy))) ||
    bot.status !== 'running' ||
    bot.goal ||
    bot.goalState ||
    bot.discoveryCampaignId !== undefined ||
    bot.strategy.kind !== 'rules' ||
    bot.strategy.positionMode !== 'round-trip' ||
    bot.strategy.exitFloor !== 'quote-target' ||
    !(pair || isSuperSmartPolicy(bot.strategy.quotePolicy)) ||
    !isXor(bot.assetIn) ||
    !isXor(bot.policy.feeAsset) ||
    !isToken(bot.assetOut) ||
    !isXor(quote.assetIn) ||
    !isToken(quote.assetOut) ||
    quote.execution !== undefined ||
    quote.dexId !== DexId.XOR ||
    !Array.isArray(quote.liquiditySources) ||
    !quote.liquiditySources.includes(LiquiditySourceTypes.XYKPool) ||
    quote.route.length !== 2
  )
    return { input: gross };

  const paths = quote.distribution;
  const path = Array.isArray(paths) && paths.length === 1 ? paths[0] : null;
  const leg = Array.isArray(path) && path.length === 1 ? path[0] : null;
  const input = FPNumber.fromCodecValue(quote.amountInMeta.codec, XOR.decimals);
  const net = input.mul(FPNumber.ONE.sub(Consts.XYK_FEE));
  const fee = input.sub(net);
  if (
    leg?.market !== LiquiditySourceTypes.XYKPool ||
    leg.input !== bot.assetIn.address ||
    leg.output !== bot.assetOut.address ||
    leg.income !== input.toString() ||
    leg.outcome !== quote.amountOut ||
    leg.fee !== fee.toString() ||
    quote.liquidityProviderFee !== fee.toCodecString() ||
    quote.raw?.fee !== quote.liquidityProviderFee ||
    quote.raw.amount !== quote.amountOutMeta.codec ||
    quote.raw.amountWithoutImpact !== quote.amountWithoutImpactMeta.codec ||
    codec(quote.raw.amount) > codec(quote.raw.amountWithoutImpact) ||
    net.isZero()
  )
    return { input: gross };
  if (
    !(pair || usesGuardedRules(bot.strategy.quotePolicy)) ||
    bot.policy.maxTradeCodec[XOR.address] !== quote.amountInMeta.codec ||
    toCodec(quote.request.slippageTolerance, 18) !== toCodec(bot.policy.slippagePercent, 18)
  )
    return { input: net };
  // The same verified route and ceiling supply both the fee-free mark and a conservative depth estimate.
  const ideal = codec(quote.raw.amountWithoutImpact);
  const amount = codec(quote.raw.amount);
  const shortfall = ideal - amount;
  if (pair) {
    // For a net input n, the pool pays T·n/(X+n) and the price alone pays T·n/X. Both together give X and T.
    if (!shortfall) return { input: net };
    const paid = codec(net.toCodecString());
    const xor = (paid * amount) / shortfall;
    if (!xor) return { input: net };
    return { input: net, pool: { xorCodec: xor.toString(), tokenCodec: ((ideal * xor) / paid).toString() } };
  }
  const impact = (shortfall * 100n * 10n ** 18n + ideal - 1n) / ideal;
  return { input: net, guardedImpactPercent: fromCodec(impact.toString(), 18) };
}

/**
 * Obtain a fresh unsigned market observation without history, account discovery,
 * intent preparation, or signing. Price is assetIn per assetOut; the optional
 * fee-token quote values a separate fee allocation in those same units.
 */
export async function fetchBotMarketSnapshot(
  agent: PolkaswapAgentApi,
  bot: BotDefinition,
  now = Date.now()
): Promise<BotCandle> {
  if (!Number.isSafeInteger(now) || now < 0 || bot.assetIn.address === bot.assetOut.address)
    throw new Error('bots.errors.quote');
  const startedAt = Date.now();
  const before = agent.status();
  const node = { ...before.node };
  const wallet = { ...before.wallet };
  assertNode(node, bot);
  if (bot.mode === 'live' && (!wallet.connected || wallet.address !== bot.account))
    throw new Error('bots.errors.session');
  const separateFee = ![bot.assetIn.address, bot.assetOut.address].includes(bot.policy.feeAsset.address);
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const query = async (input: BotAsset, output: BotAsset, amount: string): Promise<AgentSwapQuote> => {
      if (!codec(toCodec(amount, input.decimals))) throw new Error('bots.errors.amount');
      const quote = await agent.quoteSwap({
        assetIn: { address: input.address },
        assetOut: { address: output.address },
        amount,
        side: 'input',
        slippageTolerance: bot.policy.slippagePercent,
        quoteTimeoutMs: TIMEOUT_MS,
        // A pair bot reads the reserves of its own pool from this quote. Its orders still take the best route.
        ...(isPairPolicy(bot.strategy.quotePolicy)
          ? { dexId: DexId.XOR, liquiditySource: LiquiditySourceTypes.XYKPool }
          : {}),
      });
      assertMarketQuote(quote, input, output, amount);
      return quote;
    };
    const [pair, fee] = await Promise.race([
      Promise.all([
        query(bot.assetIn, bot.assetOut, bot.strategy.amount),
        separateFee ? query(bot.policy.feeAsset, bot.assetIn, '1') : Promise.resolve(null),
      ]),
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error('bots.errors.stale')), TIMEOUT_MS);
      }),
    ]);
    const after = agent.status();
    assertNode(after.node, bot, node);
    if (
      bot.mode === 'live' &&
      (!after.wallet.connected || after.wallet.address !== wallet.address || after.wallet.source !== wallet.source)
    ) {
      throw new Error('bots.errors.session');
    }
    const elapsed = Date.now() - startedAt;
    if (elapsed < 0 || elapsed >= TIMEOUT_MS) throw new Error('bots.errors.stale');
    const { input, guardedImpactPercent, pool } = marketInput(bot, pair);
    const close = decimalRatio(input, parseBotPrice(pair.amountWithoutImpact));
    const feeClose = fee
      ? decimalRatio(parseBotPrice(fee.amountWithoutImpact), parseBotPrice(fee.amountIn))
      : bot.policy.feeAsset.address === bot.assetIn.address
        ? new FPNumber('1', 36)
        : close;
    if (close.isZero() || feeClose.isZero()) throw new Error('bots.errors.quote');
    return {
      timestamp: now + elapsed,
      close: close.toString(),
      feeClose: feeClose.toString(),
      ...(guardedImpactPercent === undefined ? {} : { guardedImpactPercent }),
      ...(pool ? { pool } : {}),
    };
  } catch (error) {
    if (error instanceof Error && /^bots\.errors\.[A-Za-z]+$/.test(error.message)) throw error;
    throw new Error('bots.errors.quote');
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}
