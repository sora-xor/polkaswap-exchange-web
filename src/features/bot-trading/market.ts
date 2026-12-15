import { FPNumber } from '@/lib/substrate/math';
import { Consts, LiquiditySourceTypes } from '@/lib/substrate/liquidity-proxy/consts';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { DexId } from '@/lib/substrate/sdk/dex/consts';
import type { AgentNodeStatus, AgentSwapPlan, AgentSwapQuote, PolkaswapAgentApi } from '@/features/agent-trading/types';
import { codec, fromCodec, percent, toCodec } from './amounts';
import { decimalRatio, parseBotPrice } from './engine';
import { canFundLiquidation, liquidationMark, type LiquidationMark } from './liquidation';
import { passesPaperQuotePolicy } from './policy';
import { isPracticeDai, isSuperSmartPolicy, usesGuardedRules } from './quote-target';
import type { BotAsset, BotCandle, BotDefinition } from './types';

const TIMEOUT_MS = 5000;

/**
 * Price one existing DAI position from an account-independent plan. The voluntary sale target has
 * no bearing on its value. Malformed, stale or mismatched evidence cannot credit the portfolio.
 */
export function paperLiquidation(
  bot: BotDefinition,
  plan: AgentSwapPlan,
  node: AgentNodeStatus,
  now: number
): LiquidationMark {
  const held = codec(bot.portfolio.holdings[bot.assetOut.address] ?? '0');
  if (!held) return liquidationMark(held);
  const amount = fromCodec(held.toString(), bot.assetOut.decimals);
  try {
    assertNode(node, bot);
    const { quote, network, fees } = plan;
    const fee = fees[0];
    if (
      plan.mode !== 'unsigned' ||
      plan.requiresWallet !== false ||
      plan.canExecute !== false ||
      !Number.isSafeInteger(plan.plannedAt) ||
      !Number.isSafeInteger(plan.expiresAt) ||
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
      return liquidationMark(held);
    assertMarketQuote(quote, bot.assetOut, bot.assetIn, amount);
    const sellFee = codec(fee.amountCodec);
    const impact = percent(quote.priceImpact.replace(/^-/, ''));
    const ideal = codec(quote.raw.amountWithoutImpact);
    // SDK output impact is rounded away from zero. An understated impact cannot justify a sale.
    if (
      codec(quote.raw.amount) > ideal ||
      (ideal - codec(quote.raw.amount)) * 100n * 10n ** 18n > ideal * codec(impact.toCodecString())
    )
      return liquidationMark(held);
    const allowed =
      canFundLiquidation(bot, held, sellFee) &&
      passesPaperQuotePolicy(bot, { action: 'sell', amount, reason: 'bots.rules.exitMatch' }, quote) &&
      impact.lte(percent('14.99')) &&
      !plan.warnings.some((warning) => warning.severity === 'critical');
    return liquidationMark(held, codec(quote.minMaxCodec), sellFee, allowed);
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

/** Verify exact request/response identities and positive precision-preserving amounts before deriving a price. */
function assertMarketQuote(quote: AgentSwapQuote, input: BotAsset, output: BotAsset, amount: string): void {
  const inputCodec = toCodec(amount, input.decimals);
  const sameAsset = (actual: BotAsset | undefined, expected: BotAsset): boolean =>
    actual?.address === expected.address && actual?.decimals === expected.decimals;
  if (
    !codec(inputCodec) ||
    !sameAsset(quote.assetIn, input) ||
    !sameAsset(quote.assetOut, output) ||
    quote.request?.side !== 'input' ||
    toCodec(quote.request.amount, input.decimals) !== inputCodec ||
    toCodec(quote.amountIn, input.decimals) !== inputCodec ||
    !Array.isArray(quote.route) ||
    quote.route.length < 2 ||
    quote.route[0] !== input.address ||
    quote.route[quote.route.length - 1] !== output.address ||
    !quote.route.every((asset) => typeof asset === 'string' && asset.length > 0)
  ) {
    throw new Error('bots.errors.quote');
  }
  const amounts = [
    { value: quote.amountIn, meta: quote.amountInMeta, asset: input },
    { value: quote.amountOut, meta: quote.amountOutMeta, asset: output },
    { value: quote.amountWithoutImpact, meta: quote.amountWithoutImpactMeta, asset: output },
  ];
  for (const { value, meta, asset } of amounts) {
    const expected = toCodec(value, asset.decimals);
    if (
      !codec(expected) ||
      !sameAsset(meta?.asset, asset) ||
      meta.decimals !== asset.decimals ||
      meta.codec !== expected ||
      toCodec(meta.value, asset.decimals) !== expected
    )
      throw new Error('bots.errors.quote');
  }
}

/**
 * XYK's no-impact DAI amount already excludes the input fee. Use the matching net
 * XOR numerator for running Super Smart paper marks only, leaving creation caps unchanged.
 */
function marketInput(bot: BotDefinition, quote: AgentSwapQuote): { input: FPNumber; guardedImpactPercent?: string } {
  const gross = parseBotPrice(quote.amountIn);
  const isXor = (asset: BotAsset) =>
    asset.address === XOR.address && asset.decimals === XOR.decimals && asset.symbol === XOR.symbol;
  if (
    bot.mode !== 'paper' ||
    bot.status !== 'running' ||
    bot.goal ||
    bot.goalState ||
    bot.discoveryCampaignId !== undefined ||
    bot.strategy.kind !== 'rules' ||
    bot.strategy.positionMode !== 'round-trip' ||
    bot.strategy.exitFloor !== 'quote-target' ||
    !isSuperSmartPolicy(bot.strategy.quotePolicy) ||
    !isXor(bot.assetIn) ||
    !isXor(bot.policy.feeAsset) ||
    !isPracticeDai(bot.assetOut) ||
    !isXor(quote.assetIn) ||
    !isPracticeDai(quote.assetOut) ||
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
    !usesGuardedRules(bot.strategy.quotePolicy) ||
    bot.policy.maxTradeCodec[XOR.address] !== quote.amountInMeta.codec ||
    toCodec(quote.request.slippageTolerance, 18) !== toCodec(bot.policy.slippagePercent, 18)
  )
    return { input: net };
  // The same verified route and ceiling supply both the fee-free mark and a conservative depth estimate.
  const ideal = codec(quote.raw.amountWithoutImpact);
  const shortfall = ideal - codec(quote.raw.amount);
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
    const { input, guardedImpactPercent } = marketInput(bot, pair);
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
    };
  } catch (error) {
    if (error instanceof Error && /^bots\.errors\.[A-Za-z]+$/.test(error.message)) throw error;
    throw new Error('bots.errors.quote');
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}
