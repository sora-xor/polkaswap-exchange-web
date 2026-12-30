import {
  createGoalStorage,
  assertLegacyGoalRecords,
  assertGoalAccountClear,
  hasGoalExecutionMarker,
  readGoalExecutionBot,
  readGoalExecutionOrder,
} from './goal-storage';
import type { GoalExecutionStorage } from './goal-execution-types';
import { addCodec, codec, subtractCodec } from './amounts';
import { sameBotAccount } from './account-identity';
import { assertTradeFunds } from './allocation';
import { isLiveSmart, recordSmartSale, smartSaleAllowed, validateStrategy } from './engine';
import { saleBand, usesGuardedMarks } from './liquidation';
import {
  isPairPolicy,
  recordsTradeTime,
  usesDepthExits,
  usesRecoveryRules,
  usesStagedExits,
  usesTimingRules,
} from './quote-target';
import { assertAllocations, consentIdentity, pendingOrder } from './policy';
import { validateBotGoalState } from './goals';
import {
  advanceDiscoveryCampaign,
  assertDiscoveryMarkLedger,
  closeDiscoveryCampaign,
  grantDiscoveryCampaign,
  validateDiscoveryCampaign,
  type DiscoveryCampaign,
  type DiscoveryCampaignMark,
} from './campaign';
import { FPNumber } from '@/lib/substrate/math';
import { manualPauseId, nextStatusTime, pausedByUser, runWasInterrupted } from './run-continuity';
import { provesBotOrderExpired, validBotOrderEraEnd, type BotOrderExpiryProof } from './order-expiry';
import type { BotActivity, BotDefinition, BotGoal, BotGoalState, BotOrder } from './types';

export interface BotSettlement {
  success: boolean;
  outputCodec: string;
  actualFeeCodec: string;
  /** Independently read from a canonical finalized block, never a submit callback alone. */
  finalized?: NonNullable<BotOrder['finalized']> & { txHash: string; signedEnvelopeDigest: string };
  /** Only a locally proven pre-submit cancellation may release a signed reservation without a receipt. */
  unbroadcast?: true;
  /** Together with `unbroadcast` only: a fresh quote missed the signed terms, so the order was not sent. */
  declined?: true;
  /** Proof that the order's era ended on the finalized chain without it. Replaces the receipt. */
  expired?: BotOrderExpiryProof;
}
/** Who controls a stored bot and until when, as a writer read it before it did its work. */
export interface BotControl {
  mode: 'paper' | 'live';
  status: BotDefinition['status'];
  /** The answer of `pausedByUser` for that record. */
  pausedByUser: boolean;
  /** Identity of the most recent manual pause, where one exists. */
  pauseId?: string;
  sessionExpiresAt: number;
}
export interface BotSaveOptions {
  resetGoal?: true;
  /** Save only while the stored bot still has this control state. Otherwise nothing is written: `bots.errors.stale`. */
  expected?: BotControl;
  /** Original record read before a paper start. Compare its settings again in the write transaction. */
  reviewed?: BotDefinition;
}
export interface BotStorage {
  listBots(): Promise<BotDefinition[]>;
  saveBot(bot: BotDefinition, options?: BotSaveOptions): Promise<void>;
  saveGoalProgress(id: string, goal: BotGoal, state: BotGoalState): Promise<boolean>;
  deleteBot(id: string): Promise<void>;
  listOrders(botId?: string): Promise<BotOrder[]>;
  allocate(bot: BotDefinition, balances: Record<string, string>, reviewed?: BotDefinition): Promise<void>;
  reserve(order: BotOrder, balances: Record<string, string>): Promise<void>;
  markSigned(
    id: string,
    txHash: string,
    signedAtBlock: number,
    signedEnvelopeDigest?: string,
    signedCallHex?: string,
    expiresAtBlock?: number
  ): Promise<void>;
  markSubmitted(id: string): Promise<void>;
  /** Memory-only cancellation for a submitted order whose send call has provably not begun. */
  cancelUnbroadcastSubmitted?(id: string, declined?: boolean): Promise<void>;
  /** Synchronously revoke cancellation eligibility immediately before invoking send. */
  markBroadcastAttempted?(id: string): void;
  /**
   * Record a fault of the bot's own in one transaction, whatever ended its run meanwhile: see `flagBotRecord`.
   * Optional for test doubles.
   */
  flagBot?(id: string, reason: string, options?: BotFlagOptions): Promise<BotFlagResult>;
  /**
   * Store a pause in one transaction, decided against the record as it is stored at that moment: see
   * `pauseBotRecord`. Optional for test doubles.
   */
  pauseBot?(id: string, by: BotPauseBy, reaffirm?: boolean): Promise<BotPauseResult>;
  /**
   * Add the usage of one paid provider answer to the stored bot in one transaction: see `addUsageRecord`. False when
   * the bot is no longer stored. Optional for test doubles.
   */
  addUsage?(id: string, usage: BotUsageDelta, options?: { evaluatedAt?: number }): Promise<boolean>;
  settle(id: string, settlement: BotSettlement): Promise<void>;
  stopBot(id: string): Promise<void>;
  /** Optional for test doubles; production storage writes the fixed set atomically with allocations. */
  createCampaign?(campaign: DiscoveryCampaign, bots: BotDefinition[], balances: Record<string, string>): Promise<void>;
  listCampaigns?(): Promise<DiscoveryCampaign[]>;
  grantCampaign?(id: string, now: number): Promise<DiscoveryCampaign>;
  pauseCampaign?(id: string): Promise<void>;
  closeCampaign?(id: string): Promise<void>;
  recordCampaignMark?(
    id: string,
    mark: DiscoveryCampaignMark,
    expectedPortfolios: Record<string, BotDefinition['portfolio']>,
    admissionOrderId?: string
  ): Promise<DiscoveryCampaign>;
}
interface Ledger {
  bots: BotDefinition[];
  orders: BotOrder[];
  campaigns?: DiscoveryCampaign[];
}
export type DiscoveryCampaignStorage = BotStorage &
  Required<
    Pick<
      BotStorage,
      'createCampaign' | 'listCampaigns' | 'grantCampaign' | 'pauseCampaign' | 'closeCampaign' | 'recordCampaignMark'
    >
  >;
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** How many entries a bot's log keeps. */
const ACTIVITY_LIMIT = 200;

/**
 * Cut a log, newest entry first, to {@link ACTIVITY_LIMIT} entries. The newest status entry says whether the user
 * paused the bot, so it is kept in the last place when more than that many other entries came after it.
 */
export function boundActivity(activity: BotActivity[]): BotActivity[] {
  if (activity.length <= ACTIVITY_LIMIT) return activity;
  const marker = activity.findIndex((event) => event.kind === 'status');
  return marker >= ACTIVITY_LIMIT
    ? [...activity.slice(0, ACTIVITY_LIMIT - 1), activity[marker]]
    : activity.slice(0, ACTIVITY_LIMIT);
}

/** Reject stale snapshots that would erase a drawdown goal's already observed high-water mark. */
function goalPeakRegresses(goal: BotGoal, previous: BotGoalState, next: BotGoalState): boolean {
  if (goal.lossMetric !== 'drawdown') return false;
  validateBotGoalState({ goal, goalState: previous });
  return new FPNumber(next.peakValue!, 36).lt(new FPNumber(previous.peakValue!, 36));
}

/** A resumed GO goal cannot replace its no-trade opening allocation with a later portfolio. */
function goalIdleOpeningChanges(goal: BotGoal, previous: BotGoalState, next: BotGoalState): boolean {
  return (
    goal.targetRequiresIdleOutperformance === true &&
    JSON.stringify(previous.idleHoldings) !== JSON.stringify(next.idleHoldings)
  );
}

/** Whether two versions of a bot are in one period of one goal, which began at the same time with the same value. */
function sameGoalPeriod(a: BotDefinition, b: BotDefinition): boolean {
  return (
    a.goalState !== undefined &&
    a.goalState.startedAt === b.goalState?.startedAt &&
    a.goalState.baselineValue === b.goalState.baselineValue &&
    JSON.stringify(a.goal) === JSON.stringify(b.goal)
  );
}

/**
 * Whether a start has seen a higher peak than the stored state of the same goal period holds. The start then keeps
 * that observation as a whole, as `recordGoalProgress` does: next to an older and lower last value, the peak alone
 * would say that the loss limit was reached already.
 */
function sawHigherPeak(stored: BotDefinition, seen: BotDefinition): boolean {
  const { goal, goalState: before } = stored;
  const after = seen.goalState;
  return (
    goal !== undefined &&
    before?.outcome === 'active' &&
    after?.outcome === 'active' &&
    sameGoalPeriod(stored, seen) &&
    !goalIdleOpeningChanges(goal, before, after) &&
    goalPeakRegresses(goal, after, before)
  );
}

/**
 * The goal state that a start must store. Another tab can store an end or a higher peak of the goal after the start
 * has read the bot. An end refuses the start. Otherwise the stored state stays, unless the start saw a higher peak.
 * An open run always goes on with its stored goal. A stopped or idle bot does so only for a start in the same goal
 * period: after a reset or an edit of the goal the start begins a new period, and its own state is stored.
 */
function goalStateAtStart(stored: BotDefinition | undefined, start: BotDefinition): BotGoalState | undefined {
  if (!stored?.goalState) return start.goalState;
  const open = stored.mode === 'live' && !['idle', 'stopped'].includes(stored.status);
  if (!open && !sameGoalPeriod(stored, start)) return start.goalState;
  if (stored.goalState.outcome !== 'active') throw new Error('bots.errors.goalComplete');
  return sawHigherPeak(stored, start) ? start.goalState : stored.goalState;
}

/** A live GO target needs a real, finalized post-start fill in this bot's durable order ledger. */
function assertDurableTargetFill(ledger: Ledger, bot: BotDefinition): void {
  const state = bot.goalState;
  if (!bot.goal?.targetRequiresIdleOutperformance || state?.outcome !== 'target' || bot.mode !== 'live') return;
  if (
    !ledger.orders.some(
      (order) =>
        order.botId === bot.id &&
        sameBotAccount(order.account, bot.account) &&
        order.network === bot.network &&
        ((order.inputAsset === bot.assetIn.address && order.outputAsset === bot.assetOut.address) ||
          (order.inputAsset === bot.assetOut.address && order.outputAsset === bot.assetIn.address)) &&
        order.feeAsset === bot.policy.feeAsset.address &&
        order.status === 'confirmed' &&
        order.finalized !== undefined &&
        /^0x[0-9a-f]{64}$/i.test(order.txHash ?? '') &&
        /^[0-9a-f]{64}$/i.test(order.signedEnvelopeDigest ?? '') &&
        /^0x[0-9a-f]{64}$/i.test(order.finalized.blockHash) &&
        Number.isSafeInteger(order.finalized.blockNumber) &&
        order.finalized.blockNumber >= 0 &&
        Number.isSafeInteger(order.finalized.extrinsicIndex) &&
        order.finalized.extrinsicIndex >= 0 &&
        Number.isSafeInteger(order.createdAt) &&
        order.createdAt >= state.startedAt &&
        order.createdAt <= state.completedAt! &&
        codec(order.outputCodec ?? '0') > 0n
    )
  )
    throw new Error('bots.errors.goal');
}

/** Update only the matching goal epoch, preserving a concurrent stop/reset and all ledger holdings. */
export function recordGoalProgress(ledger: Ledger, id: string, goal: BotGoal, state: BotGoalState): boolean {
  const bot = ledger.bots.find((item) => item.id === id);
  assertLegacyGoalRecords(bot);
  if (!bot) return false;
  // An incoming target must also have a completed post-start fill in the stored ledger.
  validateBotGoalState({ ...bot, goal, goalState: state });
  assertDurableTargetFill(ledger, { ...bot, goal, goalState: state });
  if (
    !bot.goalState ||
    JSON.stringify(bot.goal) !== JSON.stringify(goal) ||
    bot.goalState.startedAt !== state.startedAt ||
    bot.goalState.baselineValue !== state.baselineValue
  )
    return false;
  if (goalPeakRegresses(goal, bot.goalState, state) || goalIdleOpeningChanges(goal, bot.goalState, state)) return false;
  if (bot.goalState.outcome !== 'active') return bot.goalState.outcome === state.outcome;
  bot.goalState = clone(state);
  if (state.outcome !== 'active') {
    if (!['idle', 'stopped'].includes(bot.status)) bot.status = 'paused';
    bot.activity.unshift({
      // Retrying a failed write must not create a second copy of the same goal completion.
      id: `goal-${state.startedAt}-${state.completedAt}`,
      timestamp: state.completedAt!,
      kind: 'status',
      message: `bots.goals.events.${state.outcome}`,
    });
    bot.activity = boundActivity(bot.activity);
  }
  return true;
}

/**
 * Since v7, proceeds orders are variable. Reconstructing their size from current cash
 * alone would use the saved principal on both sides of the equation. Bind the
 * open lot to the last confirmed purchase in append order, across any retries.
 * A flat v17 run also binds its reentry clock to the most recent confirmed sale.
 */
function assertSmartTradeReceipt(bot: BotDefinition, orders: readonly BotOrder[]): void {
  if (!isLiveSmart(bot) || !(isPairPolicy(bot.strategy.quotePolicy) || usesRecoveryRules(bot.strategy.quotePolicy)))
    return;
  const p = bot.portfolio;
  const xor = bot.assetIn.address;
  const dai = bot.assetOut.address;
  const held = p.holdings[dai];
  const flat = !codec(held);
  if (flat && (!p.trades || !recordsTradeTime(bot.strategy.quotePolicy, false))) return;
  const confirmed = orders.filter((order) => order.botId === bot.id && order.status === 'confirmed');
  if (flat) {
    const sale = confirmed.at(-1);
    if (
      !sale ||
      !sameBotAccount(sale.account, bot.account) ||
      sale.network !== bot.network ||
      sale.inputAsset !== dai ||
      sale.outputAsset !== xor ||
      sale.feeAsset !== xor ||
      !sale.outputCodec ||
      !sale.actualFeeCodec ||
      !Number.isSafeInteger(p.lastSaleBlockTime) ||
      sale.finalized?.blockTimestamp !== p.lastSaleBlockTime ||
      !validConfirmedOrder(sale)
    )
      throw new Error('bots.errors.receipt');
    return;
  }
  const parts = p.openLotDaiCodec === undefined ? 0 : p.trades - 1;
  if (p.openLotDaiCodec !== undefined && parts !== 1 && parts !== 2) throw new Error('bots.errors.receipt');
  const buy = confirmed.at(-1 - parts);
  if (
    !buy ||
    !sameBotAccount(buy.account, bot.account) ||
    buy.network !== bot.network ||
    buy.inputAsset !== xor ||
    buy.outputAsset !== dai ||
    buy.feeAsset !== xor ||
    buy.inputCodec !== p.openLotPrincipalCodec ||
    buy.actualFeeCodec !== p.openLotFeeCodec ||
    buy.outputCodec !== (p.openLotDaiCodec ?? held) ||
    !buy.finalized ||
    buy.finalized.blockTimestamp !== p.openLotBlockTime ||
    !Number.isSafeInteger(p.openLotBlockTime) ||
    !validConfirmedOrder(buy)
  )
    throw new Error('bots.errors.receipt');
  if (!parts) return;
  let original = codec(held);
  let proceeds = 0n;
  let fees = 0n;
  for (const sale of confirmed.slice(-parts)) {
    if (
      !sameBotAccount(sale.account, bot.account) ||
      sale.network !== bot.network ||
      sale.inputAsset !== dai ||
      sale.outputAsset !== xor ||
      sale.feeAsset !== xor ||
      !sale.outputCodec ||
      !sale.actualFeeCodec
    )
      throw new Error('bots.errors.receipt');
    original += codec(sale.inputCodec);
    proceeds += codec(sale.outputCodec);
    fees += codec(sale.actualFeeCodec);
  }
  if (
    original.toString() !== buy.outputCodec ||
    proceeds.toString() !== p.partialSaleOutputCodec ||
    fees.toString() !== p.partialSaleFeeCodec
  )
    throw new Error('bots.errors.receipt');
}

/** Check the stored signature binding and location of a confirmed swap. */
function validConfirmedOrder(order: BotOrder): boolean {
  const proof = order.finalized;
  return (
    !!proof &&
    /^0x[0-9a-f]{64}$/i.test(order.txHash ?? '') &&
    /^[0-9a-f]{64}$/i.test(order.signedEnvelopeDigest ?? '') &&
    /^0x[0-9a-f]{64}$/i.test(proof.blockHash) &&
    Number.isSafeInteger(proof.blockNumber) &&
    proof.blockNumber >= 0 &&
    Number.isSafeInteger(proof.extrinsicIndex) &&
    proof.extrinsicIndex >= 0
  );
}

/** Compare inside the write transaction so a pause or settlement during wallet approval wins. */
export function assertSmartAllocation(
  previous: BotDefinition | undefined,
  next: BotDefinition,
  reviewed?: BotDefinition,
  orders: readonly BotOrder[] = []
): void {
  if (!isLiveSmart(next) && !(previous && isLiveSmart(previous))) return;
  if (
    !previous ||
    !reviewed ||
    JSON.stringify(previous) !== JSON.stringify(reviewed) ||
    !isLiveSmart(next) ||
    (next.portfolio.stressedExit && !codec(next.portfolio.holdings[next.assetOut.address])) ||
    next.status !== 'running' ||
    consentIdentity(previous) !== consentIdentity(next) ||
    JSON.stringify(previous.portfolio) !== JSON.stringify(next.portfolio) ||
    JSON.stringify(previous.state) !== JSON.stringify(next.state) ||
    !Number.isSafeInteger(next.sessionExpiresAt) ||
    next.sessionExpiresAt <= Date.now() ||
    (previous.status === 'idle'
      ? previous.sessionExpiresAt !== 0 || next.sessionExpiresAt > Date.now() + next.policy.sessionDurationMs
      : !['running', 'paused', 'attention'].includes(previous.status) ||
        previous.sessionExpiresAt !== next.sessionExpiresAt)
  )
    throw new Error('bots.errors.session');
  assertSmartTradeReceipt(next, orders);
}

/** Whether two stored versions of a bot hold the same approved settings. Settings that cannot be read never match. */
function sameConsent(a: BotDefinition, b: BotDefinition): boolean {
  try {
    return consentIdentity(a) === consentIdentity(b);
  } catch {
    return false;
  }
}

/**
 * Compare two stored versions of a live bot inside the write transaction: the one that was read before the wallet was
 * asked (`reviewed`) and the one stored now. A pause, a stop, a flag or a changed setting that another writer stored in
 * between wins over the start: the status, who paused the bot and everything the user approved must be the same.
 * `next` is the start's own copy, which can be older than `reviewed`. A start copies the name and the AI settings
 * unchanged, so these are compared with `next`; the account, the network and the start of a goal it may fill in itself.
 * Without `reviewed` there is nothing to compare.
 */
export function assertLiveControl(
  previous: BotDefinition | undefined,
  next: BotDefinition,
  reviewed?: BotDefinition
): void {
  if (!reviewed || next.mode !== 'live') return;
  if (
    !previous ||
    previous.status !== reviewed.status ||
    pausedByUser(previous) !== pausedByUser(reviewed) ||
    manualPauseId(previous) !== manualPauseId(reviewed) ||
    previous.sessionExpiresAt !== reviewed.sessionExpiresAt ||
    !sameConsent(previous, reviewed) ||
    (['name', 'provider', 'model', 'endpoint'] as const).some((key) => previous[key] !== next[key])
  )
    throw new Error('bots.errors.session');
}

/** Atomic, pure ledger reducer shared by IndexedDB transactions and deterministic unit tests. */
export function reserveOrder(ledger: Ledger, order: BotOrder, balances: Record<string, string>): void {
  assertLegacyGoalRecords(order);
  assertLegacyGoalRecords(ledger.bots.find((bot) => bot.id === order.botId));
  assertGoalAccountClear(ledger, order.account, order.network);
  if (
    ledger.orders.some(
      (item) =>
        item.id === order.id ||
        item.intentId === order.intentId ||
        (sameBotAccount(item.account, order.account) && item.network === order.network && pendingOrder(item))
    )
  ) {
    throw new Error('bots.errors.pending');
  }
  const bot = ledger.bots.find((item) => item.id === order.botId);
  if (
    !bot ||
    bot.mode !== 'live' ||
    bot.status !== 'running' ||
    !sameBotAccount(bot.account, order.account) ||
    bot.network !== order.network
  )
    throw new Error('bots.errors.session');
  if (bot.discoveryCampaignId) {
    const campaign = (ledger.campaigns ?? []).find((item) => item.id === bot.discoveryCampaignId);
    if (
      !campaign ||
      campaign.status !== 'running' ||
      !campaign.grant ||
      campaign.grant.expiresAt !== bot.sessionExpiresAt ||
      campaign.progress[bot.id]?.outcome !== 'active' ||
      campaign.consent[bot.id] !== consentIdentity(bot)
    )
      throw new Error('bots.errors.session');
  }
  if (
    ![
      [bot.assetIn.address, bot.assetOut.address],
      [bot.assetOut.address, bot.assetIn.address],
    ].some(([input, output]) => input === order.inputAsset && output === order.outputAsset) ||
    order.feeAsset !== bot.policy.feeAsset.address ||
    !codec(order.inputCodec) ||
    codec(order.inputCodec) > codec(bot.policy.maxTradeCodec[order.inputAsset] ?? '0')
  )
    throw new Error('bots.errors.policy');
  assertAllocations(
    ledger.bots.filter((item) => sameBotAccount(item.account, order.account) && item.network === order.network),
    balances
  );
  if (usesGuardedMarks(bot)) {
    const held = codec(bot.portfolio.holdings[bot.assetOut.address] ?? '0');
    const buy = order.inputAsset === bot.assetIn.address;
    if (buy) {
      if (recordsTradeTime(bot.strategy.quotePolicy, false)) {
        validateStrategy(bot);
        assertSmartTradeReceipt(bot, ledger.orders);
      }
      if (
        held ||
        bot.portfolio.stressedExit ||
        order.smartSaleImpactPercent !== undefined ||
        order.fullSaleImpactPercent !== undefined
      )
        throw new Error('bots.errors.policy');
    } else if (usesStagedExits(bot.strategy.quotePolicy)) {
      if (usesDepthExits(bot.strategy.quotePolicy)) {
        validateStrategy(bot);
        assertSmartTradeReceipt(bot, ledger.orders);
        if (
          bot.portfolio.openLotDaiCodec &&
          (!Number.isSafeInteger(order.createdAt) ||
            bot.state.lastTradeAt >= Math.floor(order.createdAt / 3_600_000) * 3_600_000)
        )
          throw new Error('bots.errors.policy');
      }
      if (
        !smartSaleAllowed(
          bot,
          codec(order.inputCodec),
          codec(order.minOutputCodec),
          codec(order.feeCodec),
          order.smartSaleImpactPercent,
          order.fullSaleImpactPercent,
          order.createdAt
        )
      )
        throw new Error('bots.errors.policy');
    } else {
      if (isPairPolicy(bot.strategy.quotePolicy)) {
        validateStrategy(bot);
        assertSmartTradeReceipt(bot, ledger.orders);
      }
      if (codec(order.inputCodec) !== held) throw new Error('bots.errors.policy');
    }
  }
  assertTradeFunds(bot, order.inputAsset, order.inputCodec, order.feeCodec);
  ledger.orders.push(clone(order));
}

/**
 * Close a sent order that its era can no longer include. The proof must cover the order's whole window.
 * Nothing reached the chain, so holdings, fees, trades and open-lot fields stay as they are.
 */
function expireOrder(ledger: Ledger, order: BotOrder, result: BotSettlement): void {
  const { expired: proof } = result;
  if (
    order.status !== 'submitted' ||
    !order.txHash ||
    !order.signedEnvelopeDigest ||
    result.success !== false ||
    result.outputCodec !== '0' ||
    result.actualFeeCodec !== '0' ||
    result.finalized !== undefined ||
    result.unbroadcast === true ||
    !provesBotOrderExpired(order, proof)
  )
    throw new Error('bots.errors.receipt');
  const bot = ledger.bots.find((item) => item.id === order.botId);
  if (!bot) throw new Error('bots.errors.storage');
  bot.activity.unshift({
    id: order.id,
    timestamp: Date.now(),
    // The newest status event tells whether the user paused the bot, so it must not be replaced here.
    kind: bot.status === 'paused' ? 'hold' : 'status',
    message: 'bots.events.orderExpired',
    txHash: order.txHash,
  });
  bot.activity = boundActivity(bot.activity);
  Object.assign(order, {
    outputCodec: '0',
    actualFeeCodec: '0',
    status: 'failed',
    expired: {
      finalizedBlock: proof.finalizedBlock,
      scannedFrom: proof.scannedFrom,
      scannedThrough: proof.scannedThrough,
    },
  });
}

/** Commit actual finalized proceeds once; failed extrinsics still debit the network fee. */
export function settleOrder(ledger: Ledger, id: string, result: BotSettlement): void {
  const order = ledger.orders.find((item) => item.id === id);
  if (!order) throw new Error('bots.errors.storage');
  assertLegacyGoalRecords(
    order,
    ledger.bots.find((bot) => bot.id === order.botId)
  );
  if (result.expired !== undefined) return expireOrder(ledger, order, result);
  if (!pendingOrder(order)) return;
  const unbroadcast =
    result.unbroadcast === true &&
    order.status !== 'submitted' &&
    !result.success &&
    result.outputCodec === '0' &&
    result.actualFeeCodec === '0';
  const declined = unbroadcast && result.declined === true;
  if (order.signedEnvelopeDigest && !unbroadcast) {
    const proof = result.finalized;
    if (
      !proof ||
      proof.txHash !== order.txHash ||
      proof.signedEnvelopeDigest !== order.signedEnvelopeDigest ||
      !/^0x[0-9a-f]{64}$/i.test(proof.blockHash) ||
      !Number.isSafeInteger(proof.blockNumber) ||
      proof.blockNumber < 0 ||
      !Number.isSafeInteger(proof.extrinsicIndex) ||
      proof.extrinsicIndex < 0 ||
      ledger.orders.some(
        (item) =>
          item.id !== id &&
          item.network === order.network &&
          item.txHash === proof.txHash &&
          item.finalized !== undefined
      )
    )
      throw new Error('bots.errors.receipt');
  }
  const bot = ledger.bots.find((item) => item.id === order.botId);
  if (!bot) throw new Error('bots.errors.storage');
  const settledAt = Date.now();
  let blockTimestamp: number | undefined;
  if (
    result.success &&
    isLiveSmart(bot) &&
    recordsTradeTime(bot.strategy.quotePolicy, order.inputAsset === bot.assetIn.address)
  ) {
    blockTimestamp = result.finalized?.blockTimestamp;
    // Match the chain-clock tolerance at admission. Recovery time has no upper age limit.
    if (
      !order.signedEnvelopeDigest ||
      !Number.isSafeInteger(order.createdAt) ||
      order.createdAt < bot.createdAt ||
      blockTimestamp === undefined ||
      !Number.isSafeInteger(blockTimestamp) ||
      blockTimestamp <= 0 ||
      blockTimestamp < order.createdAt - 300_000 ||
      blockTimestamp > settledAt + 30_000
    )
      throw new Error('bots.errors.receipt');
  }
  const holdings = { ...bot.portfolio.holdings };
  if (result.success) {
    if (codec(result.outputCodec) < codec(order.minOutputCodec)) throw new Error('bots.errors.receipt');
    holdings[order.inputAsset] = subtractCodec(holdings[order.inputAsset] ?? '0', order.inputCodec);
    holdings[order.outputAsset] = addCodec(holdings[order.outputAsset] ?? '0', result.outputCodec);
  }
  // A finalized fee is a chain fact even when it exceeds this bot's XOR allocation.
  // Retain the shortfall explicitly instead of leaving the real order pending.
  const heldFee = codec(holdings[order.feeAsset] ?? '0');
  const actualFee = codec(result.actualFeeCodec);
  const feeDeficit = actualFee > heldFee ? actualFee - heldFee : 0n;
  holdings[order.feeAsset] = (heldFee > actualFee ? heldFee - actualFee : 0n).toString();
  bot.portfolio.holdings = holdings;
  if (feeDeficit > 0n)
    bot.portfolio.xorDeficitCodec = addCodec(bot.portfolio.xorDeficitCodec ?? '0', feeDeficit.toString());
  bot.portfolio.feesPaidCodec = addCodec(bot.portfolio.feesPaidCodec, result.actualFeeCodec);
  if (bot.mode === 'live' && usesGuardedMarks(bot)) {
    const p = bot.portfolio;
    const buy = order.inputAsset === bot.assetIn.address;
    if (result.success) {
      if (buy) {
        delete p.lastSaleBlockTime;
        p.openLotPrincipalCodec = order.inputCodec;
        p.openLotFeeCodec = result.actualFeeCodec;
        if (blockTimestamp !== undefined) p.openLotBlockTime = blockTimestamp;
      } else if (usesStagedExits(bot.strategy.quotePolicy)) {
        const sold = codec(order.inputCodec);
        recordSmartSale(
          p,
          usesTimingRules(bot.strategy.quotePolicy)
            ? (p.openLotBlockTime ?? bot.state.lastTradeAt)
            : bot.state.lastTradeAt,
          codec(holdings[order.inputAsset]) + sold,
          sold,
          result.outputCodec,
          result.actualFeeCodec,
          saleBand(bot, order.smartSaleImpactPercent!) === 'stressed',
          usesDepthExits(bot.strategy.quotePolicy) ? order.fullSaleImpactPercent : undefined
        );
        if (!codec(holdings[order.inputAsset])) delete p.openLotBlockTime;
        if (p.stressedExit && !codec(holdings[order.inputAsset])) bot.status = 'stopped';
      } else {
        delete p.openLotPrincipalCodec;
        delete p.openLotFeeCodec;
        if (isPairPolicy(bot.strategy.quotePolicy)) delete p.openLotBlockTime;
        if (blockTimestamp !== undefined) p.lastSaleBlockTime = blockTimestamp;
      }
      delete p.openLotFailedFeesCodec;
    } else if (actualFee > 0n) {
      p.failedFeesCodec = addCodec(p.failedFeesCodec ?? '0', result.actualFeeCodec);
      if (!buy && p.openLotPrincipalCodec)
        p.openLotFailedFeesCodec = addCodec(p.openLotFailedFeesCodec ?? '0', result.actualFeeCodec);
    }
    // A realized gain can set a new peak before the next tick. Never rebuild a missing traded peak.
    if (!p.trades || p.guardPeakCodec !== undefined) {
      const peak = codec(p.guardPeakCodec ?? p.initial[bot.assetIn.address]);
      const cash = codec(holdings[bot.assetIn.address]);
      p.guardPeakCodec = (cash > peak ? cash : peak).toString();
    }
  }
  if (result.success) {
    bot.portfolio.trades++;
    bot.state.lastTradeAt = settledAt;
  }
  if (
    actualFee > codec(order.feeCodec) ||
    codec(bot.portfolio.feesPaidCodec) > codec(bot.policy.feeBudgetCodec) ||
    feeDeficit > 0n
  )
    bot.status = 'attention';
  bot.activity.unshift({
    id: order.id,
    timestamp: Date.now(),
    // A late, unbroadcast cancellation must not supersede the user's manual pause marker.
    kind: result.success ? 'trade' : unbroadcast ? 'hold' : 'error',
    message: result.success
      ? 'bots.events.confirmed'
      : declined
        ? 'bots.events.quoteSkipped'
        : unbroadcast
          ? 'bots.events.sessionPaused'
          : 'bots.errors.transaction',
    txHash: order.txHash,
  });
  bot.activity = boundActivity(bot.activity);
  Object.assign(order, {
    outputCodec: result.outputCodec,
    actualFeeCodec: result.actualFeeCodec,
    status: result.success ? 'confirmed' : 'failed',
    ...(unbroadcast ? { unbroadcast: true } : {}),
    ...(result.finalized
      ? {
          finalized: {
            blockHash: result.finalized.blockHash,
            blockNumber: result.finalized.blockNumber,
            extrinsicIndex: result.finalized.extrinsicIndex,
            ...(blockTimestamp === undefined ? {} : { blockTimestamp }),
          },
        }
      : {}),
  });
}

export interface BotFlagOptions {
  /** Flag only while this order of the bot is still unfinished. */
  pendingOrderId?: string;
  /** Flag only a record that is `running` at that moment. Any other record is left exactly as it is. */
  onlyRunning?: true;
  /** A paid answer that is not stored yet. It is counted together with the flag, and only if that is `flagged`. */
  cost?: { usage: BotUsageDelta; evaluatedAt?: number };
}
/** Who asks for a pause: the user, or this tab's session after a sleep, a hidden tab or a lost connection. */
export type BotPauseBy = 'user' | 'session';
/** `paused`: the pause was stored. `unchanged`: the stored record did not allow it and was left as it is. */
export type BotPauseResult = 'paused' | 'unchanged';
/** `flagged`: now needs attention. `logged`: the status stayed and the reason was added. `unchanged`: nothing. */
export type BotFlagResult = 'flagged' | 'logged' | 'unchanged';

/**
 * Record a fault of a live bot's own. A run that is `running`, or that the session paused, goes to `attention`.
 * A pause by the user, a stop and an idle record keep their status: the user decided, and Resume or Stop check
 * the bot again. In every case the reason is added to the log once, as an error entry, which is no status event
 * and so never changes who paused the bot. Holdings, signals and goal progress are left as they are.
 *
 * Read and written in one transaction, so a pause or a settlement that lands at the same moment cannot be
 * overwritten with an older snapshot, as a full `saveBot` could.
 *
 * With `onlyRunning` only a record that is `running` at that moment is flagged. Any other is left without an entry.
 *
 * A `cost` is counted in the same transaction, but only with the answer `flagged`. The bot needs attention from then on,
 * so the same call made again finds it in no state to be flagged and counts nothing twice.
 */
export function flagBotRecord(ledger: Ledger, id: string, reason: string, options: BotFlagOptions = {}): BotFlagResult {
  const bot = ledger.bots.find((item) => item.id === id);
  assertLegacyGoalRecords(bot);
  if (!bot || bot.mode !== 'live') return 'unchanged';
  if (options.pendingOrderId !== undefined) {
    const order = ledger.orders.find((item) => item.id === options.pendingOrderId);
    if (!order || order.botId !== id || !pendingOrder(order)) return 'unchanged';
  }
  if (options.onlyRunning && bot.status !== 'running') return 'unchanged';
  const message = /^bots\.(errors|events)\.[a-zA-Z]+$/.test(reason) ? reason : 'bots.errors.operation';
  const manual =
    bot.status === 'paused' && bot.activity.find((event) => event.kind === 'status')?.message === 'bots.events.paused';
  const escalate = bot.status === 'running' || (bot.status === 'paused' && !manual);
  const newest = bot.activity[0];
  const repeated = newest?.kind === 'error' && newest.message === message;
  if (!escalate && repeated) return 'unchanged';
  if (escalate && options.cost) {
    const { usage, evaluatedAt } = options.cost;
    try {
      addUsageRecord(ledger, id, usage, { evaluatedAt });
      // That leaves the time of a paused run alone. This answer was asked for by the run that is flagged here.
      if (evaluatedAt !== undefined) bot.state.lastEvaluatedAt = Math.max(bot.state.lastEvaluatedAt, evaluatedAt);
    } catch {
      // A cost that cannot be added has changed nothing, and must not keep the fault from being stored.
    }
  }
  if (escalate) bot.status = 'attention';
  if (!repeated) {
    bot.activity.unshift({ id: crypto.randomUUID(), timestamp: Date.now(), kind: 'error', message });
    bot.activity = boundActivity(bot.activity);
  }
  return escalate ? 'flagged' : 'logged';
}

/**
 * Store a pause, decided against the record as it is stored now. The user may pause any run that is still open:
 * `running`, or paused by the session. The session may pause only a `running` record. Everything else keeps its
 * status on a retry. A new explicit Pause can also veto a pending start from an idle paper record or a manual
 * pause. Only the status and the log change, so nothing newer in the record is replaced.
 */
export function pauseBotRecord(
  ledger: Ledger,
  id: string,
  by: BotPauseBy,
  now = Date.now(),
  reaffirm = false
): BotPauseResult {
  const bot = ledger.bots.find((item) => item.id === id);
  assertLegacyGoalRecords(bot);
  // A new click can veto a pending resume. A retry of the same click must not add a second marker.
  if (!bot) return 'unchanged';
  const veto = reaffirm && (pausedByUser(bot) || (bot.mode === 'paper' && bot.status === 'idle'));
  if (!(by === 'user' ? runWasInterrupted(bot) || veto : bot.status === 'running')) return 'unchanged';
  bot.status = 'paused';
  bot.activity.unshift({
    id: crypto.randomUUID(),
    timestamp: nextStatusTime(bot.activity, now),
    kind: 'status',
    message: by === 'user' ? 'bots.events.paused' : 'bots.events.sessionPaused',
  });
  bot.activity = boundActivity(bot.activity);
  return 'paused';
}

/** Usage of one provider answer: whole numbers, none negative. */
export interface BotUsageDelta {
  requests: number;
  inputTokens: number;
  outputTokens: number;
}
const USAGE_COUNTERS = ['requests', 'inputTokens', 'outputTokens'] as const;

/**
 * Add the usage of one paid provider answer to the bot as it is stored now, and change nothing else that decides about
 * the run. The answer is paid for whatever became of the bot meanwhile, so every status and both modes count it.
 * Returns false when the bot is no longer stored: nothing is created. `evaluatedAt` becomes the time of the last
 * evaluation only while the stored status is `running`, and never moves that time back.
 */
export function addUsageRecord(
  ledger: Ledger,
  id: string,
  usage: BotUsageDelta,
  options: { evaluatedAt?: number } = {}
): boolean {
  const { evaluatedAt } = options;
  if (
    USAGE_COUNTERS.some((key) => !Number.isSafeInteger(usage[key]) || usage[key] < 0) ||
    (evaluatedAt !== undefined && (!Number.isSafeInteger(evaluatedAt) || evaluatedAt <= 0))
  )
    throw new Error('bots.errors.policy');
  const bot = ledger.bots.find((item) => item.id === id);
  assertLegacyGoalRecords(bot);
  if (!bot) return false;
  const total = clone(bot.apiUsage);
  for (const key of USAGE_COUNTERS) total[key] += usage[key];
  if (USAGE_COUNTERS.some((key) => !Number.isSafeInteger(total[key]))) throw new Error('bots.errors.policy');
  bot.apiUsage = total;
  if (evaluatedAt !== undefined && bot.status === 'running')
    bot.state.lastEvaluatedAt = Math.max(bot.state.lastEvaluatedAt, evaluatedAt);
  return true;
}

/** Usage only grows: a snapshot that was read before `addUsageRecord` must not take back what was counted since. */
function keepStoredUsage(stored: BotDefinition, next: BotDefinition): void {
  for (const key of USAGE_COUNTERS)
    if (stored.apiUsage[key] > next.apiUsage[key]) next.apiUsage[key] = stored.apiUsage[key];
}

/** Release a submitted reservation only when the local executor still owns its pre-send ticket. */
export function cancelLocallyUnbroadcastSubmittedOrder(ledger: Ledger, id: string, declined?: boolean): void {
  const order = ledger.orders.find((item) => item.id === id);
  if (!order || order.status !== 'submitted') throw new Error('bots.errors.pending');
  order.status = 'signed';
  settleOrder(ledger, id, {
    success: false,
    outputCodec: '0',
    actualFeeCodec: '0',
    unbroadcast: true,
    ...(declined ? { declined: true } : {}),
  });
}

/**
 * Whether `seen` is the stored hold that the scheduler has logged again since. For a repeated hold it moves the time of
 * the entry instead of adding one. An entry that belongs to an order or a transaction keeps the time it was settled.
 */
function isRepeatedHold(stored: BotActivity, seen: BotActivity, orders: readonly BotOrder[]): boolean {
  return (
    stored.kind === 'hold' &&
    seen.kind === 'hold' &&
    stored.message === seen.message &&
    !stored.txHash &&
    !seen.txHash &&
    Number.isSafeInteger(seen.timestamp) &&
    seen.timestamp > stored.timestamp &&
    !orders.some((order) => order.id === stored.id)
  );
}

/**
 * Retain durable live events when an earlier UI snapshot arrives after settlement. The stored copy of an entry wins;
 * only a repeated hold takes the newer time, so that the log shows when the bot last looked.
 */
function mergeLiveActivity(
  existing: BotActivity[],
  incoming: BotActivity[],
  orders: readonly BotOrder[]
): BotActivity[] {
  const byId = new Map(incoming.map((event) => [event.id, clone(event)]));
  for (const event of existing) {
    const seen = byId.get(event.id);
    const repeated = seen !== undefined && isRepeatedHold(event, seen, orders);
    byId.set(event.id, repeated ? { ...clone(event), timestamp: seen.timestamp } : clone(event));
  }
  return boundActivity([...byId.values()].sort((a, b) => b.timestamp - a.timestamp));
}

/** Whether the stored bot still has the control state that a writer expects. A bot that is gone never has. */
function hasControl(stored: BotDefinition | undefined, expected: BotControl): boolean {
  return (
    stored !== undefined &&
    stored.mode === expected.mode &&
    stored.status === expected.status &&
    pausedByUser(stored) === expected.pausedByUser &&
    (expected.pauseId === undefined || manualPauseId(stored) === expected.pauseId) &&
    stored.sessionExpiresAt === expected.sessionExpiresAt
  );
}

/** Merge a UI snapshot only after the authoritative portfolio and finalized orders still validate it. */
export function saveBotRecord(ledger: Ledger, bot: BotDefinition, options: BotSaveOptions = {}): void {
  assertLegacyGoalRecords(bot);
  const existing = ledger.bots.find((item) => item.id === bot.id);
  if (options.expected && !hasControl(existing, options.expected)) throw new Error('bots.errors.stale');
  const reviewed = options.reviewed;
  if (
    reviewed &&
    (!existing ||
      existing.goalState?.outcome !== reviewed.goalState?.outcome ||
      !sameConsent(existing, reviewed) ||
      (['name', 'provider', 'model', 'endpoint'] as const).some((key) => existing[key] !== reviewed[key]))
  )
    throw new Error('bots.errors.session');
  if (bot.discoveryCampaignId && !existing) throw new Error('bots.errors.policy');
  // A new bot is saved before its first start. Any other status is a late save of a bot that was deleted meanwhile.
  if (!existing && !['idle', 'stopped'].includes(bot.status)) throw new Error('bots.errors.stale');
  if (existing?.discoveryCampaignId && existing.discoveryCampaignId !== bot.discoveryCampaignId)
    throw new Error('bots.errors.policy');
  assertLegacyGoalRecords(existing);
  assertGoalAccountClear(ledger, bot.account, bot.network);
  validateBotGoalState(bot);
  // A live run begins only through allocate(). Over a paper or an idle record, an open live status is a late save of a
  // run that has been stopped since. It would bring that run back and undo the edit, the reset or the change to paper.
  if (
    existing &&
    (existing.mode === 'paper' || existing.status === 'idle') &&
    bot.mode === 'live' &&
    !['idle', 'stopped'].includes(bot.status)
  )
    throw new Error('bots.errors.stale');
  // A delayed signal or chart from another Smart review must never update this run, even while stopped.
  if (existing && (isLiveSmart(existing) || isLiveSmart(bot)) && consentIdentity(existing) !== consentIdentity(bot))
    throw new Error('bots.errors.stale');
  if (existing?.portfolio.stressedExit && !bot.portfolio.stressedExit) throw new Error('bots.errors.stale');
  if (
    existing &&
    usesDepthExits(existing.strategy.quotePolicy) &&
    (existing.portfolio.stressedExit || bot.portfolio.stressedExit)
  ) {
    // Chart updates may raise the peak, but may never replace an unsettled sale with another tab's evidence.
    const { guardPeakCodec: oldPeak, ...prior } = existing.portfolio;
    const { guardPeakCodec: newPeak, ...incoming } = bot.portfolio;
    if (
      bot.strategy.quotePolicy !== existing.strategy.quotePolicy ||
      bot.mode !== existing.mode ||
      ((bot.mode === 'live' || incoming.trades === prior.trades) && JSON.stringify(prior) !== JSON.stringify(incoming))
    )
      throw new Error('bots.errors.stale');
    if (bot.mode === 'paper' && incoming.trades !== prior.trades) {
      if (
        incoming.trades !== prior.trades + 1 ||
        (prior.openLotDaiCodec &&
          incoming.openLotDaiCodec &&
          (prior.openLotDaiCodec !== incoming.openLotDaiCodec ||
            prior.openLotBoughtAt !== incoming.openLotBoughtAt ||
            prior.partialSaleInputCodec !== incoming.partialSaleInputCodec ||
            prior.partialSaleFullImpactPercent !== incoming.partialSaleFullImpactPercent))
      )
        throw new Error('bots.errors.stale');
      validateStrategy(bot);
    }
  }
  if (existing && usesGuardedMarks(existing) && usesGuardedMarks(bot)) {
    // A delayed chart write cannot undo a trade, lower the peak, or invent one for a damaged ledger.
    const previous = existing.portfolio.guardPeakCodec;
    const incoming = bot.portfolio.guardPeakCodec;
    if (
      bot.portfolio.trades < existing.portfolio.trades ||
      (previous !== undefined && (incoming === undefined || codec(incoming) < codec(previous))) ||
      (previous === undefined && existing.portfolio.trades > 0 && incoming !== undefined)
    )
      throw new Error('bots.errors.stale');
  }
  const sameGoal = Boolean(existing?.goal && bot.goal && JSON.stringify(existing.goal) === JSON.stringify(bot.goal));
  const explicitReset = Boolean(
    options.resetGoal === true &&
    sameGoal &&
    existing &&
    ['idle', 'stopped'].includes(existing.status) &&
    bot.status === 'idle' &&
    !bot.goalState
  );
  if (options.resetGoal && !explicitReset) throw new Error('bots.errors.goal');
  // Terminal outcomes belong to the durable goal epoch. A delayed UI save must
  // not turn a completed target or loss back into an active goal.
  if (
    sameGoal &&
    existing?.goalState?.outcome !== undefined &&
    existing.goalState.outcome !== 'active' &&
    !explicitReset &&
    JSON.stringify(bot.goalState) !== JSON.stringify(existing.goalState)
  )
    throw new Error('bots.errors.goal');
  if (
    bot.goal &&
    bot.goalState &&
    existing?.goalState &&
    JSON.stringify(existing.goal) === JSON.stringify(bot.goal) &&
    existing.goalState.startedAt === bot.goalState.startedAt &&
    existing.goalState.baselineValue === bot.goalState.baselineValue &&
    (goalPeakRegresses(bot.goal, existing.goalState, bot.goalState) ||
      goalIdleOpeningChanges(bot.goal, existing.goalState, bot.goalState))
  )
    throw new Error('bots.errors.goal');
  if (existing?.mode === 'live' && !['idle', 'stopped'].includes(existing.status)) {
    // Persisting chart/signal state must not substitute a stale or invented portfolio for settled holdings.
    const next = clone(existing);
    next.activity = mergeLiveActivity(existing.activity, bot.activity, ledger.orders);
    // Only settlement may advance the durable fill clock; a UI snapshot may update signal fields.
    next.state = { ...clone(bot.state), lastTradeAt: existing.state.lastTradeAt };
    if (isLiveSmart(existing)) {
      // A pause that started before admission cannot unconsume a close and enable a second sale attempt.
      const consumed = existing.state.lastRuleObservationAt;
      if (consumed !== undefined && consumed > (next.state.lastRuleObservationAt ?? -1))
        next.state.lastRuleObservationAt = consumed;
    }
    // An older copy must not make the next evaluation due early. One by an AI provider is paid for.
    next.state.lastEvaluatedAt = Math.max(next.state.lastEvaluatedAt, existing.state.lastEvaluatedAt);
    // Only a monotone mark for this exact settled lot may affect the next order's risk budget.
    if (usesGuardedMarks(existing) && usesGuardedMarks(bot) && bot.portfolio.guardPeakCodec !== undefined) {
      const p = existing.portfolio;
      const incoming = bot.portfolio;
      if (
        incoming.trades !== p.trades ||
        incoming.feesPaidCodec !== p.feesPaidCodec ||
        incoming.openLotPrincipalCodec !== p.openLotPrincipalCodec ||
        incoming.openLotFeeCodec !== p.openLotFeeCodec ||
        incoming.openLotBlockTime !== p.openLotBlockTime ||
        incoming.lastSaleBlockTime !== p.lastSaleBlockTime ||
        incoming.holdings[existing.assetIn.address] !== p.holdings[existing.assetIn.address] ||
        incoming.holdings[existing.assetOut.address] !== p.holdings[existing.assetOut.address] ||
        codec(incoming.guardPeakCodec!) < codec(p.initial[existing.assetIn.address])
      )
        throw new Error('bots.errors.stale');
      next.portfolio.guardPeakCodec = incoming.guardPeakCodec;
    }
    next.equity = clone(bot.equity);
    next.apiUsage = clone(bot.apiUsage);
    keepStoredUsage(existing, next);
    if (next.goal) {
      if (
        JSON.stringify(next.goal) !== JSON.stringify(bot.goal) ||
        !bot.goalState ||
        (next.goalState &&
          (next.goalState.startedAt !== bot.goalState.startedAt ||
            next.goalState.baselineValue !== bot.goalState.baselineValue))
      )
        throw new Error('bots.errors.goal');
      if (!next.goalState || next.goalState.outcome === 'active') next.goalState = clone(bot.goalState);
    }
    // A pause that was read before a settlement flagged the bot must not hide that flag.
    if (bot.status === 'attention' || (bot.status === 'paused' && existing.status !== 'attention'))
      next.status = bot.status;
    validateBotGoalState(next);
    assertDurableTargetFill(ledger, next);
    ledger.bots[ledger.bots.indexOf(existing)] = next;
  } else {
    const next = clone(bot);
    if (existing) keepStoredUsage(existing, next);
    const hasSettledLiveOrder =
      existing?.mode === 'live' &&
      ledger.orders.some(
        (order) =>
          order.botId === bot.id &&
          !order.unbroadcast &&
          !order.expired &&
          (order.status === 'confirmed' || order.status === 'failed') &&
          order.actualFeeCodec !== undefined
      );
    // Editing or stopping a live bot cannot replace any settled inventory or fee history
    // with a stale UI snapshot. A new Start allocates a new epoch through allocate().
    if (existing?.mode === 'live' && (hasSettledLiveOrder || codec(existing.portfolio.xorDeficitCodec ?? '0') > 0n)) {
      if (next.mode !== 'live') throw new Error('bots.errors.policy');
      next.portfolio = clone(existing.portfolio);
      next.state.lastTradeAt = existing.state.lastTradeAt;
      next.activity = mergeLiveActivity(existing.activity, next.activity, ledger.orders);
    }
    // Live Start uses allocate(), so an older UI save cannot restart a stopped live session.
    if (
      existing?.mode === 'live' &&
      next.mode === 'live' &&
      existing.status === 'stopped' &&
      !['stopped', 'idle'].includes(next.status)
    )
      next.status = 'stopped';
    // An evaluation without the original control state cannot start a stopped or paused paper bot.
    if (next.mode === 'paper' && next.status === 'running' && existing?.status !== 'running' && !options.expected)
      throw new Error('bots.errors.stale');
    assertDurableTargetFill(ledger, next);
    ledger.bots = [...ledger.bots.filter((item) => item.id !== bot.id), next];
  }
}

/** Fail-closed IndexedDB ledger. A single record makes allocation + order updates one transaction. */
export type GoalEnabledBotStorage = BotStorage & { readonly goals: GoalExecutionStorage };

export function createBotStorage(
  factory: IDBFactory | undefined = globalThis.indexedDB,
  options: { now?: () => number } = {}
): GoalEnabledBotStorage {
  let database: Promise<IDBDatabase> | undefined;
  // This set is intentionally lost on reload; an uncertain persisted submission remains pending.
  const locallyUnbroadcast = new Set<string>();
  /** Orders whose sending began on this page. Their right to be taken back never returns. */
  const broadcastBegun = new Set<string>();
  // Until a write commits, every reader in this tab must see the peak or end the browser refused to store.
  const unstoredGoals = new Map<string, { goal: BotGoal; state: BotGoalState }>();
  /** Forget a closed connection, so that the next call opens a new one. Leaves a newer connection alone. */
  const drop = (connection: Promise<IDBDatabase> | undefined): void => {
    if (database === connection) database = undefined;
  };
  const open = (): Promise<IDBDatabase> => {
    if (!factory) return Promise.reject(new Error('bots.errors.storage'));
    return (database ??= new Promise((resolve, reject) => {
      const request = factory.open('polkaswap-bots-v1', 2);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('ledger')) request.result.createObjectStore('ledger');
      };
      let rejected = false;
      request.onerror = request.onblocked = () => {
        rejected = true;
        database = undefined;
        reject(new Error('bots.errors.storage'));
      };
      request.onsuccess = () => {
        if (rejected) {
          request.result.close();
          return;
        }
        request.result.onversionchange = () => {
          request.result.close();
          database = undefined;
        };
        // The browser can close a connection itself, for example after a storage failure or when site data is cleared.
        const connection = database;
        request.result.onclose = () => drop(connection);
        resolve(request.result);
      };
    }));
  };
  const transact = async <T>(write: boolean, action: (ledger: Ledger) => T): Promise<T> => {
    const begin = (db: IDBDatabase): IDBTransaction =>
      db.transaction('ledger', write ? 'readwrite' : 'readonly', write ? { durability: 'strict' } : undefined);
    const connection = open();
    const db = await connection;
    let tx: IDBTransaction;
    try {
      tx = begin(db);
    } catch (error) {
      if ((error as DOMException).name !== 'InvalidStateError') throw error;
      // The connection is closing and may not have said so yet. The transaction never began, so `action` has not run
      // and nothing is repeated: the call begins once more, on a new connection. One that began is never repeated.
      drop(connection);
      const reopened = await open();
      try {
        tx = begin(reopened);
      } catch {
        throw new Error('bots.errors.storage');
      }
    }
    return new Promise((resolve, reject) => {
      const store = tx.objectStore('ledger');
      const request = store.get('state');
      const goals = [...unstoredGoals];
      let result: T;
      let failure: unknown;
      tx.onerror = tx.onabort = () => reject(failure ?? new Error('bots.errors.storage'));
      tx.oncomplete = () => {
        if (write) for (const [id, item] of goals) if (unstoredGoals.get(id) === item) unstoredGoals.delete(id);
        resolve(result);
      };
      request.onsuccess = () => {
        try {
          const ledger: Ledger = request.result ?? { bots: [], orders: [] };
          for (const [id, { goal, state }] of goals) {
            try {
              recordGoalProgress(ledger, id, goal, state);
            } catch {
              // Another tab edited the settings or reset the goal. Its stored record wins.
            }
          }
          result = action(ledger);
          if (write) store.put(ledger, 'state');
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
    });
  };
  return {
    goals: createGoalStorage(transact, options.now ?? Date.now),
    listBots: async () => {
      if (unstoredGoals.size) await transact(true, () => undefined).catch(() => undefined);
      return transact(false, (ledger) =>
        ledger.bots.map((bot) => {
          if (bot.goal?.targetRequiresIdleOutperformance) validateBotGoalState(bot);
          assertDurableTargetFill(ledger, bot);
          return hasGoalExecutionMarker(bot) ? readGoalExecutionBot(bot) : clone(bot);
        })
      );
    },
    saveGoalProgress: async (id, goal, state) => {
      try {
        return await transact(true, (ledger) => recordGoalProgress(ledger, id, goal, state));
      } catch (failure) {
        // Keep browser write failures only. A rejected goal is not a result to retry.
        if (!(failure instanceof Error && /^bots\.errors\.(?!storage$)/.test(failure.message)))
          unstoredGoals.set(id, clone({ goal, state }));
        throw failure;
      }
    },
    listOrders: (botId) =>
      transact(false, (ledger) =>
        ledger.orders
          .filter((o) => !botId || o.botId === botId)
          .map((order) => (hasGoalExecutionMarker(order) ? readGoalExecutionOrder(order) : clone(order)))
      ),
    listCampaigns: () => transact(false, (ledger) => clone(ledger.campaigns ?? [])),
    createCampaign: (campaign, bots, balances) =>
      transact(true, (ledger) => {
        assertLegacyGoalRecords(...bots);
        validateDiscoveryCampaign(campaign, bots);
        if (
          campaign.status !== 'paused' ||
          campaign.grant ||
          (ledger.campaigns ?? []).some((item) => item.id === campaign.id) ||
          bots.some((bot) => ledger.bots.some((item) => item.id === bot.id)) ||
          ledger.orders.some(
            (order) =>
              sameBotAccount(order.account, campaign.account) &&
              order.network === campaign.network &&
              pendingOrder(order)
          )
        )
          throw new Error('bots.errors.policy');
        assertGoalAccountClear(ledger, campaign.account, campaign.network);
        const next = [...ledger.bots, ...clone(bots)];
        assertAllocations(
          next.filter((bot) => sameBotAccount(bot.account, campaign.account) && bot.network === campaign.network),
          balances
        );
        ledger.bots = next;
        ledger.campaigns = [...(ledger.campaigns ?? []), clone(campaign)];
      }),
    grantCampaign: (id, now) =>
      transact(true, (ledger) => {
        const campaign = (ledger.campaigns ?? []).find((item) => item.id === id);
        if (!campaign) throw new Error('bots.errors.policy');
        const bots = campaign.botIds.map((botId) => ledger.bots.find((item) => item.id === botId));
        if (bots.some((bot) => !bot)) throw new Error('bots.errors.storage');
        if (
          ledger.orders.some(
            (order) =>
              sameBotAccount(order.account, campaign.account) &&
              order.network === campaign.network &&
              pendingOrder(order)
          )
        )
          throw new Error('bots.errors.pending');
        grantDiscoveryCampaign(campaign, bots as BotDefinition[], now);
        return clone(campaign);
      }),
    pauseCampaign: (id) =>
      transact(true, (ledger) => {
        const campaign = (ledger.campaigns ?? []).find((item) => item.id === id);
        if (!campaign) throw new Error('bots.errors.policy');
        campaign.status = ['completed', 'closed'].includes(campaign.status) ? campaign.status : 'paused';
        delete campaign.grant;
        for (const bot of ledger.bots)
          if (campaign.botIds.includes(bot.id) && bot.status === 'running') bot.status = 'paused';
      }),
    closeCampaign: (id) =>
      transact(true, (ledger) => {
        const campaign = (ledger.campaigns ?? []).find((item) => item.id === id);
        if (!campaign) throw new Error('bots.errors.policy');
        const bots = campaign.botIds.map((botId) => ledger.bots.find((item) => item.id === botId));
        if (bots.some((bot) => !bot)) throw new Error('bots.errors.storage');
        closeDiscoveryCampaign(campaign, bots as BotDefinition[], ledger.orders);
      }),
    recordCampaignMark: (id, mark, expectedPortfolios, admissionOrderId) =>
      transact(true, (ledger) => {
        const campaign = (ledger.campaigns ?? []).find((item) => item.id === id);
        if (!campaign) throw new Error('bots.errors.policy');
        const bots = campaign.botIds.map((botId) => ledger.bots.find((item) => item.id === botId));
        if (bots.some((bot) => !bot)) throw new Error('bots.errors.storage');
        assertDiscoveryMarkLedger(
          campaign,
          bots as BotDefinition[],
          ledger.orders,
          mark,
          expectedPortfolios,
          admissionOrderId
        );
        advanceDiscoveryCampaign(campaign, bots as BotDefinition[], mark, ledger.orders);
        return clone(campaign);
      }),
    saveBot: (bot, options) => transact(true, (ledger) => saveBotRecord(ledger, bot, options)),
    deleteBot: (id) =>
      transact(true, (ledger) => {
        const bot = ledger.bots.find((item) => item.id === id);
        assertLegacyGoalRecords(bot, ...ledger.orders.filter((order) => order.botId === id));
        // Campaign membership and its consent remain part of the durable audit record.
        if (bot?.discoveryCampaignId) throw new Error('bots.errors.policy');
        if (
          (bot?.mode === 'live' && !['idle', 'stopped'].includes(bot.status)) ||
          (bot && codec(bot.portfolio.xorDeficitCodec ?? '0') > 0n) ||
          ledger.orders.some((o) => o.botId === id && pendingOrder(o))
        )
          throw new Error('bots.errors.pending');
        ledger.bots = ledger.bots.filter((item) => item.id !== id);
      }),
    allocate: (bot, balances, reviewed) =>
      transact(true, (ledger) => {
        assertLegacyGoalRecords(
          bot,
          ledger.bots.find((item) => item.id === bot.id)
        );
        assertGoalAccountClear(ledger, bot.account, bot.network);
        if (bot.discoveryCampaignId) {
          const campaign = (ledger.campaigns ?? []).find((item) => item.id === bot.discoveryCampaignId);
          if (
            !campaign ||
            campaign.status !== 'running' ||
            !campaign.grant ||
            campaign.grant.expiresAt !== bot.sessionExpiresAt ||
            campaign.progress[bot.id]?.outcome !== 'active' ||
            campaign.consent[bot.id] !== consentIdentity(bot)
          )
            throw new Error('bots.errors.session');
        }
        if (
          ledger.orders.some(
            (o) => sameBotAccount(o.account, bot.account) && o.network === bot.network && pendingOrder(o)
          )
        ) {
          throw new Error('bots.errors.pending');
        }
        const previous = ledger.bots.find((item) => item.id === bot.id);
        // Checked first: an end also changes the control state of an open run, and the user should read the reason.
        const goalState = goalStateAtStart(previous, bot);
        assertSmartAllocation(previous, bot, reviewed, ledger.orders);
        assertLiveControl(previous, bot, reviewed);
        if (previous && codec(previous.portfolio.xorDeficitCodec ?? '0') > 0n) throw new Error('bots.errors.balance');
        const next = clone(bot);
        if (goalState) next.goalState = clone(goalState);
        if (previous) keepStoredUsage(previous, next);
        if (previous?.mode === 'live' && !['idle', 'stopped'].includes(previous.status)) {
          next.portfolio = clone(previous.portfolio);
          // A fill recovered while the wallet was open must advance the cooldown as well as its trade count.
          next.state.lastTradeAt = previous.state.lastTradeAt;
          // A reason or a fill that was logged while the wallet was asked stays in the log of the continued run.
          next.activity = mergeLiveActivity(previous.activity, next.activity, ledger.orders);
        }
        validateBotGoalState(next);
        assertDurableTargetFill(ledger, next);
        const bots = [...ledger.bots.filter((item) => item.id !== bot.id), next];
        assertAllocations(
          bots.filter((item) => sameBotAccount(item.account, bot.account) && item.network === bot.network),
          balances
        );
        ledger.bots = bots;
      }),
    reserve: (order, balances) => transact(true, (ledger) => reserveOrder(ledger, order, balances)),
    markSigned: (id, txHash, signedAtBlock, signedEnvelopeDigest, signedCallHex, expiresAtBlock) =>
      transact(true, (ledger) => {
        const order = ledger.orders.find((o) => o.id === id);
        assertLegacyGoalRecords(
          order,
          ledger.bots.find((bot) => bot.id === order?.botId)
        );
        if (
          !order ||
          order.status !== 'reserved' ||
          !/^0x[0-9a-f]{64}$/i.test(txHash) ||
          !Number.isSafeInteger(signedAtBlock) ||
          signedAtBlock < 0 ||
          (signedEnvelopeDigest !== undefined && !/^[0-9a-f]{64}$/i.test(signedEnvelopeDigest)) ||
          (signedCallHex !== undefined && !/^0x(?:[0-9a-f]{2})+$/i.test(signedCallHex)) ||
          (expiresAtBlock !== undefined && !validBotOrderEraEnd(signedAtBlock, expiresAtBlock))
        )
          throw new Error('bots.errors.storage');
        Object.assign(order, {
          status: 'signed',
          txHash,
          signedAtBlock,
          ...(signedEnvelopeDigest ? { signedEnvelopeDigest } : {}),
          ...(signedCallHex ? { signedCallHex } : {}),
          ...(expiresAtBlock === undefined ? {} : { expiresAtBlock }),
        });
      }),
    markSubmitted: async (id) => {
      await transact(true, (ledger) => {
        const order = ledger.orders.find((o) => o.id === id);
        assertLegacyGoalRecords(
          order,
          ledger.bots.find((bot) => bot.id === order?.botId)
        );
        if (!order || order.status !== 'signed') throw new Error('bots.errors.storage');
        const bot = ledger.bots.find((item) => item.id === order.botId);
        if (bot?.discoveryCampaignId) {
          const campaign = (ledger.campaigns ?? []).find((item) => item.id === bot.discoveryCampaignId);
          if (
            !campaign ||
            campaign.status !== 'running' ||
            !campaign.grant ||
            campaign.grant.expiresAt !== bot.sessionExpiresAt ||
            bot.status !== 'running' ||
            campaign.progress[bot.id]?.outcome !== 'active' ||
            campaign.consent[bot.id] !== consentIdentity(bot)
          )
            throw new Error('bots.errors.session');
        }
        order.status = 'submitted';
      });
      locallyUnbroadcast.add(id);
    },
    cancelUnbroadcastSubmitted: async (id, declined) => {
      if (!locallyUnbroadcast.delete(id)) throw new Error('bots.errors.pending');
      try {
        await transact(true, (ledger) => cancelLocallyUnbroadcastSubmittedOrder(ledger, id, declined));
      } catch (failure) {
        // Nothing was written, so the order is still this page's to take back, unless sending began meanwhile.
        // A second try that finds the order released after all fails its own check and changes nothing.
        if (!broadcastBegun.has(id)) locallyUnbroadcast.add(id);
        throw failure;
      }
    },
    markBroadcastAttempted: (id) => {
      locallyUnbroadcast.delete(id);
      broadcastBegun.add(id);
    },
    flagBot: (id, reason, options) => transact(true, (ledger) => flagBotRecord(ledger, id, reason, options)),
    pauseBot: (id, by, reaffirm) => transact(true, (ledger) => pauseBotRecord(ledger, id, by, Date.now(), reaffirm)),
    addUsage: (id, usage, options) => transact(true, (ledger) => addUsageRecord(ledger, id, usage, options)),
    settle: (id, result) => transact(true, (ledger) => settleOrder(ledger, id, result)),
    stopBot: (id) =>
      transact(true, (ledger) => {
        assertLegacyGoalRecords(
          ledger.bots.find((bot) => bot.id === id),
          ...ledger.orders.filter((order) => order.botId === id)
        );
        if (ledger.orders.some((o) => o.botId === id && pendingOrder(o))) throw new Error('bots.errors.pending');
        const bot = ledger.bots.find((item) => item.id === id);
        assertLegacyGoalRecords(bot, ...ledger.orders.filter((order) => order.botId === id));
        if (bot?.discoveryCampaignId) throw new Error('bots.errors.policy');
        if (bot) {
          bot.status = 'stopped';
          bot.sessionExpiresAt = 0;
        }
      }),
  };
}
