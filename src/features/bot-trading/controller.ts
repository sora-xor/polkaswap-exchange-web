import { computed, ref, shallowReactive } from 'vue';
import { FPNumber } from '@/lib/substrate/math';
import { installPolkaswapAgentApi } from '@/features/agent-trading';
import type { PolkaswapAgentApi } from '@/features/agent-trading/types';
import { api as walletApi } from '@/lib/soraneo-wallet/src/api';
import { getAssetBalance } from '@/lib/substrate/sdk/assets';
import { KnownAssets, XOR } from '@/lib/substrate/sdk/assets/consts';
import { addCodec, codec, fromCodec, percent, toCodec } from './amounts';
import { currentPairSale } from './pair-policy';
import { watchesPairDip, PAIR_HOUR_MS, watchesPairSale } from './pair-rule';
import { isDynamicPolicy, isLivePolicy, isPairPolicy, isSmartPolicy, usesDepthExits } from './quote-target';
import { botAccountKey, sameBotAccount } from './account-identity';
import { createBotAiClient, type AiConnection, type BotAiClient } from './ai';
import {
  acceptsPaperQuote,
  applyPaperFill,
  checksSaleMinimum,
  copyStrategyConfig,
  decimalRatio,
  evaluateStrategy,
  isLiveSmart,
  parseBotPrice,
  recordEquityPoint,
  canResumePairSale,
  requiredSmartCloses,
  ruleCloseConsumed,
  runBacktest,
  validateStrategy,
} from './engine';
import { fetchBotHistory } from './history';
import { fetchLiquidBotAssets } from './eligible-assets';
import { fetchBotMarketSnapshot, maySplitPlan, paperLiquidation, paperSaleMinimum } from './market';
import { liquidationMark, partialInput, usesGuardedMarks, type LiquidationMark } from './liquidation';
import { createPlaygroundHistoryLoader, readHistoryIdentity } from './playground-history';
import { createBotLiveExecutor } from './live';
import { BotFlagged, faultReason } from './execution-faults';
import {
  continuesOnItsOwn,
  nextStatusTime,
  manualPauseId,
  pausedByUser,
  runHasTimeLeft,
  runWasInterrupted,
  type BotRunContext,
} from './run-continuity';
import { acquireRunLock } from './run-lock';
import {
  createDiscoveryCampaign,
  DISCOVERY_GRANT_MAX_MS,
  type DiscoveryCampaign,
  type DiscoveryCampaignMark,
} from './campaign';
import { readFinalizedDiscoveryCampaignMark } from './campaign-mark';
import { createIndexedDbDiscoveryStore } from './discovery-storage';
import type { DiscoveryApproval } from './discovery-approval';
import {
  completeDiscoveryHistory,
  fingerprintDiscoveryHistory,
  passesDiscoveryGate,
  type DiscoveryFinalist,
} from './discovery';
import { compareResearchResult, createResearchBot, runResearch } from './research';
import {
  consentIdentity,
  reviewedSettings,
  passesPaperQuotePolicy,
  pendingOrder,
  proposalInput,
  validatePolicy,
  SESSION_MAX_MS,
  EXTENDED_SESSION_MAX_MS,
} from './policy';
import {
  boundActivity,
  createBotStorage,
  flagBotRecord,
  type BotControl,
  type BotFlagOptions,
  type BotFlagResult,
  type BotPauseBy,
  type BotStorage,
  type DiscoveryCampaignStorage,
  type GoalEnabledBotStorage,
} from './storage';
import { assertLegacyGoalRecords, hasGoalExecutionMarker, readGoalExecutionBot } from './goal-storage';
import type { createGoalRuntime } from './goal-runtime';
import {
  createGoalApplication,
  type GoalApplicationReview,
  type GoalApplicationExistingReview,
  type GoalApplicationQualification,
} from './goal-application';
import { GOAL_APPLICATION_RELEASES } from './goal-config';
import { GOAL_EXACT_KUSD, GOAL_EXACT_XOR } from './goal-exact-ledger';
import { copyBotGoal, evaluateBotGoal, validateBotGoalState } from './goals';
import { assessGoalTradeAdmission } from './goalAdmission';
import { assertGoalResearchBinding, validateGoalResearchSnapshot } from './goal-research';
import type {
  BacktestResult,
  BotAsset,
  BotCandle,
  BotDefinition,
  BotGoal,
  BotGoalState,
  BotHistory,
  BotOrder,
  BotResearchSnapshot,
  StrategyConfig,
} from './types';

/** Equity points kept per bot. Their spacing grows with the session length so the chart spans the session. */
export const EQUITY_POINTS = 1000;
/** Between new hourly closes, a rules bot is quoted and revalued at most this often. */
export const REVALUE_INTERVAL_MS = 60_000;
/** While an order is not final, its account is reconciled with the finalized chain at most this often. */
export const PENDING_RECONCILE_MS = 30_000;
/**
 * The ledger may fail to answer this many times in one run of failures before the failure counts. The run must also
 * have lasted for `PENDING_RECONCILE_MS`: a few ticks in a row can fall into the same short disturbance.
 */
export const ORDER_READ_ATTEMPTS = 3;
/** Failed reads further apart than this do not belong together: the later one starts a new run of failures. */
export const UNREAD_GAP_MS = 60_000;
/** A normal order is final or provably expired within about ten minutes. A longer wait needs the user. */
export const PENDING_ATTENTION_MS = 30 * 60_000;
/** A tick that completes no step for this long may be stuck, for example behind an open wallet prompt. */
export const NO_PROGRESS_MS = 180_000;
/**
 * Reconcile errors of the scan time, the wallet lease, the connection, or a ledger that could not be read or written.
 * They say nothing about the order.
 */
const UNANSWERED_RECONCILES = new Set([
  'bots.errors.pending',
  'bots.errors.busy',
  'bots.errors.network',
  'bots.errors.session',
  'bots.errors.storage',
]);
/** Only the app's own checks can reject an order. A raw RPC or socket error is an unanswered read. */
const rejectsOrder = (failure: unknown): boolean =>
  failure instanceof Error && failure.message.startsWith('bots.errors.') && !UNANSWERED_RECONCILES.has(failure.message);
/**
 * A check rejected an order that was already sent, and its owner's record does not say so yet. It concerns the order
 * and not the run, so the tick never drops it.
 */
class OrderRejected extends Error {
  constructor(
    message: string,
    readonly orderId: string
  ) {
    super(message);
    this.name = 'OrderRejected';
  }
}
/** A ledger list could not be read just now, so what it holds is not known. This says nothing about the bot. */
class LedgerUnread extends Error {}
/**
 * Another tab paused, stopped, changed or deleted a paper bot while this tab worked on it. That tab's record stands:
 * the work is dropped without a word.
 */
class DecidedElsewhere extends Error {}
/** The key of the bot list among the runs of failed ledger reads. Order lists use the network and account. */
const BOT_LIST = 'bots';
/** What one paid answer cost, and the time of the evaluation it was asked for. A suggestion belongs to none. */
interface AnswerCost {
  usage: BotDefinition['apiUsage'];
  evaluatedAt?: number;
}
/** What could not be stored about a bot: the user's Pause or Stop, a fault of its own, the end of its goal. */
interface HeldDecision {
  pause?: true;
  fault?: { failure: unknown; options: BotFlagOptions };
  ended?: { goal: BotGoal; state: BotGoalState };
}
/** Who controls this record and until when. The ledger compares it with the record that a save would replace. */
const controlOf = (bot: BotDefinition): BotControl => ({
  mode: bot.mode,
  status: bot.status,
  pausedByUser: pausedByUser(bot),
  pauseId: manualPauseId(bot),
  sessionExpiresAt: bot.sessionExpiresAt,
});
/** Whether a stored record still has this control state. A bot that is gone never has. */
const hasControl = (stored: BotDefinition | undefined, control: BotControl): stored is BotDefinition =>
  stored !== undefined && JSON.stringify(controlOf(stored)) === JSON.stringify(control);
/** The provider, model and endpoint that a bot names, for a comparison. */
const providerNames = (bot: BotDefinition): string => JSON.stringify([bot.provider, bot.model, bot.endpoint]);
/** Whether `seen` is a later look at the same active run of a drawdown goal as `stored`, with a higher peak. */
const raisesPeak = (stored: BotGoalState | undefined, seen: BotGoalState): boolean =>
  stored?.outcome === 'active' &&
  stored.startedAt === seen.startedAt &&
  stored.baselineValue === seen.baselineValue &&
  stored.peakValue !== undefined &&
  seen.peakValue !== undefined &&
  new FPNumber(seen.peakValue, 36).gt(new FPNumber(stored.peakValue, 36));
/** A campaign's bots pause, stop and close with their campaign. The one message outside errors and events. */
const CAMPAIGN_MEMBER = 'bots.discovery.memberNote';

/** One equity point per minute, or wider for long sessions so that `EQUITY_POINTS` cover the whole session. */
export function equitySpacingMs(sessionDurationMs: number): number {
  return Number.isSafeInteger(sessionDurationMs) && sessionDurationMs > 0
    ? Math.max(REVALUE_INTERVAL_MS, Math.ceil(sessionDurationMs / EQUITY_POINTS))
    : REVALUE_INTERVAL_MS;
}

export interface BotDraft {
  name: string;
  assetInAddress: string;
  assetOutAddress: string;
  allocation: string;
  feeBudget: string;
  strategyKind: Exclude<StrategyConfig['kind'], 'rules'>;
  /** Optional user-approved goal; new goal bots always start as paper Jev decision bots. */
  goal?: BotGoal;
}
export interface BacktestOptions {
  days: number;
  interval: 'hour' | 'day';
  slippagePercent: string;
  feeAmount: string;
  swapFeePercent?: string;
  sellFeeAmount?: string;
  sellSwapFeePercent?: string;
  priceImpactPercent?: string;
  sellPriceImpactPercent?: string;
  sellAmountIn?: string;
  /** Already verified March-onward observations from the shared research history loader. */
  history?: BotHistory;
}
/** Research provenance selects whether an absolute historical trigger is retained when creating a bot. */
export interface PaperBotOptions {
  thresholdPercent?: number;
  research?: BotResearchSnapshot;
  /** Run length the user chose; above one day it needs a rules strategy, like an extended live run. */
  sessionDurationMs?: number;
}
/** Start options. `continueRun` keeps the saved end time of an interrupted or paused run. */
export interface BotStartOptions {
  password?: string;
  expectedConnection?: string;
  continueRun?: boolean;
}
/** One transient review of fixed candidates and aggregate funding, with no wallet secret. */
export interface DiscoveryCampaignReview {
  id: string;
  campaign: DiscoveryCampaign;
  bots: BotDefinition[];
  mark: DiscoveryCampaignMark;
  funding: { sufficient: boolean; assets: Array<{ asset: BotAsset; availableCodec: string; requiredCodec: string }> };
  expiresAt: number;
}

/**
 * Keep SMA windows in hours while a fresh quote updates the single forming-hour slot.
 * Completed timestamps are candle ends. A missing hour resets the usable tail rather
 * than treating separated observations or repeated timer quotes as adjacent hours.
 */
export function livePriceSmaCandles(history: BotHistory, quote: BotCandle, now: number): BotCandle[] {
  const hour = 3_600_000;
  if (
    !Number.isSafeInteger(now) ||
    !Number.isSafeInteger(quote.timestamp) ||
    quote.timestamp < 0 ||
    quote.timestamp > now ||
    now - quote.timestamp >= 5_000
  )
    throw new Error('bots.errors.stale');
  parseBotPrice(quote.close);
  const boundary = Math.floor(quote.timestamp / hour) * hour;
  const completed: BotCandle[] = [];
  let previous = -1;
  for (const candle of history.candles) {
    if (!Number.isSafeInteger(candle.timestamp) || candle.timestamp <= previous || candle.timestamp % hour !== 0)
      throw new Error('bots.errors.history');
    previous = candle.timestamp;
    if (candle.timestamp > boundary || candle.timestamp >= quote.timestamp) continue;
    parseBotPrice(candle.close);
    if (completed.length && candle.timestamp - completed.at(-1)!.timestamp !== hour) completed.length = 0;
    completed.push(candle);
  }
  const requiredClose = quote.timestamp === boundary ? boundary - hour : boundary;
  if (completed.at(-1)?.timestamp !== requiredClose) throw new Error('bots.errors.stale');
  return [...completed, quote];
}

/** Require a current, contiguous window for hourly lots and qualified episodes, including both repeat windows. */
function completedSignalCandles(history: BotHistory, required: number, now: number): BotCandle[] {
  const hour = 3_600_000;
  const boundary = Math.floor(now / hour) * hour;
  const completed: BotCandle[] = [];
  let previous = -1;
  for (const candle of history.candles) {
    if (
      !candle ||
      !Number.isSafeInteger(candle.timestamp) ||
      candle.timestamp < 0 ||
      candle.timestamp <= previous ||
      candle.timestamp % hour !== 0 ||
      candle.timestamp > boundary
    )
      throw new Error('bots.errors.history');
    parseBotPrice(candle.close);
    if (completed.length && candle.timestamp - previous !== hour) completed.length = 0;
    completed.push(candle);
    previous = candle.timestamp;
  }
  if (completed.at(-1)?.timestamp !== boundary) throw new Error('bots.errors.stale');
  if (completed.length < required) throw new Error('bots.errors.history');
  return completed;
}

interface ControllerDependencies {
  agent: PolkaswapAgentApi;
  storage: BotStorage;
  live: ReturnType<typeof createBotLiveExecutor>;
  history: typeof fetchBotHistory;
  market: typeof fetchBotMarketSnapshot;
  ai: typeof createBotAiClient;
  now: () => number;
  isExternal: () => boolean;
  /** One callback per finalized block; optional test/offline callers use bounded polling. */
  subscribeBlocks?: (onBlock: (height?: number) => void) => Promise<() => void>;
  eligibleAssets?: () => Promise<BotAsset[]>;
  /** Read a transferable balance from the connected chain, without opening a trading session. */
  readAssetBalance?: (assetAddress: string, accountAddress: string, decimals: number) => Promise<string>;
  identity?: typeof readHistoryIdentity;
  /**
   * Take the bot's cross-tab run lock (`run-lock.ts`). Resolves a release function, or `null` when
   * another tab runs the bot. Omitted in tests and offline callers, which have one tab.
   */
  lockRun?: (id: string) => Promise<(() => void) | null>;
  /** Explicit qualified goal corridor. Omission never enables or restores goal execution. */
  goalRuntime?: Pick<ReturnType<typeof createGoalRuntime>, 'start' | 'stop' | 'active' | 'dispose'>;
  /** Trusted compiled release composition; public inputs cannot supply a verification. */
  goalApplication?: ReturnType<typeof createGoalApplication>;
}
/** Detached display-only review. It has no exact execution marker, ledger or qualification capability. */
function goalReviewPresentation(
  summary: GoalApplicationQualification,
  review: GoalApplicationReview | GoalApplicationExistingReview,
  now: number
): BotDefinition {
  const existing = review.kind === 'goal-application-existing-review-v1' ? review.bot : undefined;
  const id =
    review.kind === 'goal-application-existing-review-v1'
      ? review.bot.id
      : review.funding.kind === 'preview'
        ? review.funding.botId
        : review.funding.bot.id;
  const holdings = { [GOAL_EXACT_KUSD]: summary.initialKusdCodec, [GOAL_EXACT_XOR]: summary.feeReserveCodec };
  return {
    version: 1,
    id,
    name: 'KUSD / XOR',
    mode: 'live',
    status: 'paused',
    account: review.account,
    network: summary.binding.genesisHash,
    assetIn: { address: GOAL_EXACT_KUSD, symbol: 'KUSD', decimals: 18 },
    assetOut: { address: GOAL_EXACT_XOR, symbol: 'XOR', decimals: 18 },
    strategy: copy(summary.binding.strategy),
    policy: {
      maxTradeCodec: { [GOAL_EXACT_KUSD]: summary.maxTradeKusdCodec, [GOAL_EXACT_XOR]: summary.maxTradeXorCodec },
      slippagePercent: summary.policy.slippagePercent,
      maxPriceImpactPercent: summary.policy.maxPriceImpactPercent,
      feeAsset: { address: GOAL_EXACT_XOR, symbol: 'XOR', decimals: 18 },
      feeBudgetCodec: summary.feeReserveCodec,
      sessionDurationMs: summary.policy.durationMs,
    },
    portfolio: existing
      ? copy(existing.portfolio)
      : { initial: { ...holdings }, holdings: { ...holdings }, feesPaidCodec: '0', trades: 0 },
    state: existing ? copy(existing.state) : { lastEvaluatedAt: 0, lastTradeAt: 0 },
    provider: 'custom',
    model: '',
    endpoint: '',
    createdAt: existing?.createdAt ?? now,
    sessionExpiresAt: 0,
    activity: [],
    equity: [],
    apiUsage: { inputTokens: 0, outputTokens: 0, requests: 0 },
    goal: {
      title: 'KUSD / XOR',
      targetReturnPercent: summary.policy.targetReturnPercent,
      maxLossPercent: summary.policy.maxLossPercent,
      durationMs: summary.policy.durationMs,
      valuationAsset: 'output',
      lossMetric: 'drawdown',
    },
  };
}
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const cleanAsset = (asset: BotAsset): BotAsset => ({
  address: asset.address,
  symbol: asset.symbol,
  decimals: asset.decimals,
});

/** Validate and copy a compact report, excluding arbitrary extra fields or simulation state. */
function copyResearchSnapshot(snapshot: BotResearchSnapshot, now: number): BotResearchSnapshot {
  const goalEpisodes = validateGoalResearchSnapshot(snapshot);
  if (
    snapshot.version !== 1 ||
    !['demo', 'historical', 'imported', 'live'].includes(snapshot.source) ||
    !['none', 'holdout', 'walk-forward'].includes(snapshot.validation) ||
    // A live-only record claims nothing: no validation, optimisation, trades or result.
    (snapshot.source === 'live' &&
      (snapshot.validation !== 'none' ||
        snapshot.optimized ||
        snapshot.trades !== 0 ||
        snapshot.returnPercent !== '0' ||
        snapshot.drawdownPercent !== '0' ||
        snapshot.qualification !== undefined ||
        goalEpisodes !== undefined)) ||
    (snapshot.valuationAsset !== undefined && !['input', 'output'].includes(snapshot.valuationAsset)) ||
    ![snapshot.testedAt, snapshot.startAt, snapshot.endAt].every((time) => Number.isSafeInteger(time) && time >= 0) ||
    snapshot.startAt > snapshot.endAt ||
    snapshot.endAt > snapshot.testedAt ||
    snapshot.testedAt > now ||
    !Number.isFinite(snapshot.coverage) ||
    snapshot.coverage < 0 ||
    snapshot.coverage > 1 ||
    !Number.isSafeInteger(snapshot.trainPercent) ||
    snapshot.trainPercent < 50 ||
    snapshot.trainPercent > 90 ||
    !Number.isSafeInteger(snapshot.folds) ||
    snapshot.folds < 2 ||
    snapshot.folds > 10 ||
    typeof snapshot.optimized !== 'boolean' ||
    !Number.isSafeInteger(snapshot.trades) ||
    snapshot.trades < 0 ||
    snapshot.trades > 10000 ||
    ![snapshot.returnPercent, snapshot.drawdownPercent].every(
      (value) => typeof value === 'string' && value.length <= 100 && /^-?(0|[1-9]\d*)(\.\d+)?$/.test(value)
    ) ||
    new FPNumber(snapshot.drawdownPercent, 36).lt(new FPNumber('0')) ||
    new FPNumber(snapshot.drawdownPercent, 36).gt(new FPNumber('100'))
  )
    throw new Error('bots.errors.config');
  if (snapshot.networkFeeXor !== undefined) toCodec(snapshot.networkFeeXor, XOR.decimals);
  if (snapshot.swapFeePercent !== undefined) percent(snapshot.swapFeePercent, '10');
  if (snapshot.sellNetworkFeeXor !== undefined) toCodec(snapshot.sellNetworkFeeXor, XOR.decimals);
  if (snapshot.sellSwapFeePercent !== undefined) percent(snapshot.sellSwapFeePercent, '10');
  if (snapshot.priceImpactPercent !== undefined) percent(snapshot.priceImpactPercent);
  if (snapshot.sellPriceImpactPercent !== undefined) percent(snapshot.sellPriceImpactPercent);
  const qualification = snapshot.qualification;
  if (qualification !== undefined) {
    if (
      !qualification ||
      typeof qualification !== 'object' ||
      snapshot.source !== 'historical' ||
      snapshot.validation !== 'holdout' ||
      snapshot.coverage !== 1 ||
      !Number.isSafeInteger(qualification.candidates) ||
      qualification.candidates < 1 ||
      qualification.candidates > 12 ||
      ![qualification.startAt, qualification.endAt].every(Number.isSafeInteger) ||
      qualification.startAt <= snapshot.startAt ||
      qualification.startAt >= qualification.endAt ||
      qualification.endAt > snapshot.endAt ||
      qualification.coverage !== 1 ||
      !Number.isSafeInteger(qualification.trades) ||
      qualification.trades < (goalEpisodes ? 1 : 5) ||
      qualification.trades > 10000 ||
      ![qualification.returnPercent, qualification.drawdownPercent].every(
        (value) => typeof value === 'string' && value.length <= 100 && /^(0|[1-9]\d*)(\.\d{1,36})?$/.test(value)
      ) ||
      !new FPNumber(qualification.returnPercent, 36).gt(new FPNumber('0')) ||
      new FPNumber(qualification.drawdownPercent, 36).gt(new FPNumber('100'))
    )
      throw new Error('bots.errors.config');
  }
  const observation = snapshot.feeObservation;
  if (observation !== undefined) {
    if (!observation || typeof observation !== 'object') throw new Error('bots.errors.config');
    if (
      !Number.isSafeInteger(observation.blockNumber) ||
      observation.blockNumber < 0 ||
      !Number.isSafeInteger(observation.queriedAt) ||
      observation.queriedAt < 0 ||
      observation.queriedAt > snapshot.testedAt ||
      (observation.finalizedAt !== undefined &&
        (!Number.isSafeInteger(observation.finalizedAt) ||
          observation.finalizedAt <= 0 ||
          observation.finalizedAt > observation.queriedAt + 30_000)) ||
      !/^0x[0-9a-f]{64}$/i.test(observation.blockHash) ||
      !/^0x[0-9a-f]{64}$/i.test(observation.genesisHash)
    )
      throw new Error('bots.errors.config');
    try {
      const endpoint = new URL(observation.endpoint);
      if (
        !['https:', 'wss:'].includes(endpoint.protocol) ||
        endpoint.username ||
        endpoint.password ||
        endpoint.search ||
        endpoint.hash
      )
        throw new Error('bots.errors.config');
    } catch {
      throw new Error('bots.errors.config');
    }
    if (!codec(toCodec(observation.amountIn, 36)) || !codec(toCodec(observation.sellAmountIn, 36)))
      throw new Error('bots.errors.config');
  }
  return {
    version: 1,
    source: snapshot.source,
    testedAt: snapshot.testedAt,
    startAt: snapshot.startAt,
    endAt: snapshot.endAt,
    coverage: snapshot.coverage,
    validation: snapshot.validation,
    trainPercent: snapshot.trainPercent,
    folds: snapshot.folds,
    optimized: snapshot.optimized,
    returnPercent: snapshot.returnPercent,
    drawdownPercent: snapshot.drawdownPercent,
    trades: snapshot.trades,
    ...(goalEpisodes ? { goalEpisodes } : {}),
    ...(snapshot.valuationAsset !== undefined ? { valuationAsset: snapshot.valuationAsset } : {}),
    ...(qualification
      ? {
          qualification: {
            candidates: qualification.candidates,
            startAt: qualification.startAt,
            endAt: qualification.endAt,
            returnPercent: qualification.returnPercent,
            drawdownPercent: qualification.drawdownPercent,
            trades: qualification.trades,
            coverage: qualification.coverage,
          },
        }
      : {}),
    ...(snapshot.networkFeeXor !== undefined ? { networkFeeXor: snapshot.networkFeeXor } : {}),
    ...(snapshot.swapFeePercent !== undefined ? { swapFeePercent: snapshot.swapFeePercent } : {}),
    ...(snapshot.sellNetworkFeeXor !== undefined ? { sellNetworkFeeXor: snapshot.sellNetworkFeeXor } : {}),
    ...(snapshot.sellSwapFeePercent !== undefined ? { sellSwapFeePercent: snapshot.sellSwapFeePercent } : {}),
    ...(snapshot.priceImpactPercent !== undefined ? { priceImpactPercent: snapshot.priceImpactPercent } : {}),
    ...(snapshot.sellPriceImpactPercent !== undefined
      ? { sellPriceImpactPercent: snapshot.sellPriceImpactPercent }
      : {}),
    ...(observation
      ? {
          feeObservation: {
            blockNumber: observation.blockNumber,
            blockHash: observation.blockHash,
            genesisHash: observation.genesisHash,
            endpoint: observation.endpoint,
            queriedAt: observation.queriedAt,
            ...(observation.finalizedAt !== undefined ? { finalizedAt: observation.finalizedAt } : {}),
            amountIn: observation.amountIn,
            sellAmountIn: observation.sellAmountIn,
          },
        }
      : {}),
  };
}

/** Build a credential-free bot definition; every new bot starts with virtual paper capital. */
export function createBotDefinition(draft: BotDraft, assets: BotAsset[], now: number): BotDefinition {
  const assetIn = assets.find((asset) => asset.address === draft.assetInAddress);
  const assetOut = assets.find((asset) => asset.address === draft.assetOutAddress);
  if (
    !assetIn ||
    !assetOut ||
    assetIn.address === assetOut.address ||
    !draft.name.trim() ||
    draft.name.length > 80 ||
    !['dca', 'threshold', 'sma', 'ai'].includes(draft.strategyKind)
  )
    throw new Error('bots.errors.config');
  const allocation = toCodec(draft.allocation, assetIn.decimals);
  const fee = toCodec(draft.feeBudget, XOR.decimals);
  if (!codec(allocation) || !codec(fee)) throw new Error('bots.errors.amount');
  const initial = { [assetIn.address]: allocation, [assetOut.address]: '0' };
  initial[XOR.address] = addCodec(initial[XOR.address] ?? '0', fee);
  const amount = (codec(allocation) / 10n).toString();
  return {
    version: 1,
    id: crypto.randomUUID(),
    name: draft.name.trim(),
    mode: 'paper',
    status: 'idle',
    account: 'paper',
    network: 'paper',
    assetIn: cleanAsset(assetIn),
    assetOut: cleanAsset(assetOut),
    strategy: {
      kind: draft.goal ? 'ai' : draft.strategyKind,
      amount: fromCodec(codec(amount) ? amount : allocation, assetIn.decimals),
      intervalMs: 6_000,
      threshold: '1',
      direction: 'below',
      fastWindow: 5,
      slowWindow: 20,
      prompt: '',
    },
    policy: {
      maxTradeCodec: { [assetIn.address]: allocation, [assetOut.address]: toCodec('1', assetOut.decimals) },
      slippagePercent: '0.5',
      maxPriceImpactPercent: '3',
      feeAsset: cleanAsset(XOR),
      feeBudgetCodec: fee,
      sessionDurationMs: 3_600_000,
    },
    portfolio: { initial: copy(initial), holdings: copy(initial), feesPaidCodec: '0', trades: 0 },
    state: { lastEvaluatedAt: 0, lastTradeAt: 0 },
    provider: draft.goal ? 'jev' : 'openai',
    model: draft.goal ? 'jev-latest' : '',
    endpoint: '',
    createdAt: now,
    sessionExpiresAt: 0,
    activity: [],
    equity: [],
    apiUsage: { inputTokens: 0, outputTokens: 0, requests: 0 },
    ...(draft.goal ? { goal: copyBotGoal(draft.goal) } : {}),
  };
}

/** Reset execution state while retaining the tested deterministic strategy and input-token policy. */
export function createPaperBotFromTemplate(template: BotDefinition, assets: BotAsset[], now: number): BotDefinition {
  assertLegacyGoalRecords(template);
  if (template.mode !== 'paper') throw new Error('bots.errors.config');
  if (template.strategy.positionMode !== undefined) validateStrategy(template);
  const assetIn = assets.find((asset) => asset.address === template.assetIn.address);
  const assetOut = assets.find((asset) => asset.address === template.assetOut.address);
  if (
    !assetIn ||
    !assetOut ||
    assetIn.decimals !== template.assetIn.decimals ||
    assetOut.decimals !== template.assetOut.decimals ||
    template.policy.feeAsset.address !== XOR.address ||
    template.policy.feeAsset.decimals !== XOR.decimals
  )
    throw new Error('bots.errors.config');
  const initial = codec(template.portfolio.initial[assetIn.address] ?? '0');
  const fee = codec(template.policy.feeBudgetCodec);
  const allocation = initial - (assetIn.address === XOR.address ? fee : 0n);
  if (allocation <= 0n) throw new Error('bots.errors.amount');
  const bot = createBotDefinition(
    {
      name: template.name,
      assetInAddress: assetIn.address,
      assetOutAddress: template.assetOut.address,
      allocation: fromCodec(allocation.toString(), assetIn.decimals),
      feeBudget: fromCodec(fee.toString(), XOR.decimals),
      strategyKind: template.strategy.kind === 'rules' ? 'dca' : template.strategy.kind,
    },
    assets,
    now
  );
  bot.strategy = copyStrategyConfig({ ...template.strategy, prompt: '' });
  bot.policy.maxTradeCodec[bot.assetIn.address] = template.policy.maxTradeCodec[bot.assetIn.address];
  bot.policy.maxTradeCodec[bot.assetOut.address] = template.policy.maxTradeCodec[bot.assetOut.address];
  bot.policy.slippagePercent = template.policy.slippagePercent;
  bot.policy.maxPriceImpactPercent = template.policy.maxPriceImpactPercent;
  if (template.goal) bot.goal = copyBotGoal(template.goal);
  validateBotDefinition(bot);
  return bot;
}

/** Live spend fields must match the completed study's exact token units and fee reserve. */
export function checkedStudiedDiscoveryLimits(
  bot: BotDefinition,
  values: { allocation: string; orderLimit: string; feeBudgetXor: string }
): { allocation: string; orderLimit: string; fee: string } {
  const allocation = toCodec(values.allocation, bot.assetIn.decimals);
  const orderLimit = toCodec(values.orderLimit, bot.assetIn.decimals);
  const fee = toCodec(values.feeBudgetXor, XOR.decimals);
  const studiedFee = codec(bot.policy.feeBudgetCodec);
  const studiedAllocation =
    codec(bot.portfolio.initial[bot.assetIn.address] ?? '0') - (bot.assetIn.address === XOR.address ? studiedFee : 0n);
  if (
    studiedAllocation <= 0n ||
    codec(allocation) !== studiedAllocation ||
    codec(orderLimit) !== codec(bot.policy.maxTradeCodec[bot.assetIn.address] ?? '0') ||
    codec(fee) !== studiedFee
  )
    throw new Error('bots.errors.research');
  return { allocation, orderLimit, fee };
}

/** Validate settings before storage or consent; models cannot alter this path. */
export function validateBotDefinition(bot: BotDefinition): void {
  assertLegacyGoalRecords(bot);
  validatePolicy(bot);
  validateBotGoalState(bot);
  if (bot.research) {
    copyResearchSnapshot(bot.research, bot.createdAt);
    const evidence = validateGoalResearchSnapshot(bot.research);
    if (evidence) assertGoalResearchBinding(bot, evidence);
  }
  const s = bot.strategy;
  if (
    !bot.name.trim() ||
    bot.name.length > 80 ||
    !['paper', 'live'].includes(bot.mode) ||
    !['openai', 'claude', 'custom', 'jev'].includes(bot.provider) ||
    !['dca', 'threshold', 'sma', 'ai', 'rules'].includes(s.kind) ||
    !['above', 'below'].includes(s.direction) ||
    !Number.isSafeInteger(s.intervalMs) ||
    s.intervalMs < 6_000 ||
    s.intervalMs > 2_592_000_000 ||
    !Number.isInteger(s.fastWindow) ||
    !Number.isInteger(s.slowWindow) ||
    s.fastWindow < 2 ||
    s.slowWindow <= s.fastWindow ||
    s.slowWindow > 200 ||
    s.prompt.length > 2000 ||
    bot.model.length > 120 ||
    bot.endpoint.length > 2048
  )
    throw new Error('bots.errors.config');
  if (s.positionMode !== undefined) validateStrategy(bot);
  else copyStrategyConfig(s);
  if (!codec(toCodec(s.amount, bot.assetIn.decimals))) throw new Error('bots.errors.amount');
  // Composed rules have their own validated thresholds; the unused legacy carrier can be empty.
  const threshold = s.kind === 'rules' && s.threshold === '' ? '0' : toCodec(s.threshold, 36);
  if (s.kind === 'threshold' && threshold === '0') throw new Error('bots.errors.amount');
  percent(bot.policy.slippagePercent, '10');
  if (new FPNumber(bot.policy.slippagePercent).lt(new FPNumber('0.01'))) throw new Error('bots.errors.policy');
  for (const [address, value] of Object.entries(bot.portfolio.holdings)) {
    if (![bot.assetIn.address, bot.assetOut.address, bot.policy.feeAsset.address].includes(address))
      throw new Error('bots.errors.config');
    codec(value);
  }
}

/** A quote target needs both network fees and sell costs for marking its remaining position. */
function requireTargetFees(strategy: StrategyConfig, research?: BotResearchSnapshot): void {
  if (
    strategy.exitFloor === 'quote-target' &&
    (research?.networkFeeXor === undefined ||
      research.sellNetworkFeeXor === undefined ||
      research.sellPriceImpactPercent === undefined ||
      research.sellSwapFeePercent === undefined ||
      (isDynamicPolicy(strategy.quotePolicy) && research.feeObservation?.amountIn !== strategy.amount))
  )
    throw new Error('bots.errors.quote');
}

/** Coordinate the feature. Only bot IDs explicitly started in this tab can ever execute. */
export function createBotTradingController(deps: ControllerDependencies) {
  const goalReviews = new Map<
    string,
    {
      review: GoalApplicationReview | GoalApplicationExistingReview;
      summary: GoalApplicationQualification;
      identity: string;
    }
  >();
  const bots = ref<BotDefinition[]>([]);
  const selectedId = ref('');
  const assets = ref<BotAsset[]>(deps.eligibleAssets ? [] : KnownAssets.map(cleanAsset));
  /** Public eligibility status only; failure retains the catalog and the existing 30s automatic retry. */
  const assetsLoading = ref(false);
  const assetsError = ref('');
  const assetsLoaded = ref(false);
  const loading = ref(false);
  const busy = ref(false);
  const error = ref('');
  const chartCandles = ref<BotCandle[]>([]);
  const backtestResult = ref<BacktestResult | null>(null);
  const providerConnectedIds = ref<string[]>([]);
  const discoveryCampaigns = ref<DiscoveryCampaign[]>([]);
  const discoveryCampaignReviews = new Map<string, DiscoveryCampaignReview & { identity: string }>();
  const discoveryReviewHistory = createPlaygroundHistoryLoader();
  const campaignStorage = (): DiscoveryCampaignStorage => {
    if (
      !deps.storage.createCampaign ||
      !deps.storage.listCampaigns ||
      !deps.storage.grantCampaign ||
      !deps.storage.pauseCampaign ||
      !deps.storage.closeCampaign ||
      !deps.storage.recordCampaignMark
    )
      throw new Error('bots.errors.storage');
    return deps.storage as DiscoveryCampaignStorage;
  };
  const campaignMark = async (members: BotDefinition[], includeCapital = true): Promise<DiscoveryCampaignMark> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        readFinalizedDiscoveryCampaignMark(members, deps.now(), includeCapital),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('bots.errors.stale')), 25_000);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
  const status = ref(deps.agent.status());
  const sessions = new Set<string>();
  const goalIds = new Set<string>();
  const goalSessions = new Set<string>();
  const pendingStarts = new Set<string>();
  /** Cross-tab run locks held for this tab's sessions and pending starts. */
  const runLocks = new Map<string, () => void>();
  let continuingRuns = false;
  const sessionVersions = new Map<string, number>();
  /** The AI connections of this tab, with what the stored bot named when it was connected: see `providerOf`. */
  const providers = new Map<string, { client: BotAiClient; names: string }>();
  const histories = new Map<string, { loadedAt: number; history: BotHistory; contiguousCloses?: number }>();
  const observations = new Map<string, BotCandle[]>();
  // Session-local scheduling evidence never changes stored execution/receipt timestamps.
  // `awaiting` is the trade count before an order that was sent but is not final yet.
  const cadence = new Map<string, { evaluated?: number; filled?: number; checkedAt?: number; awaiting?: number }>();
  // When each running session last quoted and recorded its value.
  const valuedAt = new Map<string, number>();
  type PendingCheck = { at: number; failures: Map<string, OrderRejected> };
  // Last reconciliation of each account's pending orders, with failures their owners have not reported yet.
  const pendingChecks = new Map<string, PendingCheck>();
  /** The check that an account has in progress. A start can begin during a tick: then both wait for the same one. */
  const checksInProgress = new Map<string, Promise<PendingCheck>>();
  /** Runs of failed ledger reads, by list: when each run began, when a read failed last, and how many failed. */
  const unreadRuns = new Map<string, { first: number; last: number; count: number }>();
  /** Turns in a row of a bot's run that ended at a ledger read without an answer: see `noteUnreadTurn`. */
  const unreadTurns = shallowReactive(new Map<string, { first: number; last: number }>());
  /**
   * Bots that this tab must not continue by itself, because a decision about them could not be stored and their
   * record may still read `running`. `continueRuns` tries again to store it. A manual Start or Continue replaces
   * what was held when it began, and Delete ends it. This is kept in memory only: it is gone after a reload, and
   * other tabs do not know it.
   */
  const held = new Map<string, HeldDecision>();
  /**
   * What the last price of a bot showed of its drawdown goal, where that was a new peak: see `observe`. The next check
   * of the goal stores it, whatever kept the ledger from it before: a fall is measured from every peak that was seen.
   * It is dropped by the first check that finds the record with that peak, a higher one, or another run of the goal.
   */
  const unstoredPeaks = new Map<string, BotGoalState>();
  // Runs that the scheduler ended itself in the bot's current turn, with the session version it left behind.
  const endedByTick = new Map<string, number>();
  let latestFinalizedBlock: number | undefined;
  const nodeContext = () => {
    const node = deps.agent.status().node;
    return JSON.stringify([node.connected, node.genesisHash, node.endpoint, node.runtimeSpecVersion]);
  };
  let cachedContext = nodeContext();
  const syncContext = (startingId?: string) => {
    const next = nodeContext();
    if (next !== cachedContext) {
      cachedContext = next;
      histories.clear();
      observations.clear();
      cadence.clear();
      latestFinalizedBlock = undefined;
      chartCandles.value = [];
      backtestResult.value = null;
      // The explicit start may establish a previously disconnected node. Other sessions still revoke.
      const pending = startingId ? pendingStarts.delete(startingId) : false;
      pauseAll();
      if (pending && startingId) pendingStarts.add(startingId);
    }
    return next;
  };
  const assertContext = (context: string) => {
    if (nodeContext() !== context) throw new Error('bots.errors.network');
  };
  let initialized = false;
  let initializing: Promise<void> | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  let ticking = false;
  let blockQueued = false;
  let queuedBlock: number | undefined;
  let unsubscribeBlocks: (() => void) | undefined;
  let blockSubscriptionContext = '';
  let subscriptionVersion = 0;
  let subscribing = false;
  let assetsAt = 0;
  let lastTick = deps.now();
  /** How many sleeps `markAwake` has recorded. A start that spans one is refused, whoever noticed the sleep. */
  let sleepsRecorded = 0;
  /** How often this page lost its connection or was closed. A campaign start compares it, as `sleepsRecorded`. */
  let interruptions = 0;
  /**
   * When the running tick last completed a step. Between ticks: since when an operation of the page has kept ticks from
   * the bots that run here, otherwise undefined. Unlike `lastTick` no sign of life.
   */
  let progressAt: number | undefined;
  /** The bots waited that long, for `NO_PROGRESS_MS`. Only a warning: nothing is ended or repeated. */
  const noProgress = ref(false);
  let disposed = false;
  const selectedBot = computed(() => bots.value.find((bot) => bot.id === selectedId.value) ?? null);
  const walletConnected = computed(() => status.value.wallet.connected);
  const externalWallet = computed(() => {
    void status.value;
    return deps.isExternal();
  });
  const walletAddress = computed(() => (status.value.wallet.connected ? status.value.wallet.address : ''));
  const sessionActiveIds = ref<string[]>([]);
  const syncActiveIds = () => {
    for (const id of goalSessions) if (!deps.goalRuntime?.active(id)) goalSessions.delete(id);
    sessionActiveIds.value = [...sessions, ...goalSessions];
    if (!sessions.size) noProgress.value = false;
  };
  /** Whether this tab already runs the bot, or is starting it. */
  const runsHere = (id: string) => sessions.has(id) || goalSessions.has(id) || pendingStarts.has(id);
  /** The running tick completed a step. Called outside a tick it only withdraws the warning. */
  const noteProgress = () => {
    if (ticking) progressAt = deps.now();
    noProgress.value = false;
  };
  /** Wait for a read of the tick and note its answer. */
  const noted = async <T>(read: Promise<T>): Promise<T> => {
    const answer = await read;
    noteProgress();
    return answer;
  };
  const rememberGoal = (bot: BotDefinition) => {
    if (hasGoalExecutionMarker(bot)) goalIds.add(bot.id);
    return bot;
  };
  const isGoalId = (id: string) =>
    goalIds.has(id) || bots.value.some((bot) => bot.id === id && hasGoalExecutionMarker(bot));
  /** Public account/network identity binds the review to the wallet that will sign. */
  const readConnectionIdentity = () => {
    const current = deps.agent.status();
    return JSON.stringify([
      current.wallet.connected,
      current.wallet.address,
      current.wallet.source,
      current.node.connected,
      current.node.genesisHash,
      current.node.endpoint,
      current.node.runtimeSpecVersion,
    ]);
  };
  const connectionIdentity = computed(() => {
    void status.value;
    return readConnectionIdentity();
  });
  interface LiveReview {
    bot: BotDefinition;
    identity: string;
    denomination: NonNullable<BotHistory['identity']>;
    expiresAt: number;
  }
  const liveReviews = new Map<string, LiveReview>();
  /** A live review is valid only while its original finalized denomination still applies. */
  const assertReviewDenomination = async (denomination: NonNullable<BotHistory['identity']>) => {
    if (!deps.identity || !denomination || !/^[1-9]\d{0,119}$/.test(denomination.denominator))
      throw new Error('bots.errors.denomination');
    const current = await deps.identity();
    current.assertCurrent();
    if (current.genesisHash !== denomination.genesisHash || current.currentDenominator !== denomination.denominator)
      throw new Error('bots.errors.denomination');
  };

  const setError = (failure: unknown) => {
    const message = failure instanceof Error ? failure.message : '';
    error.value =
      message === CAMPAIGN_MEMBER || /^bots\.(errors|events)\.[a-zA-Z]+$/.test(message)
        ? message
        : 'bots.errors.operation';
  };
  /**
   * Read a ledger list for a bot's turn. A read that fails says nothing about the bot: it throws `LedgerUnread`, and
   * the turn ends without storing anything. The failure itself is thrown once the list stays unreadable: from the
   * `ORDER_READ_ATTEMPTS`th failure of a run that began at least `PENDING_RECONCILE_MS` ago. A read that succeeds
   * ends the run, and so does a gap of more than `UNREAD_GAP_MS` or a clock that was set back.
   */
  const readLedger = async <T>(key: string, read: () => Promise<T>): Promise<T> => {
    try {
      const answer = await read();
      unreadRuns.delete(key);
      return answer;
    } catch (failure) {
      const now = deps.now();
      const previous = unreadRuns.get(key);
      const run =
        previous && now >= previous.last && now - previous.last <= UNREAD_GAP_MS
          ? { ...previous, last: now, count: previous.count + 1 }
          : { first: now, last: now, count: 1 };
      unreadRuns.set(key, run);
      if (run.count >= ORDER_READ_ATTEMPTS && now - run.first >= PENDING_RECONCILE_MS) throw failure;
      throw new LedgerUnread(faultReason(failure), { cause: failure });
    }
  };
  /** Pass over a list that could not be read just now. Any other failure is thrown again. */
  const passUnread = (failure: unknown): undefined => {
    if (!(failure instanceof LedgerUnread)) throw failure;
  };
  /**
   * A turn of this bot ended because the ledger did not answer. One read that fails in every tick, while others
   * succeed, never makes a run of failures in `readLedger`, and the bot does nothing without a word. So such turns are
   * timed as well, with the same rules for a gap and for a clock that was set back, and only for a warning.
   */
  const noteUnreadTurn = (id: string) => {
    const now = deps.now();
    const run = unreadTurns.get(id);
    const goesOn = run && now >= run.last && now - run.last <= UNREAD_GAP_MS;
    unreadTurns.set(id, { first: goesOn ? run.first : now, last: now });
  };
  /** Whether the turns of a bot have ended that way for `NO_PROGRESS_MS`. With the gap rule that takes at least four. */
  const turnsUnread = computed(() => [...unreadTurns.values()].some((run) => run.last - run.first >= NO_PROGRESS_MS));
  /** Every bot as stored. A successful read ends the run of failures of this list, wherever it was made. */
  const listBots = async (): Promise<BotDefinition[]> => {
    const stored = await deps.storage.listBots();
    unreadRuns.delete(BOT_LIST);
    return stored;
  };
  const refresh = async () => {
    bots.value = (await listBots()).map(rememberGoal);
    discoveryCampaigns.value = deps.storage.listCampaigns ? await deps.storage.listCampaigns() : [];
    syncActiveIds();
  };
  const pick = (stored: BotDefinition[], id: string) => {
    const bot = stored.find((item) => item.id === id);
    if (!bot) throw new Error('bots.errors.config');
    return rememberGoal(bot);
  };
  const find = async (id: string) => pick(await listBots(), id);
  /** The bot's record in its own turn: see `readLedger`. A bot that is gone is an answer, not a failed read. */
  const findInTurn = async (id: string) => pick(await readLedger(BOT_LIST, listBots), id);
  /**
   * The bot's record at a read that follows a use which the next tick cannot repeat: an hourly close that the ledger
   * already holds as consumed, a paid answer of a provider, or a price that a goal has yet to be checked against.
   * Ending the turn there without a word would lose the signal, ask and pay again, or miss a limit that the price
   * crossed only then. So the read is tried once more at once, and a second failure is thrown as it is: it flags the
   * bot like any failure of its turn, and the user is told.
   */
  const findAfterUse = async (id: string) => pick(await listBots().catch(listBots), id);
  /**
   * The bot's record after its price was read. A goal has yet to be checked against that price, so with a goal the
   * read is tried once more at once. If that fails too, only a price that ends the goal flags the bot. Any other one
   * ends the turn as `findInTurn` does, and the next observation replaces what the goal keeps of a price. What must
   * not get lost of it, `observe` has noted.
   */
  const findAfterPrice = async (bot: BotDefinition) => {
    if (!bot.goal) return findInTurn(bot.id);
    const stored = await listBots()
      .catch(() => readLedger(BOT_LIST, listBots))
      .catch((failure) => {
        throw failure instanceof LedgerUnread && held.get(bot.id)?.ended ? failure.cause : failure;
      });
    return pick(stored, bot.id);
  };
  /**
   * Save a paper bot only while its stored record has the control state that this work began with. Throws
   * `DecidedElsewhere` when the ledger refuses because that has changed. A record that still has it was refused for
   * another reason, which is thrown as it is, and so is a refusal whose cause cannot be read, also not the second time.
   * A ledger that knows nothing of `expected` saves as before.
   */
  const savePaper = async (bot: BotDefinition, expected: BotControl, reviewed?: BotDefinition): Promise<void> => {
    try {
      await deps.storage.saveBot(bot, { expected, reviewed });
    } catch (failure) {
      if (!(failure instanceof Error) || failure.message !== 'bots.errors.stale') throw failure;
      const records = await listBots()
        .catch(listBots)
        .catch(() => {
          throw failure;
        });
      const stored = records.find((item) => item.id === bot.id);
      if (hasControl(stored, expected)) throw failure;
      throw new DecidedElsewhere(failure.message);
    }
  };
  /** Count the usage of one answer into these counters. */
  const countUsage = (counters: BotDefinition['apiUsage'], usage: BotDefinition['apiUsage']) => {
    counters.requests += usage.requests;
    counters.inputTokens += usage.inputTokens;
    counters.outputTokens += usage.outputTokens;
  };
  /** Count a cost into a fresh record that is saved whole next. Its time counts only for a run that is still open. */
  const addCost = (bot: BotDefinition, { usage, evaluatedAt }: AnswerCost) => {
    countUsage(bot.apiUsage, usage);
    if (evaluatedAt !== undefined && bot.status === 'running') bot.state.lastEvaluatedAt = evaluatedAt;
  };
  /**
   * Add what a paid answer cost to the stored record. Nothing else of the record is written. False when the bot is no
   * longer stored. A ledger without `addUsage` gets the sum in a fresh record, saved whole.
   */
  const storeCost = async (id: string, cost: AnswerCost): Promise<boolean> => {
    if (deps.storage.addUsage) return deps.storage.addUsage(id, cost.usage, { evaluatedAt: cost.evaluatedAt });
    const bot = (await listBots()).find((item) => item.id === id);
    if (!bot) return false;
    // A run that has ended keeps its end and still gets the cost, so this names the state just read.
    const control = controlOf(bot);
    addCost(bot, cost);
    await (bot.mode === 'paper' ? savePaper(bot, control) : deps.storage.saveBot(bot));
    return true;
  };
  /** Give up the AI connection of a bot in this tab. */
  const disconnectProvider = (id: string) => {
    providers.get(id)?.client.disconnect();
    providers.delete(id);
    providerConnectedIds.value = [...providers.keys()];
  };
  /**
   * The AI connection of this stored bot. Another tab can stop the bot and choose another provider, model or endpoint,
   * and the client here keeps the ones that it was made with. It is not asked then, but given up: the page offers to
   * connect again only without one.
   */
  const providerOf = (bot: BotDefinition): BotAiClient => {
    const connection = providers.get(bot.id);
    if (connection?.names === providerNames(bot)) return connection.client;
    if (connection) disconnectProvider(bot.id);
    throw new Error('bots.errors.provider');
  };
  const event = (bot: BotDefinition, message: string, kind: 'status' | 'error' | 'hold' | 'trade' = 'status') => {
    const latest = bot.activity[0];
    // A repeated hold refreshes its entry, so days of quiet evaluations cannot push trades out of the bounded log.
    if (kind === 'hold' && latest?.kind === 'hold' && latest.message === message) {
      latest.timestamp = deps.now();
      return;
    }
    // A status entry never sorts below an older one, also after the clock was set back: the newest one tells who
    // paused the bot.
    const timestamp = kind === 'status' ? nextStatusTime(bot.activity, deps.now()) : deps.now();
    bot.activity.unshift({ id: crypto.randomUUID(), timestamp, kind, message });
    bot.activity = boundActivity(bot.activity);
  };
  /** Forget when the scheduler last worked on a bot. The next run then takes its cooldown from the ledger. */
  const forgetClocks = (id: string) => {
    cadence.delete(id);
    valuedAt.delete(id);
    unreadTurns.delete(id);
  };
  /** End a session. `keepVersion` leaves a pause or stop of the user that is still saving its result in force. */
  const revoke = (id: string, keepVersion = false): Promise<void> => {
    sessions.delete(id);
    goalSessions.delete(id);
    runLocks.get(id)?.();
    runLocks.delete(id);
    forgetClocks(id);
    if (!keepVersion) sessionVersions.set(id, (sessionVersions.get(id) ?? 0) + 1);
    syncActiveIds();
    let stopped: Promise<void>;
    try {
      if (isGoalId(id)) {
        if (deps.goalRuntime) stopped = deps.goalRuntime.stop(id);
        else {
          const goals = (deps.storage as Partial<GoalEnabledBotStorage>).goals;
          if (!goals) throw new Error('bots.errors.storage');
          // Stopping needs no qualification producer; retain the funded ledger and unresolved facts.
          stopped = find(id).then(async (stored) => {
            const bot = readGoalExecutionBot(stored);
            await goals.pause({
              botId: id,
              expected: { goalId: bot.goalExecution.goalId, controlRevision: bot.goalControl.revision },
            });
          });
        }
      } else stopped = Promise.resolve(deps.live.stop(id));
    } catch (failure) {
      stopped = Promise.reject(failure);
    }
    // Event cleanup and legacy call sites may be fire-and-forget; user controls still await this promise.
    void stopped.catch(setError);
    return stopped;
  };
  /** End a run in the bot's own turn. If the write that follows fails, the tick knows that nobody else says why. */
  const endOwnRun = (id: string) => {
    void revoke(id);
    endedByTick.set(id, sessionVersions.get(id)!);
  };
  /**
   * Record a fault of a live bot's own, whatever ended its run. `flagBotRecord` holds the rules: only an open run or
   * a pause by the session becomes `attention`, and the reason is logged once. Storage does it in one transaction.
   * Without that method, or when it fails, the same rules are applied to a fresh read, which is then saved. Shows the
   * reason on the page, unless the ledger had nothing to add. Returns what was stored: nothing for `unchanged`, such
   * as an order that is finished or a reason already logged, and nothing for `failed`, when storage did not work.
   * A cost that the ledger has not taken yet goes along with the flag, or with a record that is saved whole instead.
   */
  const flagFault = async (
    id: string,
    failure: unknown,
    options: BotFlagOptions = {},
    unstored?: AnswerCost
  ): Promise<BotFlagResult | 'failed'> => {
    const reason = faultReason(failure);
    const byHand = async () => {
      const ledger = {
        bots: await deps.storage.listBots(),
        orders: options.pendingOrderId === undefined ? [] : await deps.storage.listOrders(id),
      };
      const bot = ledger.bots.find((item) => item.id === id);
      // Before the flag, which ends the run in this record.
      if (bot && unstored) addCost(bot, unstored);
      const result = flagBotRecord(ledger, id, reason, options);
      if (result !== 'unchanged') await deps.storage.saveBot(bot!);
      return result;
    };
    try {
      const flag = unstored ? { ...options, cost: unstored } : options;
      const result = await (deps.storage.flagBot?.(id, reason, flag).catch(byHand) ?? byHand());
      if (result !== 'unchanged') setError(failure);
      return result;
    } catch {
      setError(failure);
      return 'failed';
    }
  };
  /** Keep this tab from continuing the bot until the decision is stored. A pause and a fault are kept side by side. */
  const hold = (id: string, decision: HeldDecision) => {
    held.set(id, { ...held.get(id), ...decision });
  };
  /** This part of what was held is stored, or the record no longer allows it. The stored record decides again. */
  const release = (id: string, part: keyof HeldDecision) => {
    const rest = { ...held.get(id) };
    delete rest[part];
    if (rest.pause || rest.fault || rest.ended) held.set(id, rest);
    else held.delete(id);
  };
  /** Record a fault in the bot's own turn, as `flagFault` does. One that could not be stored is held in this tab. */
  const raiseFault = async (id: string, failure: unknown, options: BotFlagOptions = {}, unstored?: AnswerCost) => {
    const result = await flagFault(id, failure, options, unstored);
    if (result === 'failed') {
      hold(id, { fault: { failure, options } });
      // The run may have been continued while the ledger was asked. The held fault ends that one as well.
      if (sessions.has(id)) void revoke(id);
    }
    return result;
  };
  let activeOperations = 0;
  const guard = async <T>(action: () => Promise<T>, interruption = false): Promise<T> => {
    if (busy.value && !interruption) throw new Error('bots.errors.busy');
    activeOperations++;
    busy.value = true;
    error.value = '';
    try {
      return await action();
    } catch (failure) {
      setError(failure);
      throw new Error(error.value);
    } finally {
      busy.value = --activeOperations > 0;
    }
  };
  /** Single-lot rules depend on a complete sequence of closed hourly pool marks. */
  const needsHourlyLotHistory = (bot: BotDefinition) =>
    isLiveSmart(bot) ||
    (bot.mode === 'paper' && bot.strategy.kind === 'rules' && bot.strategy.positionMode === 'round-trip');
  const history = async (bot: BotDefinition, force = false): Promise<BotHistory> => {
    assertLegacyGoalRecords(bot);
    const context = syncContext();
    if (bot.network !== 'paper' && bot.network !== deps.agent.status().node.genesisHash)
      throw new Error('bots.errors.network');
    let cached = histories.get(bot.id);
    const required = requiredSmartCloses(bot);
    // Returning to cash can increase the required window within the same hour.
    if (
      !cached ||
      force ||
      (cached.contiguousCloses !== undefined && cached.contiguousCloses < required) ||
      Math.floor(deps.now() / 3_600_000) !== Math.floor(cached.loadedAt / 3_600_000)
    ) {
      const days = Math.max(14, Math.ceil(required / 24));
      const goalEpisodes = bot.research && validateGoalResearchSnapshot(bot.research);
      cached = {
        loadedAt: deps.now(),
        history: await deps.history(bot, {
          days,
          interval: 'hour',
          // Rules decide on the exact same-block pool reserves their research used. Indexed USD
          // prices are gated separately and can be missing for a deep pool (ETH in October 2026).
          ...(goalEpisodes || bot.strategy.kind === 'rules' ? { basis: 'xor-pool' as const } : {}),
        }),
      };
      assertContext(context);
      if (
        isLiveSmart(bot) &&
        (cached.history.identity?.genesisHash !== bot.network ||
          cached.history.identity.denominator !== bot.smartDenominator)
      )
        throw new Error('bots.errors.denomination');
      if (goalEpisodes || needsHourlyLotHistory(bot)) {
        // A close may not yet be indexed. Keep the original evidence for goal
        // rejection, but let a round trip retry without consuming a signal.
        try {
          if (!cached.history.denominationVerified) throw new Error('bots.errors.denomination');
          const at = deps.now();
          const resumedSale = canResumePairSale(bot, cached.history.candles, at, cached.history.missing);
          cached.contiguousCloses = completedSignalCandles(cached.history, resumedSale ? 2 : required, at).length;
          histories.set(bot.id, cached);
        } catch {
          histories.delete(bot.id);
          if (!goalEpisodes) return { ...cached.history, candles: [] };
        }
      } else histories.set(bot.id, cached);
    }
    if (selectedId.value === bot.id) chartCandles.value = cached.history.candles;
    return cached.history;
  };
  const market = async (bot: BotDefinition) => {
    assertLegacyGoalRecords(bot);
    const context = syncContext();
    if (bot.network !== 'paper' && bot.network !== deps.agent.status().node.genesisHash)
      throw new Error('bots.errors.network');
    const candle = await deps.market(deps.agent, bot, deps.now());
    assertContext(context);
    const candles = [
      ...(observations.get(bot.id) ?? []).filter((point) => point.timestamp < candle.timestamp),
      candle,
    ].slice(-120);
    observations.set(bot.id, candles);
    if (selectedId.value === bot.id)
      chartCandles.value = [
        ...(histories.get(bot.id)?.history.candles ?? []).filter((point) => point.timestamp < candles[0].timestamp),
        ...candles,
      ];
    return { candle, candles };
  };
  /** A held lot needs a new sale plan whenever the current tick did not already request one. */
  const markHolding = async (bot: BotDefinition, held: bigint): Promise<LiquidationMark> => {
    try {
      const request = {
        assetIn: { address: bot.assetOut.address },
        assetOut: { address: bot.assetIn.address },
        amount: fromCodec(held.toString(), bot.assetOut.decimals),
        side: 'input' as const,
        slippageTolerance: bot.policy.slippagePercent,
        quoteTimeoutMs: 5000,
      };
      const plan = await deps.agent.planSwap(request);
      if (maySplitPlan(bot, plan, deps.agent.status().node, deps.now())) {
        const portion = partialInput(bot, plan.quote.priceImpact.replace(/^-/, ''));
        const amount = fromCodec(portion.toString(), bot.assetOut.decimals);
        const split = await deps.agent.planSwap({ ...request, amount });
        return paperLiquidation(bot, split, deps.agent.status().node, deps.now(), plan);
      }
      return paperLiquidation(bot, plan, deps.agent.status().node, deps.now());
    } catch {
      return liquidationMark(held);
    }
  };
  const addEquity = (bot: BotDefinition, candle?: BotCandle, mark?: LiquidationMark) => {
    const point = recordEquityPoint(bot, deps.now(), candle, undefined, mark);
    valuedAt.set(bot.id, point.timestamp);
    const spacing = equitySpacingMs(bot.policy.sessionDurationMs);
    const last = bot.equity.at(-1);
    // After the first point, each spacing window keeps only its latest valuation.
    if (bot.equity.length > 1 && last && Math.floor(last.timestamp / spacing) === Math.floor(point.timestamp / spacing))
      bot.equity[bot.equity.length - 1] = point;
    else bot.equity.push(point);
    // The first point anchors the displayed P&L, so it outlives the cap.
    if (bot.equity.length > EQUITY_POINTS) bot.equity = [bot.equity[0], ...bot.equity.slice(-(EQUITY_POINTS - 1))];
  };
  /** The hourly history cached for the current hour, or undefined when the next read would refresh it. */
  const currentHourHistory = (id: string, now: number): BotHistory | undefined => {
    const cached = histories.get(id);
    return cached && Math.floor(now / 3_600_000) === Math.floor(cached.loadedAt / 3_600_000)
      ? cached.history
      : undefined;
  };
  const campaignMarkAt = new Map<string, number>();
  /** A campaign clock advances only from newly observed canonical finalized state. */
  const recordActiveCampaignMarks = async (now: number): Promise<void> => {
    if (!deps.storage.listCampaigns || !deps.storage.recordCampaignMark) return;
    const ids = [
      ...new Set(
        [...sessions]
          .map((id) => bots.value.find((bot) => bot.id === id)?.discoveryCampaignId)
          .filter((id): id is string => Boolean(id))
      ),
    ];
    for (const id of ids) {
      if (now - (campaignMarkAt.get(id) ?? 0) < 20_000) continue;
      try {
        const campaign = (await deps.storage.listCampaigns()).find((item) => item.id === id);
        if (!campaign || campaign.status !== 'running') throw new Error('bots.errors.session');
        const auth = deps.agent.status();
        if (
          !auth.wallet.connected ||
          !sameBotAccount(auth.wallet.address, campaign.account) ||
          !auth.node.connected ||
          auth.node.genesisHash !== campaign.network ||
          deps.isExternal()
        )
          throw new Error('bots.errors.session');
        if (!campaign.grant || deps.now() >= campaign.grant.expiresAt) {
          await deps.live.stopCampaign(id);
          for (const botId of campaign.botIds) await revoke(botId);
          await refresh();
          continue;
        }
        if (
          (await deps.storage.listOrders()).some(
            (order) =>
              sameBotAccount(order.account, campaign.account) &&
              order.network === campaign.network &&
              pendingOrder(order)
          )
        )
          continue;
        const stored = await deps.storage.listBots();
        const members = campaign.botIds.map((botId) => stored.find((item) => item.id === botId));
        if (members.some((item) => !item)) throw new Error('bots.errors.storage');
        const portfolios = Object.fromEntries((members as BotDefinition[]).map((bot) => [bot.id, copy(bot.portfolio)]));
        const mark = await campaignMark(members as BotDefinition[], false);
        if (mark.blockNumber <= campaign.openingBlockNumber) continue;
        const updated = await deps.storage.recordCampaignMark(id, mark, portfolios);
        campaignMarkAt.set(id, now);
        discoveryCampaigns.value = await deps.storage.listCampaigns();
        for (const botId of campaign.botIds) {
          if (updated.status !== 'running' || updated.progress[botId]?.outcome !== 'active') await revoke(botId);
        }
        if (updated.status !== 'running') await deps.live.stopCampaign(id);
        await refresh();
      } catch (failure) {
        for (const botId of bots.value.filter((bot) => bot.discoveryCampaignId === id).map((bot) => bot.id))
          await revoke(botId);
        await deps.live.stopCampaign(id).catch(setError);
        await refresh().catch(setError);
        setError(failure);
      }
    }
  };

  /**
   * Store what a look at a bot's goal has found. One failed write must not cost a finished goal its result: it is tried
   * once more, and an end is held until the ledger has answered. False is an answer: this run of the goal is over by
   * now, and nothing is left to be stored.
   */
  const storeGoal = async (id: string, goal: BotGoal, state: BotGoalState): Promise<boolean> => {
    const ended = state.outcome !== 'active';
    const write = () => deps.storage.saveGoalProgress(id, goal, state);
    if (ended) hold(id, { ended: { goal, state } });
    const known = await write().catch(write);
    if (ended) release(id, 'ended');
    return known;
  };
  /**
   * A bot's price for its turn or its start, with a note of what the goal must not lose of it: a new peak, or the end.
   * It is made at once. A Pause, a lost connection or a read without an answer can come before `checkGoal`, which then
   * never sees this price, and the next one may be a better one.
   */
  const observe = async (bot: BotDefinition) => {
    const observation = await market(bot);
    const { goal } = bot;
    let seen: BotGoalState | undefined;
    try {
      seen = evaluateBotGoal(bot, deps.now(), observation.candle);
    } catch {
      /* `checkGoal` meets the same fault and raises it. */
    }
    if (goal && seen && seen.outcome !== 'active') hold(bot.id, { ended: { goal, state: seen } });
    else if (seen && raisesPeak(bot.goalState, seen)) unstoredPeaks.set(bot.id, seen);
    return observation;
  };
  /** Persist goal progress before requesting a decision; completed goals revoke authority without liquidation. */
  const checkGoal = async (bot: BotDefinition, candle?: BotCandle, persistActive = true): Promise<boolean> => {
    assertLegacyGoalRecords(bot);
    if (!bot.goal) return false;
    const previous = bot.goalState;
    const seen = unstoredPeaks.get(bot.id);
    // Together with the value it was seen at. Next to the older value of the record, it would read as a fall.
    if (seen && raisesPeak(bot.goalState, seen)) bot.goalState = { ...seen };
    else unstoredPeaks.delete(bot.id);
    const state = evaluateBotGoal(bot, deps.now(), candle);
    if (!state) return false;
    bot.goalState = state;
    const completed = state.outcome !== 'active';
    if (completed) {
      // Without a session here, a pause or stop by the user may still be saving its result. It stays in force.
      if (sessions.has(bot.id)) endOwnRun(bot.id);
      else void revoke(bot.id, true);
      if (!['idle', 'stopped'].includes(bot.status)) bot.status = 'paused';
    }
    if (completed || (persistActive && JSON.stringify(previous) !== JSON.stringify(state))) {
      if (!(await storeGoal(bot.id, bot.goal, state))) throw new Error('bots.errors.stale');
    } else if (!persistActive && raisesPeak(previous, state)) {
      // A start must protect an existing drawdown limit in every window before asking the wallet.
      // A failed write refuses this start. The ledger retains the observation for the next successful write.
      if (!(await deps.storage.saveGoalProgress(bot.id, bot.goal, state))) throw new Error('bots.errors.stale');
    }
    return completed;
  };

  /**
   * Store a pause once, while `due` says that it still applies. The user may pause any run that would continue by
   * itself, the session only a `running` one; every other record stays as it is. Where the ledger offers `pauseBot`,
   * it decides in the transaction that writes, so nothing stored in between is replaced. Otherwise the record is
   * saved whole: `known`, if given, or a fresh read.
   */
  const storePause = async (id: string, by: BotPauseBy, due: () => boolean, known?: BotDefinition): Promise<void> => {
    if (deps.storage.pauseBot) {
      if (due()) {
        if (by === 'user' && known && (pausedByUser(known) || (known.mode === 'paper' && known.status === 'idle')))
          await deps.storage.pauseBot(id, by, true);
        else await deps.storage.pauseBot(id, by);
      }
      return;
    }
    const bot = known ?? (await find(id));
    if (!due() || !(by === 'user' ? runWasInterrupted(bot) : bot.status === 'running')) return;
    bot.status = 'paused';
    event(bot, by === 'user' ? 'bots.events.paused' : 'bots.events.sessionPaused');
    await deps.storage.saveBot(bot);
  };
  /**
   * Save the user's pause, so that nothing continues the run by itself. Does nothing once a later pause or stop
   * replaced this one. A fill or goal update can replace the record after it was read: then reads it again and saves
   * once more. A second failure is thrown, and the bot stays held.
   *
   * An order that is taken back at this moment logs its release as a session pause. Stored between the read and
   * the save, that entry is the newer one, and the run would continue by itself. So the record is looked at once
   * more and, if it does not show the user's pause, marked again. The pause is stored by then, so a failure of that
   * look alone is not reported. Only a full save can need it: without `pauseBot` the bot stays held until the record
   * was seen.
   */
  const saveUserPause = async (bot: BotDefinition, version: number | undefined): Promise<void> => {
    const due = () => sessionVersions.get(bot.id) === version;
    await storePause(bot.id, 'user', due, bot).catch(() => storePause(bot.id, 'user', due));
    const seen = await storePause(bot.id, 'user', due).then(
      () => true,
      () => false
    );
    if (due() && (seen || deps.storage.pauseBot)) release(bot.id, 'pause');
    await refresh();
  };
  /**
   * Try once more to store what is held, before anything is continued. Counts as an operation of the page, so that
   * no manual start can begin meanwhile and then be paused or flagged by the decision that it replaces.
   */
  const storeHeld = async (): Promise<void> => {
    if (!held.size) return;
    activeOperations++;
    busy.value = true;
    try {
      for (const id of [...held.keys()]) {
        try {
          if (held.get(id)?.pause) {
            await storePause(id, 'user', () => held.has(id));
            release(id, 'pause');
          }
          const fault = held.get(id)?.fault;
          if (fault && (await flagFault(id, fault.failure, fault.options)) !== 'failed') release(id, 'fault');
          const ended = held.get(id)?.ended;
          if (ended) {
            // The answer may be that this run of the goal is over by now. Then the stored record decides again.
            await deps.storage.saveGoalProgress(id, ended.goal, ended.state);
            release(id, 'ended');
          }
        } catch {
          /* Still held. The next check tries again. */
        }
      }
      await refresh().catch(() => undefined);
    } finally {
      busy.value = --activeOperations > 0;
    }
  };
  const accountKey = (bot: BotDefinition) => `${bot.network}:${botAccountKey(bot.account)}`;
  /** Unfinished orders of every bot that shares this live bot's account and network. */
  const accountPendingOrders = async (bot: BotDefinition): Promise<BotOrder[]> => {
    const orders = await readLedger(accountKey(bot), () => deps.storage.listOrders());
    return orders.filter(
      (order) => sameBotAccount(order.account, bot.account) && order.network === bot.network && pendingOrder(order)
    );
  };
  /** The oldest of these orders that the bot owns and has not finished meanwhile. */
  const oldestOpenOrder = async (id: string, orders: BotOrder[]): Promise<BotOrder | undefined> => {
    // If this read fails, every order counts as open: the ledger checks the order once more when it is flagged.
    const open = await deps.storage.listOrders(id).then(
      (stored) => new Set(stored.filter(pendingOrder).map((order) => order.id)),
      () => undefined
    );
    return orders
      .filter((order) => order.botId === id && (!open || open.has(order.id)))
      .reduce<BotOrder | undefined>(
        (oldest, order) => (oldest && !(order.createdAt < oldest.createdAt) ? oldest : order),
        undefined
      );
  };
  /**
   * Reconcile the bots that own these orders. A check that rejects an order is recorded for the owner at once and
   * ends its session in this tab: kept for the owner's next turn, it was lost when the run ended before that.
   * Returns the rejections that could not be recorded, by owner. One of `former`, an earlier check's, stays among them
   * while its order is still open and this check records nothing for its owner. `progress` is called after each owner.
   * Throws `LedgerUnread` when the bot list did not answer: then no owner was checked.
   */
  const reconcileOwners = async (
    orders: BotOrder[],
    progress?: () => void,
    former = new Map<string, OrderRejected>()
  ): Promise<Map<string, OrderRejected>> => {
    const owners = new Set(orders.map((order) => order.botId));
    const failures = new Map([...former].filter(([, { orderId }]) => orders.some((order) => order.id === orderId)));
    if (!owners.size) return failures;
    for (const owner of await readLedger(BOT_LIST, listBots)) {
      // Exact goals reconcile through their own runtime.
      if (!owners.has(owner.id) || hasGoalExecutionMarker(owner)) continue;
      const version = sessionVersions.get(owner.id);
      try {
        await deps.live.reconcile(owner);
      } catch (failure) {
        const order = rejectsOrder(failure) ? await oldestOpenOrder(owner.id, orders) : undefined;
        const result = order && (await flagFault(owner.id, failure, { pendingOrderId: order.id }));
        if (order) failures.delete(owner.id);
        if (order && result === 'failed') failures.set(owner.id, new OrderRejected(faultReason(failure), order.id));
        else if ((result === 'flagged' || result === 'logged') && sessions.has(owner.id)) {
          // A run that began during the check has reconciled this order itself.
          if (sessionVersions.get(owner.id) === version) void revoke(owner.id);
        }
      }
      progress?.();
    }
    return failures;
  };
  /**
   * Reconcile the bots that own unfinished orders of this live bot's account and network, at most once per
   * `PENDING_RECONCILE_MS` and account. Ticks and automatic starts share that limit, and a check in progress: two at
   * once would each publish what they found, and the later one would drop a rejection that only the other was told.
   * Only the caller that began the check hears of its `progress`. Returns the orders that are still unfinished, or
   * undefined when there were none to begin with. Throws `OrderRejected` when a check rejected the bot's own order,
   * which is still unfinished, and that could not be recorded yet; another bot's rejection is kept for that bot.
   *
   * A failed read of the order list, or of the bot list that names the owners, is no answer: throws `LedgerUnread`,
   * and nothing may rely on there being no open order. The check then does not count as done.
   */
  const checkPendingOrders = async (bot: BotDefinition, progress?: () => void): Promise<BotOrder[] | undefined> => {
    const key = accountKey(bot);
    let pending = await accountPendingOrders(bot);
    if (!pending.length) {
      pendingChecks.delete(key);
      return undefined;
    }
    let check = pendingChecks.get(key);
    const elapsed = check ? deps.now() - check.at : PENDING_RECONCILE_MS;
    if (!check || elapsed < 0 || elapsed >= PENDING_RECONCILE_MS) {
      let running = checksInProgress.get(key);
      if (!running) {
        running = reconcileOwners(pending, progress, check?.failures)
          .then((failures) => {
            // Counted from the end: a slow scan must not take every tick from the other bots.
            const done = { at: deps.now(), failures };
            pendingChecks.set(key, done);
            return done;
          })
          .finally(() => checksInProgress.delete(key));
        checksInProgress.set(key, running);
      }
      check = await running;
      pending = await accountPendingOrders(bot);
    }
    const rejected = check.failures.get(bot.id);
    check.failures.delete(bot.id);
    // One that was kept from an earlier check says nothing any more once its order is finished.
    if (rejected && pending.some((order) => order.id === rejected.orderId)) throw rejected;
    return pending;
  };
  /**
   * Whether a pending order of this live bot's account and network holds it back for the current tick. Stays true
   * when the check settles it, so the next tick starts from the new ledger. Throws `LedgerUnread` when the ledger did
   * not answer, and for every waiting bot once an order of the account has been pending for `PENDING_ATTENTION_MS`.
   */
  const awaitsPendingOrder = async (bot: BotDefinition): Promise<boolean> => {
    // An order released by this check no longer counts towards the limit below.
    const pending = await checkPendingOrders(bot, noteProgress);
    if (!pending) return false;
    const now = deps.now();
    // An unusable or future creation time never passes the limit.
    if (pending.some((order) => Number.isSafeInteger(order.createdAt) && now - order.createdAt >= PENDING_ATTENTION_MS))
      throw new Error('bots.errors.pending');
    return true;
  };

  /**
   * Records that the scheduler is awake at `now`. More than 60 s since the last record means the browser slept:
   * the bots that need this tab are paused, and missed intervals are never replayed. Returns whether it slept.
   */
  const markAwake = (now: number) => {
    const suspended = now - lastTick > 60_000;
    lastTick = now;
    if (suspended) {
      sleepsRecorded += 1;
      pauseLegacySessions();
    }
    return suspended;
  };
  /**
   * Whether the computer slept since the last sign of life, in the middle of a tick. The tick asks after a bot's
   * reads, before it evaluates the bot, again before it hands an order to the executor, and when a step of the
   * bot fails. The executor asks through its watch, up to the moment it sends. An order after a sleep then does
   * not depend on the timer or a block noticing the sleep first, and a failure after a sleep pauses the bot
   * like the others instead of flagging it. A sleep pauses the bots as in `markAwake`. An awake page is not
   * recorded here, so the progress of a tick or of an order is no sign of life.
   */
  const sleptDuringTick = () => {
    const now = deps.now();
    return now - lastTick > 60_000 && markAwake(now);
  };

  /**
   * The one-second timer's look at `progressAt`, for the warning only. `previous` is the time of its last look:
   * after more than a minute, or on a clock that went back, the computer slept and the count starts again. Returns
   * the time of this look.
   */
  const watchProgress = (previous: number): number => {
    const now = deps.now();
    if (progressAt !== undefined && (now < previous || now - previous > 60_000)) progressAt = now;
    noProgress.value = progressAt !== undefined && sessions.size > 0 && now - progressAt >= NO_PROGRESS_MS;
    return now;
  };

  /** Single scheduler; missed intervals are never replayed after a sleeping browser wakes. */
  const tick = async (height?: number) => {
    if (disposed) return;
    const now = deps.now();
    const suspended = markAwake(now);
    if (ticking) return;
    if (busy.value) {
      // The bots that run here wait too, such as for a start that waits for the wallet. The warning counts from the
      // first tick that could not run, and the next one that runs ends it.
      progressAt = sessions.size ? (progressAt ?? now) : undefined;
      return;
    }
    ticking = true;
    noteProgress();
    try {
      const context = syncContext();
      const block = Number.isSafeInteger(height) && height! > 0 ? height : undefined;
      /** Where the block clock of something that happens now begins. Without a block, the time in the ledger counts. */
      const newestBlock = () => (block === undefined ? undefined : (latestFinalizedBlock ?? block));
      if (block !== undefined) {
        if (latestFinalizedBlock !== undefined && block < latestFinalizedBlock) return;
        latestFinalizedBlock = block;
      }
      status.value = deps.agent.status();
      await recordActiveCampaignMarks(now);
      noteProgress();
      for (const id of [...sessions]) {
        noteProgress();
        endedByTick.delete(id);
        const version = sessionVersions.get(id);
        const currentSession = () => sessions.has(id) && sessionVersions.get(id) === version;
        const unreadBefore = unreadTurns.get(id);
        // Without an answer from the ledger the bot keeps its session, and its turn comes again in the next tick.
        const stored = await readLedger(BOT_LIST, listBots).catch(passUnread);
        if (!stored) {
          noteUnreadTurn(id);
          continue;
        }
        if (!stored.some((item) => item.id === id)) {
          // Another tab deleted it. That says nothing about the other bots.
          void revoke(id);
          setError(new Error('bots.errors.config'));
          continue;
        }
        let bot = pick(stored, id);
        /** The run that this turn belongs to. */
        const run = { mode: bot.mode, endsAt: bot.sessionExpiresAt };
        /** Save this bot in its turn. What another tab decided about a paper bot meanwhile is not replaced. */
        const save = (record: BotDefinition) =>
          run.mode === 'paper'
            ? savePaper(record, {
                mode: 'paper',
                status: 'running',
                pausedByUser: false,
                sessionExpiresAt: run.endsAt,
              })
            : deps.storage.saveBot(record);
        let liquidation: LiquidationMark | undefined;
        if (hasGoalExecutionMarker(bot)) {
          void revoke(id);
          continue;
        }
        // Paused or stopped while this tick worked on another bot: that action saves the record.
        if (!currentSession()) continue;
        /** What an answer of this turn cost, until the ledger has it. */
        let unstored: AnswerCost | undefined;
        try {
          if (await checkGoal(bot)) continue;
          if (
            suspended ||
            bot.status !== 'running' ||
            now >= bot.sessionExpiresAt ||
            (bot.mode === 'live' &&
              (!sameBotAccount(bot.account, status.value.wallet.address) ||
                bot.network !== status.value.node.genesisHash ||
                !status.value.wallet.connected ||
                !status.value.node.connected))
          ) {
            endOwnRun(id);
            // Another tab paused, stopped or flagged it: keep that record and its reason.
            if (bot.status !== 'running') continue;
            // One write can fail: try once more, as the page's own pauses do.
            const due = () => endedByTick.get(id) === sessionVersions.get(id);
            await storePause(id, 'session', due, bot).catch(() => storePause(id, 'session', due));
            continue;
          }
          if (bot.mode === 'live') {
            // Wait before any evaluation, so an hourly close stays available until the order is resolved.
            if (await awaitsPendingOrder(bot)) continue;
            // A fill may have settled since the first read. Its old trade time would allow a second purchase.
            bot = await findInTurn(id);
            if (!currentSession() || bot.status !== 'running') continue;
            const { awaiting, ...clock } = cadence.get(id) ?? {};
            if (awaiting !== undefined) {
              // A fill confirmed late starts the block cooldown now.
              cadence.set(id, bot.portfolio.trades > awaiting ? { ...clock, filled: newestBlock() } : clock);
            }
          }
          const goalEpisodes = bot.research ? validateGoalResearchSnapshot(bot.research) : undefined;
          const lastBlock = cadence.get(id) ?? {};
          const evaluationInterval =
            bot.strategy.kind === 'ai' ? bot.strategy.intervalMs : Math.min(bot.strategy.intervalMs, 60_000);
          const blockEvaluation =
            !goalEpisodes &&
            block !== undefined &&
            evaluationInterval % 6000 === 0 &&
            lastBlock.evaluated !== undefined;
          if (
            blockEvaluation
              ? block! - lastBlock.evaluated! < evaluationInterval / 6000
              : now - (goalEpisodes ? (lastBlock.checkedAt ?? 0) : bot.state.lastEvaluatedAt) < evaluationInterval
          )
            continue;
          if (goalEpisodes) cadence.set(id, { ...lastBlock, checkedAt: now });
          const roundTrip = !goalEpisodes && needsHourlyLotHistory(bot);
          const ordinaryRules =
            bot.strategy.kind === 'rules' &&
            !bot.strategy.positionMode &&
            !goalEpisodes &&
            !bot.goal &&
            !bot.goalState &&
            !bot.discoveryCampaignId;
          const guarded = usesGuardedMarks(bot);
          const guardedHourly = roundTrip && guarded;
          if (
            (roundTrip || ordinaryRules) &&
            lastBlock.checkedAt !== undefined &&
            now - lastBlock.checkedAt < REVALUE_INTERVAL_MS
          )
            continue;
          const blockFill =
            !goalEpisodes &&
            block !== undefined &&
            bot.strategy.intervalMs % 6000 === 0 &&
            lastBlock.filled !== undefined;
          const fillDue = !blockFill || block! - lastBlock.filled! >= bot.strategy.intervalMs / 6000;
          if (!fillDue && (bot.strategy.kind === 'ai' || guardedHourly)) continue;
          // Without a block clock the time of the last fill counts. The engine holds every other strategy by it, but a
          // provider's answer replaces what the engine decides. A paper fill is as old as its evaluation.
          if (
            !blockFill &&
            bot.strategy.kind === 'ai' &&
            bot.mode === 'live' &&
            now - bot.state.lastTradeAt < bot.strategy.intervalMs
          )
            continue;
          // A fast block can cross the UTC boundary before the last fill's cooldown ends.
          // Keep the newer close available until both the block and time checks pass.
          if (guardedHourly && bot.state.lastTradeAt > 0 && now - bot.state.lastTradeAt < bot.strategy.intervalMs)
            continue;
          // Watch eligible dips and delayed purchases throughout the hour. Use the existing
          // minute valuation cadence, without delaying the first check of the next hour.
          if (
            bot.state.lastEvaluatedAt >= now - (now % PAIR_HOUR_MS) &&
            now - bot.state.lastEvaluatedAt < REVALUE_INTERVAL_MS &&
            ((watchesPairDip(bot.strategy.quotePolicy) && !bot.portfolio.openLotPrincipalCodec) ||
              (bot.portfolio.openLotPrincipalCodec &&
                watchesPairSale(
                  bot.strategy.quotePolicy,
                  bot.mode === 'live' ? bot.portfolio.openLotBlockTime : bot.state.lastTradeAt
                )))
          )
            continue;
          // Ordinary hourly rules only revalue after consuming a close.
          const hourlyHistory =
            !goalEpisodes && bot.strategy.kind === 'rules' ? currentHourHistory(id, now) : undefined;
          const lastValued = valuedAt.get(id);
          if (
            hourlyHistory &&
            lastValued !== undefined &&
            now - lastValued < REVALUE_INTERVAL_MS &&
            ruleCloseConsumed(bot, hourlyHistory.candles, now)
          )
            continue;
          const livePriceSignal =
            !goalEpisodes && bot.strategy.kind === 'sma' && bot.strategy.signalTiming === 'live-price';
          // A cold history request may take longer than a quote's lifetime. Price the forming hour afterwards.
          const liveHistory = livePriceSignal || goalEpisodes || guarded ? await noted(history(bot)) : null;
          if (isLiveSmart(bot)) {
            await assertReviewDenomination({ genesisHash: bot.network, denominator: bot.smartDenominator! });
            if (!currentSession() || (await findInTurn(id)).status !== 'running') continue;
            assertContext(context);
          }
          let observation = await noted(observe(bot));
          if (!currentSession() || (await findAfterPrice(bot)).status !== 'running') continue;
          if (await checkGoal(bot, observation.candle)) continue;
          // Windowed signals retain hourly history; only an explicit SMA opt-in adds the current forming hour.
          const historical =
            liveHistory ?? (['sma', 'rules'].includes(bot.strategy.kind) ? await noted(history(bot)) : null);
          // Pause, Stop and expiry must also win before starting a paid provider request.
          if ((await findInTurn(id)).status !== 'running' || !currentSession()) continue;
          assertContext(context);
          // The reads above can outlast a sleep. Pause here, before the checks below flag a run that ended or prices
          // that aged meanwhile, and before the evaluation uses up the bot's signal. A read that itself fails after a
          // sleep does not get here: its error flags the bot.
          if (sleptDuringTick()) continue;
          if (deps.now() >= bot.sessionExpiresAt) throw new Error('bots.errors.session');
          if (historical && !historical.denominationVerified) throw new Error('bots.errors.denomination');
          const candles = goalEpisodes
            ? completedSignalCandles(historical!, requiredSmartCloses(bot), deps.now())
            : historical && livePriceSignal
              ? livePriceSmaCandles(historical, observation.candle, deps.now())
              : (historical?.candles ?? observation.candles);
          const evaluatedAt = deps.now();
          /**
           * The block that the next interval counts from, as `lastEvaluatedAt` below is its time. Without a block that
           * time counts: an older block here would make the next evaluation due too early.
           */
          const evaluatedBlock = bot.strategy.kind === 'ai' ? newestBlock() : block;
          /**
           * Start the block clock. Only once no read can end the turn without a word before its order: such a turn is
           * evaluated again by the next tick.
           */
          const noteEvaluated = () => cadence.set(id, { ...cadence.get(id), evaluated: evaluatedBlock });
          // A pending read can cross the hour boundary. Retry without consuming
          // the old close or pausing an open position while waiting for the new one.
          if (roundTrip && candles.at(-1)?.timestamp !== Math.floor(evaluatedAt / 3_600_000) * 3_600_000) {
            cadence.set(id, { ...lastBlock, checkedAt: evaluatedAt });
            // Missing hourly evidence blocks trading. We can still price an existing guarded lot.
            if (guarded && (lastValued === undefined || evaluatedAt - lastValued >= REVALUE_INTERVAL_MS)) {
              const held = codec(bot.portfolio.holdings[bot.assetOut.address] ?? '0');
              if (held > 0n) {
                liquidation = await markHolding(bot, held);
                if ((await findInTurn(id)).status !== 'running' || !currentSession()) continue;
                assertContext(context);
                addEquity(bot, observation.candle, liquidation);
                await save(bot);
              }
            }
            continue;
          }
          if (!candles.length || evaluatedAt - candles[candles.length - 1].timestamp > 7_200_000)
            throw new Error('bots.errors.stale');
          const signalTimestamp = candles.at(-1)!.timestamp;
          // The first read of an hour may precede publication of its close. Retry on the next valuation
          // instead of trading the previous hour or retaining it as this hour's signal history.
          if (ordinaryRules && signalTimestamp < Math.floor(evaluatedAt / 3_600_000) * 3_600_000) {
            histories.delete(id);
            cadence.set(id, { ...lastBlock, checkedAt: evaluatedAt });
            continue;
          }
          if (goalEpisodes && signalTimestamp <= bot.state.lastEvaluatedAt) continue;
          if (!bot.equity.length && (!guarded || !bot.portfolio.trades)) addEquity(bot, observation.candle);
          const decision = evaluateStrategy(
            // Guarded lots verify purchase and partial-sale times against the actual last fill.
            blockFill && !guardedHourly
              ? {
                  ...bot,
                  state: { ...bot.state, lastTradeAt: fillDue ? 0 : evaluatedAt },
                }
              : bot,
            candles,
            evaluatedAt,
            undefined,
            observation.candle.guardedImpactPercent,
            observation.candle.pool,
            historical?.missing
          );
          // Admission uses finalized block evidence; actual execution timestamps remain authoritative in storage.
          decision.state.lastTradeAt = bot.state.lastTradeAt;
          // The consumed hour survives pause/reload; fresh valuation checks have a separate session clock.
          // The tick's start keeps the cadence. A tick that waited across the hour, for example behind another
          // bot's order, began before the close consumed here. The executor refuses a Smart decision that is
          // older than its close, so such an evaluation keeps its own time. So does one that asks a provider: another
          // bot's order can use up most of the interval first, and the answer would be paid for again right after it.
          const consumedClose = decision.state.lastRuleObservationAt ?? 0;
          const ownTime = bot.strategy.kind === 'ai' || now < consumedClose;
          decision.state.lastEvaluatedAt = goalEpisodes ? signalTimestamp : ownTime ? evaluatedAt : now;
          bot.state = decision.state;
          const tradesBefore = bot.portfolio.trades;
          let proposal = decision.proposal;
          // From the first use that the next tick cannot repeat until the order: see `findAfterUse`.
          let used = false;
          const findNow = () => (used ? findAfterUse(id) : findInTurn(id));
          if (goalEpisodes || (bot.strategy.exitFloor === 'quote-target' && proposal.action !== 'hold')) {
            // Consume the causal signal before quoting, even if its eventual fill is rejected.
            // Execution uses today's fresh quote; replay's next-close price remains an hourly approximation.
            await save(bot);
            used = true;
            if (!currentSession() || (await findNow()).status !== 'running') continue;
          }
          if (bot.strategy.kind === 'ai') {
            const ai = await noted(providerOf(bot).propose(bot, candles));
            proposal = ai.proposal;
            used = true;
            // The answer is paid for, whatever becomes of it and of the run. Later saves of this turn carry the sum too.
            countUsage(bot.apiUsage, ai.usage);
            const cost = { usage: ai.usage, evaluatedAt: bot.state.lastEvaluatedAt };
            unstored = cost;
            const known = await storeCost(id, cost).catch(() => storeCost(id, cost));
            unstored = undefined;
            if (!known) throw new Error('bots.errors.config');
          }
          // User controls win over a response which arrives after Pause/Stop.
          if (!currentSession() || (await findNow()).status !== 'running' || !currentSession()) continue;
          // A paper bot is read again before its fill.
          if (bot.mode === 'live' || proposal.action === 'hold') noteEvaluated();
          assertContext(context);
          if (await checkGoal(bot)) continue;
          if (deps.now() >= bot.sessionExpiresAt) throw new Error('bots.errors.session');
          if (bot.goal && bot.strategy.kind === 'ai' && proposal.action !== 'hold') {
            // A provider request can outlive its input prices. Revalue before obtaining an executable trade quote.
            observation = await noted(observe(bot));
            if (!currentSession() || (await findNow()).status !== 'running') continue;
            assertContext(context);
            if (await checkGoal(bot, observation.candle)) continue;
          }
          if (proposal.action === 'hold') {
            event(bot, proposal.reason, 'hold');
          } else if (bot.mode === 'paper') {
            const { input, output } = proposalInput(bot, proposal);
            const request = {
              assetIn: { address: input.address },
              assetOut: { address: output.address },
              amount: proposal.amount,
              side: 'input' as const,
              slippageTolerance: bot.policy.slippagePercent,
            };
            const whole = await deps.agent.planSwap(request);
            const split = proposal.action === 'sell' && maySplitPlan(bot, whole, deps.agent.status().node, deps.now());
            if (split) {
              const fullSaleImpactPercent = whole.quote.priceImpact.replace(/^-/, '');
              const portion = partialInput(bot, fullSaleImpactPercent);
              proposal = { ...proposal, amount: fromCodec(portion.toString(), input.decimals), fullSaleImpactPercent };
            }
            const { inputCodec } = proposalInput(bot, proposal);
            const plan = split ? await deps.agent.planSwap({ ...request, amount: proposal.amount }) : whole;
            if (guarded && proposal.action === 'sell') {
              liquidation = paperLiquidation(
                bot,
                plan,
                deps.agent.status().node,
                deps.now(),
                split ? whole : undefined
              );
              if (liquidation.status === 'unavailable') throw new Error('bots.errors.quote');
            }
            // A fully verified critical impact is a rejected paper offer. It can never
            // fill, but the next hour may have enough depth. Other critical failures pause.
            const blockedImpact = guarded && percent(plan.quote.priceImpact.replace(/^-/, '')).gt(percent('14.99'));
            const withinLimits =
              (liquidation ? liquidation.status === 'quoted' : passesPaperQuotePolicy(bot, proposal, plan.quote)) &&
              !blockedImpact;
            if (
              (bot.strategy.exitFloor === 'quote-target' && !Number.isSafeInteger(plan.expiresAt)) ||
              plan.expiresAt <= deps.now() ||
              plan.warnings.some(
                (w) => w.severity === 'critical' && !(blockedImpact && w.code === 'HIGH_PRICE_IMPACT')
              ) ||
              plan.fees.some((f) => f.source === 'unavailable')
            )
              throw new Error('bots.errors.quote');
            const fee = plan.fees.find((f) => f.asset.address === bot.policy.feeAsset.address);
            if (!fee || !codec(fee.amountCodec)) throw new Error('bots.errors.quote');
            if (!currentSession() || (await findNow()).status !== 'running') continue;
            assertContext(context);
            if (await checkGoal(bot)) continue;
            let executedAt = deps.now();
            if (executedAt >= bot.sessionExpiresAt) throw new Error('bots.errors.session');
            const fill = {
              inputAsset: input.address,
              inputCodec,
              outputAsset: output.address,
              // The public pool cannot reflect an earlier virtual sale. Use the same reduced payout as its mark.
              outputCodec:
                withinLimits && guarded && proposal.action === 'sell' && usesDepthExits(bot.strategy.quotePolicy)
                  ? paperSaleMinimum(bot, plan.quote)
                  : plan.quote.minMaxCodec,
              ...(split ? { fullSaleImpactPercent: whole.quote.priceImpact.replace(/^-/, '') } : {}),
              feeAsset: fee.asset.address,
              feeCodec: fee.amountCodec,
              ...(isSmartPolicy(bot.strategy.quotePolicy) || isPairPolicy(bot.strategy.quotePolicy)
                ? { priceImpactPercent: plan.quote.priceImpact.replace(/^-/, '') }
                : {}),
            };
            if (bot.strategy.exitFloor === 'quote-target' && plan.expiresAt <= executedAt)
              throw new Error('bots.errors.quote');
            // Match the live clock, including the short deadline on a freshly checked monitored sale.
            const currentClose = (at: number) =>
              !guardedHourly ||
              signalTimestamp === Math.floor(at / 3_600_000) * 3_600_000 ||
              (proposal.action === 'sell' && currentPairSale(bot, decision.quoteReference?.pair, at));
            const acceptsAt = (at: number) =>
              currentClose(at) &&
              (!split || maySplitPlan(bot, whole, deps.agent.status().node, at)) &&
              acceptsPaperQuote(bot, fill, decision.quoteReference, undefined, {
                at,
                expiresAt: bot.sessionExpiresAt,
                saleTrend: decision.saleTrend,
                recoveredDip: decision.recoveredDip,
                reboundRoom: decision.reboundRoom,
                openingDayWide: decision.openingDayWide,
              });
            let accepted = withinLimits && acceptsAt(executedAt);
            if (accepted && bot.goal?.lossMetric === 'drawdown') {
              observation = await noted(observe(bot));
              if (!currentSession() || (await findAfterUse(id)).status !== 'running') continue;
              assertContext(context);
              if (await checkGoal(bot, observation.candle)) continue;
              if (plan.expiresAt <= deps.now()) throw new Error('bots.errors.quote');
              // The same conservative success and failed-fee projections guard paper and live fills.
              const authoritative = await findNow();
              if (!currentSession() || authoritative.status !== 'running') continue;
              if (
                JSON.stringify(authoritative.portfolio) !== JSON.stringify(bot.portfolio) ||
                JSON.stringify(authoritative.goal) !== JSON.stringify(bot.goal) ||
                authoritative.goalState?.startedAt !== bot.goalState?.startedAt ||
                authoritative.goalState?.baselineValue !== bot.goalState?.baselineValue
              )
                throw new Error('bots.errors.stale');
              const admission = assessGoalTradeAdmission(authoritative, fill, observation.candle, deps.now());
              if (admission.goalState) bot.goalState = admission.goalState;
              if (admission.rejection) {
                if (admission.goalState?.outcome !== 'active' && admission.goalState)
                  await storeGoal(id, bot.goal, admission.goalState);
                throw new Error(admission.rejection);
              }
              assertContext(context);
              // The asynchronous admission check may have crossed the last permitted entry time.
              executedAt = deps.now();
              if (plan.expiresAt <= executedAt) throw new Error('bots.errors.quote');
              if (executedAt >= bot.sessionExpiresAt) throw new Error('bots.errors.session');
              accepted = acceptsAt(executedAt);
            }
            // Every read before the fill has its answer, and the session was looked at after the last one.
            noteEvaluated();
            if (!accepted) {
              if (!currentClose(executedAt)) liquidation = undefined;
              proposal = {
                action: 'hold',
                amount: '0',
                reason: withinLimits ? 'bots.events.quoteSkipped' : 'bots.flow.budgetSkipped',
              };
              event(bot, proposal.reason, 'hold');
            } else {
              bot.portfolio = applyPaperFill(bot, fill, undefined, executedAt);
              bot.state.lastTradeAt = executedAt;
              event(bot, proposal.reason, 'trade');
              if (split) {
                // The original reverse quote cannot give credit to the unsold remainder.
                liquidation = undefined;
                await save(bot);
              }
            }
          } else {
            // Save signal state before handing off; reload the authoritative finalized ledger afterwards.
            event(bot, proposal.reason, 'hold');
            await deps.storage.saveBot(bot);
            // Once more, for a sleep since the evaluation: the timer or a block may notice it only after this call.
            // A pause or stop during the save above has ended this run as well.
            if (sleptDuringTick() || !currentSession()) continue;
            const paidBefore = bot.portfolio.feesPaidCodec;
            const logged = new Set(bot.activity.map((item) => item.id));
            // The executor asks whether this run still stands. A run that anything ended here, or that a sleep
            // ends on that call, is withdrawn: the executor then only releases what it reserved. It also reports
            // its own steps, for the warning about a tick that makes no progress.
            noteProgress();
            await deps.live.execute(bot, proposal, {
              withdrawn: () => !currentSession() || sleptDuringTick(),
              progress: noteProgress,
            });
            noteProgress();
            let unsettled: boolean;
            try {
              const orders = await readLedger(accountKey(bot), () => deps.storage.listOrders(id));
              unsettled = orders.some(pendingOrder);
              bot = await findInTurn(id);
            } catch (failure) {
              // An order may have been sent, and nobody knows whether it is final. Leave it to the next tick, as an
              // unsettled one: that waits while the order is open, and takes the cooldown from the fresh record.
              if (currentSession()) cadence.set(id, { ...cadence.get(id), awaiting: tradesBefore });
              throw failure;
            }
            if (unsettled) {
              // The order was sent and is not final. Keep the session; later ticks wait for it.
              if (!currentSession()) continue;
              if (bot.status !== 'running') {
                revoke(id);
                continue;
              }
              cadence.set(id, { ...cadence.get(id), awaiting: tradesBefore });
              // Settled between the two reads: the ledger already logs the result.
              if (bot.portfolio.trades !== tradesBefore || bot.portfolio.feesPaidCodec !== paidBefore) continue;
              event(bot, 'bots.events.orderPending', 'hold');
              await deps.storage.saveBot(bot);
              continue;
            }
            if (isLiveSmart(bot) || (proposal.action === 'sell' && checksSaleMinimum(bot))) {
              if (bot.status !== 'running') {
                if (
                  bot.status === 'stopped' &&
                  bot.portfolio.stressedExit &&
                  !codec(bot.portfolio.holdings[bot.assetOut.address])
                ) {
                  addEquity(bot, observation.candle);
                  await deps.storage.saveBot(bot);
                }
                // A pause or stop during the order already ended this session and is still saving its result.
                if (!currentSession()) continue;
                revoke(id);
                continue;
              }
              // A valid quote can miss the strategy target without placing any order.
              // The ledger already logs an order it declined after signing.
              if (
                bot.portfolio.trades === tradesBefore &&
                bot.portfolio.feesPaidCodec === paidBefore &&
                !bot.activity.some((item) => item.message === 'bots.events.quoteSkipped' && !logged.has(item.id))
              ) {
                // After a sleep the executor's own reads refuse the order first. That says nothing about the quote.
                if (sleptDuringTick()) continue;
                event(bot, 'bots.events.quoteSkipped', 'hold');
              }
            }
          }
          if (!currentSession()) continue;
          if (bot.portfolio.trades > tradesBefore) cadence.set(id, { ...cadence.get(id), filled: newestBlock() });
          const revalueFill = bot.goal && proposal.action !== 'hold';
          if (revalueFill) {
            // Persist the fill before any fallible market read or terminal goal pause. Live holdings are already finalized.
            await save(bot);
            observation = await noted(observe(bot));
            if (!currentSession() || (await findAfterUse(id)).status !== 'running') continue;
            assertContext(context);
          }
          if (guarded && !liquidation) {
            const held = codec(bot.portfolio.holdings[bot.assetOut.address] ?? '0');
            if (held > 0n) {
              // A pause during the unsigned reverse quote must not roll back a completed paper buy.
              if (proposal.action === 'buy') await save(bot);
              if (!currentSession()) continue;
              liquidation = await markHolding(bot, held);
              // The goal of a guarded bot does not depend on the price seen above, so this read may go unanswered.
              if ((await findInTurn(id)).status !== 'running' || !currentSession()) continue;
              assertContext(context);
            }
          }
          addEquity(bot, observation.candle, liquidation);
          if (bot.portfolio.stressedExit && !codec(bot.portfolio.holdings[bot.assetOut.address])) {
            bot.status = 'stopped';
            endOwnRun(id);
          }
          await save(bot);
          noteProgress();
          // The goal reducer writes only progress/status, so both fill and refreshed chart must already be durable.
          if (revalueFill) await checkGoal(bot, observation.candle);
        } catch (failure) {
          // Look for a sleep first, also when this run is already over: it pauses the other bots as well. A sleep
          // that this failure is the first to meet, such as a read that it cut off, ends this run on that call.
          sleptDuringTick();
          // The ledger did not answer. Nothing is known about the bot, so nothing is stored and its session stays.
          if (failure instanceof LedgerUnread) {
            noteUnreadTurn(id);
            continue;
          }
          // Before the status changes: the time of the evaluation is stored only for a run that is still open.
          if (unstored)
            await storeCost(id, unstored).then(
              () => (unstored = undefined),
              () => undefined
            );
          const standing = currentSession();
          if (failure instanceof DecidedElsewhere) {
            if (standing) void revoke(id);
            continue;
          }
          if (failure instanceof BotFlagged && failure.logged) {
            // The executor has stored the status and the reason.
            if (standing) void revoke(id);
            setError(failure);
            continue;
          }
          if (failure instanceof OrderRejected) {
            // An order that was finished just now leaves the run as it is. Otherwise the run ends, also when the
            // reason could not be stored: the page shows it, and the next check of the order reports it again.
            const result = await raiseFault(id, failure, { pendingOrderId: failure.orderId });
            // `raiseFault` has ended the run itself if the reason was not stored. If it was, only this line ends it.
            if (result !== 'unchanged' && currentSession()) void revoke(id);
            continue;
          }
          const endedHere = !standing && endedByTick.has(id) && endedByTick.get(id) === sessionVersions.get(id);
          if (!standing && !endedHere) {
            // Whoever ended the run stores its status, and so does the pause for a sleep: the failure is dropped.
            // Only the executor can say that the bot has a fault of its own. It may have stored the status without the
            // reason, or nothing at all, so the ledger decides from the stored record what is still missing.
            if (failure instanceof BotFlagged) {
              setError(failure);
              await raiseFault(id, failure);
            }
            continue;
          }
          if (standing) void revoke(id);
          const executorFault = failure instanceof BotFlagged;
          /** Flag a live bot in one transaction. The reason is shown in any case. */
          const flagLive = async () => {
            const result = await raiseFault(id, failure, executorFault ? {} : { onlyRunning: true }, unstored);
            if (result === 'unchanged') setError(failure);
          };
          try {
            const records = await listBots();
            if (!executorFault && !records.some((item) => item.id === id)) {
              // Another tab deleted it during this turn, and the ledger refuses a late save of it. The page shows what
              // the first read of a turn would show.
              setError(new Error('bots.errors.config'));
              continue;
            }
            bot = pick(records, id);
            if (
              bot.mode !== run.mode ||
              (!executorFault && bot.status === 'running' && bot.sessionExpiresAt !== run.endsAt)
            ) {
              // Another tab has stopped the run, and may have switched the bot to the other mode and started it again.
              // This failure says nothing about that run. A fault of the executor may: it can concern an order.
              setError(failure);
              continue;
            }
            if (endedHere && bot.status !== 'running') {
              // The tick ended this run itself and could not store that. Someone else has stored an end since: keep it.
              // The check of the status below covers this too. The two would differ only for a finished goal or a fault
              // of the executor, and neither can follow an end by the tick.
              setError(failure);
              continue;
            }
            if (failure instanceof Error && failure.message === 'bots.errors.goalComplete' && (await checkGoal(bot)))
              continue;
          } catch {
            // The record could not be read, or a finished goal not be stored. That does not decide about this failure,
            // and it says nothing about the other bots. The ledger still flags a live bot if its record allows it.
            // Nothing is written for a paper bot: its record is not known.
            if (bot.mode === 'live') await flagLive();
            else setError(failure);
            continue;
          }
          if (!executorFault && bot.status !== 'running') {
            // Another tab has paused, stopped or flagged the bot since. That stays; only the page shows this failure.
            setError(failure);
            continue;
          }
          // The executor may have stored `attention` without its reason. A pause or a stop gets no sample.
          const sample =
            ['running', 'attention'].includes(bot.status) &&
            usesGuardedMarks(bot) &&
            codec(bot.portfolio.holdings[bot.assetOut.address] ?? '0') > 0n;
          if (sample) addEquity(bot, undefined, liquidation?.status === 'blocked' ? liquidation : undefined);
          if (bot.mode === 'live') {
            // The sample is saved with the status as it was read, so it decides nothing. The ledger then flags the
            // bot in one transaction: a pause or a stop that another tab stores meanwhile is never replaced.
            if (sample) await deps.storage.saveBot(bot).catch(() => undefined);
            await flagLive();
            continue;
          }
          if (unstored) addCost(bot, unstored);
          bot.status = 'attention';
          event(bot, faultReason(failure), 'error');
          // The page shows the reason even if this cannot be stored, unless another tab has just decided about the
          // bot. The other bots go on.
          const refused = await save(bot).catch((reason) => reason);
          if (!(refused instanceof DecidedElsewhere)) setError(failure);
        } finally {
          // A turn that was not noted now got past the ledger, or ended before the read that keeps failing.
          if (unreadTurns.get(id) === unreadBefore) unreadTurns.delete(id);
        }
      }
      // A page that could not be refreshed keeps the list that it has until the next tick.
      await readLedger(BOT_LIST, refresh).catch(passUnread);
    } catch (failure) {
      for (const id of [...sessions]) revoke(id);
      setError(failure);
    } finally {
      ticking = false;
      progressAt = undefined;
      noProgress.value = false;
      if (blockQueued && !disposed) {
        blockQueued = false;
        const nextBlock = queuedBlock;
        queuedBlock = undefined;
        queueMicrotask(() => void tick(nextBlock));
      }
    }
  };
  /** Revoke only the requested sessions immediately; late persistence cannot overwrite a newer Start. */
  const pauseSessions = (ids: Iterable<string>) => {
    const selected = new Set(ids);
    const campaignIds = new Set(
      [...selected]
        .map((id) => bots.value.find((bot) => bot.id === id)?.discoveryCampaignId)
        .filter((id): id is string => Boolean(id))
    );
    for (const id of selected) {
      const goal = isGoalId(id);
      const stopped = revoke(id);
      const version = sessionVersions.get(id);
      if (goal) {
        void stopped.then(refresh).catch(setError);
        continue;
      }
      const store = () =>
        find(id).then(async (bot) => {
          if (sessionVersions.get(id) !== version) return;
          if (hasGoalExecutionMarker(bot)) {
            await revoke(id);
            await refresh();
            return;
          }
          // Only an open run needs this. A pause by the user, a flag or a failed first start must stay as it is.
          // The ledger checks that itself, on the record as it is when it writes.
          if (deps.storage.pauseBot) {
            await deps.storage.pauseBot(id, 'session');
            return;
          }
          if (!runWasInterrupted(bot)) return;
          bot.status = 'paused';
          event(bot, 'bots.events.sessionPaused');
          return deps.storage.saveBot(bot);
        });
      // A fill can replace the record after it was read, and one write can fail: read again and save once more.
      void store().catch(store).catch(setError);
    }
    for (const id of campaignIds) void deps.live.stopCampaign(id).catch(setError);
  };
  const pauseAll = () => pauseSessions([...sessions, ...goalSessions, ...pendingStarts]);
  /** The page went offline or is being closed. Counted first: a campaign start in flight has no session to pause yet. */
  const interrupt = () => {
    interruptions += 1;
    pauseAll();
  };
  const pauseLegacySessions = () => pauseSessions([...sessions, ...pendingStarts].filter((id) => !isGoalId(id)));
  /** Rebind subscriptions after a connection change; stale subscription callbacks cannot schedule work. */
  const bindBlocks = async () => {
    if (!deps.subscribeBlocks || disposed || subscribing) return;
    const context = nodeContext();
    if (unsubscribeBlocks && blockSubscriptionContext === context) return;
    unsubscribeBlocks?.();
    unsubscribeBlocks = undefined;
    blockSubscriptionContext = context;
    const version = ++subscriptionVersion;
    if (!deps.agent.status().node.connected) return;
    subscribing = true;
    try {
      const stop = await deps.subscribeBlocks((height) => {
        if (!disposed && version === subscriptionVersion && nodeContext() === context) {
          const block = Number.isSafeInteger(height) && height! > 0 ? height : undefined;
          if (block !== undefined) {
            if (latestFinalizedBlock !== undefined && block <= latestFinalizedBlock) return;
            latestFinalizedBlock = block;
          }
          if (ticking) {
            // A tick can wait more than a minute for an order. Without this record the one-second timer would
            // take that wait for a sleeping browser and pause the bots.
            markAwake(deps.now());
            blockQueued = true;
            queuedBlock = block;
          } else void tick(block);
        }
      });
      if (disposed || version !== subscriptionVersion || nodeContext() !== context) stop();
      else unsubscribeBlocks = stop;
    } catch {
      /* Bounded polling remains available while subscription setup retries. */
    } finally {
      subscribing = false;
    }
  };
  /** Refresh public liquidity eligibility without consulting wallet balances or excluding lesser-known tokens. */
  const refreshAssets = async () => {
    if (assetsLoading.value || disposed) return;
    assetsLoading.value = true;
    const context = nodeContext();
    try {
      const found = deps.eligibleAssets ? await deps.eligibleAssets() : await deps.agent.assets();
      if (!disposed && (deps.eligibleAssets || nodeContext() === context) && (deps.eligibleAssets || found.length)) {
        assets.value = found.map(cleanAsset);
        assetsError.value = '';
        assetsLoaded.value = true;
      }
    } catch (failure) {
      // Expose only recognized public errors; retrying never clears failure before a successful read.
      if (!disposed) {
        const key = failure instanceof Error ? failure.message : '';
        assetsError.value = ['bots.errors.stale', 'bots.errors.config', 'bots.errors.denomination'].includes(key)
          ? key
          : 'bots.errors.stale';
      }
    } finally {
      assetsLoading.value = false;
      assetsAt = deps.now();
    }
  };
  const visibility = () => {
    // Campaign authority requires an active tab; other legacy sessions retain their original behavior.
    if (document.hidden)
      pauseSessions([
        ...pendingStarts,
        ...[...sessions].filter((id) => Boolean(bots.value.find((bot) => bot.id === id)?.discoveryCampaignId)),
      ]);
  };

  const discardGoalReview = (id: string) => {
    const entry = goalReviews.get(id);
    goalReviews.delete(id);
    if (entry) deps.goalApplication?.discardReview(entry.review);
  };
  const prepareGoalReview = async (options: { signal?: AbortSignal; draftId?: string; bundleId?: string } = {}) => {
    const app = deps.goalApplication;
    if (!app?.bundleIds.length) throw Error('bots.errors.research');
    const original = readConnectionIdentity();
    const current = () => {
      if (disposed || options.signal?.aborted || readConnectionIdentity() !== original)
        throw Error('bots.errors.session');
    };
    current();
    const ready = await deps.agent.ready({ requireNode: true, requireWallet: true });
    current();
    status.value = ready;
    const summary = await app.prepareQualification(options.bundleId ?? app.bundleIds[0]);
    current();
    const review = await app.preview({
      bundleId: summary.bundleId,
      draftId: options.draftId ?? crypto.randomUUID(),
      account: ready.wallet.address,
      source: ready.wallet.source,
    });
    try {
      current();
      const bot = goalReviewPresentation(summary, review, deps.now());
      discardGoalReview(bot.id);
      goalReviews.set(bot.id, { review, summary, identity: original });
      return {
        bot,
        funding:
          review.funding.kind === 'preview'
            ? { sufficient: review.funding.sufficient, assets: copy(review.funding.assets) }
            : { sufficient: true, assets: [] },
        draftId: review.draftId,
      };
    } catch (error) {
      app.discardReview(review);
      throw error;
    }
  };
  const prepareExistingGoalReview = async (id: string, options: { signal?: AbortSignal } = {}) => {
    const app = deps.goalApplication;
    if (!app?.bundleIds.length) throw Error('bots.errors.research');
    const original = readConnectionIdentity();
    const current = () => {
      if (disposed || options.signal?.aborted || readConnectionIdentity() !== original)
        throw Error('bots.errors.session');
    };
    current();
    const ready = await deps.agent.ready({ requireNode: true, requireWallet: true });
    current();
    const { qualification: summary, review } = await app.previewExisting({
      botId: id,
      account: ready.wallet.address,
      source: ready.wallet.source,
    });
    try {
      current();
      if (review.bot.id !== id) throw Error('bots.errors.research');
      const bot = goalReviewPresentation(summary, review, deps.now());
      discardGoalReview(id);
      goalReviews.set(id, { review, summary, identity: original });
      return { bot, funding: copy(review.funding) };
    } catch (error) {
      app.discardReview(review);
      throw error;
    }
  };

  /** Re-read verified history and replay the sealed holdout before any live campaign review. */
  const verifyDiscoveryFinalist = async (
    finalist: DiscoveryFinalist,
    session: NonNullable<Awaited<ReturnType<ReturnType<typeof createIndexedDbDiscoveryStore>['load']>>>,
    maxDrawdownPercent: string
  ) => {
    if (
      finalist.status !== 'qualified' ||
      finalist.holdoutState !== 'complete' ||
      finalist.template.mode !== 'paper' ||
      finalist.template.account !== 'paper' ||
      finalist.template.network !== 'paper' ||
      finalist.template.sessionExpiresAt !== 0 ||
      finalist.template.strategy.kind === 'ai' ||
      JSON.stringify(finalist.template.strategy) !== JSON.stringify(finalist.strategy) ||
      JSON.stringify(finalist.template.research) !== JSON.stringify(finalist.research) ||
      finalist.research.validation !== 'holdout' ||
      !finalist.research.qualification ||
      finalist.holdout.startAt !== session.window.holdoutStartAt ||
      finalist.holdout.endAt !== session.window.endAt ||
      !passesDiscoveryGate(finalist.holdout, maxDrawdownPercent, 5)
    )
      throw new Error('bots.errors.research');
    const qualification = finalist.research.qualification;
    if (
      qualification.startAt !== finalist.holdout.startAt ||
      qualification.endAt !== finalist.holdout.endAt ||
      qualification.returnPercent !== finalist.holdout.returnPercent ||
      qualification.drawdownPercent !== finalist.holdout.drawdownPercent ||
      qualification.trades !== finalist.holdout.trades ||
      qualification.coverage !== finalist.holdout.coverage
    )
      throw new Error('bots.errors.research');
    const settings = {
      ...finalist.settings,
      historyStartAt: session.window.startAt,
      historyEndAt: session.window.endAt,
    };
    const researchBot = createResearchBot(settings, session.assets, deps.now());
    const history = await discoveryReviewHistory.load(researchBot, settings);
    if (
      !completeDiscoveryHistory(history, session.window.startAt, session.window.endAt) ||
      JSON.stringify(history.identity) !== JSON.stringify(finalist.historyIdentity) ||
      (await fingerprintDiscoveryHistory(history)) !== finalist.historyFingerprint
    )
      throw new Error('bots.errors.history');
    const holdoutHistory = {
      ...history,
      candles: history.candles.filter(
        (candle) => candle.timestamp >= session.window.holdoutStartAt && candle.timestamp <= session.window.endAt
      ),
    };
    const warmup = history.candles.filter((candle) => candle.timestamp < session.window.holdoutStartAt).slice(-201);
    const replay = runResearch(
      { ...finalist.settings, historyStartAt: session.window.holdoutStartAt, historyEndAt: session.window.endAt },
      session.assets,
      { kind: 'historical', history: holdoutHistory },
      deps.now(),
      { strategy: finalist.strategy, warmupCandles: warmup }
    );
    const comparable = compareResearchResult(replay, warmup.length);
    if (
      replay.result.returnPercent !== finalist.holdout.returnPercent ||
      replay.result.drawdownPercent !== finalist.holdout.drawdownPercent ||
      replay.result.trades !== finalist.holdout.trades ||
      replay.result.coverage !== finalist.holdout.coverage ||
      comparable.excessReturnPercent !== finalist.holdout.excessReturnPercent ||
      comparable.benchmark?.returnPercent !== finalist.holdout.benchmarkReturnPercent
    )
      throw new Error('bots.errors.research');
    await assertReviewDenomination(finalist.historyIdentity);
  };

  /** Read combined transferable funding without giving any bot a signer. */
  const campaignFunding = async (campaignBots: BotDefinition[]) => {
    if (!deps.readAssetBalance) throw new Error('bots.errors.balance');
    const account = campaignBots[0].account;
    const network = campaignBots[0].network;
    const existing = (await deps.storage.listBots()).filter(
      (bot) =>
        sameBotAccount(bot.account, account) &&
        bot.network === network &&
        bot.mode === 'live' &&
        !['idle', 'stopped'].includes(bot.status) &&
        !campaignBots.some((member) => member.id === bot.id)
    );
    const all = [...existing, ...campaignBots];
    const assetByAddress = new Map<string, BotAsset>();
    for (const bot of all)
      for (const asset of [bot.assetIn, bot.assetOut, bot.policy.feeAsset]) assetByAddress.set(asset.address, asset);
    const balances = Object.fromEntries(
      await Promise.all(
        [...assetByAddress.values()].map(async (asset) => [
          asset.address,
          codec(await deps.readAssetBalance!(asset.address, account, asset.decimals)).toString(),
        ])
      )
    );
    const assetsWithFunds = [...assetByAddress.values()].map((asset) => {
      const balance = codec(balances[asset.address]);
      const committed = existing.reduce((sum, bot) => sum + codec(bot.portfolio.holdings[asset.address] ?? '0'), 0n);
      const required = campaignBots.reduce((sum, bot) => sum + codec(bot.portfolio.holdings[asset.address] ?? '0'), 0n);
      return {
        asset,
        availableCodec: (balance > committed ? balance - committed : 0n).toString(),
        requiredCodec: required.toString(),
      };
    });
    return {
      sufficient: assetsWithFunds.every((item) => codec(item.availableCodec) >= codec(item.requiredCodec)),
      assets: assetsWithFunds,
      balances,
    };
  };
  /** What the user approved, as stored. Undefined for settings that cannot be read: they equal nothing. */
  const approvedSettings = (bot: BotDefinition): string | undefined => {
    try {
      return consentIdentity(bot);
    } catch {
      return undefined;
    }
  };
  /**
   * What the page shows of a bot for the decision to start it, with its mode. The account and the network are left
   * out: a start fills them in itself. The run of a goal is part of it, since a goal goes on over a Stop and its
   * opening value decides where the loss limit ends the next run.
   */
  const shownSettings = (bot: BotDefinition): string => {
    let settings: string | undefined;
    try {
      settings = reviewedSettings(bot);
    } catch {
      /* Only the mode is compared then. The checks of the start refuse such settings. */
    }
    return JSON.stringify([bot.mode, settings]);
  };
  /** The same without the run of the goal: what a review of a bot that has never run shows of it. */
  const settingsOf = (bot: BotDefinition): string => shownSettings({ ...bot, goalState: undefined });
  /** The run of a goal that a page shows: when it began, and with what. */
  const shownGoalRun = (bot: BotDefinition | undefined): string =>
    JSON.stringify([bot?.goalState?.startedAt, bot?.goalState?.baselineValue]);
  /** A bot whose settings and goal stay as they are until it is stopped. */
  const mustStopFirst = (bot: BotDefinition): boolean =>
    bot.status === 'running' || (bot.mode === 'live' && !['idle', 'stopped'].includes(bot.status));
  /**
   * An edit or a new run of a goal that the ledger did not take. Another tab may have started the bot since it was
   * read: the page then shows the bot as it is stored, and the message says that it has to be stopped first.
   */
  const refusedChange = async (id: string, failure: unknown): Promise<never> => {
    const stored = await refresh().then(
      () => bots.value.find((item) => item.id === id),
      () => undefined
    );
    throw stored && mustStopFirst(stored) ? new Error('bots.errors.stopToEdit') : failure;
  };
  /** Everything that an edit can change in a stored bot. A paper start stores the whole record, so it compares it all. */
  const editedSettings = (bot: BotDefinition): string =>
    JSON.stringify([approvedSettings(bot), bot.name, providerNames(bot)]);
  /** Start or continue one bot in this tab. `startBot` runs it as a user action; `continueRuns` runs it quietly. */
  const start = async (id: string, options: BotStartOptions, automatic = false): Promise<void> => {
    // The `catch` below ends the bot's session. A second start that fails must not end the run that stands.
    syncActiveIds();
    if (runsHere(id)) throw new Error('bots.errors.busy');
    pendingStarts.add(id);
    try {
      const version = sessionVersions.get(id);
      const heldFault = held.get(id)?.fault;
      const sleepsBefore = sleepsRecorded;
      /**
       * A start that spans a sleep is refused, whoever noticed the sleep. As after any sleep the bots that need this
       * tab are paused; an exact goal that already runs is left to its own runtime. The silence stays unrecorded, so
       * a start is refused until the next block or tick.
       */
      const assertStarting = () => {
        const silent = deps.now() - lastTick > 60_000;
        if (silent) pauseLegacySessions();
        if (
          silent ||
          sleepsRecorded !== sleepsBefore ||
          disposed ||
          sessionVersions.get(id) !== version ||
          document.hidden
        )
          throw new Error('bots.errors.session');
      };
      if (document.hidden) throw new Error('bots.errors.hidden');
      if (options.expectedConnection && options.expectedConnection !== readConnectionIdentity())
        throw new Error('bots.errors.session');
      // The end of a goal that could not be stored is not the user's to replace, as a held Pause or fault is: the
      // page could not show it, and the next price may be a better one. A start by hand stores it first, and the
      // record that is read below decides. While the ledger does not answer, the start fails and the end stays held.
      const ended = automatic ? undefined : held.get(id)?.ended;
      // What the page showed when the user pressed, taken before anything is read: the page reads its list again at
      // the end of every tick, and that read may end while this start reads the record.
      const shown = automatic ? undefined : bots.value.find((item) => item.id === id);
      const shownBefore = shown && shownSettings(shown);
      const shownEnd = shown?.sessionExpiresAt;
      if (ended)
        await storeGoal(id, ended.goal, ended.state).catch((failure: unknown) => {
          // The ledger has answered, and does not take this for the end of the goal: a target without a final order
          // in the run that is stored by now, for one. Then it is no result, and this start looks at a fresh price as
          // any other does. It would be refused for ever otherwise.
          if (!(failure instanceof Error) || failure.message !== 'bots.errors.goal') throw failure;
          release(id, 'ended');
        });
      const bot = await find(id);
      // Before the account and the network are filled in below: the comparison is of stored records.
      const approved = approvedSettings(bot);
      // The page asks for a start, and for the consent to a live run, by the mode and the settings that it shows.
      // Another tab may have changed them since, an order limit for one: then the user decides again on what the page
      // shows after this refusal. What a run changes itself, its log and its holdings, may differ.
      if (shown && shownBefore !== shownSettings(bot)) throw new Error('bots.errors.session');
      // A Continue goes on until the end that the page shows. Another tab may have stopped the bot and started it
      // again since: that run ends later. A run that was only stopped has no end, and is told below that it has ended.
      if (shown && options.continueRun && bot.sessionExpiresAt && shownEnd !== bot.sessionExpiresAt)
        throw new Error('bots.errors.session');
      // A first start names the review that the user confirmed, the Autopilot's for one, and that review shows its own
      // draft. A press that failed has stored the draft already, and another tab may have edited the stored bot
      // since. The opening of the goal, which that press may have stored too, is no edit.
      const draft = options.expectedConnection ? liveReviews.get(id)?.bot : undefined;
      if (draft && settingsOf(draft) !== settingsOf(bot)) throw new Error('bots.errors.session');
      const settings = editedSettings(bot);
      const control = controlOf(bot);
      const reviewed = bot.mode === 'paper' ? copy(bot) : undefined;
      if (bot.discoveryCampaignId) throw new Error('bots.errors.policy');
      if (automatic && !runWasInterrupted(bot)) throw new Error('bots.errors.session');
      if (bot.portfolio.stressedExit && !codec(bot.portfolio.holdings[bot.assetOut.address]))
        throw new Error('bots.errors.session');
      if (options.continueRun) {
        // Exact goals resume through their own runtime; a run with no time left needs a new start.
        if (isGoalId(id) || hasGoalExecutionMarker(bot)) throw new Error('bots.errors.policy');
        // Older mode changes left the previous deadline on idle records. Only an open run can continue.
        if (!['running', 'paused', 'attention'].includes(bot.status) || !runHasTimeLeft(bot, deps.now()))
          throw new Error('bots.errors.runEnded');
      }
      if (isGoalId(id) || hasGoalExecutionMarker(bot)) {
        assertStarting();
        if (!deps.goalRuntime) throw new Error('bots.errors.policy');
        const goal = readGoalExecutionBot(bot);
        const ready = await deps.agent.ready({ requireNode: true, requireWallet: true });
        assertStarting();
        const context = syncContext(id);
        assertStarting();
        if (options.expectedConnection && options.expectedConnection !== readConnectionIdentity())
          throw new Error('bots.errors.session');
        if (goal.network !== ready.node.genesisHash || goal.account !== ready.wallet.address)
          throw new Error('bots.errors.session');
        await deps.goalRuntime.start(goal, options.password);
        assertStarting();
        assertContext(context);
        if (!deps.goalRuntime.active(id)) throw new Error('bots.errors.session');
        sessionVersions.set(id, (sessionVersions.get(id) ?? 0) + 1);
        goalSessions.add(id);
        syncActiveIds();
        await refresh();
        return;
      }
      validateBotDefinition(bot);
      requireTargetFees(bot.strategy, bot.research);
      if (await checkGoal(bot)) throw new Error('bots.errors.goalComplete');
      if (bot.strategy.kind === 'ai') providerOf(bot);
      if (deps.lockRun && !runLocks.has(id)) {
        const release = await deps.lockRun(id);
        if (!release) throw new Error('bots.errors.elsewhere');
        // Stored first, so a pause during the wait releases it through revoke.
        runLocks.set(id, release);
        assertStarting();
      }
      const ready = await deps.agent.ready({ requireNode: true, requireWallet: bot.mode === 'live' });
      assertStarting();
      const context = syncContext(id);
      assertStarting();
      if (options.expectedConnection && options.expectedConnection !== readConnectionIdentity())
        throw new Error('bots.errors.session');
      if (bot.network !== 'paper' && bot.network !== ready.node.genesisHash) throw new Error('bots.errors.network');
      bot.network = ready.node.genesisHash;
      if (bot.mode === 'live') {
        if (isLiveSmart(bot)) {
          if (options.continueRun) {
            if (!['running', 'paused', 'attention'].includes(bot.status)) throw new Error('bots.errors.session');
          } else {
            // Only a newly reviewed, unchanged draft can grant a fresh 14-day window.
            const review = liveReviews.get(id);
            if (
              !review ||
              review.identity !== options.expectedConnection ||
              review.expiresAt <= deps.now() ||
              JSON.stringify(review.bot) !== JSON.stringify(bot)
            )
              throw new Error('bots.errors.session');
          }
          await assertReviewDenomination({ genesisHash: bot.network, denominator: bot.smartDenominator! });
          assertStarting();
          assertContext(context);
        }
        // A paper record can become live without the simple-flow review.
        // Bind its retained study after resolving the real network, before any wallet authority.
        const goalEvidence = bot.research && validateGoalResearchSnapshot(bot.research);
        if (goalEvidence?.protocol === 'goal-episodes-v3') {
          assertGoalResearchBinding(bot, goalEvidence);
          await assertReviewDenomination(goalEvidence.history.identity);
          assertStarting();
          assertContext(context);
        }
        if (bot.account !== 'paper' && !sameBotAccount(bot.account, ready.wallet.address))
          throw new Error('bots.errors.wallet');
        bot.account = ready.wallet.address;
        // The allocation refuses any pending order of the account. Resolve the other bots' orders too if possible.
        // Automatic starts share one limited check, or every interrupted bot would repeat the same scan.
        if (automatic) await checkPendingOrders(bot);
        else {
          await deps.live.reconcile(bot);
          await reconcileOwners((await accountPendingOrders(bot)).filter((order) => order.botId !== id));
        }
        // Refuse here while this bot's own order is open: it could still settle after the read below.
        if ((await deps.storage.listOrders(id)).some(pendingOrder)) throw new Error('bots.errors.pending');
        // A recovered fill changes the holdings, the open lot, its actual age and the cooldown.
        const reconciled = await find(id);
        // A pause, a stop or a flag stored since the first read wins. The copies below would otherwise join the old
        // status with the new log, and the executor could no longer tell that anything had changed.
        if (!hasControl(reconciled, control)) throw new Error('bots.errors.session');
        // The same goes for a setting that another tab saved: the executor compares only with what it reads itself,
        // which would already be the new setting, and the start would store the old one over it.
        if (approved === undefined || approvedSettings(reconciled) !== approved) throw new Error('bots.errors.session');
        if (isLiveSmart(bot) && consentIdentity(reconciled) !== consentIdentity(bot))
          throw new Error('bots.errors.session');
        if (automatic && !runWasInterrupted(reconciled)) throw new Error('bots.errors.session');
        bot.portfolio = reconciled.portfolio;
        bot.state = reconciled.state;
        bot.activity = reconciled.activity;
        if (isLiveSmart(bot)) validateBotDefinition(bot);
        assertStarting();
        assertContext(context);
        if (options.expectedConnection) {
          const review = liveReviews.get(id);
          if (!review || review.expiresAt <= deps.now() || review.identity !== options.expectedConnection)
            throw new Error('bots.errors.session');
          await assertReviewDenomination(review.denomination);
          if (options.expectedConnection !== readConnectionIdentity()) throw new Error('bots.errors.session');
          assertStarting();
        }
        if (bot.goal) {
          const { candle } = await observe(bot);
          assertStarting();
          if (await checkGoal(bot, candle, false)) throw new Error('bots.errors.goalComplete');
          assertStarting();
          assertContext(context);
        }
        if (options.continueRun) await deps.live.authorize(bot, options.password, { endsAt: bot.sessionExpiresAt });
        else await deps.live.authorize(bot, options.password);
        if (isLiveSmart(bot)) liveReviews.delete(id);
      } else {
        if (bot.goal) {
          const { candle } = await observe(bot);
          assertStarting();
          if (await checkGoal(bot, candle, false)) throw new Error('bots.errors.goalComplete');
        }
        // Another tab may have decided about the bot or edited it while this start waited. This copy would replace
        // both. The ledger also compares the stored control state and settings atomically at the final write.
        const current = (await listBots()).find((item) => item.id === id);
        if (!hasControl(current, control)) throw new DecidedElsewhere('bots.errors.stale');
        if (editedSettings(current) !== settings) throw new Error('bots.errors.session');
        bot.status = 'running';
        if (options.continueRun) event(bot, 'bots.events.continued');
        else {
          bot.sessionExpiresAt = deps.now() + bot.policy.sessionDurationMs;
          event(bot, 'bots.events.started');
        }
        await savePaper(bot, control, reviewed);
      }
      assertStarting();
      assertContext(context);
      // An earlier Pause, Stop or fault that could not be stored: a start by hand replaces what was held when it
      // began. A turn that failed may have come to hold the bot while this start was waiting. That fault refuses it,
      // and an automatic start is refused by anything held.
      const fault = held.get(id)?.fault;
      if ((automatic && held.has(id)) || (fault && fault !== heldFault)) throw new Error('bots.errors.session');
      held.delete(id);
      sessionVersions.set(id, (sessionVersions.get(id) ?? 0) + 1);
      sessions.add(id);
      // No sign of life: recorded as one, a start would hide a sleep from an order of another bot in progress.
      syncActiveIds();
      // The run is stored and has begun. A page that could not be refreshed keeps its list until the next tick.
      await refresh().catch(() => undefined);
    } catch (failure) {
      // A pause or stop may be what made this start fail. It still has to save its result.
      await revoke(id, true).catch(() => undefined);
      throw failure;
    } finally {
      pendingStarts.delete(id);
    }
  };
  const api = {
    bots,
    selectedId,
    selectedBot,
    assets,
    assetsLoading,
    assetsError,
    assetsLoaded,
    loading,
    busy,
    error,
    chartCandles,
    backtestResult,
    walletConnected,
    walletAddress,
    externalWallet,
    providerConnectedIds,
    sessionActiveIds,
    /**
     * For `NO_PROGRESS_MS` the scheduler works on something without completing a step, such as a wallet prompt, or an
     * operation of the page keeps it from working, such as a start, or the turns of a bot end at a ledger read without
     * an answer.
     */
    noProgress: computed(() => noProgress.value || turnsUnread.value),
    connectionIdentity,
    discoveryCampaigns,
    /** Recheck a complete sealed checkpoint and form one unsigned, memory-only campaign review. */
    prepareDiscoveryCampaign: (approval: Omit<DiscoveryApproval, 'password'>): Promise<DiscoveryCampaignReview> =>
      guard(async () => {
        if (disposed || document.hidden || deps.isExternal()) throw new Error('bots.errors.wallet');
        const finalists = approval.finalists;
        if (
          !Array.isArray(finalists) ||
          finalists.length < 1 ||
          finalists.length > 3 ||
          new Set(finalists.map((item) => item.id)).size !== finalists.length
        )
          throw new Error('bots.errors.research');
        const checkpoint = await createIndexedDbDiscoveryStore().load();
        if (!checkpoint || checkpoint.status !== 'complete' || checkpoint.phase !== 'complete')
          throw new Error('bots.errors.research');
        const selected = finalists.map((supplied) => {
          const stored = checkpoint.finalists.find((item) => item.id === supplied.id);
          if (!stored || JSON.stringify(stored) !== JSON.stringify(supplied)) throw new Error('bots.errors.research');
          return stored;
        });
        const ready = await deps.agent.ready({ requireNode: true, requireWallet: true });
        status.value = ready;
        if (
          !ready.wallet.connected ||
          !ready.wallet.address ||
          !ready.node.connected ||
          !ready.node.genesisHash ||
          deps.isExternal()
        )
          throw new Error('bots.errors.wallet');
        const identity = readConnectionIdentity();
        const campaignId = crypto.randomUUID();
        const limits: Record<string, string> = {};
        const campaignBots: BotDefinition[] = [];
        for (const finalist of selected) {
          const entry = approval.values[finalist.id];
          if (
            !entry ||
            !checkpoint.pairs.some((pair) => pair.key === finalist.pairKey && pair.status === 'ready') ||
            finalist.historyIdentity.genesisHash !== ready.node.genesisHash ||
            !assets.value.some((asset) => asset.address === finalist.template.assetIn.address) ||
            !assets.value.some((asset) => asset.address === finalist.template.assetOut.address)
          )
            throw new Error('bots.errors.research');
          await verifyDiscoveryFinalist(finalist, checkpoint, entry.maxDrawdownPercent);
          if (identity !== readConnectionIdentity()) throw new Error('bots.errors.session');
          const bot = createPaperBotFromTemplate(finalist.template, checkpoint.assets, deps.now());
          const { allocation, orderLimit, fee } = checkedStudiedDiscoveryLimits(bot, entry);
          if (
            codec(allocation) <= 0n ||
            codec(orderLimit) <= 0n ||
            codec(fee) <= 0n ||
            codec(orderLimit) > codec(allocation) ||
            codec(toCodec(bot.strategy.amount, bot.assetIn.decimals)) > codec(orderLimit)
          )
            throw new Error('bots.errors.policy');
          const initial = { [bot.assetIn.address]: allocation, [bot.assetOut.address]: '0' };
          initial[XOR.address] = (codec(initial[XOR.address] ?? '0') + codec(fee)).toString();
          bot.mode = 'live';
          bot.status = 'paused';
          bot.account = ready.wallet.address;
          bot.network = ready.node.genesisHash;
          bot.discoveryCampaignId = campaignId;
          bot.sessionExpiresAt = 0;
          bot.portfolio = { initial: copy(initial), holdings: copy(initial), feesPaidCodec: '0', trades: 0 };
          bot.policy.feeBudgetCodec = fee;
          bot.policy.maxTradeCodec[bot.assetIn.address] = orderLimit;
          bot.policy.sessionDurationMs = DISCOVERY_GRANT_MAX_MS;
          bot.research = copyResearchSnapshot(finalist.research, deps.now());
          delete bot.goal;
          delete bot.goalState;
          validateBotDefinition(bot);
          limits[bot.id] = entry.maxDrawdownPercent;
          campaignBots.push(bot);
        }
        const mark = await campaignMark(campaignBots);
        if (
          identity !== readConnectionIdentity() ||
          selected.some((item) => item.historyIdentity.denominator !== mark.denominator)
        )
          throw new Error('bots.errors.denomination');
        const campaign = createDiscoveryCampaign(
          campaignId,
          campaignBots,
          mark,
          toCodec(approval.sharedCapXor, XOR.decimals),
          limits,
          deps.now()
        );
        const funding = await campaignFunding(campaignBots);
        if (identity !== readConnectionIdentity()) throw new Error('bots.errors.session');
        const review: DiscoveryCampaignReview = {
          id: campaignId,
          campaign: copy(campaign),
          bots: copy(campaignBots),
          mark: copy(mark),
          funding: { sufficient: funding.sufficient, assets: funding.assets },
          expiresAt: deps.now() + 60_000,
        };
        discoveryCampaignReviews.set(campaignId, { ...review, identity });
        return copy(review);
      }),
    /** One password unlocks only the unchanged reviewed set, after fresh funding and finalized cap checks. */
    startDiscoveryCampaign: (reviewId: string, password: string): Promise<void> =>
      guard(async () => {
        const sleepsBefore = sleepsRecorded;
        const interruptionsBefore = interruptions;
        /** Offline now, or offline or closed at any time since this start began. */
        const interrupted = () => !navigator.onLine || interruptions !== interruptionsBefore;
        const review = discoveryCampaignReviews.get(reviewId);
        if (
          !review ||
          review.expiresAt <= deps.now() ||
          review.identity !== readConnectionIdentity() ||
          document.hidden ||
          interrupted() ||
          !password
        )
          throw new Error('bots.errors.session');
        const managed = campaignStorage();
        const mark = await campaignMark(review.bots);
        if (mark.denominator !== review.mark.denominator || review.identity !== readConnectionIdentity())
          throw new Error('bots.errors.denomination');
        const committed = review.bots.reduce((sum, bot) => sum + codec(mark.values[bot.id]?.capitalXorCodec ?? ''), 0n);
        if (committed > codec(review.campaign.sharedCapXorCodec)) throw new Error('bots.errors.policy');
        const funding = await campaignFunding(review.bots);
        if (!funding.sufficient) throw new Error('bots.errors.balance');
        const existing = (await managed.listCampaigns()).find((item) => item.id === reviewId);
        if (existing) {
          if (
            JSON.stringify(existing.consent) !== JSON.stringify(review.campaign.consent) ||
            existing.status !== 'paused'
          )
            throw new Error('bots.errors.policy');
          const latestBots = await deps.storage.listBots();
          if (
            review.bots.some((bot) => {
              const latest = latestBots.find((item) => item.id === bot.id);
              return (
                !latest ||
                latest.status !== bot.status ||
                JSON.stringify(latest.portfolio) !== JSON.stringify(bot.portfolio)
              );
            })
          )
            throw new Error('bots.errors.stale');
          if (
            (await deps.storage.listOrders()).some(
              (order) =>
                sameBotAccount(order.account, existing.account) &&
                order.network === existing.network &&
                pendingOrder(order)
            )
          )
            throw new Error('bots.errors.pending');
        } else {
          const campaign = createDiscoveryCampaign(
            reviewId,
            copy(review.bots),
            mark,
            review.campaign.sharedCapXorCodec,
            Object.fromEntries(review.bots.map((bot) => [bot.id, review.campaign.progress[bot.id].maxDrawdownPercent])),
            deps.now()
          );
          await managed.createCampaign(campaign, copy(review.bots), funding.balances);
        }
        const versions = review.bots.map((bot) => sessionVersions.get(bot.id));
        let authorized = false;
        try {
          if (interrupted()) throw new Error('bots.errors.session');
          await deps.live.authorizeCampaign(reviewId, password);
          authorized = true;
          // The last read comes before the members enter the scheduler. A pause of this tab finds a member's
          // campaign through the page's list, which does not know a new campaign before this read.
          await refresh();
          const active = discoveryCampaigns.value.find((item) => item.id === reviewId);
          if (!active || active.status !== 'running') throw new Error('bots.errors.session');
          // As in `start`: a start that spans a sleep is refused, whoever noticed the sleep first, and so is
          // one that ends in a hidden or closed tab, or that lost its connection or its page on the way, however
          // briefly. The start is no sign of life either: recorded as one, it would hide the sleep from a tick
          // that is working on another bot's order. The silence stays unrecorded, so the next tick, block or
          // look of the executor pauses the bots as after any sleep.
          if (
            disposed ||
            document.hidden ||
            interrupted() ||
            deps.now() - lastTick > 60_000 ||
            sleepsRecorded !== sleepsBefore
          )
            throw new Error('bots.errors.session');
          // Paused meanwhile: the list read above may be older than that.
          if (review.bots.some((bot, index) => sessionVersions.get(bot.id) !== versions[index]))
            throw new Error('bots.errors.session');
          // Nothing is awaited from here on, so no pause can fall between these checks and the sessions.
          for (const id of active.botIds) {
            if (active.progress[id].outcome !== 'active') continue;
            sessionVersions.set(id, (sessionVersions.get(id) ?? 0) + 1);
            sessions.add(id);
            // As after a manual start: what an earlier run left behind does not count for this one.
            held.delete(id);
            forgetClocks(id);
          }
          for (const bot of review.bots) unreadRuns.delete(accountKey(bot));
          syncActiveIds();
          discoveryCampaignReviews.delete(reviewId);
        } catch (failure) {
          // The members are not in the scheduler yet, so nothing else would take a new grant back. A campaign
          // that was created above stays, paused, and is shown.
          const takeBack = () => deps.live.stopCampaign(reviewId);
          const kept =
            authorized &&
            (await takeBack()
              .catch(takeBack)
              .then(
                () => false,
                () => true
              ));
          await refresh().catch(() => undefined);
          // The grant may still stand. That matters more to the user than why the start was refused.
          if (kept) throw new Error('bots.errors.storage');
          throw failure;
        }
      }),
    /** Revoke the complete signing grant immediately and durably pause every member bot. */
    pauseDiscoveryCampaign: (id: string): Promise<void> => {
      const campaign = discoveryCampaigns.value.find((item) => item.id === id);
      if (campaign)
        for (const botId of campaign.botIds) {
          sessions.delete(botId);
          forgetClocks(botId);
          sessionVersions.set(botId, (sessionVersions.get(botId) ?? 0) + 1);
        }
      syncActiveIds();
      const stopped = deps.live.stopCampaign(id);
      return guard(async () => {
        await stopped;
        await refresh();
      }, true);
    },
    /** Close the entire fixed set and release its allocations after receipt reconciliation. */
    closeDiscoveryCampaign: (id: string): Promise<void> => {
      const visible = discoveryCampaigns.value.find((item) => item.id === id);
      if (visible)
        for (const botId of visible.botIds) {
          sessions.delete(botId);
          forgetClocks(botId);
          sessionVersions.set(botId, (sessionVersions.get(botId) ?? 0) + 1);
        }
      syncActiveIds();
      const stopped = deps.live.stopCampaign(id);
      return guard(async () => {
        await stopped;
        const managed = campaignStorage();
        const campaign = (await managed.listCampaigns()).find((item) => item.id === id);
        if (!campaign || campaign.status === 'running' || campaign.grant) throw new Error('bots.errors.session');
        const stored = await deps.storage.listBots();
        const members = campaign.botIds.map((botId) => stored.find((bot) => bot.id === botId));
        if (members.some((bot) => !bot)) throw new Error('bots.errors.storage');
        for (const bot of members as BotDefinition[])
          if ((await deps.storage.listOrders(bot.id)).some(pendingOrder)) await deps.live.reconcile(bot);
        await managed.closeCampaign(id);
        await refresh();
      }, true);
    },
    /** Explicit resume review; this does not restore the previous in-memory signer. */
    prepareDiscoveryCampaignResume: (id: string): Promise<DiscoveryCampaignReview> =>
      guard(async () => {
        const managed = campaignStorage();
        const campaign = (await managed.listCampaigns()).find((item) => item.id === id);
        if (!campaign || campaign.status !== 'paused' || document.hidden || deps.isExternal())
          throw new Error('bots.errors.policy');
        const stored = await deps.storage.listBots();
        const members = campaign.botIds.map((botId) => stored.find((bot) => bot.id === botId));
        if (members.some((bot) => !bot)) throw new Error('bots.errors.storage');
        for (const bot of members as BotDefinition[])
          if ((await deps.storage.listOrders(bot.id)).some(pendingOrder)) await deps.live.reconcile(bot);
        if (
          (await deps.storage.listOrders()).some(
            (order) =>
              sameBotAccount(order.account, campaign.account) &&
              order.network === campaign.network &&
              pendingOrder(order)
          )
        )
          throw new Error('bots.errors.pending');
        const refreshed = await deps.storage.listBots();
        const campaignBots = campaign.botIds.map((botId) =>
          refreshed.find((bot) => bot.id === botId)
        ) as BotDefinition[];
        const mark = await campaignMark(campaignBots);
        if (mark.denominator !== campaign.denominator) throw new Error('bots.errors.denomination');
        const funding = await campaignFunding(campaignBots);
        const review: DiscoveryCampaignReview = {
          id,
          campaign: copy(campaign),
          bots: copy(campaignBots),
          mark,
          funding: { sufficient: funding.sufficient, assets: funding.assets },
          expiresAt: deps.now() + 60_000,
        };
        discoveryCampaignReviews.set(id, { ...review, identity: readConnectionIdentity() });
        return copy(review);
      }),
    /** Public settlement evidence for an explicitly chosen feedback campaign; contains no signer. */
    readDiscoveryCampaignOrders: async (id: string): Promise<BotOrder[]> => {
      const campaign = (await campaignStorage().listCampaigns()).find((item) => item.id === id);
      if (!campaign) throw new Error('bots.errors.policy');
      const orders = await deps.storage.listOrders();
      return copy(orders.filter((order) => campaign.botIds.includes(order.botId)));
    },
    readConnectionIdentity,
    readNetworkIdentity: nodeContext,
    /** Read-only setup hint. Approval still rechecks every balance under the live account lease. */
    readWalletFunding: async (assetInAddress: string) => {
      const selected = assets.value.find((asset) => asset.address === assetInAddress);
      const current = deps.agent.status();
      const account = current.wallet.address;
      if (!selected || !account || !current.wallet.connected || !current.node.connected || !deps.readAssetBalance)
        throw new Error('bots.errors.wallet');
      const identity = readConnectionIdentity();
      const addresses = [...new Set([assetInAddress, XOR.address])];
      const amounts = await Promise.all(
        addresses.map((address) =>
          deps.readAssetBalance!(address, account, address === XOR.address ? XOR.decimals : selected.decimals)
        )
      );
      if (identity !== readConnectionIdentity() || disposed) throw new Error('bots.errors.session');
      const balances = Object.fromEntries(
        addresses.map((address, index) => [address, codec(amounts[index]).toString()])
      );
      return { assetInAddress, assetInCodec: balances[assetInAddress], xorCodec: balances[XOR.address] };
    },
    exactGoalAvailable: Boolean(deps.goalApplication?.bundleIds.length),
    /** Load one trusted release and preview its exact budget without persisting a bot. */
    prepareGoalReview: (options: { signal?: AbortSignal } = {}) => guard(() => prepareGoalReview(options)),
    /** Refresh the original draft, including after a failed Start, without replacing its epoch. */
    refreshGoalReview: (id: string, options: { signal?: AbortSignal } = {}) =>
      guard(async () => {
        const old = goalReviews.get(id);
        if (!old) throw Error('bots.errors.stale');
        deps.goalApplication!.discardReview(old.review);
        if (old.review.kind === 'goal-application-existing-review-v1') return prepareExistingGoalReview(id, options);
        return prepareGoalReview({ ...options, draftId: old.review.draftId, bundleId: old.review.bundleId });
      }),
    /** Explicit UI approval only; exact initialization never goes through legacy saveBot/authorize. */
    approveGoalReview: (id: string) =>
      guard(async () => {
        const entry = goalReviews.get(id),
          app = deps.goalApplication;
        if (!entry || !app || entry.identity !== readConnectionIdentity()) throw Error('bots.errors.session');
        const bot =
          entry.review.kind === 'goal-application-existing-review-v1'
            ? await app.approveExisting(entry.review)
            : await app.approveFunding(entry.review);
        await refresh();
        if (disposed || goalReviews.get(id) !== entry || entry.identity !== readConnectionIdentity())
          throw Error('bots.errors.session');
        selectedId.value = bot.id;
        return bot;
      }),
    discardGoalReview,
    /** Re-review the original stored allocation and pinned release without reconstructing a funding draft. */
    resumeGoalReview: (id: string, options: { signal?: AbortSignal } = {}) =>
      guard(() => prepareExistingGoalReview(id, options)),
    initialize(): Promise<void> {
      if (initializing) return initializing;
      if (initialized) return Promise.resolve();
      loading.value = true;
      initializing = (async () => {
        try {
          if (deps.storage.listCampaigns && deps.storage.pauseCampaign) {
            for (const campaign of await deps.storage.listCampaigns())
              if (campaign.status === 'running') {
                await deps.storage.pauseCampaign(campaign.id);
                try {
                  // Another tab may still hold this grant's signer.
                  deps.live.notifyCampaignPaused?.(campaign.id, campaign.grant?.id);
                } catch {
                  /* Best effort: the stored pause already refuses every further order. */
                }
              }
          }
          await refresh();
          selectedId.value ||= bots.value[0]?.id ?? '';
          status.value = deps.agent.status();
          await refreshAssets();
          initialized = true;
          void bindBlocks();
          let watchedAt = deps.now();
          timer = setInterval(() => {
            watchedAt = watchProgress(watchedAt);
            status.value = copy(deps.agent.status());
            syncActiveIds();
            void bindBlocks();
            if (!unsubscribeBlocks) void tick();
            else if (deps.now() - lastTick > 60_000) pauseLegacySessions();
            if (deps.eligibleAssets && deps.now() - assetsAt >= 30_000) void refreshAssets();
          }, 1_000);
          window.addEventListener('pagehide', interrupt);
          window.addEventListener('offline', interrupt);
          document.addEventListener('visibilitychange', visibility);
          if (selectedId.value && status.value.node.connected) void api.selectBot(selectedId.value);
        } catch (failure) {
          setError(failure);
        } finally {
          loading.value = false;
          initializing = null;
        }
      })();
      return initializing;
    },
    /** Read persisted order evidence for an existing exact goal; no reconciliation or authority is granted. */
    async readGoalOrders(id: string) {
      const bot = await find(id);
      if (!hasGoalExecutionMarker(bot)) throw new Error('bots.errors.config');
      return deps.storage.listOrders(id);
    },
    async selectBot(id: string) {
      selectedId.value = id;
      backtestResult.value = null;
      chartCandles.value = histories.get(id)?.history.candles ?? [];
      const bot = bots.value.find((item) => item.id === id);
      if (bot && hasGoalExecutionMarker(bot)) return;
      if (bot) {
        try {
          const data = await history(bot);
          if (!data.candles.length || !data.denominationVerified) await market(bot);
        } catch {
          try {
            await market(bot);
          } catch (failure) {
            setError(failure);
          }
        }
      }
    },
    createBot: (draft: BotDraft) =>
      guard(async () => {
        const bot = createBotDefinition(draft, assets.value, deps.now());
        validateBotDefinition(bot);
        await deps.storage.saveBot(bot);
        await refresh();
        selectedId.value = bot.id;
        backtestResult.value = null;
        if (deps.agent.status().node.connected) void api.selectBot(bot.id);
      }),
    createPaperBot: (template: BotDefinition, settings?: PaperBotOptions) =>
      guard(async () => {
        const bot = createPaperBotFromTemplate(template, assets.value, deps.now());
        if (settings?.sessionDurationMs !== undefined) {
          // Longer than a day is an extended run; validatePolicy keeps those to reviewed rules strategies.
          if (settings.sessionDurationMs > SESSION_MAX_MS) bot.extendedSession = true;
          bot.policy.sessionDurationMs = settings.sessionDurationMs;
          validateBotDefinition(bot);
        }
        const research = settings?.research ? copyResearchSnapshot(settings.research, bot.createdAt) : undefined;
        requireTargetFees(bot.strategy, research);
        const preserveTestedTrigger = research?.source === 'historical' || research?.source === 'imported';
        const dip = settings?.thresholdPercent;
        if (bot.strategy.kind === 'threshold' && !preserveTestedTrigger) {
          if (!Number.isSafeInteger(dip) || dip! < 0 || dip! > 50) throw new Error('bots.errors.config');
        }
        await deps.agent.ready({ requireNode: true, requireWallet: false });
        const context = syncContext();
        const candle = await deps.market(deps.agent, bot, deps.now());
        assertContext(context);
        const price = parseBotPrice(candle.close);
        const capital = new FPNumber(fromCodec(bot.portfolio.initial[bot.assetIn.address], bot.assetIn.decimals), 36);
        // The preview's output cap was calculated from its own starting price.
        // Replace it with the original paper capital valued at this real quote.
        bot.policy.maxTradeCodec[bot.assetOut.address] = toCodec(
          decimalRatio(capital, price).value.toFixed(bot.assetOut.decimals, 0),
          bot.assetOut.decimals
        );
        if (!preserveTestedTrigger) {
          bot.strategy.threshold = candle.close;
          if (bot.strategy.kind === 'threshold') {
            bot.strategy.threshold = fromCodec(
              ((codec(toCodec(candle.close, 36)) * BigInt(100 - dip!)) / 100n).toString(),
              36
            );
          }
        }
        if (research) bot.research = research;
        validateBotDefinition(bot);
        await deps.storage.saveBot(bot);
        await refresh();
        selectedId.value = bot.id;
        backtestResult.value = null;
        chartCandles.value = [];
      }),
    /** Prepare an unsigned, unsaved live review; historical results never grant session authority. */
    prepareLiveBot: (
      template: BotDefinition,
      research: BotResearchSnapshot,
      denomination: NonNullable<BotHistory['identity']>,
      options: { sessionDurationMs?: number } = {}
    ) =>
      guard(async () => {
        // A new live Smart run has a fixed duration, spend and pair enforced again at authorization.
        const smart = template.strategy.exitFloor === 'quote-target' && isLivePolicy(template.strategy.quotePolicy);
        if (template.strategy.exitFloor === 'quote-target' && !smart) throw new Error('bots.errors.strategy');
        const sessionDurationMs = options.sessionDurationMs ?? 24 * 60 * 60_000;
        const extended = sessionDurationMs > SESSION_MAX_MS;
        const extendable =
          smart ||
          research?.validation === 'walk-forward' ||
          (research?.source === 'live' && research.validation === 'none');
        if (
          !Number.isSafeInteger(sessionDurationMs) ||
          sessionDurationMs < 60 * 60_000 ||
          sessionDurationMs > EXTENDED_SESSION_MAX_MS ||
          (extended && (template.strategy.kind !== 'rules' || !extendable))
        )
          throw new Error('bots.errors.policy');
        if (!research || research.source === 'demo' || template.strategy.kind === 'ai')
          throw new Error('bots.errors.config');
        const bot = createPaperBotFromTemplate(template, assets.value, deps.now());
        bot.research = copyResearchSnapshot(research, bot.createdAt);
        if (smart) requireTargetFees(bot.strategy, bot.research);
        // Copy only original capital, never simulated holdings or profits. XOR reserve is already included once.
        bot.portfolio.initial = Object.fromEntries(
          [bot.assetIn, bot.assetOut, bot.policy.feeAsset].map((asset) => [
            asset.address,
            codec(template.portfolio.initial[asset.address] ?? '0').toString(),
          ])
        );
        bot.portfolio.holdings = copy(bot.portfolio.initial);
        const goalEvidence = validateGoalResearchSnapshot(bot.research);
        if (goalEvidence) assertGoalResearchBinding(bot, goalEvidence);
        if (
          goalEvidence?.protocol === 'goal-episodes-v3' &&
          (denomination.genesisHash !== goalEvidence.history.identity.genesisHash ||
            denomination.denominator !== goalEvidence.history.identity.denominator)
        )
          throw new Error('bots.errors.denomination');
        if (codec(bot.portfolio.initial[XOR.address] ?? '0') < codec(bot.policy.feeBudgetCodec))
          throw new Error('bots.errors.feeBudget');
        const ready = await deps.agent.ready({ requireNode: true, requireWallet: true });
        status.value = ready;
        if (!ready.wallet.connected || !ready.wallet.address || !ready.node.connected || !ready.node.genesisHash)
          throw new Error('bots.errors.wallet');
        if (bot.research.feeObservation && bot.research.feeObservation.genesisHash !== ready.node.genesisHash)
          throw new Error('bots.errors.network');
        await assertReviewDenomination(denomination);
        if (denomination.genesisHash !== ready.node.genesisHash) throw new Error('bots.errors.network');
        const identity = readConnectionIdentity();
        const candle = await deps.market(deps.agent, bot, deps.now());
        if (identity !== readConnectionIdentity()) throw new Error('bots.errors.session');
        // Episode evidence binds both directions to one training-frozen policy.
        if (!goalEvidence && !smart) {
          const capital = new FPNumber(fromCodec(bot.portfolio.initial[bot.assetIn.address], bot.assetIn.decimals), 36);
          bot.policy.maxTradeCodec[bot.assetOut.address] = toCodec(
            decimalRatio(capital, parseBotPrice(candle.close)).value.toFixed(bot.assetOut.decimals, 0),
            bot.assetOut.decimals
          );
        }
        bot.policy.sessionDurationMs = sessionDurationMs;
        if (extended) bot.extendedSession = true;
        bot.mode = 'live';
        bot.account = ready.wallet.address;
        bot.network = ready.node.genesisHash;
        if (smart) bot.smartDenominator = denomination.denominator;
        validateBotDefinition(bot);
        await assertReviewDenomination(denomination);
        if (identity !== readConnectionIdentity()) throw new Error('bots.errors.session');
        const expiresAt = (smart ? bot.research.feeObservation!.queriedAt : deps.now()) + 300_000;
        if (expiresAt <= deps.now()) throw new Error('bots.errors.stale');
        liveReviews.set(bot.id, {
          bot: copy(bot),
          identity,
          denomination: copy(denomination),
          expiresAt,
        });
        return copy(bot);
      }),
    /** Refresh budget readiness for this unchanged review; checking balances grants no authority. */
    previewLiveFunding: (id: string) =>
      guard(async () => {
        const review = liveReviews.get(id);
        if (!review || review.expiresAt <= deps.now() || review.identity !== readConnectionIdentity())
          throw new Error('bots.errors.session');
        await assertReviewDenomination(review.denomination);
        const funding = await deps.live.previewAllocation(copy(review.bot));
        if (review.identity !== readConnectionIdentity()) throw new Error('bots.errors.session');
        return funding;
      }),
    /** Save exactly the reviewed draft, once. Only a later explicit start can authorize the live executor. */
    saveLiveBot: (draft: BotDefinition) =>
      guard(async () => {
        const review = liveReviews.get(draft.id);
        if (!review || review.expiresAt <= deps.now() || review.identity !== readConnectionIdentity())
          throw new Error('bots.errors.session');
        if (JSON.stringify(review.bot) !== JSON.stringify(draft)) throw new Error('bots.errors.config');
        validateBotDefinition(review.bot);
        await assertReviewDenomination(review.denomination);
        if (!(await deps.live.previewAllocation(copy(review.bot))).sufficient) throw new Error('bots.errors.balance');
        if (review.identity !== readConnectionIdentity()) throw new Error('bots.errors.session');
        const existing = (await deps.storage.listBots()).find((bot) => bot.id === draft.id);
        if (existing) {
          if (JSON.stringify(existing) !== JSON.stringify(review.bot)) throw new Error('bots.errors.config');
        } else await deps.storage.saveBot(copy(review.bot));
        await refresh();
        selectedId.value = draft.id;
        backtestResult.value = null;
        chartCandles.value = [];
        return draft.id;
      }),
    /** Discard an unsigned review on cancel, account change, completion, or page exit. */
    discardLiveReview(id: string): void {
      liveReviews.delete(id);
    },
    updateBot: (edited: BotDefinition) =>
      guard(async () => {
        let current = await find(edited.id);
        if (current.discoveryCampaignId) throw new Error('bots.errors.policy');
        if (mustStopFirst(current)) throw new Error('bots.errors.stopToEdit');
        // The saved review and the principal of an open lot must remain bound to the same terms.
        if (
          (current.strategy.exitFloor === 'quote-target' || edited.strategy.exitFloor === 'quote-target') &&
          (current.mode !== edited.mode ||
            JSON.stringify(current.strategy) !== JSON.stringify(edited.strategy) ||
            JSON.stringify(current.policy) !== JSON.stringify(edited.policy) ||
            JSON.stringify(current.goal) !== JSON.stringify(edited.goal))
        )
          throw new Error('bots.errors.policy');
        const goal = edited.goal ? copyBotGoal(edited.goal) : undefined;
        // The end of a goal leaves a paper bot paused, with the result. An edit of the goal removes the result, and
        // nothing would then tell the run from one that a sleep has paused: it would go on by itself. So the bot is
        // stopped first, as for a new run of the goal, and waits for a Start.
        if (
          JSON.stringify(goal) !== JSON.stringify(current.goal) &&
          current.goalState &&
          current.goalState.outcome !== 'active' &&
          !['idle', 'stopped'].includes(current.status)
        ) {
          revoke(current.id);
          await deps.storage.stopBot(current.id);
          current = await find(edited.id);
          // Another tab may have begun a new run of the goal in that moment, and started it. Its state would be the
          // one that the save below expects, and the ledger would take the edit for that run.
          if (mustStopFirst(current)) return refusedChange(current.id, new Error('bots.errors.stopToEdit'));
        }
        const next = copy(current);
        next.name = edited.name;
        next.strategy = copyStrategyConfig(edited.strategy);
        if (JSON.stringify(next.strategy) !== JSON.stringify(current.strategy)) {
          delete next.state.lastRuleObservationAt;
          delete next.state.lastLiveObservationAt;
          delete next.state.previousSignal;
          // The stored summary describes the old specification, not this edited rule.
          delete next.research;
        }
        next.policy = copy(edited.policy);
        if (JSON.stringify(next.policy) !== JSON.stringify(current.policy)) delete next.research;
        next.provider = edited.provider;
        next.model = edited.model;
        next.endpoint = edited.endpoint;
        if (JSON.stringify(goal) !== JSON.stringify(current.goal)) {
          next.goal = goal;
          delete next.goalState;
        }
        if (current.mode !== edited.mode) {
          next.mode = edited.mode;
          next.portfolio = {
            initial: copy(current.portfolio.initial),
            holdings: copy(current.portfolio.initial),
            feesPaidCodec: '0',
            trades: 0,
          };
          next.state = { lastEvaluatedAt: 0, lastTradeAt: 0 };
          next.equity = [];
          next.activity = [];
          next.status = 'idle';
          next.sessionExpiresAt = 0;
          delete next.goalState;
          // Runs longer than a day come only from a reviewed start in that mode.
          delete next.extendedSession;
          next.policy.sessionDurationMs = Math.min(next.policy.sessionDurationMs, SESSION_MAX_MS);
        }
        validateBotDefinition(next);
        if (isDynamicPolicy(next.strategy.quotePolicy)) requireTargetFees(next.strategy, next.research);
        // Another tab may have started the bot since it was read. The ledger keeps the settings of a run, so it has to
        // refuse this edit instead of taking it for the save of a running bot.
        await deps.storage
          .saveBot(next, { expected: controlOf(current) })
          .catch((failure) => refusedChange(next.id, failure));
        // Only now: an edit that was not stored leaves the bot with the names that this connection was made for.
        if (providerNames(next) !== providerNames(current)) disconnectProvider(next.id);
        histories.delete(next.id);
        cadence.delete(next.id);
        await refresh();
      }),
    /** Deliberately begin a new goal from current holdings on the next Start; never sell or reset the portfolio. */
    resetGoal: (id: string) =>
      guard(async () => {
        // The run of the goal that the page showed when the user pressed, taken before anything is read.
        const listed = bots.value.find((item) => item.id === id);
        const shown = shownGoalRun(listed);
        let bot = await find(id);
        if (!bot.goal) throw new Error('bots.errors.goal');
        if (mustStopFirst(bot)) throw new Error('bots.errors.stopToEdit');
        // The user gives up the run that the page shows. Another tab may have begun a new one since, and paused it:
        // then the page shows that one first, and the user decides about it.
        if (listed && shown !== shownGoalRun(bot)) {
          await refresh().catch(() => undefined);
          throw new Error('bots.errors.session');
        }
        revoke(id);
        // The end of a goal pauses its bot, and the ledger takes a new run only for a bot that is stopped.
        if (!['idle', 'stopped'].includes(bot.status)) {
          await deps.storage.stopBot(id);
          bot = await find(id);
        }
        delete bot.goalState;
        bot.status = 'idle';
        await deps.storage.saveBot(bot, { resetGoal: true }).catch((failure) => refusedChange(id, failure));
        await refresh();
      }),
    /**
     * Start or continue a run. After a refusal refresh the list and report the failure to the caller. A paper bot
     * that another tab decided about meanwhile stays as that tab left it.
     */
    startBot: (id: string, options: BotStartOptions = {}) =>
      guard(async () => {
        try {
          await start(id, options);
        } catch (failure) {
          // Whatever refused the start, the page then shows the bots as they are stored. The reason may be something
          // that another tab stored, the end of a goal for one, and the next press is decided on that.
          await refresh().catch(() => undefined);
          if (failure instanceof DecidedElsewhere) throw new Error('bots.errors.session');
          throw failure;
        }
      }),
    /** Re-read saved bots, for example after another tab paused or stopped one. Grants nothing. */
    async reload(): Promise<void> {
      if (initialized && !disposed) await refresh();
    },
    /**
     * Continue interrupted runs that need no secret (see `run-continuity.ts`): paper bots, and live
     * bots whose external wallet approves every swap. Each keeps its saved end time. A failure leaves
     * the bot as it was and is not shown as a page error; the caller tries again on the next trigger.
     * A Pause, a Stop, a fault or the end of a goal that could not be stored is stored first, and its bot is not
     * continued until that succeeds. Resolves the IDs that are running again.
     */
    async continueRuns(elsewhere: ReadonlySet<string> = new Set()): Promise<string[]> {
      if (continuingRuns || disposed || !initialized || busy.value || document.hidden) return [];
      continuingRuns = true;
      const continued: string[] = [];
      try {
        // Needs no node, so it comes before the look at the connection.
        await storeHeld();
        const current = deps.agent.status();
        if (!current.node.connected) return [];
        const context: BotRunContext = {
          now: deps.now(),
          active: new Set([...sessions, ...goalSessions, ...pendingStarts]),
          elsewhere,
          wallet: {
            connected: current.wallet.connected,
            address: current.wallet.address,
            external: deps.isExternal(),
          },
        };
        const waiting = (await deps.storage.listBots()).filter((bot) => continuesOnItsOwn(bot, context));
        for (const bot of waiting) {
          if (disposed || busy.value || document.hidden) break;
          // Started here since the list was read, or the stored record misses a decision against running it.
          if (runsHere(bot.id) || held.has(bot.id)) continue;
          // The same one-operation-at-a-time rule as guard, without replacing the page's error.
          activeOperations++;
          busy.value = true;
          try {
            await start(bot.id, { continueRun: true }, true);
            continued.push(bot.id);
          } catch (failure) {
            // The bot keeps its saved state; the next focus, reconnect or timer tries again. A rejection of its order
            // is told only once, so it is stored now, or held.
            if (failure instanceof OrderRejected)
              await raiseFault(bot.id, failure, { pendingOrderId: failure.orderId });
          } finally {
            busy.value = --activeOperations > 0;
          }
        }
      } finally {
        continuingRuns = false;
      }
      return continued;
    },
    /** Pause a run. From the click on, this tab does not continue the bot by itself unless the pause is stored. */
    pauseBot: (id: string) => {
      // As in stopBot: a campaign's bots pause with their campaign, and the refusal comes before the session ends.
      if (bots.value.find((bot) => bot.id === id)?.discoveryCampaignId)
        return guard(async () => {
          throw new Error(CAMPAIGN_MEMBER);
        }, true);
      const goal = isGoalId(id);
      const stopped = revoke(id);
      // A start in flight fails by itself now. Listed any longer, a session pause would cancel this decision.
      pendingStarts.delete(id);
      const version = sessionVersions.get(id);
      // An exact goal is paused by its own runtime and never continues by itself.
      if (!goal) hold(id, { pause: true });
      return guard(async () => {
        await stopped;
        const bot = await find(id);
        if (sessionVersions.get(id) !== version) return;
        if (hasGoalExecutionMarker(bot) || goal) {
          release(id, 'pause');
          if (!goal) await revoke(id);
          await refresh();
          return;
        }
        await saveUserPause(bot, version);
      }, true);
    },
    stopBot: (id: string) => {
      // A campaign's bots stop with their campaign. Refuse before the session ends: a member whose run ended
      // here would stay stored as running, with no reason for its end.
      if (bots.value.find((bot) => bot.id === id)?.discoveryCampaignId)
        return guard(async () => {
          throw new Error(CAMPAIGN_MEMBER);
        }, true);
      const goal = isGoalId(id);
      const stopped = revoke(id);
      // As in pauseBot: a session pause must not cancel this decision.
      pendingStarts.delete(id);
      const version = sessionVersions.get(id);
      // Until the stop, or at least the pause that comes before it, is stored: see pauseBot.
      if (!goal) hold(id, { pause: true });
      disconnectProvider(id);
      return guard(async () => {
        await stopped;
        const bot = await find(id);
        if (bot.discoveryCampaignId) {
          // A member never continues by itself, and a pause of its own would not follow its campaign.
          release(id, 'pause');
          throw new Error(CAMPAIGN_MEMBER);
        }
        if (hasGoalExecutionMarker(bot) || goal) {
          release(id, 'pause');
          if (!goal) await revoke(id);
          await refresh();
          return;
        }
        if (bot.mode === 'live') {
          // An unreachable node or an unresolved order refuses the stop below. Save the user's decision first,
          // or the run, still stored as running, would later continue on its own. The stop itself does not need it.
          await saveUserPause(bot, version).catch(() => undefined);
          await deps.live.reconcile(bot);
        }
        if (sessionVersions.get(id) !== version) return;
        await deps.storage.stopBot(id);
        release(id, 'pause');
        await refresh();
      }, true);
    },
    deleteBot: (id: string) =>
      guard(async () => {
        const bot = await find(id);
        if (bot.discoveryCampaignId) throw new Error('bots.errors.policy');
        // Storage refuses a live bot that is not idle or stopped. Refuse before the session ends: a run ended
        // here and then not deleted would have no stored reason for its end.
        if (bot.mode === 'live' && !['idle', 'stopped'].includes(bot.status)) throw new Error('bots.errors.pending');
        revoke(id);
        disconnectProvider(id);
        await deps.storage.deleteBot(id);
        held.delete(id);
        await refresh();
        selectedId.value = bots.value[0]?.id ?? '';
      }),
    backtestBot: (id: string, options: BacktestOptions) =>
      guard(async () => {
        const context = syncContext();
        const bot = await find(id);
        const data = options.history ?? (await deps.history(bot, { days: options.days, interval: options.interval }));
        assertContext(context);
        backtestResult.value = runBacktest(bot, data, {
          interval: options.interval,
          slippagePercent: options.slippagePercent,
          feeCodec: toCodec(options.feeAmount, bot.policy.feeAsset.decimals),
          swapFeePercent: options.swapFeePercent,
          sellFeeCodec:
            options.sellFeeAmount === undefined
              ? undefined
              : toCodec(options.sellFeeAmount, bot.policy.feeAsset.decimals),
          sellSwapFeePercent: options.sellSwapFeePercent,
          priceImpactPercent: options.priceImpactPercent,
          sellPriceImpactPercent: options.sellPriceImpactPercent,
          sellAmountIn: options.sellAmountIn,
        });
        chartCandles.value = data.candles;
      }),
    connectProvider: (id: string, connection: AiConnection) =>
      guard(async () => {
        const bot = await find(id);
        if (bot.discoveryCampaignId) throw new Error('bots.errors.policy');
        if (bot.status === 'running') throw new Error('bots.errors.stopToEdit');
        providers.get(id)?.client.disconnect();
        providers.set(id, { client: deps.ai(bot.provider, connection), names: providerNames(bot) });
        providerConnectedIds.value = [...providers.keys()];
      }),
    /** Transfer an already connected, model-reviewed memory client without handling its raw credential again. */
    connectProviderClient: (
      id: string,
      client: BotAiClient,
      configuration: Pick<BotDefinition, 'provider' | 'model' | 'endpoint'>,
      signal?: AbortSignal
    ) =>
      guard(async () => {
        const bot = await find(id);
        if (bot.discoveryCampaignId) throw new Error('bots.errors.policy');
        if (disposed || signal?.aborted) throw new Error('bots.errors.stale');
        if (bot.status === 'running') throw new Error('bots.errors.stopToEdit');
        if (
          bot.provider !== configuration.provider ||
          bot.model !== configuration.model ||
          bot.endpoint !== configuration.endpoint
        )
          throw new Error('bots.errors.provider');
        const previous = providers.get(id)?.client;
        if (previous && previous !== client) previous.disconnect();
        providers.set(id, { client, names: providerNames(bot) });
        providerConnectedIds.value = [...providers.keys()];
      }),
    suggestStrategy: (id: string) =>
      guard(async () => {
        const read = await find(id);
        if (read.discoveryCampaignId) throw new Error('bots.errors.policy');
        providerOf(read);
        const { candles } = await market(read);
        // The prices can take a while. Another tab may have named another provider or model since, and the question
        // costs money: the connection is compared with the bot as it is stored now.
        const bot = await find(id);
        const client = providerOf(bot);
        const result = await client.suggest(bot, candles);
        // Only the cost is stored. The rest of this copy is as old as the question.
        const store = () => storeCost(id, { usage: result.usage });
        if (!(await store().catch(store))) throw new Error('bots.errors.config');
        await refresh();
        return result.strategy;
      }),
    exportBot: (id: string) => {
      const bot = bots.value.find((item) => item.id === id);
      if (!bot) return;
      // Share strategy rules only: never include wallet identity, holdings, endpoint tokens, or credentials.
      const data = {
        version: 1,
        name: bot.name,
        assetIn: bot.assetIn,
        assetOut: bot.assetOut,
        strategy: bot.strategy,
        policy: bot.policy,
      };
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'polkaswap-strategy.json';
      link.click();
      URL.revokeObjectURL(url);
    },
    tick,
    dispose() {
      disposed = true;
      for (const id of goalReviews.keys()) discardGoalReview(id);
      liveReviews.clear();
      pauseAll();
      deps.goalRuntime?.dispose();
      deps.goalApplication?.dispose();
      deps.live.dispose();
      providers.forEach(({ client }) => client.disconnect());
      providers.clear();
      providerConnectedIds.value = [];
      if (timer) clearInterval(timer);
      subscriptionVersion++;
      unsubscribeBlocks?.();
      unsubscribeBlocks = undefined;
      window.removeEventListener('pagehide', interrupt);
      window.removeEventListener('offline', interrupt);
      document.removeEventListener('visibilitychange', visibility);
    },
  };
  return api;
}

/** Read a public balance for the current account without requiring an unlocked SDK account or signer. */
export async function readPublicWalletTransferableBalance(
  chain: Parameters<typeof getAssetBalance>[0],
  accountAddress: string,
  assetAddress: string,
  decimals: number
): Promise<string> {
  if (!chain?.isConnected) throw new Error('bots.errors.stale');
  const balance = await getAssetBalance(chain, accountAddress, assetAddress, decimals);
  return codec(String(balance.transferable)).toString();
}

let controller: ReturnType<typeof createBotTradingController> | undefined;
/** Keep a single in-tab scheduler when users navigate between Polkaswap pages. */
export function useBotTrading() {
  if (!controller) {
    const agent = installPolkaswapAgentApi();
    const storage = createBotStorage();
    const goalApplication = GOAL_APPLICATION_RELEASES.length
      ? createGoalApplication({ storage, agent, releases: GOAL_APPLICATION_RELEASES })
      : undefined;
    controller = createBotTradingController({
      agent,
      storage,
      live: createBotLiveExecutor(storage, agent),
      ...(goalApplication ? { goalApplication, goalRuntime: goalApplication.runtime } : {}),
      history: fetchBotHistory,
      identity: readHistoryIdentity,
      market: fetchBotMarketSnapshot,
      ai: createBotAiClient,
      now: Date.now,
      isExternal: () => Boolean(walletApi.signer),
      lockRun: acquireRunLock,
      eligibleAssets: fetchLiquidBotAssets,
      readAssetBalance: (assetAddress, accountAddress, decimals) => {
        const chain = walletApi.connection?.api;
        if (!chain) throw new Error('bots.errors.stale');
        return readPublicWalletTransferableBalance(chain, accountAddress, assetAddress, decimals);
      },
      subscribeBlocks: async (onBlock) => {
        const chain = walletApi.connection?.api;
        if (!chain?.isConnected) throw new Error('bots.errors.stale');
        return chain.rpc.chain.subscribeFinalizedHeads((header) => onBlock(header.number.toNumber()));
      },
    });
  }
  return controller;
}
