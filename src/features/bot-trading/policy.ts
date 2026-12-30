import { Consts, LiquiditySourceTypes } from '@/lib/substrate/liquidity-proxy/consts';
import { FPNumber } from '@/lib/substrate/math';
import { DexId } from '@/lib/substrate/sdk/dex/consts';
import { canonicalizeAgentIntent, createAgentDigest, createAgentIntentId } from '@/features/agent-trading/intent';
import { codec, fromCodec, percent, toCodec } from './amounts';
import { sameBotAccount } from './account-identity';
import { assertTradeFunds } from './allocation';
import { isLiveSmart, validateStrategy } from './engine';
import { canSplitSale, partialInput, saleBand } from './liquidation';
import { evaluateBotGoal } from './goals';
import {
  DYNAMIC_BID_LIMIT_PERCENT,
  hasVariableOpening,
  isDynamicPolicy,
  isReboundPolicy,
  requiresLowImpact,
  saleImpactLimit,
  usesDepthExits,
  usesStagedExits,
  usesTimingRules,
  withinReboundBidImpact,
} from './quote-target';
import type { BotAsset, BotDefinition, BotOrder, BotSession, TradeProposal } from './types';
import type { AgentPreparedSwap, AgentStatus, AgentSwapQuote } from '@/features/agent-trading/types';

/** Consent identity excludes mutable performance/state and includes every authority-bearing setting. */
export function consentIdentity(bot: BotDefinition): string {
  return canonicalizeAgentIntent({
    account: bot.account,
    network: bot.network,
    assetIn: bot.assetIn,
    assetOut: bot.assetOut,
    strategy: bot.strategy,
    ...(isLiveSmart(bot)
      ? { smartDenominator: bot.smartDenominator, research: bot.research, extendedSession: bot.extendedSession }
      : {}),
    ...(usesStagedExits(bot.strategy.quotePolicy)
      ? {
          saleImpactLimitBps: saleImpactLimit(
            bot.strategy.quotePolicy,
            codec(toCodec(bot.policy.maxPriceImpactPercent, 18)) / 10n ** 16n
          ).toString(),
        }
      : {}),
    initialAllocation: bot.portfolio.initial,
    ...(bot.discoveryCampaignId ? { discoveryCampaignId: bot.discoveryCampaignId } : {}),
    policy: bot.policy,
    mode: bot.mode,
    ...(bot.goal ? { goal: bot.goal } : {}),
    ...(bot.goalState
      ? {
          goalRun: {
            startedAt: bot.goalState.startedAt,
            baselineValue: bot.goalState.baselineValue,
            ...(bot.goal?.targetRequiresIdleOutperformance ? { idleHoldings: bot.goalState.idleHoldings } : {}),
          },
        }
      : {}),
  });
}

/**
 * What a page shows of a bot when the user decides to start it: the consent identity without the account and the
 * network. A start fills those in from the wallet and the node that are connected then, and checks them by its own
 * rules. Two copies of a bot that differ in this were shown with another mode, other assets, another strategy, other
 * limits, another goal, another run of that goal or another allocation.
 */
export function reviewedSettings(bot: BotDefinition): string {
  return consentIdentity({ ...bot, account: '', network: '' });
}

/** Resolve a directional proposal into the exact token pair and positive input base units. */
export function proposalInput(bot: BotDefinition, proposal: TradeProposal) {
  if (!['buy', 'sell'].includes(proposal.action)) throw new Error('bots.errors.proposal');
  if (proposal.action === 'buy' && bot.portfolio.stressedExit) throw new Error('bots.errors.policy');
  const input = proposal.action === 'buy' ? bot.assetIn : bot.assetOut;
  const output = proposal.action === 'buy' ? bot.assetOut : bot.assetIn;
  const inputCodec = toCodec(proposal.amount, input.decimals);
  if (!codec(inputCodec) || codec(inputCodec) > codec(bot.policy.maxTradeCodec[input.address] ?? '0')) {
    throw new Error('bots.errors.policy');
  }
  assertTradeFunds(bot, input.address, inputCodec);
  return { input, output, inputCodec };
}

/** Refuse expired, changed, disconnected, or non-live signing sessions. */
export function assertSession(bot: BotDefinition, session: BotSession, status: AgentStatus, now = Date.now()): void {
  if (
    isLiveSmart(bot) &&
    (!Number.isSafeInteger(now) ||
      now < bot.createdAt ||
      !Number.isSafeInteger(session.expiresAt) ||
      session.expiresAt !== bot.sessionExpiresAt)
  )
    throw new Error('bots.errors.session');
  if (bot.goal && evaluateBotGoal(bot, now)?.outcome !== 'active') throw new Error('bots.errors.goalComplete');
  if (
    bot.mode !== 'live' ||
    bot.status !== 'running' ||
    bot.id !== session.botId ||
    bot.account !== session.account ||
    bot.network !== session.network ||
    !status.wallet.connected ||
    !status.node.connected ||
    !sameBotAccount(status.wallet.address, session.account) ||
    status.node.genesisHash !== session.network ||
    now >= session.expiresAt ||
    now >= bot.sessionExpiresAt
  ) {
    throw new Error('bots.errors.session');
  }
}

/** Longest standard session, and the longest reviewed campaign or extended session. */
export const SESSION_MAX_MS = 24 * 60 * 60_000;
export const EXTENDED_SESSION_MAX_MS = 14 * 24 * 60 * 60_000;

/** Validate percentages, nonzero ceilings, token pair, and bounded session lifetime at consent. */
export function validatePolicy(bot: BotDefinition): void {
  if (bot.mode === 'live') {
    if (bot.smartDenominator !== undefined && !isLiveSmart(bot)) throw new Error('bots.errors.policy');
    if (bot.strategy.quotePolicy !== undefined || ['quote-target', 'lot-cost'].includes(bot.strategy.exitFloor ?? ''))
      validateStrategy(bot);
  }
  // Extended sessions are reserved for reviewed rule strategies outside discovery campaigns.
  if (
    bot.extendedSession !== undefined &&
    (bot.extendedSession !== true || bot.strategy.kind !== 'rules' || bot.discoveryCampaignId)
  )
    throw new Error('bots.errors.policy');
  if (
    !bot.account ||
    !bot.network ||
    bot.assetIn.address === bot.assetOut.address ||
    !Number.isSafeInteger(bot.policy.sessionDurationMs) ||
    bot.policy.sessionDurationMs < 60_000 ||
    bot.policy.sessionDurationMs >
      (bot.discoveryCampaignId || bot.extendedSession ? EXTENDED_SESSION_MAX_MS : SESSION_MAX_MS)
  )
    throw new Error('bots.errors.policy');
  if (codec(bot.portfolio.xorDeficitCodec ?? '0') > 0n) throw new Error('bots.errors.balance');
  percent(bot.policy.slippagePercent, '50');
  percent(bot.policy.maxPriceImpactPercent, '100');
  for (const asset of [bot.assetIn, bot.assetOut]) {
    if (!codec(bot.policy.maxTradeCodec[asset.address] ?? '0')) throw new Error('bots.errors.policy');
  }
  if (!codec(bot.policy.feeBudgetCodec)) throw new Error('bots.errors.policy');
}

/** Account allocations include running, paused and attention bots; stopped tokens are released. */
export function assertAllocations(bots: BotDefinition[], balances: Record<string, string>): void {
  const sums: Record<string, bigint> = {};
  for (const bot of bots.filter((item) => item.mode === 'live' && !['idle', 'stopped'].includes(item.status))) {
    if (codec(bot.portfolio.xorDeficitCodec ?? '0') > 0n) throw new Error('bots.errors.balance');
    for (const [asset, amount] of Object.entries(bot.portfolio.holdings)) {
      sums[asset] = (sums[asset] ?? 0n) + codec(amount);
    }
  }
  for (const [asset, amount] of Object.entries(sums)) {
    if (amount > codec(balances[asset] ?? '0')) throw new Error('bots.errors.balance');
  }
}

/** Verify exact request/response identities and positive precision-preserving amounts before deriving a price. */
export function assertMarketQuote(quote: AgentSwapQuote, input: BotAsset, output: BotAsset, amount: string): void {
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

/** Require the SDK's direct XOR/DAI XYK route, including the fee on the XOR side and conservative impact. */
export function assertSmartRoute(bot: BotDefinition, proposal: TradeProposal, quote: AgentSwapQuote): void {
  const buy = proposal.action === 'buy';
  const input = buy ? bot.assetIn : bot.assetOut;
  const output = buy ? bot.assetOut : bot.assetIn;
  assertMarketQuote(quote, input, output, proposal.amount);
  const paths = quote.distribution;
  const path = Array.isArray(paths) && paths.length === 1 ? paths[0] : null;
  const leg = Array.isArray(path) && path.length === 1 ? path[0] : null;
  const amount = codec(quote.amountOutMeta.codec);
  const ideal = codec(quote.amountWithoutImpactMeta.codec);
  if (
    quote.execution !== undefined ||
    quote.dexId !== DexId.XOR ||
    (quote.request.dexId !== 'best' && quote.request.dexId !== DexId.XOR) ||
    (quote.request.liquiditySource !== undefined && quote.request.liquiditySource !== LiquiditySourceTypes.Default) ||
    quote.route.length !== 2 ||
    quote.assetIn.symbol !== input.symbol ||
    quote.assetOut.symbol !== output.symbol ||
    !Array.isArray(quote.liquiditySources) ||
    !quote.liquiditySources.includes(LiquiditySourceTypes.XYKPool) ||
    leg?.market !== LiquiditySourceTypes.XYKPool ||
    leg.input !== input.address ||
    leg.output !== output.address ||
    toCodec(leg.income, input.decimals) !== quote.amountInMeta.codec ||
    toCodec(leg.outcome, output.decimals) !== quote.amountOutMeta.codec ||
    quote.raw?.amount !== quote.amountOutMeta.codec ||
    quote.raw.amountWithoutImpact !== quote.amountWithoutImpactMeta.codec ||
    quote.raw.fee !== quote.liquidityProviderFee ||
    typeof quote.raw.fee !== 'string' ||
    toCodec(leg.fee, bot.assetIn.decimals) !== quote.raw.fee ||
    amount > ideal ||
    ideal >= 1n << 128n ||
    typeof quote.priceImpact !== 'string' ||
    !/^-?(0|[1-9]\d{0,2})(\.\d{1,18})?$/.test(quote.priceImpact) ||
    (ideal - amount) * 100n * 10n ** 18n > ideal * codec(toCodec(quote.priceImpact.replace(/^-/, ''), 18))
  )
    throw new Error('bots.errors.quote');
  const fee = codec(quote.raw.fee);
  const gross = buy ? codec(quote.amountInMeta.codec) : amount + fee;
  const net = FPNumber.fromCodecValue(gross.toString(), bot.assetIn.decimals).mul(FPNumber.ONE.sub(Consts.XYK_FEE));
  if (gross >= 1n << 128n || gross - codec(net.toCodecString()) !== fee) throw new Error('bots.errors.quote');
}

/** Validate the entire quote before distinguishing an impact breach from invalid evidence. */
function withinImpactLimit(bot: BotDefinition, proposal: TradeProposal, quote: AgentSwapQuote): boolean {
  const { input, output, inputCodec } = proposalInput(bot, proposal);
  const smart = isLiveSmart(bot);
  if (bot.mode === 'live' && bot.strategy.exitFloor === 'quote-target' && !smart) throw new Error('bots.errors.policy');
  if (smart) {
    validateStrategy(bot);
    assertSmartRoute(bot, proposal, quote);
    percent(quote.request.slippageTolerance);
    if (
      proposal.action === 'sell' &&
      bot.portfolio.holdings[input.address] !== inputCodec &&
      codec(inputCodec) !== partialInput(bot, proposal.fullSaleImpactPercent)
    )
      throw new Error('bots.errors.policy');
  }
  const impact = new FPNumber(quote.priceImpact);
  percent(bot.policy.slippagePercent);
  const amountOut = new FPNumber(quote.amountOut, output.decimals);
  // SwapModule.getMinMaxValue truncates the deduction to token precision
  // before subtracting it. Rounding the retained amount can differ by one unit.
  const expectedMinimum = amountOut.sub(
    amountOut.mul(new FPNumber(bot.policy.slippagePercent, 36).div(new FPNumber('100', 36)))
  );
  if (
    !impact.isFinity() ||
    quote.assetIn.address !== input.address ||
    quote.assetOut.address !== output.address ||
    quote.assetIn.decimals !== input.decimals ||
    quote.assetOut.decimals !== output.decimals ||
    quote.request.side !== 'input' ||
    !new FPNumber(quote.request.slippageTolerance).eq(new FPNumber(bot.policy.slippagePercent)) ||
    toCodec(quote.amountIn, input.decimals) !== inputCodec ||
    quote.amountInMeta.codec !== inputCodec ||
    !codec(quote.minMaxCodec) ||
    codec(quote.minMaxCodec) !== codec(expectedMinimum.toCodecString())
  ) {
    throw new Error('bots.errors.policy');
  }
  if (usesStagedExits(bot.strategy.quotePolicy) && proposal.action === 'sell') {
    if (
      bot.portfolio.holdings[input.address] !== inputCodec &&
      codec(inputCodec) !== partialInput(bot, proposal.fullSaleImpactPercent)
    )
      return false;
    if (
      usesDepthExits(bot.strategy.quotePolicy) &&
      bot.portfolio.holdings[input.address] === inputCodec &&
      proposal.fullSaleImpactPercent !== undefined
    )
      return false;
    return saleBand(bot, quote.priceImpact.replace(/^-/, '')) !== 'blocked';
  }
  if (impact.abs().gt(percent(bot.policy.maxPriceImpactPercent))) return false;
  if (smart && proposal.action === 'sell') return !impact.abs().gt(percent('14.99'));
  if (smart && codec(quote.amountOutMeta.codec) > codec(bot.policy.maxTradeCodec[output.address])) return false;
  return true;
}

/** Only a validated, over-limit full-lot quote can justify asking for a smaller sale. */
export function maySplitSale(bot: BotDefinition, quote: AgentSwapQuote): boolean {
  if (!canSplitSale(bot)) return false;
  const amount = fromCodec(bot.portfolio.holdings[bot.assetOut.address], bot.assetOut.decimals);
  const sale = { action: 'sell', amount, reason: 'bots.rules.exitMatch' } as const;
  assertMarketQuote(quote, bot.assetOut, bot.assetIn, amount);
  if (passesPaperQuotePolicy(bot, sale, quote)) return false;
  // An exaggerated or rounded impact alone cannot authorize a partial order.
  const ideal = codec(quote.amountWithoutImpactMeta.codec);
  const output = codec(quote.amountOutMeta.codec);
  const impact = quote.priceImpact.replace(/^-/, '');
  // The full quote chooses a v4 fraction. An overstated SDK impact must not authorize a smaller sale.
  if (usesDepthExits(bot.strategy.quotePolicy)) {
    const bps = ((ideal - output) * 10000n + ideal - 1n) / ideal;
    const unit = 10n ** 16n;
    if (bps !== (codec(toCodec(impact, 18)) + unit - 1n) / unit || !partialInput(bot, impact)) return false;
  }
  return (ideal - output) * 100n > ideal * 5n && saleBand(bot, impact) === 'blocked';
}

/** Signing and ordinary trading require a valid quote within the approved impact ceiling. */
export function assertQuote(bot: BotDefinition, proposal: TradeProposal, quote: AgentSwapQuote): void {
  const allowed = isLiveSmart(bot)
    ? passesPaperQuotePolicy(bot, proposal, quote)
    : withinImpactLimit(bot, proposal, quote);
  if (!allowed) throw new Error('bots.errors.policy');
}

/** Validate the reviewed ceiling and narrower bid limit for paper targets and live Smart. */
export function passesPaperQuotePolicy(bot: BotDefinition, proposal: TradeProposal, quote: AgentSwapQuote): boolean {
  if (
    !isLiveSmart(bot) &&
    (bot.mode !== 'paper' ||
      bot.strategy.kind !== 'rules' ||
      bot.strategy.positionMode !== 'round-trip' ||
      bot.strategy.exitFloor !== 'quote-target')
  ) {
    if (!withinImpactLimit(bot, proposal, quote)) throw new Error('bots.errors.policy');
    return true;
  }
  // FPNumber can coerce missing values to zero. Require a real signed decimal from the SDK.
  const impact = quote.priceImpact;
  if (typeof impact !== 'string' || !/^-?(0|[1-9]\d{0,2})(\.\d{1,18})?$/.test(impact))
    throw new Error('bots.errors.policy');
  const magnitude = impact.replace(/^-/, '');
  percent(magnitude);
  percent(quote.request.slippageTolerance);
  const allowed = withinImpactLimit(bot, proposal, quote);
  const quoted = codec(toCodec(quote.amountOut, quote.assetOut.decimals));
  if (allowed && proposal.action === 'buy' && isReboundPolicy(bot.strategy.quotePolicy)) {
    const policy = bot.strategy.quotePolicy;
    // A better fill can exceed the reviewed DAI sale cap even if the slippage minimum fits.
    if (usesTimingRules(policy) && quoted > codec(bot.policy.maxTradeCodec[bot.assetOut.address] ?? '0')) return false;
    if (
      hasVariableOpening(policy) &&
      requiresLowImpact(
        policy,
        codec(toCodec(bot.strategy.amount, bot.assetIn.decimals)),
        codec(quote.amountInMeta.codec),
        bot.portfolio.trades === 0
      ) &&
      percent(magnitude).gt(percent('2.5'))
    )
      return false;
    return withinReboundBidImpact(
      magnitude,
      bot.policy.maxPriceImpactPercent,
      isDynamicPolicy(bot.strategy.quotePolicy) ? DYNAMIC_BID_LIMIT_PERCENT : undefined
    );
  }
  return allowed;
}

/** Recheck immutable envelope context synchronously after the final awaited work before signing or broadcasting. */
export function assertPreparedContext(
  bot: BotDefinition,
  prepared: AgentPreparedSwap,
  status: AgentStatus,
  now = Date.now()
): void {
  const e = prepared.envelope;
  if (
    !Number.isSafeInteger(now) ||
    now < 0 ||
    !Number.isSafeInteger(e.preparedAt) ||
    e.preparedAt < 0 ||
    !Number.isSafeInteger(e.expiresAt) ||
    e.expiresAt <= e.preparedAt ||
    now < e.preparedAt ||
    now >= e.expiresAt ||
    now - e.preparedAt > 30_000 ||
    !Number.isSafeInteger(e.preparedAtBlock) ||
    e.preparedAtBlock < 0 ||
    !Number.isSafeInteger(e.expiresAtBlock) ||
    e.expiresAtBlock < e.preparedAtBlock ||
    !Number.isSafeInteger(status.node.blockNumber) ||
    status.node.blockNumber < e.preparedAtBlock ||
    status.node.blockNumber > e.expiresAtBlock ||
    !status.node.connected ||
    !e.network.genesisHash ||
    e.network.genesisHash !== bot.network ||
    e.network.genesisHash !== status.node.genesisHash ||
    !Number.isSafeInteger(e.network.runtimeSpecVersion) ||
    e.network.runtimeSpecVersion <= 0 ||
    e.network.runtimeSpecVersion !== status.node.runtimeSpecVersion ||
    !status.wallet.connected ||
    !e.signer.address ||
    !sameBotAccount(e.signer.address, bot.account) ||
    !sameBotAccount(e.signer.address, status.wallet.address) ||
    e.signer.source !== status.wallet.source
  )
    throw new Error('bots.errors.intent');
}

/** Verify the complete prepare-issued envelope, then require its encoded call to match the swap quote. */
export async function assertPrepared(
  bot: BotDefinition,
  proposal: TradeProposal,
  prepared: AgentPreparedSwap,
  status: AgentStatus,
  now = Date.now()
): Promise<void> {
  const { envelope: e, intentId } = prepared;
  const { intentId: ignored, ...payload } = e;
  const [quoteHash, callHash, expectedId] = await Promise.all([
    createAgentDigest('swap.quote', e.quote),
    createAgentDigest('swap.call', e.call),
    createAgentIntentId('swap', payload),
  ]);
  const { quoteDigest: ignoredQuoteDigest, ...quotePayload } = prepared.quote;
  const q = prepared.quote;
  const expectedCall = {
    operation: 'Swap',
    sdkCall: 'api.swap.execute',
    encoding: 'polkaswap-sdk-call-v1',
    args: {
      assetIn: q.assetIn.address,
      assetOut: q.assetOut.address,
      amountIn: q.amountIn,
      amountOut: q.amountOut,
      slippageTolerance: q.request.slippageTolerance,
      isExchangeB: false,
      liquiditySource: LiquiditySourceTypes.Default,
      dexId: q.dexId,
    },
  };
  const encodedCall = `0x${Array.from(new TextEncoder().encode(canonicalizeAgentIntent(expectedCall)), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('')}`;
  if (
    !prepared.canExecute ||
    e.action !== 'swap' ||
    e.schemaVersion !== 1 ||
    e.intentId !== intentId ||
    expectedId !== intentId ||
    quoteHash !== e.quoteDigest ||
    callHash !== e.callDigest ||
    canonicalizeAgentIntent(e.quote) !== canonicalizeAgentIntent(quotePayload) ||
    canonicalizeAgentIntent(e.call) !== canonicalizeAgentIntent({ ...expectedCall, encodedCall })
  )
    throw new Error('bots.errors.intent');
  assertPreparedContext(bot, prepared, status, now);
  assertQuote(bot, proposal, q);
}

/** Unresolved signatures retain their reservation and block all further bot trades for the account. */
export function pendingOrder(order: BotOrder): boolean {
  return ['reserved', 'signed', 'submitted'].includes(order.status);
}
