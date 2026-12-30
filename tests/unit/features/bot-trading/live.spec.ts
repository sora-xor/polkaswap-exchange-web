import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
vi.mock('@polkadot/util-crypto', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@polkadot/util-crypto')>()),
  cryptoWaitReady: async () => true,
  sha256AsU8a: () => new Uint8Array(32),
  blake2AsHex: () => `0x${'1'.repeat(64)}`,
}));
import { of } from 'rxjs';
import { encodeAddress } from '@polkadot/util-crypto';
import { FPNumber } from '@/lib/substrate/math';
import { createPolkaswapAgentApi, type AgentTradingDependencies } from '@/features/agent-trading/service';
import { createBotTradingController } from '@/features/bot-trading/controller';
import { evaluateBotGoal } from '@/features/bot-trading/goals';
import { fetchBotMarketSnapshot } from '@/features/bot-trading/market';
import { assertPrepared } from '@/features/bot-trading/policy';
import { assertTradeFunds, remainingFeeReserveCodec, spendableHoldingCodec } from '@/features/bot-trading/allocation';
import {
  BOT_FINALITY_WAIT_MS,
  createBotLiveExecutor,
  parseBotReceipt,
  type BotLiveExecutor,
  type BotLiveDependencies,
} from '@/features/bot-trading/live';
import {
  assertSmartAllocation,
  cancelLocallyUnbroadcastSubmittedOrder,
  createBotStorage,
  flagBotRecord,
  recordGoalProgress,
  reserveOrder,
  saveBotRecord,
  settleOrder,
  type BotSettlement,
  type BotStorage,
} from '@/features/bot-trading/storage';
import { BotFlagged } from '@/features/bot-trading/execution-faults';
import { pausedByUser, runWasInterrupted } from '@/features/bot-trading/run-continuity';
import { executionBot, executionOrder } from './execution-fixtures';
import { smartBuyReceipt, smartCandles, smartExecutionBot } from './smart-execution-fixtures';
import { KUSD, XOR } from '@/lib/substrate/sdk/assets/consts';
import type { BotDefinition, BotOrder } from '@/features/bot-trading/types';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import {
  advanceDiscoveryCampaign,
  assertDiscoveryMarkLedger,
  createDiscoveryCampaign,
  grantDiscoveryCampaign,
  type DiscoveryCampaign,
  type DiscoveryCampaignMark,
} from '@/features/bot-trading/campaign';

const clone = <T>(item: T): T => JSON.parse(JSON.stringify(item));
const bots: BotLiveExecutor[] = [];
const event = (section: string, method: string, data: unknown[], index = 0) => ({
  phase: { isApplyExtrinsic: true, asApplyExtrinsic: { toNumber: () => index } },
  event: { section, method, data },
});
const receipts = () => [
  event('xorFee', 'FeeWithdrawn', ['cn-account', XOR.address, '100000000000000000']),
  event('liquidityProxy', 'Exchange', [
    'cn-account',
    '0',
    '0xin',
    '0xout',
    '1000000000000000000',
    '2000000000000000000',
  ]),
  event('system', 'ExtrinsicSuccess', []),
];

/** Exercise the actual prepare service against a mocked SDK; envelopes are never hand-built here. */
function agentHarness(network = '0xgenesis', smart?: BotDefinition) {
  const bot = smart ?? executionBot();
  bot.network = network;
  const assets = [bot.assetIn, bot.assetOut, XOR].map((a) => ({
    ...a,
    name: a.symbol,
    type: 'Regular',
    isMintable: true,
    balance: { transferable: '1000000000000000000000' },
  }));
  const settings = {
    nodeIsConnected: true,
    blockNumber: 42,
    isWalletLoaded: true,
    slippageTolerance: '5',
    appConnection: { node: { address: 'wss://example.test' } },
  };
  const wallet = {
    address: bot.account,
    source: 'polkadot-js',
    isLoggedIn: true,
    availableWallets: [],
    assets,
    accountAssetsAddressTable: Object.fromEntries(assets.map((a) => [a.address, a])),
    networkFees: { Swap: '100000000000000000' },
  };
  const smartQuote = {
    buyOutput: '1.6',
    sellOutput: '3.976',
    impact: '-1.00',
    thin: false,
    staged: false,
    saleScale: '1',
  };
  /** Scale both actual and frictionless sale quotes, keeping each observed impact constant. */
  const saleValue = (value: string) => new FPNumber(value).mul(new FPNumber(smartQuote.saleScale)).toString();
  /** Simulate lower impact on small orders and two independent full-size refusals. */
  const saleEvidence = (amount: string) => {
    if (smartQuote.staged && amount === '1.6') return { ideal: '4.544', impact: '-12.50' };
    if (new FPNumber(amount).lt(FPNumber.ONE)) return { ideal: '2.08', impact: '-4.43' };
    return { ideal: '4.32', impact: '-7.97' };
  };
  const quote = {
    isAvailable: true,
    liquiditySources: ['XYKPool'],
    quote: (input: string, output: string, amount: string) => {
      if (smart) {
        const buy = input === XOR.address;
        const ceiling = buy && amount === '3';
        const small = !buy && new FPNumber(amount).lt(FPNumber.ONE);
        const outcome = ceiling
          ? '1.98'
          : buy
            ? smartQuote.buyOutput
            : saleValue(small ? '1.988' : smartQuote.sellOutput);
        const fee = buy
          ? new FPNumber(amount).sub(new FPNumber(amount).mul(new FPNumber('0.994'))).toString()
          : saleValue(small ? '0.012' : '0.024');
        const ideal = smartQuote.thin && !buy ? saleValue(saleEvidence(amount).ideal) : outcome;
        return {
          dexId: 0,
          result: {
            amount: toCodec(outcome, 18),
            amountWithoutImpact: toCodec(ceiling ? '2' : ideal, 18),
            fee: toCodec(fee, 18),
            rewards: [],
            route: [input, output],
            distribution: [[{ market: 'XYKPool', income: amount, outcome, fee, input, output }]],
          },
        };
      }
      return {
        dexId: 0,
        result: {
          amount: '2000000000000000000',
          amountWithoutImpact: '2000000000000000000',
          fee: '0',
          rewards: [],
          route: ['0xin', '0xout'],
          distribution: [],
        },
      };
    },
  };
  const preparePaymentInfo = vi.fn(async (_address: string) => ({
    partialFee: { toString: () => '100000000000000000' },
  }));
  const api = {
    accountPair: { address: bot.account },
    api: {
      genesisHash: bot.network,
      runtimeVersion: { specVersion: 123 },
      tx: { liquidityProxy: { swap: vi.fn(() => ({ paymentInfo: preparePaymentInfo })) } },
    },
    system: { specVersion: 123 },
    formatAddress: (a: string) => a,
    dex: { publicDexes: [{ dexId: 0 }], poolBaseAssetsIds: ['0xin'], baseAssetsIds: ['0xin'] },
    assets: { getAccountAsset: async (a: string) => assets.find((asset) => asset.address === a) },
    swap: {
      update: async () => undefined,
      checkSwap: async () => true,
      getDexesSwapQuoteObservable: () => of(quote),
      getSwapQuoteObservable: () => of(quote),
      getMinMaxValue: (_a: unknown, _b: unknown, _in: string, out: string, _side: boolean, slip: string) =>
        new FPNumber(out).mul(new FPNumber('1').sub(new FPNumber(slip).div(new FPNumber('100')))).toCodecString(),
      getPriceImpact: (input: { address: string }, _output: unknown, amount: string) =>
        smartQuote.thin && input.address !== XOR.address ? saleEvidence(amount).impact : smartQuote.impact,
    },
  };
  const deps = {
    api,
    getSettingsStore: () => settings,
    getWalletStore: () => wallet,
    getAssetsStore: () => ({ assetDataByAddress: (a: string) => assets.find((asset) => asset.address === a) }),
    getWalletProvider: async () => ({}),
    now: () => Date.now(),
    delay: async () => undefined,
  } as unknown as AgentTradingDependencies;
  return { agent: createPolkaswapAgentApi(deps), bot, wallet, settings, preparePaymentInfo, smartQuote, saleValue };
}
function liveHarness(network?: string, smart?: BotDefinition) {
  const { agent, bot, wallet, settings, preparePaymentInfo, smartQuote, saleValue } = agentHarness(network, smart);
  const ledger = { bots: [clone(bot)], orders: [] as BotOrder[] };
  const operations: string[] = [];
  const storage: BotStorage = {
    listBots: vi.fn(async () => clone(ledger.bots)),
    saveGoalProgress: vi.fn(async (id, goal, state) => recordGoalProgress(ledger, id, goal, state)),
    saveBot: vi.fn(async (bot, options) => {
      if (smart) saveBotRecord(ledger, bot, options);
      else ledger.bots = [clone(bot)];
    }),
    deleteBot: vi.fn(),
    listOrders: vi.fn(async () => clone(ledger.orders)),
    allocate: vi.fn(async (b, _balances, reviewed) => {
      if (smart)
        assertSmartAllocation(
          ledger.bots.find((item) => item.id === b.id),
          b,
          reviewed,
          ledger.orders
        );
      ledger.bots = [clone(b), ...ledger.bots.filter((item) => item.id !== b.id)];
    }),
    reserve: vi.fn(async (o, balances) => {
      reserveOrder(ledger, o, balances);
      operations.push('reserve');
    }),
    markSigned: vi.fn(async (id, txHash, signedAtBlock, signedEnvelopeDigest, signedCallHex, expiresAtBlock) => {
      Object.assign(
        ledger.orders.find((o) => o.id === id)!,
        {
          status: 'signed',
          txHash,
          signedAtBlock,
          signedEnvelopeDigest,
          signedCallHex,
          expiresAtBlock,
        }
      );
      operations.push('persist-hash');
    }),
    markSubmitted: vi.fn(async (id) => {
      ledger.orders.find((o) => o.id === id)!.status = 'submitted';
      operations.push('submitted');
    }),
    settle: vi.fn(async (id, receipt) => {
      settleOrder(ledger, id, receipt);
      operations.push('settle');
    }),
    flagBot: vi.fn(async (id, reason, options) => flagBotRecord(ledger, id, reason, options)),
    stopBot: vi.fn(),
  };
  const lock = vi.fn();
  const tx = {
    toHex: () => '0x1234',
    method: { section: 'liquidityProxy', method: 'swap', toHex: () => '0x1234' },
    paymentInfo: vi.fn(async (): Promise<{ partialFee: { toString: () => string } }> => ({
      partialFee: { toString: () => '100000000000000000' },
    })),
    isSigned: true,
    era: { isMortalEra: true, asMortalEra: { period: { toNumber: () => 64 }, phase: { toNumber: () => 40 } } },
    signer: { toString: () => bot.account },
    hash: { toHex: () => `0x${'1'.repeat(64)}` },
    send: vi.fn(async (callback) => {
      operations.push('broadcast');
      callback({
        status: { isFinalized: true, asFinalized: { toHex: () => `0x${'2'.repeat(64)}` } },
        txIndex: 0,
        events: receipts(),
      });
      return vi.fn();
    }),
  };
  const sign = vi.fn(async () => {
    operations.push('sign');
    return tx;
  });
  const release = vi.fn();
  const overrides = {
    agent,
    market: smart
      ? vi.fn(fetchBotMarketSnapshot)
      : vi.fn(async () => ({ timestamp: Date.now(), close: '0.5', feeClose: '1', guardedImpactPercent: '1' })),
    history: vi.fn(async () => ({
      candles: smartCandles(Date.now()),
      missing: 0,
      denominationVerified: true,
      identity: { genesisHash: bot.network, denominator: bot.smartDenominator },
    })),
    identity: vi.fn(async () => ({
      key: 'test',
      genesisHash: bot.network,
      currentDenominator: bot.smartDenominator,
      finalizedAt: Date.now(),
      assertCurrent: () => undefined,
    })),
    signer: vi.fn(async () => ({ sign, lock })),
    build: () => tx,
    balances: vi.fn(async () => clone(ledger.bots[0].portfolio.holdings)),
    block: vi.fn(async () => 42),
    receipt: vi.fn(async (order, candidate, policy) =>
      candidate
        ? {
            success: true,
            outputCodec: smart
              ? toCodec(
                  order.inputAsset === XOR.address
                    ? '1.6'
                    : saleValue(BigInt(order.inputCodec) < 10n ** 18n ? '1.988' : '3.976'),
                  18
                )
              : '2000000000000000000',
            actualFeeCodec: '100000000000000000',
            finalized: {
              blockHash: candidate,
              blockNumber: 43,
              extrinsicIndex: 0,
              ...((policy === 'smart-v5' ||
                policy === 'smart-v6' ||
                policy === 'smart-v7' ||
                policy === 'smart-v8' ||
                policy === 'smart-v9' ||
                policy === 'smart-v10' ||
                policy === 'smart-v11' ||
                policy === 'smart-v12' ||
                policy === 'smart-v13' ||
                policy === 'smart-v14' ||
                policy === 'smart-v15' ||
                policy === 'smart-v16' ||
                policy === 'smart-v17' ||
                policy === 'smart-v18' ||
                policy === 'smart-v19' ||
                policy === 'smart-v20' ||
                policy === 'smart-v21' ||
                policy === 'smart-v22') &&
              order.inputAsset === XOR.address
                ? { blockTimestamp: Date.now() }
                : {}),
              txHash: order.txHash!,
              signedEnvelopeDigest: order.signedEnvelopeDigest!,
            },
          }
        : null
    ),
    acquire: vi.fn(async () => release),
  } as unknown as BotLiveDependencies;
  const executor = createBotLiveExecutor(storage, agent, overrides);
  bots.push(executor);
  return {
    executor,
    storage,
    ledger,
    operations,
    tx,
    sign,
    lock,
    release,
    overrides,
    agent,
    bot,
    wallet,
    smartQuote,
    settings,
    preparePaymentInfo,
  };
}

/** Run campaign orders against the real ledger reducer with controlled finalized marks. */
function campaignLiveHarness() {
  const network = `0x${'d'.repeat(64)}`;
  const h = liveHarness(network);
  h.wallet.source = 'sora';
  h.bot.status = 'paused';
  h.bot.sessionExpiresAt = 0;
  h.bot.discoveryCampaignId = 'reviewed-campaign';
  h.bot.policy.sessionDurationMs = 14 * 24 * 60 * 60_000;
  h.ledger.bots = [clone(h.bot)];
  const at = Date.now();
  const baseMark: DiscoveryCampaignMark = {
    network,
    blockHash: `0x${'a'.repeat(64)}`,
    blockNumber: 100,
    timestampMs: at - 1000,
    denominator: '1000000000000000000',
    values: {
      [h.bot.id]: {
        currentOutputCodec: '10000000000000000000',
        holdOutputCodec: '10000000000000000000',
        capitalXorCodec: '11000000000000000000',
      },
    },
  };
  const campaign = createDiscoveryCampaign(
    h.bot.discoveryCampaignId,
    h.ledger.bots,
    baseMark,
    '12000000000000000000',
    { [h.bot.id]: '5' },
    at
  );
  Object.assign(h.ledger, { campaigns: [campaign] });
  const nextMark = (currentOutputCodec: string, blockNumber = 101): DiscoveryCampaignMark => ({
    ...baseMark,
    blockHash: `0x${(blockNumber % 2 ? 'b' : 'c').repeat(64)}`,
    blockNumber,
    timestampMs: Date.now(),
    values: {
      [h.bot.id]: {
        currentOutputCodec,
        holdOutputCodec: baseMark.values[h.bot.id].holdOutputCodec,
        capitalXorCodec: '0',
      },
    },
  });
  h.storage.createCampaign = vi.fn();
  h.storage.listCampaigns = vi.fn(async () => [clone(campaign)]);
  h.storage.grantCampaign = vi.fn(async (_id, now) => {
    grantDiscoveryCampaign(campaign, h.ledger.bots, now);
    return clone(campaign);
  });
  h.storage.pauseCampaign = vi.fn(async () => {
    campaign.status = 'paused';
    delete campaign.grant;
    for (const bot of h.ledger.bots) if (bot.status === 'running') bot.status = 'paused';
  });
  h.storage.closeCampaign = vi.fn();
  h.storage.recordCampaignMark = vi.fn(async (_id, mark, portfolios, admissionOrderId) => {
    assertDiscoveryMarkLedger(campaign, h.ledger.bots, h.ledger.orders, mark, portfolios, admissionOrderId);
    advanceDiscoveryCampaign(campaign, h.ledger.bots, mark, h.ledger.orders);
    return clone(campaign);
  });
  vi.mocked(h.storage.allocate).mockImplementation(async (bot) => {
    h.ledger.bots = h.ledger.bots.map((item) => (item.id === bot.id ? clone(bot) : item));
  });
  const campaignMark = vi.fn(async () => nextMark('10000000000000000000'));
  const executor = createBotLiveExecutor(h.storage, h.agent, { ...h.overrides, campaignMark });
  bots.push(executor);
  return { ...h, campaign, campaignMark, executor, nextMark };
}

/** The reasons in the bot's log, newest first. */
const loggedErrors = (h: Pick<ReturnType<typeof liveHarness>, 'ledger'>) =>
  h.ledger.bots[0].activity.filter((item) => item.kind === 'error').map((item) => item.message);

/** How long a ledger read may stay silent where nothing else ends the wait for it. */
const LEDGER_READ_MS = 10_000;
/** A promise that the test answers later. */
const later = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  for (const bot of bots.splice(0)) bot.dispose();
});

describe('live Smart end-to-end decision and signing boundaries', () => {
  const buy = { action: 'buy', amount: '1.875', reason: 'bots.rules.entryMatch' } as const;
  const v21Buy = { ...buy, amount: '1.18' } as const;
  const v20Buy = { ...buy, amount: '1.19' } as const;
  const v19Buy = { ...buy, amount: '1.215' } as const;
  const v18Buy = { ...buy, amount: '1.2325' } as const;
  const v17Buy = { ...buy, amount: '1.25' } as const;
  const v16Buy = { ...buy, amount: '1.275' } as const;
  const v15Buy = { ...buy, amount: '1.3' } as const;
  const v14Buy = { ...buy, amount: '1.325' } as const;
  const v13Buy = { ...buy, amount: '1.4' } as const;
  const v12Buy = { ...buy, amount: '1.65' } as const;
  const v10Buy = { ...buy, amount: '2.333333333333333333' } as const;
  const approvedOrders = [
    ['smart-v21', v21Buy],
    ['smart-v22', v21Buy],
    ['smart-v20', v20Buy],
    ['smart-v19', v19Buy],
    ['smart-v18', v18Buy],
    ['smart-v17', v17Buy],
    ['smart-v16', v16Buy],
    ['smart-v15', v15Buy],
    ['smart-v14', v14Buy],
    ['smart-v13', v13Buy],
    ['smart-v12', v12Buy],
    ['smart-v11', buy],
    ['smart-v10', v10Buy],
  ] as const;
  const v8Buy = { ...buy, amount: '2.15' } as const;
  const v7Buy = { ...buy, amount: '2.1' } as const;
  const legacyBuy = { ...buy, amount: '2.35' } as const;
  const at = Date.UTC(2026, 11, 15, 14, 7);
  const HOUR = 3_600_000;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(at);
  });
  afterEach(() => vi.useRealTimers());

  /** Persist the review, then let the controller consume the completed close before handing off. */
  function setup(
    policy?:
      | 'smart-v3'
      | 'smart-v4'
      | 'smart-v5'
      | 'smart-v6'
      | 'smart-v7'
      | 'smart-v8'
      | 'smart-v9'
      | 'smart-v10'
      | 'smart-v11'
      | 'smart-v12'
      | 'smart-v13'
      | 'smart-v14'
      | 'smart-v15'
      | 'smart-v16'
      | 'smart-v17'
      | 'smart-v18'
      | 'smart-v19'
      | 'smart-v20'
      | 'smart-v21'
      | 'smart-v22',
    reviewedAt = at
  ) {
    const bot = smartExecutionBot(reviewedAt);
    if (policy) bot.strategy.quotePolicy = policy;
    bot.status = 'idle';
    bot.sessionExpiresAt = 0;
    const h = liveHarness(bot.network, bot);
    /** Write through the same durable merge used by a controller tick. */
    const consume = () => {
      const current = clone(h.ledger.bots[0]);
      current.state.lastEvaluatedAt = Date.now();
      current.state.lastRuleObservationAt = Math.floor(Date.now() / HOUR) * HOUR;
      current.portfolio.guardPeakCodec ??= current.portfolio.initial[XOR.address];
      saveBotRecord(h.ledger, current);
    };
    const start = async () => {
      await h.executor.authorize(h.bot);
      consume();
    };
    return { ...h, consume, start };
  }

  it.each([
    ['smart-v21', v21Buy.amount, '8.72', '12.596'],
    ['smart-v22', v21Buy.amount, '8.72', '12.596'],
    ['smart-v20', v20Buy.amount, '8.71', '12.586'],
    ['smart-v19', v19Buy.amount, '8.685', '12.561'],
    ['smart-v18', v18Buy.amount, '8.6675', '12.5435'],
    ['smart-v17', v17Buy.amount, '8.65', '12.526'],
    ['smart-v16', v16Buy.amount, '8.625', '12.501'],
    ['smart-v15', v15Buy.amount, '8.6', '12.476'],
    ['smart-v14', v14Buy.amount, '8.575', '12.451'],
    ['smart-v13', v13Buy.amount, '8.5', '12.376'],
    ['smart-v12', v12Buy.amount, '8.25', '12.126'],
    ['smart-v11', buy.amount, '8.025', '11.901'],
    ['smart-v10', v10Buy.amount, '7.566666666666666667', '11.442666666666666667'],
  ] as const)(
    'executes a %s dynamic order, resumes its exact lot and settles the sale through the controller and agent',
    async (policy, amount, afterBuy, afterSale) => {
      const h = policy === 'smart-v22' ? setup() : setup(policy);
      expect(h.bot.strategy.quotePolicy).toBe(policy);
      const template = clone(h.bot);
      const denomination = { genesisHash: template.network, denominator: template.smartDenominator! };
      template.mode = 'paper';
      template.network = 'paper';
      template.account = 'paper';
      delete template.smartDenominator;
      delete template.extendedSession;
      delete template.research;
      const controller = createBotTradingController({
        agent: h.agent,
        storage: h.storage,
        live: h.executor,
        history: h.overrides.history,
        identity: h.overrides.identity,
        market: h.overrides.market,
        ai: vi.fn(),
        now: () => Date.now(),
        isExternal: () => true,
      });
      try {
        await controller.tick();
        const expectedConnection = controller.readConnectionIdentity();
        const draft = await controller.prepareLiveBot(template, h.bot.research!, denomination, {
          sessionDurationMs: template.policy.sessionDurationMs,
        });
        const id = await controller.saveLiveBot(draft);
        expect(h.overrides.signer).not.toHaveBeenCalled();
        await controller.startBot(id, { expectedConnection });
        expect(h.storage.allocate).toHaveBeenCalledWith(expect.objectContaining({ id }), expect.anything(), draft);
        await controller.tick();
        expect(controller.error.value).toBe('');
        expect(h.tx.send).toHaveBeenCalledTimes(1);
        expect(h.operations).toEqual(['reserve', 'sign', 'persist-hash', 'submitted', 'broadcast', 'settle']);
        expect(h.ledger.orders[0]).toMatchObject({
          botId: id,
          status: 'confirmed',
          inputCodec: toCodec(amount, 18),
          finalized: { blockTimestamp: at },
        });
        expect(h.ledger.bots[0].portfolio).toMatchObject({
          openLotPrincipalCodec: toCodec(amount, 18),
          openLotFeeCodec: toCodec('0.1', 18),
          openLotBlockTime: at,
          holdings: { [XOR.address]: toCodec(afterBuy, 18), [h.bot.assetOut.address]: toCodec('1.6', 18) },
        });
        expect(h.ledger.bots[0].equity.at(-1)?.liquidation?.status).toBe('quoted');
        vi.setSystemTime(at + 60_000);
        await controller.tick();
        expect(h.tx.send).toHaveBeenCalledTimes(1);
        const end = h.ledger.bots[0].sessionExpiresAt;
        await controller.pauseBot(id);
        vi.setSystemTime(at + HOUR);
        await controller.tick();
        h.tx.hash.toHex = () => '0x' + '3'.repeat(64);
        await controller.startBot(id, { continueRun: true });
        await controller.tick();
        expect(controller.error.value).toBe('');
        expect(h.tx.send).toHaveBeenCalledTimes(2);
        const closed = h.ledger.bots[0];
        expect(closed.sessionExpiresAt).toBe(end);
        expect(closed.strategy.quotePolicy).toBe(policy);
        expect(closed.portfolio.holdings).toEqual({
          [XOR.address]: toCodec(afterSale, 18),
          [h.bot.assetOut.address]: '0',
        });
        expect(closed.portfolio.feesPaidCodec).toBe(toCodec('0.2', 18));
        expect(closed.portfolio.openLotPrincipalCodec).toBeUndefined();
        expect(closed.portfolio.openLotFeeCodec).toBeUndefined();
        expect(closed.portfolio.openLotBlockTime).toBeUndefined();
        expect(closed.portfolio.guardPeakCodec).toBe(toCodec(afterSale, 18));
      } finally {
        controller.dispose();
      }
    }
  );

  describe("a tick that reaches the bot late, as it does behind another bot's slow order", () => {
    const BEFORE = Date.UTC(2026, 11, 15, 14, 59, 50);
    let controller: ReturnType<typeof createBotTradingController>;
    afterEach(() => controller.dispose());
    /** The real executor behind a controller, with a reviewed Smart bot that the controller saved and started. */
    async function running(h: ReturnType<typeof setup>) {
      controller = createBotTradingController({
        agent: h.agent,
        storage: h.storage,
        live: h.executor,
        history: h.overrides.history,
        identity: h.overrides.identity,
        market: h.overrides.market,
        ai: vi.fn(),
        now: () => Date.now(),
        isExternal: () => true,
      });
      await controller.tick();
      const expectedConnection = controller.readConnectionIdentity();
      const { smartDenominator, extendedSession: _extended, research, ...reviewed } = clone(h.bot);
      const draft = await controller.prepareLiveBot(
        { ...reviewed, mode: 'paper', network: 'paper', account: 'paper' },
        research!,
        { genesisHash: h.bot.network, denominator: smartDenominator! },
        { sessionDurationMs: reviewed.policy.sessionDurationMs }
      );
      await controller.startBot(await controller.saveLiveBot(draft), { expectedConnection });
    }
    /** One tick that takes its start time and reads the bot only at `reachedAt`. */
    async function lateTick(h: ReturnType<typeof setup>, reachedAt: number) {
      const read = vi.mocked(h.storage.listBots).getMockImplementation()!;
      vi.mocked(h.storage.listBots).mockImplementationOnce(async () => {
        vi.setSystemTime(reachedAt);
        return read();
      });
      await controller.tick();
    }

    it.each([
      ['across the hour', 20_000, HOUR],
      ['within the hour', 5_000, 0],
    ])('sends the purchase of a tick that waited %s', async (_name, wait, closesLater) => {
      vi.setSystemTime(BEFORE);
      const h = setup(undefined, BEFORE);
      await running(h);
      await lateTick(h, BEFORE + wait);
      expect(controller.error.value).toBe('');
      expect(h.tx.send).toHaveBeenCalledTimes(1);
      expect(h.ledger.orders[0]).toMatchObject({ status: 'confirmed', inputCodec: toCodec(v21Buy.amount, 18) });
      const saved = h.ledger.bots[0];
      expect(saved.status).toBe('running');
      expect(saved.state.lastRuleObservationAt).toBe(Date.UTC(2026, 11, 15, 14) + closesLater);
      // Within the hour the tick's start is kept, which sets the pace of the next evaluation.
      expect(saved.state.lastEvaluatedAt).toBe(closesLater ? BEFORE + wait : BEFORE);
    });

    it.each([
      ['across several hours', BEFORE, 6 * HOUR + 15_000],
      ['within one hour', BEFORE - 49 * 60_000, 40 * 60_000],
    ])('signs nothing after a sleep in the middle of a tick, %s, before any timer runs', async (_name, from, slept) => {
      vi.setSystemTime(from);
      const h = setup(undefined, from);
      await running(h);
      const before = clone(h.ledger.bots[0].state);
      await lateTick(h, from + slept);
      expect(controller.error.value).toBe('');
      expect(h.sign).not.toHaveBeenCalled();
      expect(h.tx.send).not.toHaveBeenCalled();
      expect(h.ledger.orders).toEqual([]);
      await vi.waitFor(() => expect(h.ledger.bots[0].status).toBe('paused'));
      // The hourly close was not used: the bot can act on it once it continues.
      expect(h.ledger.bots[0].state).toEqual(before);
      expect(h.ledger.bots[0].activity[0].message).toBe('bots.events.sessionPaused');
      expect(controller.sessionActiveIds.value).toEqual([]);
    });

    it('sells an open lot on the close that arrived while the tick waited', async () => {
      const h = setup();
      await running(h);
      await controller.tick();
      expect(h.tx.send).toHaveBeenCalledTimes(1);
      expect(h.ledger.bots[0].portfolio.openLotPrincipalCodec).toBe(toCodec(v21Buy.amount, 18));
      // One tick a minute keeps the session awake. The last one is a full minute before the late tick,
      // so that the bot is due again.
      for (let time = BEFORE - 52 * 60_000; time < BEFORE; time += 60_000) {
        vi.setSystemTime(time);
        await controller.tick();
      }
      expect(h.tx.send).toHaveBeenCalledTimes(1);
      vi.setSystemTime(BEFORE);
      h.tx.hash.toHex = () => '0x' + '3'.repeat(64);
      await lateTick(h, BEFORE + 20_000);
      expect(controller.error.value).toBe('');
      expect(h.tx.send).toHaveBeenCalledTimes(2);
      expect(h.ledger.orders[1]).toMatchObject({ status: 'confirmed', inputAsset: h.bot.assetOut.address });
      const closed = h.ledger.bots[0];
      expect(closed.status).not.toBe('attention');
      expect(closed.portfolio.openLotPrincipalCodec).toBeUndefined();
      expect(closed.portfolio.holdings).toEqual({
        [XOR.address]: toCodec('12.596', 18),
        [h.bot.assetOut.address]: '0',
      });
      expect(closed.state).toMatchObject({
        lastRuleObservationAt: at - 7 * 60_000 + HOUR,
        lastEvaluatedAt: BEFORE + 20_000,
      });
    });
  });

  describe('a computer that sleeps while the executor works on an order', () => {
    let controller: ReturnType<typeof createBotTradingController>;
    afterEach(() => controller?.dispose());
    const MINUTE = 60_000;

    /** The real executor behind a controller, with a started fixed-schedule or Smart bot. */
    async function handingOver(kind: 'fixed-schedule' | 'Smart') {
      let h: ReturnType<typeof liveHarness>;
      if (kind === 'Smart') {
        const bot = smartExecutionBot(at);
        Object.assign(bot, { status: 'idle', sessionExpiresAt: 0 });
        h = liveHarness(bot.network, bot);
      } else {
        h = liveHarness();
        Object.assign(h.ledger.bots[0], { status: 'idle', sessionExpiresAt: 0 });
        // The run outlasts the longest sleep of these cases.
        for (const bot of [h.bot, h.ledger.bots[0]]) bot.policy.sessionDurationMs = 24 * HOUR;
        // A pause and the release of an order can be saved at the same moment. The shipped rules keep both.
        vi.mocked(h.storage.saveBot).mockImplementation(async (bot) => saveBotRecord(h.ledger, bot));
      }
      const execute = vi.fn(h.executor.execute);
      controller = createBotTradingController({
        agent: h.agent,
        storage: h.storage,
        live: { ...h.executor, execute },
        history: h.overrides.history,
        identity: h.overrides.identity,
        market: h.overrides.market,
        ai: vi.fn(),
        now: () => Date.now(),
        isExternal: () => true,
      });
      await controller.tick();
      let id = 'bot-1';
      if (kind === 'Smart') {
        const expectedConnection = controller.readConnectionIdentity();
        const { smartDenominator, extendedSession: _extended, research, ...reviewed } = clone(h.bot);
        const draft = await controller.prepareLiveBot(
          { ...reviewed, mode: 'paper', network: 'paper', account: 'paper' },
          research!,
          { genesisHash: h.bot.network, denominator: smartDenominator! },
          { sessionDurationMs: reviewed.policy.sessionDurationMs }
        );
        id = await controller.saveLiveBot(draft);
        await controller.startBot(id, { expectedConnection });
      } else await controller.startBot(id);

      let handed = false;
      let happened = false;
      let timerFirst = false;
      let event: () => unknown = () => undefined;
      /** The event of the case happens once, at the named step after the hand-over. */
      const happen = async () => {
        if (!handed || happened) return;
        happened = true;
        await event();
      };
      /** The clock jumps. Nothing notices it before the executor's next step, unless the timer is said to. */
      const sleep = (ms: number) => async () => {
        vi.setSystemTime(Date.now() + ms);
        // The scheduler is busy with this order, so the timer's call only notices the gap and pauses the bots.
        if (timerFirst) await controller.tick();
      };
      /** The event happens just before `target[key]` runs, once `armed` allows it. */
      const before = (target: object, key: string, armed = () => true) => {
        type Step = (...args: unknown[]) => unknown;
        const original = (target as Record<string, Step>)[key];
        const mock = vi.isMockFunction(original) ? vi.mocked(original) : undefined;
        const run = mock?.getMockImplementation() ?? original;
        const next = async (...args: unknown[]) => {
          if (armed()) await happen();
          return run.apply(target, args);
        };
        if (mock) mock.mockImplementation(next);
        else vi.spyOn(target as Record<string, Step>, key).mockImplementation(next);
      };
      const reserved = () => vi.mocked(h.storage.reserve).mock.calls.length > 0;
      const places = {
        'as the order is handed over': () => {
          const real = execute.getMockImplementation()!;
          execute.mockImplementation(async (...args) => {
            handed = true;
            await happen();
            return real(...args);
          });
        },
        'in the history read of the decision': () => before(h.overrides, 'history'),
        'in the price read of the decision': () => before(h.overrides, 'market'),
        'before the order is prepared': () => before(h.agent, 'prepareSwap'),
        'right after the order is prepared': () => {
          const prepare = h.agent.prepareSwap;
          vi.spyOn(h.agent, 'prepareSwap').mockImplementation(async (...args) => {
            const prepared = await prepare(...args);
            await happen();
            return prepared;
          });
        },
        'in a preparation that then fails': () => {
          vi.spyOn(h.agent, 'prepareSwap').mockImplementation(async () => {
            await happen();
            throw new Error('bots.errors.quote');
          });
        },
        // Between the executor's first two looks.
        'in the fee estimate of the prepared order': () => before(h.tx, 'paymentInfo'),
        'as the order is reserved': () => before(h.storage, 'reserve'),
        'in the block read before the signature': () => before(h.overrides, 'block'),
        'in the chain check before the signature': () => before(h.overrides, 'identity', reserved),
      };
      const saves: string[] = [];
      let ticking = false;
      return {
        ...h,
        id,
        execute,
        places,
        /** For a step that the case arms itself: the event of the case happens there. */
        happen,
        /** The timer's call reaches the scheduler before the executor's next step. */
        noticedByTheTimer: () => {
          timerFirst = true;
        },
        /** Every save of a bot record lands a little late, as it can with IndexedDB. */
        slowSaves: () => {
          const save = vi.mocked(h.storage.saveBot);
          const land = save.getMockImplementation()!;
          save.mockImplementation(async (bot) => {
            await new Promise((resolve) => setTimeout(resolve, 5));
            return land(bot);
          });
        },
        /** The saves of a tick in their order with the hand-over, and something to do as the nth save begins. */
        duringSave: (nth: number, act: () => void) => {
          const save = vi.mocked(h.storage.saveBot);
          const land = save.getMockImplementation()!;
          save.mockImplementation(async (bot) => {
            if (ticking && saves.push('save') === nth) act();
            return land(bot);
          });
          return saves;
        },
        /** One tick in which the computer sleeps `ms` at `place`, or in which `act` happens there. */
        tick: async (place?: keyof typeof places, what: number | (() => unknown) = 0) => {
          const real = execute.getMockImplementation()!;
          execute.mockImplementation(async (...args) => {
            handed = true;
            saves.push('execute');
            return real(...args);
          });
          event = typeof what === 'number' ? sleep(what) : what;
          if (place) places[place]();
          ticking = true;
          await controller.tick();
          ticking = false;
          return { slept: happened, bot: () => h.ledger.bots.find((item) => item.id === id)! };
        },
      };
    }
    type Place = keyof Awaited<ReturnType<typeof handingOver>>['places'];
    const untilPrepared: Place[] = [
      'as the order is handed over',
      'before the order is prepared',
      'right after the order is prepared',
    ];
    const inTheDecision: Place[] = ['in the history read of the decision', 'in the price read of the decision'];
    const quiet = [
      ...untilPrepared.flatMap((place) =>
        [MINUTE + 1, 40 * MINUTE, 6 * HOUR].map((ms) => ['fixed-schedule', place, ms])
      ),
      // A Smart decision that wakes in a later hour is refused by its own reads before anything is prepared.
      ...[...untilPrepared, ...inTheDecision].flatMap((place) =>
        [MINUTE + 1, 40 * MINUTE, 6 * HOUR].map((ms) => ['Smart', place, ms])
      ),
    ] as ['fixed-schedule' | 'Smart', Place, number][];
    /** The pause is saved, and no later write turns it into a flag. */
    const staysPaused = async (bot: () => BotDefinition) => {
      await vi.waitFor(() => expect(bot().status).toBe('paused'));
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(bot().status).toBe('paused');
      expect(controller.sessionActiveIds.value).toEqual([]);
      expect(controller.error.value).toBe('');
    };
    const released = { status: 'failed', unbroadcast: true, actualFeeCodec: '0' };

    it.each(['fixed-schedule', 'Smart'] as const)('sends the order of a %s bot when nothing slept', async (kind) => {
      const h = await handingOver(kind);
      const run = await h.tick();
      expect(controller.error.value).toBe('');
      expect(h.sign).toHaveBeenCalledOnce();
      expect(h.tx.send).toHaveBeenCalledOnce();
      expect(run.bot().status).toBe('running');
    });

    it.each(quiet)('signs and reserves nothing for a %s bot that slept %s, for %s ms', async (kind, place, ms) => {
      const h = await handingOver(kind);
      const run = await h.tick(place, ms);
      expect(run.slept).toBe(true);
      expect(h.sign).not.toHaveBeenCalled();
      expect(h.tx.send).not.toHaveBeenCalled();
      expect(h.storage.reserve).not.toHaveBeenCalled();
      expect(h.ledger.orders).toEqual([]);
      await vi.waitFor(() => expect(run.bot().status).toBe('paused'));
      expect(run.bot().activity[0].message).toBe('bots.events.sessionPaused');
      // A sleep says nothing about the quote, also when the bot's own reads refused the order first.
      expect(run.bot().activity.map((item) => item.message)).not.toContain('bots.events.quoteSkipped');
      expect(controller.sessionActiveIds.value).toEqual([]);
      expect(controller.error.value).toBe('');
    });

    it.each([
      ['fixed-schedule', MINUTE + 1],
      ['fixed-schedule', 6 * HOUR],
      ['Smart', MINUTE + 1],
    ] as const)(
      'releases the reserved order of a %s bot that slept %s ms right before the signature',
      async (kind, ms) => {
        const h = await handingOver(kind);
        const run = await h.tick('in the block read before the signature', ms);
        expect(run.slept).toBe(true);
        expect(h.storage.reserve).toHaveBeenCalledOnce();
        expect(h.sign).not.toHaveBeenCalled();
        expect(h.tx.send).not.toHaveBeenCalled();
        expect(h.ledger.orders).toHaveLength(1);
        expect(h.ledger.orders[0]).toMatchObject(released);
        expect(h.ledger.orders[0].txHash).toBeUndefined();
        await vi.waitFor(() => expect(run.bot().status).toBe('paused'));
        // The pause and the release are each logged as a pause. No quote was refused.
        const logged = run.bot().activity.map((item) => item.message);
        expect(logged.slice(0, 2)).toEqual(['bots.events.sessionPaused', 'bots.events.sessionPaused']);
        expect(logged).not.toContain('bots.events.quoteSkipped');
        expect(
          run
            .bot()
            .activity.slice(0, 2)
            .map((item) => item.id)
        ).toContain(h.ledger.orders[0].id);
        expect(controller.sessionActiveIds.value).toEqual([]);
        expect(controller.error.value).toBe('');
      }
    );

    // The executor must not go on after a yes: its error path would flag a bot whose pause is not saved yet.
    it.each(untilPrepared)(
      'pauses a fixed-schedule bot that slept %s without a flag when saves land late',
      async (place) => {
        const h = await handingOver('fixed-schedule');
        h.slowSaves();
        const run = await h.tick(place, MINUTE + 1);
        expect(run.slept).toBe(true);
        expect(h.sign).not.toHaveBeenCalled();
        expect(h.storage.reserve).not.toHaveBeenCalled();
        await staysPaused(run.bot);
        expect(h.ledger.orders).toEqual([]);
      }
    );

    // Between the looks the 30-second rule refuses the order. After a sleep that is no fault of the bot.
    it.each([
      ['fixed-schedule', 'in the fee estimate of the prepared order', 0],
      ['fixed-schedule', 'as the order is reserved', 1],
      ['Smart', 'in the fee estimate of the prepared order', 0],
      ['Smart', 'as the order is reserved', 1],
      ['Smart', 'in the chain check before the signature', 1],
    ] as const)('pauses a %s bot without a flag when it slept %s', async (kind, place, orders) => {
      const h = await handingOver(kind);
      h.slowSaves();
      const run = await h.tick(place, MINUTE + 1);
      expect(run.slept).toBe(true);
      expect(h.sign).not.toHaveBeenCalled();
      expect(h.tx.send).not.toHaveBeenCalled();
      await staysPaused(run.bot);
      expect(h.ledger.orders).toHaveLength(orders);
      if (orders) expect(h.ledger.orders[0]).toMatchObject(released);
      expect(run.bot().activity.map((item) => item.message)).not.toContain('bots.events.quoteSkipped');
    });

    // The timer pauses the bots and records the wake, so a later question about the clock alone would say no.
    it.each([
      ['fixed-schedule', 'before the order is prepared', 0],
      ['fixed-schedule', 'right after the order is prepared', 0],
      ['fixed-schedule', 'in the fee estimate of the prepared order', 0],
      ['fixed-schedule', 'as the order is reserved', 1],
      ['fixed-schedule', 'in the block read before the signature', 1],
      ['Smart', 'in the price read of the decision', 0],
      ['Smart', 'right after the order is prepared', 0],
      ['Smart', 'in the block read before the signature', 1],
    ] as const)(
      'pauses a %s bot without a flag when the timer is first to notice that it slept %s',
      async (kind, place, orders) => {
        const h = await handingOver(kind);
        h.slowSaves();
        h.noticedByTheTimer();
        const run = await h.tick(place, MINUTE + 1);
        expect(run.slept).toBe(true);
        expect(h.sign).not.toHaveBeenCalled();
        expect(h.tx.send).not.toHaveBeenCalled();
        await staysPaused(run.bot);
        expect(h.ledger.orders).toHaveLength(orders);
        if (orders) expect(h.ledger.orders[0]).toMatchObject(released);
      }
    );

    it.each(['fixed-schedule', 'Smart'] as const)(
      'pauses a %s bot without a flag when its order cannot be prepared after a sleep',
      async (kind) => {
        const h = await handingOver(kind);
        h.slowSaves();
        const run = await h.tick('in a preparation that then fails', MINUTE + 1);
        expect(run.slept).toBe(true);
        await staysPaused(run.bot);
        expect(h.ledger.orders).toEqual([]);
      }
    );

    it('still flags a bot whose order cannot be prepared on an awake page', async () => {
      const h = await handingOver('fixed-schedule');
      const run = await h.tick('in a preparation that then fails', 0);
      expect(run.slept).toBe(true);
      expect(run.bot().status).toBe('attention');
      expect(controller.error.value).toBe('bots.errors.quote');
      expect(controller.sessionActiveIds.value).toEqual([]);
    });

    it('pauses a bot whose price read fails after a sleep, and flags it on an awake page', async () => {
      const failing = async (ms: number) => {
        const h = await handingOver('fixed-schedule');
        vi.mocked(h.overrides.market).mockImplementationOnce(async () => {
          vi.setSystemTime(Date.now() + ms);
          throw new Error('bots.errors.stale');
        });
        const run = await h.tick();
        expect(h.execute).not.toHaveBeenCalled();
        return run;
      };
      const asleep = await failing(MINUTE + 1);
      await staysPaused(asleep.bot);
      expect(asleep.bot().activity[0].message).toBe('bots.events.sessionPaused');
      controller.dispose();
      const awake = await failing(MINUTE);
      expect(awake.bot().status).toBe('attention');
      expect(controller.error.value).toBe('bots.errors.stale');
    });

    it.each([
      ['before the order is prepared', 0],
      ['in the fee estimate of the prepared order', 0],
      ['as the order is reserved', 1],
    ] as const)('keeps the pause of a user who presses it %s, without a flag', async (place, orders) => {
      const h = await handingOver('fixed-schedule');
      h.slowSaves();
      let pressed: Promise<void> | undefined;
      const run = await h.tick(place, () => {
        pressed = controller.pauseBot(h.id);
      });
      await pressed;
      expect(run.slept).toBe(true);
      expect(h.sign).not.toHaveBeenCalled();
      expect(h.tx.send).not.toHaveBeenCalled();
      await staysPaused(run.bot);
      expect(run.bot().activity.map((item) => item.message)).toContain('bots.events.paused');
      expect(h.ledger.orders).toHaveLength(orders);
      if (orders) expect(h.ledger.orders[0]).toMatchObject(released);
    });

    it('hands no order to the executor when the user pauses while the signal is saved', async () => {
      // A first run counts the saves of a tick up to the hand-over.
      const counted = await handingOver('fixed-schedule');
      const order = counted.duringSave(0, () => undefined);
      await counted.tick();
      const last = order.indexOf('execute');
      expect(last).toBeGreaterThan(0);
      expect(order.slice(0, last)).toEqual(Array(last).fill('save'));
      controller.dispose();

      const h = await handingOver('fixed-schedule');
      let pressed: Promise<void> | undefined;
      h.duringSave(last, () => {
        pressed = controller.pauseBot(h.id);
      });
      const run = await h.tick();
      expect(pressed).toBeDefined();
      await pressed;
      expect(h.execute).not.toHaveBeenCalled();
      await staysPaused(run.bot);
      expect(h.ledger.orders).toEqual([]);
    });

    it('takes a submitted order back when the silence passes one minute just before it is sent', async () => {
      const h = await handingOver('fixed-schedule');
      h.storage.cancelUnbroadcastSubmitted = vi.fn(async (id, declined) =>
        cancelLocallyUnbroadcastSubmittedOrder(h.ledger, id, declined)
      );
      h.storage.markBroadcastAttempted = vi.fn();
      // 55 s pass before the order is prepared, which is no sleep. Six more pass in the first read after the
      // order is marked as submitted, so only a look behind the last reads can still take it back.
      let submitted = false;
      const submit = vi.mocked(h.storage.markSubmitted).getMockImplementation()!;
      vi.mocked(h.storage.markSubmitted).mockImplementation(async (...args) => {
        await submit(...args);
        submitted = true;
      });
      const list = vi.mocked(h.storage.listBots).getMockImplementation()!;
      vi.mocked(h.storage.listBots).mockImplementation(async () => {
        if (submitted) vi.setSystemTime(Date.now() + 6_000);
        submitted = false;
        return list();
      });
      const run = await h.tick('before the order is prepared', 55_000);
      expect(h.sign).toHaveBeenCalledOnce();
      expect(h.storage.markBroadcastAttempted).not.toHaveBeenCalled();
      expect(h.tx.send).not.toHaveBeenCalled();
      expect(h.storage.cancelUnbroadcastSubmitted).toHaveBeenCalledWith(h.ledger.orders[0].id, false);
      expect(h.ledger.orders[0]).toMatchObject(released);
      await staysPaused(run.bot);
    });

    /** Each fault says something of its own, so neither a sleep nor a pause may hide it. */
    const ownFaults: Record<string, { reason: string; arm(h: Awaited<ReturnType<typeof handingOver>>): void }> = {
      'the ledger cannot take the signature': {
        reason: 'bots.errors.storage',
        arm: (h) =>
          vi.mocked(h.storage.markSigned).mockImplementationOnce(async () => {
            await h.happen();
            throw new Error('bots.errors.storage');
          }),
      },
      'the wallet signs for another account': {
        reason: 'bots.errors.intent',
        arm: (h) =>
          h.sign.mockImplementationOnce(async () => {
            await h.happen();
            return { ...h.tx, signer: { toString: () => 'other-account' } };
          }),
      },
    };
    it.each(
      Object.keys(ownFaults).flatMap((name) => [
        [name, 'the timer notices first', true],
        [name, 'the failure is the first to meet', false],
      ])
    )('flags a bot once when %s in a sleep that %s', async (name, _who, timerFirst) => {
      const h = await handingOver('fixed-schedule');
      h.slowSaves();
      if (timerFirst) h.noticedByTheTimer();
      const { reason, arm } = ownFaults[name as string];
      arm(h);
      const run = await h.tick(undefined, MINUTE + 1);
      expect(run.slept).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(run.bot().status).toBe('attention');
      expect(run.bot().activity.filter((item) => item.kind === 'error')).toMatchObject([{ message: reason }]);
      expect(controller.error.value).toBe(reason);
      expect(controller.sessionActiveIds.value).toEqual([]);
      expect(h.ledger.orders).toHaveLength(1);
      expect(h.ledger.orders[0]).toMatchObject(released);
      expect(h.tx.send).not.toHaveBeenCalled();
    });

    it.each(Object.keys(ownFaults))('keeps the pause of a user who presses it as %s, and says why', async (name) => {
      const h = await handingOver('fixed-schedule');
      const { reason, arm } = ownFaults[name];
      arm(h);
      let pressed: Promise<void> | undefined;
      const run = await h.tick(undefined, async () => {
        pressed = controller.pauseBot(h.id);
        // The user's pause is stored before the step fails.
        await vi.waitFor(() => expect(pausedByUser(h.ledger.bots[0])).toBe(true));
      });
      await pressed;
      expect(run.bot().status).toBe('paused');
      expect(pausedByUser(run.bot())).toBe(true);
      expect(run.bot().activity.filter((item) => item.kind === 'error')).toMatchObject([{ message: reason }]);
      expect(controller.sessionActiveIds.value).toEqual([]);
      expect(h.ledger.orders[0]).toMatchObject(released);
      expect(h.tx.send).not.toHaveBeenCalled();
    });

    it.each(Object.keys(ownFaults))(
      'keeps the pause of a user who presses it while the order is released after %s, and says why',
      async (name) => {
        const h = await handingOver('fixed-schedule');
        const { reason } = ownFaults[name];
        // The fault comes first. The executor asks no more after it, so only the stored record shows the pause.
        ownFaults[name].arm({ ...h, happen: async () => undefined });
        const settle = vi.mocked(h.storage.settle).getMockImplementation()!;
        vi.mocked(h.storage.settle).mockImplementationOnce(async (...args) => {
          await settle(...args);
          await h.happen();
        });
        let pressed: Promise<void> | undefined;
        const run = await h.tick(undefined, async () => {
          pressed = controller.pauseBot(h.id);
          await vi.waitFor(() => expect(pausedByUser(h.ledger.bots[0])).toBe(true));
        });
        await pressed;
        expect(run.slept).toBe(true);
        expect(run.bot().status).toBe('paused');
        expect(pausedByUser(run.bot())).toBe(true);
        expect(run.bot().activity.filter((item) => item.kind === 'error')).toMatchObject([{ message: reason }]);
        expect(controller.sessionActiveIds.value).toEqual([]);
        expect(h.ledger.orders[0]).toMatchObject(released);
        expect(h.tx.send).not.toHaveBeenCalled();
      }
    );

    it('does not take a silence of exactly one minute for a sleep', async () => {
      const h = await handingOver('fixed-schedule');
      const run = await h.tick('before the order is prepared', MINUTE);
      expect(run.slept).toBe(true);
      expect(h.sign).toHaveBeenCalledOnce();
      expect(h.tx.send).toHaveBeenCalledOnce();
      expect(run.bot().status).toBe('running');
    });
  });

  describe('the question that the executor asks the scheduler', () => {
    type Signing = (tx: unknown, beforeSigning?: () => void) => Promise<unknown>;
    /** A started bot whose stand-in signer asks as the production signer does, after its own reads. */
    const asking = async (policy?: Parameters<typeof setup>[0]) => {
      const h = setup(policy);
      await h.start();
      const wallet = vi.fn();
      let atWallet = false;
      (h.sign as unknown as ReturnType<typeof vi.fn<Signing>>).mockImplementation(async (_tx, beforeSigning) => {
        atWallet = true;
        beforeSigning?.();
        atWallet = false;
        wallet();
        h.operations.push('sign');
        return h.tx;
      });
      h.storage.cancelUnbroadcastSubmitted = vi.fn(async (id, declined) =>
        cancelLocallyUnbroadcastSubmittedOrder(h.ledger, id, declined)
      );
      h.storage.markBroadcastAttempted = vi.fn();
      const before = clone(h.ledger.bots[0]);
      return { ...h, wallet, before, stage: () => (atWallet ? 'wallet' : (h.operations.at(-1) ?? 'prepared')) };
    };
    /** No for the first `n` questions, yes from then on. */
    const yesAfter = (n: number) => {
      const withdrawn = vi.fn(() => true);
      for (let i = 0; i < n; i++) withdrawn.mockReturnValueOnce(false);
      return withdrawn;
    };
    /** The order is released as one that was never sent and logged as a pause, and the bot is not flagged. */
    const expectReleased = (h: Awaited<ReturnType<typeof asking>>) => {
      expect(h.tx.send).not.toHaveBeenCalled();
      expect(h.storage.markBroadcastAttempted).not.toHaveBeenCalled();
      expect(h.ledger.orders).toHaveLength(1);
      expect(h.ledger.orders[0]).toMatchObject({ status: 'failed', unbroadcast: true, actualFeeCodec: '0' });
      expect(h.ledger.bots[0]).toMatchObject({ status: h.before.status, portfolio: h.before.portfolio });
      expect(h.ledger.bots[0].activity[0]).toMatchObject({
        id: h.ledger.orders[0].id,
        message: 'bots.events.sessionPaused',
      });
    };

    it('is asked once the order is prepared, before the signature, at the wallet and before sending', async () => {
      const h = await asking();
      const asked: string[] = [];
      const prepare = h.agent.prepareSwap;
      vi.spyOn(h.agent, 'prepareSwap').mockImplementation(async (...args) => {
        asked.push('prepare');
        return prepare(...args);
      });
      const withdrawn = vi.fn(() => {
        asked.push(h.stage());
        return false;
      });
      await h.executor.execute(h.bot, v21Buy, { withdrawn });
      expect(asked).toEqual(['prepare', 'prepared', 'reserve', 'wallet', 'submitted']);
      expect(h.tx.send).toHaveBeenCalledOnce();
    });

    it('is asked before a Smart quote is refused', async () => {
      const h = await asking();
      h.smartQuote.impact = '-2.51';
      const withdrawn = vi.fn(() => false);
      await expect(h.executor.execute(h.bot, v21Buy, { withdrawn })).resolves.toBeUndefined();
      expect(h.storage.reserve).not.toHaveBeenCalled();
      expect(withdrawn).toHaveBeenCalledOnce();
    });

    it('is asked before the quote of the prepared order itself is refused', async () => {
      // This policy refuses the impact in the first check after the order is prepared.
      const h = await asking('smart-v10');
      h.smartQuote.impact = '-2.500000000000000001';
      const asked: string[] = [];
      const withdrawn = vi.fn(() => {
        asked.push(h.stage());
        return false;
      });
      await expect(h.executor.execute(h.bot, v10Buy, { withdrawn })).resolves.toBeUndefined();
      expect(h.storage.reserve).not.toHaveBeenCalled();
      expect(asked).toEqual(['prepared']);
    });

    it('ends the order without a reservation, an error or a flag when the first answer is yes', async () => {
      const h = await asking();
      await expect(h.executor.execute(h.bot, v21Buy, { withdrawn: yesAfter(0) })).resolves.toBeUndefined();
      expect(h.storage.reserve).not.toHaveBeenCalled();
      expect(h.wallet).not.toHaveBeenCalled();
      expect(h.ledger.orders).toEqual([]);
      expect(h.ledger.bots[0]).toEqual(h.before);
    });

    it('releases the reservation without an error or a flag when the second answer is yes', async () => {
      const h = await asking();
      const withdrawn = yesAfter(1);
      await expect(h.executor.execute(h.bot, v21Buy, { withdrawn })).resolves.toBeUndefined();
      expect(withdrawn).toHaveBeenCalledTimes(2);
      expect(h.storage.reserve).toHaveBeenCalledOnce();
      expect(h.sign).not.toHaveBeenCalled();
      expectReleased(h);
    });

    it('does not ask the wallet when the answer is yes as the signer turns to it', async () => {
      const h = await asking();
      const withdrawn = yesAfter(2);
      await expect(h.executor.execute(h.bot, v21Buy, { withdrawn })).resolves.toBeUndefined();
      expect(withdrawn).toHaveBeenCalledTimes(3);
      expect(h.sign).toHaveBeenCalledOnce();
      expect(h.wallet).not.toHaveBeenCalled();
      expect(h.ledger.orders[0].txHash).toBeUndefined();
      expectReleased(h);
    });

    it('takes a signed and submitted order back when the answer is yes right before sending', async () => {
      const h = await asking();
      const withdrawn = yesAfter(3);
      await expect(h.executor.execute(h.bot, v21Buy, { withdrawn })).resolves.toBeUndefined();
      expect(withdrawn).toHaveBeenCalledTimes(4);
      expect(h.wallet).toHaveBeenCalledOnce();
      expect(h.storage.cancelUnbroadcastSubmitted).toHaveBeenCalledWith(h.ledger.orders[0].id, false);
      expectReleased(h);
    });

    it.each([
      ['before anything is reserved', 0],
      ['with an order reserved', 1],
    ] as const)('ends a step that fails %s without a flag when the run was withdrawn', async (_when, orders) => {
      const h = await asking();
      if (orders) vi.mocked(h.overrides.block).mockRejectedValueOnce(new Error('bots.errors.stale'));
      else vi.mocked(h.tx.paymentInfo).mockRejectedValueOnce(new Error('bots.errors.stale'));
      // No at the look after the preparation, yes when the failure asks.
      const withdrawn = yesAfter(1);
      await expect(h.executor.execute(h.bot, v21Buy, { withdrawn })).resolves.toBeUndefined();
      expect(withdrawn).toHaveBeenCalledTimes(2);
      expect(h.wallet).not.toHaveBeenCalled();
      if (orders) expectReleased(h);
      else {
        expect(h.ledger.orders).toEqual([]);
        expect(h.ledger.bots[0]).toEqual(h.before);
      }
    });

    it.each([
      ['before anything is reserved', 0],
      ['with an order reserved', 1],
    ] as const)('flags a step that fails %s when the run still stands', async (_when, orders) => {
      const h = await asking();
      if (orders) vi.mocked(h.overrides.block).mockRejectedValueOnce(new Error('bots.errors.stale'));
      else vi.mocked(h.tx.paymentInfo).mockRejectedValueOnce(new Error('bots.errors.stale'));
      const withdrawn = vi.fn(() => false);
      await expect(h.executor.execute(h.bot, v21Buy, { withdrawn })).rejects.toThrow('bots.errors.stale');
      expect(withdrawn).toHaveBeenCalledTimes(2);
      expect(h.ledger.bots[0].status).toBe('attention');
      expect(h.ledger.orders).toHaveLength(orders);
      if (orders) expect(h.ledger.orders[0]).toMatchObject({ status: 'failed', unbroadcast: true });
    });

    it('flags a bot whose withdrawn order cannot be released while its pause is not stored yet', async () => {
      const h = await asking();
      vi.mocked(h.storage.settle).mockRejectedValue(new Error('bots.errors.storage'));
      await expect(h.executor.execute(h.bot, v21Buy, { withdrawn: yesAfter(1) })).rejects.toThrow(
        'bots.errors.pending'
      );
      expect(h.ledger.orders[0].status).toBe('reserved');
      expect(h.ledger.bots[0].status).toBe('attention');
    });

    it('flags a bot whose pause is already stored when the withdrawn order cannot be released', async () => {
      const h = await asking();
      vi.mocked(h.storage.settle).mockRejectedValue(new Error('bots.errors.storage'));
      const withdrawn = vi.fn(() => {
        h.ledger.bots[0].status = 'paused';
        return true;
      });
      withdrawn.mockReturnValueOnce(false);
      await expect(h.executor.execute(h.bot, v21Buy, { withdrawn })).rejects.toThrow('bots.errors.pending');
      expect(h.ledger.orders[0].status).toBe('reserved');
      expect(h.ledger.bots[0].status).toBe('attention');
    });

    it('keeps the order and flags a running bot when the wait for a sent order fails, whatever the answer', async () => {
      const h = await asking();
      let sending = false;
      h.tx.send.mockImplementationOnce(async () => {
        sending = true;
        throw new Error('disconnected');
      });
      const withdrawn = vi.fn(() => sending);
      await expect(h.executor.execute(h.bot, v21Buy, { withdrawn })).rejects.toThrow('bots.errors.pending');
      expect(withdrawn).toHaveBeenCalledTimes(4);
      expect(h.storage.markBroadcastAttempted).toHaveBeenCalledOnce();
      expect(h.ledger.orders[0].status).toBe('submitted');
      expect(h.ledger.bots[0].status).toBe('attention');
    });
  });

  it.each(approvedOrders)(
    '%s never authorizes a second order on a consumed close after resuming',
    async (policy, order) => {
      const h = setup(policy);
      await h.start();
      const saved = h.ledger.bots[0];
      h.executor.stop(h.bot.id);
      saved.status = 'paused';
      await h.executor.authorize(saved, undefined, { endsAt: saved.sessionExpiresAt });
      await expect(h.executor.execute(saved, order)).rejects.toThrow('bots.errors.stale');
      expect(h.sign).not.toHaveBeenCalled();
      expect(h.tx.send).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['smart-v9', '1.777777777777777777'],
    ['smart-v10', '1.875'],
    ['smart-v11', '1.875'],
    ['smart-v12', v12Buy.amount],
    ['smart-v13', v13Buy.amount],
    ['smart-v21', v21Buy.amount],
    ['smart-v22', v21Buy.amount],
    ['smart-v20', v20Buy.amount],
    ['smart-v19', v19Buy.amount],
    ['smart-v18', v18Buy.amount],
    ['smart-v17', v17Buy.amount],
    ['smart-v16', v16Buy.amount],
    ['smart-v15', v15Buy.amount],
    ['smart-v14', v14Buy.amount],
    ['smart-v8', '1.925'],
    ['smart-v7', '2'],
    ['smart-v6', '2.2'],
    ['smart-v5', '2.35'],
  ] as const)(
    'settles the exact %s opening when the stressed estimate needs more than two sales',
    async (policy, amount) => {
      const h = setup(policy);
      vi.mocked(h.overrides.market).mockImplementation(async () => ({
        timestamp: Date.now(),
        close: '2',
        feeClose: '1',
        guardedImpactPercent: '2.35',
      }));
      await h.start();
      await h.executor.execute(h.bot, { ...buy, amount });
      expect(h.tx.send).toHaveBeenCalledTimes(1);
      expect(h.ledger.orders[0]).toMatchObject({ status: 'confirmed', inputCodec: toCodec(amount, 18) });
      expect(h.ledger.bots[0].portfolio.openLotPrincipalCodec).toBe(toCodec(amount, 18));
      h.executor.stop(h.bot.id);
      const saved = h.ledger.bots[0];
      saved.status = 'paused';
      await h.executor.authorize(clone(saved), undefined, { endsAt: saved.sessionExpiresAt });
      expect(h.ledger.bots[0].portfolio.openLotPrincipalCodec).toBe(toCodec(amount, 18));
    }
  );

  it.each([
    ...approvedOrders,
    ['smart-v9', v10Buy],
    ['smart-v8', v8Buy],
    ['smart-v7', v7Buy],
    ['smart-v6', legacyBuy],
    ['smart-v5', legacyBuy],
  ] as const)(
    'keeps a %s purchase pending without block time and restores its age on a later canonical scan',
    async (policy, purchase) => {
      const h = setup(policy);
      await h.start();
      const receipt = vi.mocked(h.overrides.receipt);
      receipt.mockResolvedValueOnce(null);
      await h.executor.execute(h.bot, purchase);
      expect(receipt).toHaveBeenCalledWith(expect.anything(), '0x' + '2'.repeat(64), policy);
      // An unconfirmed finality hint is late, not failed: the session survives and the order stays reserved.
      expect(h.ledger.bots[0].status).toBe('running');
      expect(h.lock).not.toHaveBeenCalled();
      const order = h.ledger.orders[0];
      expect(order.status).toBe('submitted');
      const finalized = {
        blockHash: '0x' + '2'.repeat(64),
        blockNumber: 43,
        extrinsicIndex: 0,
        txHash: order.txHash!,
        signedEnvelopeDigest: order.signedEnvelopeDigest!,
      };
      const result = { success: true, outputCodec: toCodec('1.6', 18), actualFeeCodec: toCodec('0.1', 18), finalized };
      vi.setSystemTime(at + 19 * HOUR);
      receipt.mockResolvedValueOnce(result);
      await expect(h.executor.reconcile(h.bot)).rejects.toThrow('bots.errors.receipt');
      expect(h.ledger.orders[0].status).toBe('submitted');
      expect(h.ledger.bots[0].portfolio.trades).toBe(0);
      receipt.mockResolvedValueOnce({ ...result, finalized: { ...finalized, blockTimestamp: at } });
      await h.executor.reconcile(h.bot);
      expect(receipt).toHaveBeenLastCalledWith(expect.anything(), undefined, policy);
      expect(h.ledger.orders[0].status).toBe('confirmed');
      const saved = h.ledger.bots[0];
      expect(saved.portfolio.openLotBlockTime).toBe(at);
      expect(saved.state.lastTradeAt).toBe(at + 19 * HOUR);
      saved.status = 'paused';
      await h.executor.authorize(saved, undefined, { endsAt: saved.sessionExpiresAt });
      h.smartQuote.thin = true;
      h.smartQuote.staged = true;
      for (const index of [0, 1, 2]) {
        vi.setSystemTime(at + (20 + index) * HOUR);
        h.tx.hash.toHex = () => '0x' + String(3 + index).repeat(64);
        h.consume();
        const current = h.ledger.bots[0];
        const amount = fromCodec(current.portfolio.holdings[saved.assetOut.address], 18);
        await h.executor.execute(current, { action: 'sell', amount, reason: 'bots.rules.exitMatch' });
        expect(h.ledger.bots[0].portfolio.openLotBlockTime).toBe(index === 2 ? undefined : at);
        expect(h.ledger.bots[0].portfolio.openLotBoughtAt).toBe(index === 2 ? undefined : at);
      }
      expect(h.ledger.bots[0].status).toBe('stopped');
      expect(h.tx.send).toHaveBeenCalledTimes(4);
    }
  );

  it('honors a manual pause written by another tab after automatic resume selected the run', async () => {
    const h = setup();
    await h.start();
    h.executor.stop(h.bot.id);
    const saved = h.ledger.bots[0];
    saved.status = 'paused';
    const interrupted = clone(saved);
    saved.activity.unshift({ id: 'pause', timestamp: at, message: 'bots.events.paused', kind: 'status' });
    await expect(h.executor.authorize(interrupted, undefined, { endsAt: saved.sessionExpiresAt })).rejects.toThrow(
      'bots.errors.session'
    );
    expect(h.overrides.signer).toHaveBeenCalledTimes(1);
  });

  it.each(approvedOrders)(
    '%s prefers the whole sale inside the reviewed exit band and ends the session when flat',
    async (policy, order) => {
      const h = setup(policy);
      await h.start();
      await h.executor.execute(h.bot, order);
      h.smartQuote.impact = '-4.5';
      vi.setSystemTime(at + HOUR);
      h.tx.hash.toHex = () => '0x' + '3'.repeat(64);
      h.consume();
      await h.executor.execute(h.bot, { action: 'sell', amount: '1.6', reason: 'bots.rules.exitMatch' });
      expect(h.ledger.orders[1]).toMatchObject({
        inputCodec: toCodec('1.6', 18),
        status: 'confirmed',
        smartSaleImpactPercent: '4.5',
      });
      expect(h.ledger.orders[1].fullSaleImpactPercent).toBeUndefined();
      expect(h.lock).toHaveBeenCalledTimes(1);
      expect(h.ledger.bots[0]).toMatchObject({
        status: 'stopped',
        portfolio: { stressedExit: true, trades: 2, holdings: { [h.bot.assetOut.address]: '0' } },
      });
    }
  );

  it('ends the session of a flat bot when its last sale was refused by the node and found by another tab', async () => {
    const [[policy, order]] = approvedOrders;
    const h = setup(policy);
    await h.start();
    await h.executor.execute(h.bot, order);
    h.smartQuote.impact = '-4.5';
    vi.setSystemTime(at + HOUR);
    h.tx.hash.toHex = () => '0x' + '3'.repeat(64);
    h.consume();
    h.tx.send.mockImplementationOnce(async () => {
      const sale = h.ledger.orders[1];
      settleOrder(h.ledger, sale.id, (await h.overrides.receipt(sale, '0x' + '2'.repeat(64), policy))!);
      throw new Error('1010: Invalid Transaction');
    });
    const sale = { action: 'sell', amount: '1.6', reason: 'bots.rules.exitMatch' } as const;
    await expect(h.executor.execute(h.bot, sale)).resolves.toBeUndefined();
    expect(h.ledger.orders[1].status).toBe('confirmed');
    expect(h.ledger.bots[0]).toMatchObject({ status: 'stopped', portfolio: { stressedExit: true, trades: 2 } });
    expect(loggedErrors(h)).toEqual([]);
    // As after a sale that this tab booked itself.
    expect(h.lock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['sold everything', true, 'stopped', 2],
    ['failed on the chain', false, 'running', 1],
  ] as const)(
    'keeps a last sale that %s when the bot cannot be read after it was booked',
    async (_name, success, status, trades) => {
      const [[policy, order]] = approvedOrders;
      const h = setup(policy);
      await h.start();
      await h.executor.execute(h.bot, order);
      h.smartQuote.impact = '-4.5';
      vi.setSystemTime(at + HOUR);
      h.tx.hash.toHex = () => '0x' + '3'.repeat(64);
      h.consume();
      const settle = vi.mocked(h.storage.settle).getMockImplementation()!;
      vi.mocked(h.storage.settle).mockImplementationOnce(async (id, receipt) => {
        await settle(id, success ? receipt : { ...receipt, success, outputCodec: '0' });
        vi.mocked(h.storage.listBots).mockRejectedValueOnce(new Error('bots.errors.storage'));
      });
      const reads = vi.mocked(h.storage.listBots).mock.results;
      const sale = { action: 'sell', amount: '1.6', reason: 'bots.rules.exitMatch' } as const;
      await expect(h.executor.execute(h.bot, sale)).resolves.toBeUndefined();
      await expect(reads.at(-1)!.value).rejects.toThrow('bots.errors.storage');
      expect(h.ledger.orders[1].status).toBe(success ? 'confirmed' : 'failed');
      expect(h.ledger.bots[0]).toMatchObject({ status, portfolio: { trades } });
      // Only the ledger's own entry for a transaction that failed.
      expect(loggedErrors(h)).toEqual(success ? [] : ['bots.errors.transaction']);
      expect(h.storage.flagBot).not.toHaveBeenCalled();
      // The session is left as it is. The scheduler ends it when it reads the stopped record.
      expect(h.lock).not.toHaveBeenCalled();
    }
  );

  /** Start from a purchased lot and use real hourly signals, executor and ledger reducers with a mocked chain. */
  function stagedController(
    mode: 'paper' | 'live',
    policy: 'smart-v3' | 'smart-v4' | 'smart-v5' | 'smart-v6' | 'smart-v7' | 'smart-v8' | 'smart-v9' | 'smart-v10'
  ) {
    const h = setup(policy);
    const bot = h.ledger.bots[0];
    if (mode === 'paper') {
      bot.mode = 'paper';
      bot.account = 'paper';
      delete bot.smartDenominator;
    }
    bot.status = 'paused';
    bot.sessionExpiresAt = at + 336 * HOUR;
    bot.portfolio = {
      ...bot.portfolio,
      holdings: { [XOR.address]: toCodec('7.55', 18), [bot.assetOut.address]: toCodec('1.6', 18) },
      guardPeakCodec: toCodec('10', 18),
      trades: 1,
      feesPaidCodec: toCodec('0.1', 18),
      openLotPrincipalCodec: toCodec('2.35', 18),
      openLotFeeCodec: toCodec('0.1', 18),
      ...(mode === 'live' &&
      (policy === 'smart-v6' ||
        policy === 'smart-v7' ||
        policy === 'smart-v8' ||
        policy === 'smart-v9' ||
        policy === 'smart-v10')
        ? { openLotBlockTime: at }
        : {}),
    };
    bot.state.lastTradeAt = at;
    h.smartQuote.thin = true;
    const staged = policy !== 'smart-v3';
    h.smartQuote.staged = staged;
    const create = (live: BotLiveExecutor) =>
      createBotTradingController({
        agent: h.agent,
        storage: h.storage,
        live,
        history: h.overrides.history,
        identity: h.overrides.identity,
        market: h.overrides.market,
        ai: vi.fn(),
        now: () => Date.now(),
        isExternal: () => true,
      });
    return {
      h,
      bot,
      staged,
      controller: create(h.executor),
      reload: () => create(createBotLiveExecutor(h.storage, h.agent, h.overrides)),
    };
  }

  /** At this funded dip the previous complete window sizes a repeat at 2 XOR. The current window alone sizes 2.825. */
  function repeatController(
    mode: 'paper' | 'live',
    policy: 'smart-v4' | 'smart-v5' | 'smart-v6' | 'smart-v7' | 'smart-v8' | 'smart-v9' | 'smart-v10'
  ) {
    const run = stagedController(mode, policy);
    const { h, bot } = run;
    h.smartQuote.thin = false;
    bot.portfolio = {
      ...h.bot.portfolio,
      holdings: { [XOR.address]: toCodec('11.1', 18), [bot.assetOut.address]: '0' },
      guardPeakCodec: toCodec('11.1', 18),
      trades: 2,
      feesPaidCodec: toCodec('0.2', 18),
    };
    vi.setSystemTime(at + HOUR);
    const candles = smartCandles(Date.now());
    const close = candles.at(-1)!.timestamp;
    candles.at(-1)!.close = '1.95';
    const short = {
      candles,
      missing: 0,
      denominationVerified: true,
      identity: { genesisHash: bot.network, denominator: h.bot.smartDenominator! },
    };
    const complete = {
      ...short,
      candles: [{ ...candles[0], timestamp: close - 168 * HOUR }, ...candles],
    };
    const history = vi.mocked(h.overrides.history);
    history.mockImplementation(async (_, options) => (options.days === 7 ? short : complete));
    return { ...run, close, history, short, complete };
  }

  it.each([
    ['paper', 'smart-v7', '2'],
    ['paper', 'smart-v8', '2'],
    ['paper', 'smart-v9', '2'],
    ['paper', 'smart-v10', '2'],
    ['live', 'smart-v7', '2'],
    ['live', 'smart-v8', '2'],
    ['live', 'smart-v9', '2'],
    ['live', 'smart-v10', '2'],
    ['paper', 'smart-v6', '2'],
    ['live', 'smart-v6', '2'],
    ['paper', 'smart-v5', '2'],
    ['live', 'smart-v5', '2'],
    ['live', 'smart-v4', '2.825'],
  ] as const)('uses the approved %s %s repeat window and buys exactly %s XOR', async (mode, policy, amount) => {
    const { h, bot, controller, close, history, short } = repeatController(mode, policy);
    try {
      await controller.tick(100);
      await controller.startBot(bot.id, { continueRun: true });
      if (policy !== 'smart-v4') {
        history.mockResolvedValueOnce(short);
        await controller.tick(101);
        expect(controller.error.value).toBe('');
        expect(h.ledger.bots[0].state.lastRuleObservationAt).not.toBe(close);
        expect(h.ledger.bots[0].portfolio.trades).toBe(2);
        expect(h.sign).not.toHaveBeenCalled();
        vi.setSystemTime(Date.now() + 60_000);
      }
      await controller.tick(102);
      expect(controller.error.value).toBe('');
      expect(h.ledger.bots[0].state.lastRuleObservationAt).toBe(close);
      expect(h.ledger.bots[0].portfolio).toMatchObject({ trades: 3, openLotPrincipalCodec: toCodec(amount, 18) });
      if (mode === 'live') {
        expect(history).toHaveBeenLastCalledWith(expect.anything(), {
          ...(policy !== 'smart-v4' ? { startAt: close - 169 * HOUR, endAt: close } : { days: 7 }),
          interval: 'hour',
          basis: 'xor-pool',
        });
        expect(h.ledger.orders[0]).toMatchObject({ inputCodec: toCodec(amount, 18), status: 'confirmed' });
      }
      expect(h.tx.send).toHaveBeenCalledTimes(mode === 'live' ? 1 : 0);
    } finally {
      controller.dispose();
    }
  });

  /** Rising one- and two-day comparisons with sustained support across adjacent closes. */
  function proceedsRepeat(policy: 'smart-v6' | 'smart-v7' | 'smart-v8' | 'smart-v9' | 'smart-v10') {
    const run = repeatController('live', policy);
    const { bot, complete } = run;
    bot.portfolio.guardPeakCodec = bot.portfolio.holdings[XOR.address] = toCodec('12.075', 18);
    for (const [i, candle] of complete.candles.entries()) {
      if (i >= 119) candle.close = i < 145 ? '2' : '2.01';
    }
    return run;
  }

  it.each([
    ['smart-v9', '10.025', '2'],
    ['smart-v10', '10.024999999999999999', '2'],
    ['smart-v10', '10.025', '2.025'],
    ['smart-v10', '10.099999999999999999', '2.025'],
    ['smart-v10', '10.1', '2'],
  ] as const)('settles and restores the %s small repeat at %s XOR cash', async (policy, cash, amount) => {
    const { h, bot, controller, complete } = proceedsRepeat(policy);
    bot.portfolio.guardPeakCodec = bot.portfolio.holdings[XOR.address] = toCodec(cash, 18);
    // A prior high outside the recent half-window leaves the recovered 2.00 to 2.01 plateau eligible.
    complete.candles[2].close = '3';
    try {
      await controller.tick(100);
      await controller.startBot(bot.id, { continueRun: true });
      await controller.tick(101);
      expect(controller.error.value).toBe('');
      expect(h.tx.send).toHaveBeenCalledOnce();
      expect(h.ledger.orders[0]).toMatchObject({ status: 'confirmed', inputCodec: toCodec(amount, 18) });
      await controller.pauseBot(bot.id);
      await controller.startBot(bot.id, { continueRun: true });
      const p = h.ledger.bots[0].portfolio;
      expect(p.openLotPrincipalCodec).toBe(toCodec(amount, 18));
      expect(p.holdings[XOR.address]).toBe(
        String(BigInt(toCodec(cash, 18)) - BigInt(toCodec(amount, 18)) - BigInt(toCodec('0.1', 18)))
      );
    } finally {
      controller.dispose();
    }
  });

  it.each([
    ['smart-v7', '1.875'],
    ['smart-v8', '1.875'],
    ['smart-v9', '1.875'],
    ['smart-v10', '1.875'],
    ['smart-v6', '1.75'],
  ] as const)('buys the exact %s repeat from completed gains after reserving both fees', async (policy, expected) => {
    const { h, bot, controller } = proceedsRepeat(policy);
    try {
      await controller.tick(100);
      await controller.startBot(bot.id, { continueRun: true });
      await controller.tick(101);
      expect(controller.error.value).toBe('');
      expect(h.tx.send).toHaveBeenCalledOnce();
      expect(h.ledger.orders[0]).toMatchObject({ status: 'confirmed', inputCodec: toCodec(expected, 18) });
      expect(h.ledger.bots[0].portfolio).toMatchObject({
        openLotBlockTime: Date.now(),
        openLotPrincipalCodec: toCodec(expected, 18),
        feesPaidCodec: toCodec('0.3', 18),
      });
      await controller.pauseBot(bot.id);
      await controller.startBot(bot.id, { continueRun: true });
      expect(h.ledger.bots[0].portfolio.openLotPrincipalCodec).toBe(toCodec(expected, 18));
    } finally {
      controller.dispose();
    }
  });

  it.each(['smart-v7', 'smart-v8', 'smart-v9', 'smart-v10'] as const)(
    'cancels a signed %s proceeds order when a one-unit fee change would alter its frozen size',
    async (policy) => {
      const { h, bot, controller } = proceedsRepeat(policy);
      try {
        await h.executor.authorize(bot, undefined, { endsAt: bot.sessionExpiresAt });
        h.consume();
        h.sign.mockImplementationOnce(async () => {
          h.tx.paymentInfo.mockResolvedValueOnce({
            partialFee: { toString: () => toCodec('0.099999999999999999', 18) },
          });
          return h.tx;
        });
        await h.executor.execute(bot, { ...buy, amount: '1.875' });
        expect(h.ledger.orders[0]).toMatchObject({ inputCodec: toCodec('1.875', 18), unbroadcast: true });
        expect(h.ledger.bots[0].status).toBe('running');
        expect(h.lock).not.toHaveBeenCalled();
        expect(h.ledger.bots[0].portfolio).toEqual(bot.portfolio);
        expect(h.tx.send).not.toHaveBeenCalled();
      } finally {
        controller.dispose();
      }
    }
  );

  /** Five two-hour drops exceed the 25% stress allowance in combination with 4% ceiling impact. */
  function volatileRepeat(
    mode: 'paper' | 'live',
    policy: 'smart-v5' | 'smart-v6' | 'smart-v7' | 'smart-v8' | 'smart-v9' | 'smart-v10'
  ) {
    const run = repeatController(mode, policy);
    const { bot, h, complete } = run;
    bot.portfolio.guardPeakCodec = bot.portfolio.holdings[XOR.address] = toCodec('10.15', 18);
    for (const [i, candle] of complete.candles.entries()) {
      candle.close = i >= 120 && (i % 8 === 4 || i === 168) ? '2' : '3';
    }
    vi.mocked(h.overrides.market).mockImplementation(async () => ({
      timestamp: Date.now(),
      close: '2',
      feeClose: '1',
      guardedImpactPercent: '4',
    }));
    return run;
  }

  it.each([
    ['live', 'smart-v7', '1.95'],
    ['live', 'smart-v8', '1.95'],
    ['live', 'smart-v9', '1.95'],
    ['live', 'smart-v10', '1.95'],
    ['paper', 'smart-v7', '1.95'],
    ['paper', 'smart-v8', '1.95'],
    ['paper', 'smart-v9', '1.95'],
    ['paper', 'smart-v10', '1.95'],
    ['live', 'smart-v6', '1.95'],
    ['paper', 'smart-v6', '1.95'],
    ['live', 'smart-v5', '2'],
    ['paper', 'smart-v5', '2'],
  ] as const)(
    'sizes a volatile %s repeat under %s at exactly %s XOR and restores the same principal',
    async (mode, policy, amount) => {
      const { h, bot, controller, reload } = volatileRepeat(mode, policy);
      try {
        await controller.tick(100);
        await controller.startBot(bot.id, { continueRun: true });
        await controller.tick(101);
        expect(controller.error.value).toBe('');
        const principal = toCodec(amount, 18);
        const saved = h.ledger.bots[0];
        expect(saved.portfolio).toMatchObject({ trades: 3, openLotPrincipalCodec: principal });
        expect(saved.portfolio.openLotBlockTime).toBe(mode === 'live' ? Date.now() : undefined);
        expect(h.tx.send).toHaveBeenCalledTimes(mode === 'live' ? 1 : 0);
        if (mode === 'live') {
          expect(h.ledger.orders[0]).toMatchObject({ inputCodec: principal, status: 'confirmed' });
          expect(h.overrides.market).toHaveBeenCalledTimes(2);
        }
        await controller.pauseBot(bot.id);
        controller.dispose();
        const resumed = reload();
        try {
          await resumed.tick(102);
          await resumed.startBot(bot.id, { continueRun: true });
          await resumed.tick(103);
          expect(resumed.error.value).toBe('');
          expect(h.ledger.bots[0].portfolio).toEqual(saved.portfolio);
          expect(h.tx.send).toHaveBeenCalledTimes(mode === 'live' ? 1 : 0);
        } finally {
          resumed.dispose();
        }
      } finally {
        controller.dispose();
      }
    }
  );

  it.each([
    ['4', '3.99'],
    ['3.99', '4'],
  ] as const)('declines a v6 repeat when refreshed depth crosses from %s to %s percent', async (first, refreshed) => {
    const { h, bot, controller, close } = volatileRepeat('live', 'smart-v6');
    const market = vi.mocked(h.overrides.market);
    const snapshot = { timestamp: Date.now(), close: '2', feeClose: '1' };
    market
      .mockResolvedValueOnce({ ...snapshot, guardedImpactPercent: first })
      .mockResolvedValue({ ...snapshot, guardedImpactPercent: refreshed });
    try {
      await controller.tick(100);
      await controller.startBot(bot.id, { continueRun: true });
      await controller.tick(101);
      expect(market).toHaveBeenCalledTimes(2);
      expect(controller.error.value).toBe('');
      expect(h.ledger.bots[0].state.lastRuleObservationAt).toBe(close);
      vi.setSystemTime(Date.now() + 60_000);
      await controller.tick(102);
      expect(h.ledger.bots[0].portfolio.trades).toBe(2);
      expect(h.storage.reserve).not.toHaveBeenCalled();
      expect(h.sign).not.toHaveBeenCalled();
      expect(h.tx.send).not.toHaveBeenCalled();
    } finally {
      controller.dispose();
    }
  });

  it.each(['live', 'paper'] as const)(
    'rechecks a cached 168-close %s sale history after returning to cash without consuming a repeat',
    async (mode) => {
      const { h, bot, controller } = stagedController(mode, 'smart-v5');
      h.smartQuote.thin = false;
      h.smartQuote.staged = false;
      try {
        vi.setSystemTime(at + HOUR);
        await controller.tick(100);
        await controller.startBot(bot.id, { continueRun: true });
        await controller.tick(101);
        expect(h.ledger.bots[0].portfolio).toMatchObject({ trades: 2, holdings: { [bot.assetOut.address]: '0' } });
        const close = h.ledger.bots[0].state.lastRuleObservationAt;
        vi.mocked(h.overrides.history).mockClear();
        vi.setSystemTime(Date.now() + 60_000);
        await controller.tick(102);
        expect(controller.error.value).toBe('');
        expect(h.overrides.history).toHaveBeenCalledTimes(1);
        expect(h.ledger.bots[0]).toMatchObject({
          status: 'running',
          portfolio: { trades: 2 },
          state: { lastRuleObservationAt: close },
        });
      } finally {
        controller.dispose();
      }
    }
  );

  it.each(['short', 'stale', 'gap', 'missing', 'rollover'])(
    'rejects %s repeat history during independent live revalidation before reserving funds',
    async (failure) => {
      const { h, bot, controller, history, short, complete } = repeatController('live', 'smart-v5');
      try {
        await h.executor.authorize(bot, undefined, { endsAt: bot.sessionExpiresAt });
        h.consume();
        history.mockImplementationOnce(async () => {
          if (failure === 'short') return short;
          if (failure === 'missing') return { ...complete, missing: 1 };
          if (failure === 'stale') for (const c of complete.candles) c.timestamp -= HOUR;
          if (failure === 'gap') complete.candles[0].timestamp -= HOUR;
          if (failure === 'rollover') vi.setSystemTime(Date.now() + HOUR);
          return complete;
        });
        await expect(h.executor.execute(bot, { ...buy, amount: '2' })).rejects.toThrow(
          failure === 'rollover' ? 'bots.errors.stale' : 'bots.errors.history'
        );
        expect(h.storage.reserve).not.toHaveBeenCalled();
        expect(h.sign).not.toHaveBeenCalled();
        expect(h.tx.send).not.toHaveBeenCalled();
      } finally {
        controller.dispose();
      }
    }
  );

  it.each([
    ['live', 'smart-v8', 6, '1.9', true],
    ['paper', 'smart-v8', 6, '1.9', true],
    ['live', 'smart-v8', 6, '1.900000000000000001', false],
    ['paper', 'smart-v8', 6, '1.900000000000000001', false],
    ['live', 'smart-v8', 5, '1.9', false],
    ['live', 'smart-v8', 12, '1.9', false],
    ['live', 'smart-v9', 6, '1.9', true],
    ['live', 'smart-v10', 6, '1.9', true],
    ['paper', 'smart-v9', 6, '1.9', true],
    ['paper', 'smart-v10', 6, '1.9', true],
    ['live', 'smart-v9', 6, '1.900000000000000001', false],
    ['live', 'smart-v10', 6, '1.900000000000000001', false],
    ['live', 'smart-v9', 5, '1.9', false],
    ['live', 'smart-v10', 5, '1.9', false],
    ['live', 'smart-v9', 12, '1.9', false],
    ['live', 'smart-v10', 12, '1.9', false],
  ] as const)(
    'checks the recovered dip for a resumed %s %s opening at age %i and prior close %s',
    async (mode, policy, hours, dip, accepted) => {
      const { h, bot, controller } = stagedController(mode, policy);
      const p = bot.portfolio;
      p.openLotPrincipalCodec = toCodec('1.925', 18);
      p.holdings[XOR.address] = toCodec('7.975', 18);
      if (mode === 'live') h.ledger.orders.push(smartBuyReceipt(bot));
      h.smartQuote.thin = false;
      // The minimum 2.175866 XOR clears both fees but falls below the ordinary 10% hurdle.
      h.smartQuote.saleScale = '0.55';
      vi.mocked(h.overrides.history).mockImplementation(async () => {
        const candles = smartCandles(Date.now());
        candles.at(-6)!.close = dip;
        return {
          candles,
          missing: 0,
          denominationVerified: true,
          identity: { genesisHash: bot.network, denominator: h.bot.smartDenominator! },
        };
      });
      try {
        vi.setSystemTime(at + hours * HOUR);
        await controller.tick(100);
        await controller.startBot(bot.id, { continueRun: true });
        await controller.tick(101);
        expect(controller.error.value).toBe('');
        expect(h.tx.send).toHaveBeenCalledTimes(mode === 'live' && accepted ? 1 : 0);
        const saved = h.ledger.bots[0].portfolio;
        expect(saved.trades).toBe(accepted ? 2 : 1);
        expect(saved.holdings[bot.assetOut.address]).toBe(accepted ? '0' : toCodec('1.6', 18));
        if (accepted) {
          expect(saved.feesPaidCodec).toBe(toCodec('0.2', 18));
          expect(saved.holdings[XOR.address]).toBe(toCodec(mode === 'live' ? '10.0618' : '10.050866', 18));
        }
      } finally {
        controller.dispose();
      }
    }
  );

  it.each([
    ['live', 'smart-v9', '1.925', 24, true],
    ['live', 'smart-v10', '1.925', 24, true],
    ['paper', 'smart-v9', '1.925', 36, true],
    ['paper', 'smart-v10', '1.925', 36, true],
    ['live', 'smart-v9', '1.925', 23, false],
    ['live', 'smart-v10', '1.925', 23, false],
    ['live', 'smart-v9', '1.925', 37, false],
    ['live', 'smart-v10', '1.925', 37, false],
    ['live', 'smart-v9', '1.777777777777777777', 24, false],
    ['live', 'smart-v10', '1.777777777777777777', 24, false],
    ['paper', 'smart-v9', '1.777777777777777777', 24, false],
    ['paper', 'smart-v10', '1.777777777777777777', 24, false],
    ['live', 'smart-v8', '1.925', 24, false],
  ] as const)(
    'checks a resumed %s %s partial on %s XOR at %i hours before signing or crediting proceeds',
    async (mode, policy, amount, hours, accepted) => {
      const { h, bot, controller } = stagedController(mode, policy);
      bot.portfolio.openLotPrincipalCodec = toCodec(amount, 18);
      bot.portfolio.holdings[XOR.address] = String(BigInt(toCodec('9.9', 18)) - BigInt(toCodec(amount, 18)));
      if (mode === 'live') h.ledger.orders.push(smartBuyReceipt(bot));
      // The minimum 0.791224 XOR clears the 77/80 partial threshold and misses the 8/9 ordinary target.
      h.smartQuote.saleScale = '0.4';
      try {
        vi.setSystemTime(at + hours * HOUR);
        await controller.tick(100);
        await controller.startBot(bot.id, { continueRun: true });
        await controller.tick(101);
        expect(controller.error.value).toBe('');
        expect(h.sign).toHaveBeenCalledTimes(mode === 'live' && accepted ? 1 : 0);
        expect(h.tx.send).toHaveBeenCalledTimes(mode === 'live' && accepted ? 1 : 0);
        const saved = h.ledger.bots[0].portfolio;
        expect(saved.trades).toBe(accepted ? 2 : 1);
        expect(saved.openLotPrincipalCodec).toBe(toCodec(amount, 18));
        expect(saved.feesPaidCodec).toBe(toCodec(accepted ? '0.2' : '0.1', 18));
        if (accepted) {
          expect(saved.openLotBoughtAt).toBe(at);
          expect(saved.stressedExit).toBe(true);
          expect(saved.partialSaleOutputCodec).toBe(toCodec(mode === 'live' ? '0.7952' : '0.791224', 18));
          await controller.pauseBot(bot.id);
          await controller.startBot(bot.id, { continueRun: true });
          expect(h.ledger.bots[0].portfolio.openLotPrincipalCodec).toBe(toCodec(amount, 18));
        } else expect(saved.partialSaleOutputCodec).toBeUndefined();
      } finally {
        controller.dispose();
      }
    }
  );

  it.each([
    ['paper', 'smart-v7'],
    ['paper', 'smart-v8'],
    ['paper', 'smart-v9'],
    ['paper', 'smart-v10'],
    ['live', 'smart-v7'],
    ['live', 'smart-v8'],
    ['live', 'smart-v9'],
    ['live', 'smart-v10'],
    ['paper', 'smart-v6'],
    ['live', 'smart-v6'],
    ['paper', 'smart-v5'],
    ['live', 'smart-v5'],
    ['paper', 'smart-v4'],
    ['live', 'smart-v4'],
    ['paper', 'smart-v3'],
    ['live', 'smart-v3'],
  ] as const)(
    'retains actual %s %s sale times on consecutive finalized blocks and resumed closes',
    async (mode, policy) => {
      const { h, bot, staged, controller } = stagedController(mode, policy);
      if (
        mode === 'live' &&
        (policy === 'smart-v7' || policy === 'smart-v8' || policy === 'smart-v9' || policy === 'smart-v10')
      )
        h.ledger.orders.push(smartBuyReceipt(bot));
      const boundary = Math.floor(at / HOUR) * HOUR + 2 * HOUR;
      const saved = () => h.ledger.bots[0];
      try {
        vi.setSystemTime(boundary - 3_000);
        await controller.tick(100);
        await controller.startBot(bot.id, { continueRun: true });
        await controller.tick(101);
        expect(controller.error.value).toBe('');
        expect(saved().portfolio).toMatchObject({ trades: 2, openLotBoughtAt: at });
        expect(saved().state.lastTradeAt).toBe(boundary - 3_000);
        if (
          mode === 'live' &&
          (policy === 'smart-v7' || policy === 'smart-v8' || policy === 'smart-v9' || policy === 'smart-v10')
        ) {
          const previous = clone(saved());
          const renew = (orders: BotOrder[]) => assertSmartAllocation(previous, saved(), clone(previous), orders);
          expect(() => renew(h.ledger.orders)).not.toThrow();
          expect(() => renew(h.ledger.orders.slice(0, 1))).toThrow('bots.errors.receipt');
          for (const field of ['inputCodec', 'outputCodec', 'actualFeeCodec'] as const) {
            const altered = clone(h.ledger.orders);
            altered[1][field] = String(BigInt(altered[1][field]!) - 1n);
            expect(() => renew(altered)).toThrow('bots.errors.receipt');
          }
        }
        h.tx.hash.toHex = () => '0x' + '3'.repeat(64);
        vi.setSystemTime(boundary + 1_000);
        await controller.tick(101);
        await controller.tick(100);
        await controller.tick(102);
        expect(controller.error.value).toBe('');
        expect(saved().portfolio.trades).toBe(2);
        expect(saved().state.lastRuleObservationAt).toBe(boundary - HOUR);
        vi.setSystemTime(boundary + 3_000);
        await controller.tick(103);
        expect(controller.error.value).toBe('');
        expect(saved().portfolio.trades).toBe(3);
        expect(saved().state).toMatchObject({ lastTradeAt: boundary + 3_000, lastRuleObservationAt: boundary });
        if (staged) {
          expect(saved().portfolio.partialSaleOutputCodec).toBe(
            toCodec(mode === 'paper' ? '3.762415130783282025' : '3.976', 18)
          );
          // A pause and fresh grant must retain the second fill and its consumed hour.
          await controller.pauseBot(bot.id);
          vi.setSystemTime(boundary + 15_000);
          await controller.startBot(bot.id, { continueRun: true });
          await controller.tick(104);
          expect(saved().portfolio.trades).toBe(3);
          await controller.pauseBot(bot.id);
          vi.setSystemTime(boundary + HOUR);
          await controller.tick(105);
          await controller.startBot(bot.id, { continueRun: true });
          h.tx.hash.toHex = () => '0x' + '4'.repeat(64);
          await controller.tick(106);
          expect(controller.error.value).toBe('');
        }
        expect(saved()).toMatchObject({
          status: 'stopped',
          portfolio: { trades: staged ? 4 : 3, holdings: { [bot.assetOut.address]: '0' } },
        });
        expect(h.tx.send).toHaveBeenCalledTimes(mode === 'paper' ? 0 : staged ? 3 : 2);
      } finally {
        controller.dispose();
      }
    }
  );

  it.each(['paper', 'live'] as const)(
    'honors the actual %s fill hour on reload with a stale signal marker and waits for the next completed close',
    async (mode) => {
      const { h, bot, controller, reload } = stagedController(mode, 'smart-v4');
      const boundary = Math.floor(at / HOUR) * HOUR + 2 * HOUR;
      const saved = () => h.ledger.bots[0];
      try {
        vi.setSystemTime(boundary - 20_000);
        await controller.tick(100);
        await controller.startBot(bot.id, { continueRun: true });
        await controller.tick(101);
        expect(saved().portfolio.trades).toBe(2);
        await controller.pauseBot(bot.id);
      } finally {
        controller.dispose();
      }
      saved().state.lastRuleObservationAt = boundary - 2 * HOUR;
      const resumed = reload();
      try {
        vi.setSystemTime(boundary - 10_000);
        await resumed.tick(102);
        await resumed.startBot(bot.id, { continueRun: true });
        await resumed.tick(103);
        expect(saved().portfolio.trades).toBe(2);
        expect(saved().state.lastRuleObservationAt).toBe(boundary - HOUR);
        const stale = await h.overrides.history(bot, { days: 7, interval: 'hour' });
        vi.mocked(h.overrides.history).mockResolvedValueOnce(stale);
        vi.setSystemTime(boundary + 1_000);
        await resumed.tick(104);
        expect(saved().portfolio.trades).toBe(2);
        expect(saved().state.lastRuleObservationAt).toBe(boundary - HOUR);
        h.tx.hash.toHex = () => '0x' + '3'.repeat(64);
        vi.setSystemTime(boundary + 61_000);
        await resumed.tick(105);
        expect(resumed.error.value).toBe('');
        expect(saved().portfolio.trades).toBe(3);
        expect(saved().state.lastRuleObservationAt).toBe(boundary);
        expect(h.tx.send).toHaveBeenCalledTimes(mode === 'paper' ? 0 : 2);
      } finally {
        resumed.dispose();
      }
    }
  );

  it.each([false, true])(
    'expires a paper buy at the next close while still rejecting missing fee evidence (%s)',
    async (missingFee) => {
      const { h, bot, controller } = stagedController('paper', 'smart-v4');
      bot.portfolio = clone(h.bot.portfolio);
      bot.state.lastTradeAt = 0;
      const boundary = Math.floor(at / HOUR) * HOUR + 2 * HOUR;
      const plan = h.agent.planSwap.bind(h.agent);
      vi.spyOn(h.agent, 'planSwap').mockImplementation(async (request) => {
        const result = await plan(request);
        if (request.amount !== '2.35' || Date.now() >= boundary) return result;
        vi.setSystemTime(boundary + 1_000);
        return missingFee ? { ...result, fees: [] } : result;
      });
      try {
        vi.setSystemTime(boundary - 10_000);
        await controller.tick(100);
        await controller.startBot(bot.id, { continueRun: true });
        await controller.tick(101);
        expect(Date.now()).toBe(boundary + 1_000);
        expect(controller.error.value).toBe(missingFee ? 'bots.errors.quote' : '');
        expect(h.ledger.bots[0]).toMatchObject({
          status: missingFee ? 'attention' : 'running',
          portfolio: { trades: 0 },
          state: { lastRuleObservationAt: boundary - HOUR, lastTradeAt: 0 },
        });
        await controller.tick(102);
        expect(h.ledger.bots[0].portfolio.trades).toBe(missingFee ? 0 : 1);
        expect(h.tx.send).not.toHaveBeenCalled();
      } finally {
        controller.dispose();
      }
    }
  );

  it.each(['1.6', '0.589473684210526315'])(
    'discards a paper plan when the %s DAI quote crosses the close and leaves the new hour available',
    async (amount) => {
      const { h, bot, controller } = stagedController('paper', 'smart-v4');
      const boundary = Math.floor(at / HOUR) * HOUR + 2 * HOUR;
      const plan = h.agent.planSwap.bind(h.agent);
      vi.spyOn(h.agent, 'planSwap').mockImplementation(async (request) => {
        const result = await plan(request);
        if (request.amount === amount && Date.now() < boundary) vi.setSystemTime(boundary + 1_000);
        return result;
      });
      try {
        vi.setSystemTime(boundary - 10_000);
        await controller.tick(100);
        await controller.startBot(bot.id, { continueRun: true });
        await controller.tick(101);
        expect(Date.now()).toBe(boundary + 1_000);
        expect(controller.error.value).toBe('');
        expect(h.ledger.bots[0]).toMatchObject({
          status: 'running',
          portfolio: { trades: 1 },
          state: { lastRuleObservationAt: boundary - HOUR, lastTradeAt: at },
        });
        await controller.tick(102);
        expect(controller.error.value).toBe('');
        expect(h.ledger.bots[0].portfolio.trades).toBe(2);
        expect(h.ledger.bots[0].state.lastRuleObservationAt).toBe(boundary);
        expect(h.tx.send).not.toHaveBeenCalled();
      } finally {
        controller.dispose();
      }
    }
  );

  it.each(['smart-v3', 'smart-v4'] as const)(
    'settles %s portions on separate closes without a paper signature',
    async (policy) => {
      const { h, bot: paper, staged, controller } = stagedController('paper', policy);
      try {
        vi.setSystemTime(at + HOUR);
        await controller.tick();
        await controller.startBot(paper.id, { continueRun: true });
        await controller.tick();
        expect(controller.error.value).toBe('');
        expect(h.ledger.bots[0].portfolio).toMatchObject({
          stressedExit: true,
          trades: 2,
          partialSaleOutputCodec: toCodec('1.97806', 18),
          holdings: { [paper.assetOut.address]: staged ? '1010526315789473685' : toCodec('0.8', 18) },
        });
        await controller.pauseBot(paper.id);
        vi.setSystemTime(at + 2 * HOUR);
        await controller.tick();
        await controller.startBot(paper.id, { continueRun: true });
        await controller.tick();
        expect(controller.error.value).toBe('');
        if (staged) {
          expect(h.ledger.bots[0].portfolio).toMatchObject({
            trades: 3,
            // The new public quote has no record of the previous 0.589473684210526315 virtual sale.
            partialSaleOutputCodec: toCodec('3.762415130783282025', 18),
            holdings: { [paper.assetOut.address]: '505263157894736843' },
          });
          await controller.pauseBot(paper.id);
          vi.setSystemTime(at + 3 * HOUR);
          await controller.tick();
          await controller.startBot(paper.id, { continueRun: true });
          await controller.tick();
          expect(controller.error.value).toBe('');
        }
        expect(h.ledger.bots[0]).toMatchObject({
          status: 'stopped',
          portfolio: {
            trades: staged ? 4 : 3,
            stressedExit: true,
            feesPaidCodec: toCodec(staged ? '0.4' : '0.3', 18),
            holdings: {
              [XOR.address]: toCodec(staged ? '12.652521841194540035' : '11.30612', 18),
              [paper.assetOut.address]: '0',
            },
          },
        });
        expect(h.overrides.signer).not.toHaveBeenCalled();
        expect(h.ledger.orders).toHaveLength(0);
        await expect(controller.startBot(paper.id)).rejects.toThrow('bots.errors.session');
      } finally {
        controller.dispose();
      }
    }
  );

  it.each([
    ['smart-v7', '0.425', 1, true],
    ['smart-v7', '0.4', 1, false],
    ['smart-v7', '0.425', 7, false],
    ['smart-v8', '0.425', 1, true],
    ['smart-v8', '0.4', 1, false],
    ['smart-v8', '0.425', 7, false],
    ['smart-v9', '0.46', 1, true],
    ['smart-v10', '0.46', 1, true],
    ['smart-v9', '0.45', 1, false],
    ['smart-v10', '0.45', 1, false],
    ['smart-v9', '0.46', 7, false],
    ['smart-v10', '0.46', 7, false],
  ] as const)(
    'checks a %s first partial at price scale %s and age %i before signing',
    async (policy, scale, hours, allowed) => {
      const h = setup(policy);
      const opening = policy === 'smart-v9' || policy === 'smart-v10' ? v10Buy : policy === 'smart-v8' ? v8Buy : v7Buy;
      await h.start();
      await h.executor.execute(h.bot, opening);
      h.smartQuote.thin = h.smartQuote.staged = true;
      h.smartQuote.saleScale = scale;
      vi.setSystemTime(at + hours * HOUR);
      h.tx.hash.toHex = () => '0x' + '3'.repeat(64);
      h.consume();
      await h.executor.execute(h.bot, { action: 'sell', amount: '1.6', reason: 'bots.rules.exitMatch' });
      expect(h.sign).toHaveBeenCalledTimes(allowed ? 2 : 1);
      expect(h.tx.send).toHaveBeenCalledTimes(allowed ? 2 : 1);
      expect(h.ledger.orders).toHaveLength(allowed ? 2 : 1);
      const saved = h.ledger.bots[0];
      expect(saved.portfolio.openLotBlockTime).toBe(at);
      if (allowed) {
        expect(h.ledger.orders[1]).toMatchObject({
          status: 'confirmed',
          inputCodec: toCodec('0.589473684210526315', 18),
          minOutputCodec: toCodec(policy === 'smart-v9' || policy === 'smart-v10' ? '0.9099076' : '0.8406755', 18),
          fullSaleImpactPercent: '12.50',
        });
        expect(saved.portfolio).toMatchObject({
          trades: 2,
          stressedExit: true,
          openLotPrincipalCodec: toCodec(opening.amount, 18),
          partialSaleOutputCodec: toCodec(policy === 'smart-v9' || policy === 'smart-v10' ? '0.91448' : '0.8449', 18),
          partialSaleFeeCodec: toCodec('0.1', 18),
        });
      } else {
        expect(saved.portfolio.trades).toBe(1);
        expect(saved.portfolio.stressedExit).toBeUndefined();
      }
    }
  );

  it('sells half only after a full-size impact breach and exits the remainder on a separate resumed close', async () => {
    const h = setup('smart-v3');
    await h.start();
    await h.executor.execute(h.bot, legacyBuy);
    h.smartQuote.thin = true;
    vi.setSystemTime(at + HOUR);
    h.tx.hash.toHex = () => '0x' + '3'.repeat(64);
    h.consume();
    const sale = { action: 'sell', amount: '1.6', reason: 'bots.rules.exitMatch' } as const;
    const quote = vi.spyOn(h.agent, 'planSwap');
    await h.executor.execute(h.bot, sale);
    expect(quote).toHaveBeenCalledTimes(2);
    expect(quote).toHaveBeenCalledWith(expect.objectContaining({ amount: '1.6' }));
    expect(h.ledger.orders[1]).toMatchObject({
      inputCodec: toCodec('0.8', 18),
      status: 'confirmed',
      smartSaleImpactPercent: '4.43',
      fullSaleImpactPercent: '7.97',
    });
    const partial = h.ledger.bots[0];
    expect(partial.status).toBe('running');
    expect(partial.portfolio).toMatchObject({
      trades: 2,
      stressedExit: true,
      openLotBoughtAt: at,
      openLotDaiCodec: toCodec('1.6', 18),
      partialSaleFeeCodec: toCodec('0.1', 18),
      partialSaleOutputCodec: toCodec('1.988', 18),
      holdings: { [partial.assetOut.address]: toCodec('0.8', 18) },
    });
    h.executor.stop(h.bot.id);
    partial.status = 'paused';
    await h.executor.authorize(partial, undefined, { endsAt: partial.sessionExpiresAt });
    vi.setSystemTime(at + 2 * HOUR);
    h.tx.hash.toHex = () => '0x' + '4'.repeat(64);
    h.consume();
    await h.executor.execute(h.bot, { ...sale, amount: '0.8' });
    expect(quote).toHaveBeenCalledTimes(2);
    expect(h.tx.send).toHaveBeenCalledTimes(3);
    const closed = h.ledger.bots[0];
    expect(closed.status).toBe('stopped');
    expect(closed.portfolio).toMatchObject({
      holdings: { [XOR.address]: toCodec('11.326', 18), [partial.assetOut.address]: '0' },
      feesPaidCodec: toCodec('0.3', 18),
      trades: 3,
      stressedExit: true,
    });
    expect(closed.portfolio.openLotBoughtAt).toBeUndefined();
    expect(closed.portfolio.openLotPrincipalCodec).toBeUndefined();
    expect(h.lock).toHaveBeenCalledTimes(2);
    await expect(h.executor.authorize(closed, undefined, { endsAt: closed.sessionExpiresAt })).rejects.toThrow(
      'session'
    );
  });

  it('cancels a signed half-sale if the full quote recovers while the wallet is open', async () => {
    const h = setup('smart-v3');
    await h.start();
    await h.executor.execute(h.bot, legacyBuy);
    h.smartQuote.thin = true;
    vi.setSystemTime(at + HOUR);
    h.tx.hash.toHex = () => '0x' + '3'.repeat(64);
    h.consume();
    h.sign.mockImplementationOnce(async () => {
      h.smartQuote.thin = false;
      return h.tx;
    });
    await h.executor.execute(h.bot, { action: 'sell', amount: '1.6', reason: 'bots.rules.exitMatch' });
    expect(h.tx.send).toHaveBeenCalledTimes(1);
    expect(h.ledger.bots[0].status).toBe('running');
    expect(h.lock).not.toHaveBeenCalled();
    expect(h.ledger.orders[1].unbroadcast).toBe(true);
    expect(h.ledger.bots[0].portfolio.stressedExit).toBeUndefined();
    expect(h.ledger.bots[0].portfolio.holdings[h.bot.assetOut.address]).toBe(toCodec('1.6', 18));
  });

  it('requotes the whole remainder before each Smart v4 split and restores the exact odd remainder twice', async () => {
    const h = setup('smart-v4');
    await h.start();
    await h.executor.execute(h.bot, legacyBuy);
    h.smartQuote.thin = true;
    h.smartQuote.staged = true;
    const quote = vi.spyOn(h.agent, 'planSwap');
    const inputs = ['589473684210526315', '505263157894736842', '505263157894736843'];
    for (const [index, input] of inputs.entries()) {
      vi.setSystemTime(at + (index + 1) * HOUR);
      h.tx.hash.toHex = () => '0x' + String(index + 3).repeat(64);
      h.consume();
      const bot = h.ledger.bots[0];
      const amount = fromCodec(bot.portfolio.holdings[bot.assetOut.address], 18);
      await h.executor.execute(bot, { action: 'sell', amount, reason: 'bots.rules.exitMatch' });
      expect(h.ledger.orders[index + 1]).toMatchObject({ inputCodec: input, status: 'confirmed' });
      if (index < 2) {
        const saved = h.ledger.bots[0];
        expect(saved.portfolio).toMatchObject({
          stressedExit: true,
          openLotDaiCodec: toCodec('1.6', 18),
          openLotBoughtAt: at,
          partialSaleInputCodec: inputs[0],
          partialSaleFullImpactPercent: '12.50',
          partialSaleFeeCodec: toCodec(index === 0 ? '0.1' : '0.2', 18),
          partialSaleOutputCodec: toCodec(index === 0 ? '1.988' : '3.976', 18),
        });
        if (index === 1) expect(saved.portfolio.secondSaleFullImpactPercent).toBe('7.97');
        h.executor.stop(bot.id);
        saved.status = 'paused';
        await h.executor.authorize(clone(saved), undefined, { endsAt: saved.sessionExpiresAt });
      }
    }
    expect(quote).toHaveBeenCalledTimes(4);
    expect(h.tx.send).toHaveBeenCalledTimes(4);
    expect(h.lock).toHaveBeenCalledTimes(3);
    expect(h.ledger.bots[0]).toMatchObject({
      status: 'stopped',
      portfolio: {
        stressedExit: true,
        trades: 4,
        holdings: { [XOR.address]: toCodec('13.214', 18), [h.bot.assetOut.address]: '0' },
        feesPaidCodec: toCodec('0.4', 18),
      },
    });
    expect(h.ledger.bots[0].portfolio.partialSaleFullImpactPercent).toBeUndefined();
  });

  it('cancels a signed v4 sale when the fresh full quote would pick a different input above 5%', async () => {
    const h = setup('smart-v4');
    await h.start();
    await h.executor.execute(h.bot, legacyBuy);
    h.smartQuote.thin = true;
    h.smartQuote.staged = true;
    vi.setSystemTime(at + HOUR);
    h.consume();
    h.tx.hash.toHex = () => '0x' + '3'.repeat(64);
    h.sign.mockImplementationOnce(async () => {
      h.smartQuote.staged = false;
      return h.tx;
    });
    await h.executor.execute(h.bot, { action: 'sell', amount: '1.6', reason: 'bots.rules.exitMatch' });
    expect(h.tx.send).toHaveBeenCalledTimes(1);
    expect(h.ledger.bots[0].status).toBe('running');
    expect(h.lock).not.toHaveBeenCalled();
    expect(h.ledger.orders[1].unbroadcast).toBe(true);
    expect(h.ledger.bots[0].portfolio.stressedExit).toBeUndefined();
  });

  describe('a signed order whose fresh quote is refused before send', () => {
    const sale = { action: 'sell', amount: '1.6', reason: 'bots.rules.exitMatch' } as const;
    /** Each case changes the market or the clock after the wallet signed, never the signed terms. */
    const refusals = {
      /** Below the signed minimum, although the strategy would still accept it. */
      'lower minimum': async () => {
        const h = setup();
        await h.start();
        h.sign.mockImplementationOnce(async () => {
          h.smartQuote.buyOutput = '1.59';
          return h.tx;
        });
        return { h, proposal: v21Buy, submitted: false };
      },
      /** Above the reviewed purchase impact. */
      'price impact': async () => {
        const h = setup();
        await h.start();
        h.sign.mockImplementationOnce(async () => {
          h.smartQuote.impact = '-2.51';
          return h.tx;
        });
        return { h, proposal: v21Buy, submitted: false };
      },
      /** An ordinary exit turned into a stressed one, which was not what the wallet signed. */
      'sale band': async () => {
        const h = setup();
        await h.start();
        await h.executor.execute(h.bot, v21Buy);
        vi.setSystemTime(at + HOUR);
        h.tx.hash.toHex = () => '0x' + '3'.repeat(64);
        h.consume();
        h.sign.mockImplementationOnce(async () => {
          h.smartQuote.impact = '-4.5';
          return h.tx;
        });
        return { h, proposal: sale, submitted: false };
      },
      /** A first purchase is not allowed in the last 24 hours, which begin during the final write before send. */
      'closed window': async () => {
        const h = setup();
        await h.start();
        const last = h.ledger.bots[0].sessionExpiresAt - 24 * HOUR;
        vi.setSystemTime(last - 1);
        h.consume();
        vi.mocked(h.storage.markSubmitted).mockImplementationOnce(async (id) => {
          h.ledger.orders.find((item) => item.id === id)!.status = 'submitted';
          vi.setSystemTime(last + 1);
        });
        return { h, proposal: v21Buy, submitted: true };
      },
    };
    const names = Object.keys(refusals) as Array<keyof typeof refusals>;

    it.each(names)('releases it for free on %s and keeps the session', async (name) => {
      const { h, proposal, submitted } = await refusals[name]();
      const cancel = vi.fn(async (id: string, declined?: boolean) =>
        cancelLocallyUnbroadcastSubmittedOrder(h.ledger, id, declined)
      );
      h.storage.cancelUnbroadcastSubmitted = cancel;
      const before = clone(h.ledger.bots[0]);
      const sent = h.tx.send.mock.calls.length;
      const signed = h.sign.mock.calls.length;
      await h.executor.execute(h.bot, proposal);
      expect(h.sign).toHaveBeenCalledTimes(signed + 1);
      expect(h.tx.send).toHaveBeenCalledTimes(sent);
      expect(cancel).toHaveBeenCalledTimes(submitted ? 1 : 0);
      const order = h.ledger.orders.at(-1)!;
      expect(order).toMatchObject({ status: 'failed', unbroadcast: true, outputCodec: '0', actualFeeCodec: '0' });
      expect(order.expired).toBeUndefined();
      const bot = h.ledger.bots[0];
      expect(bot.portfolio).toEqual(before.portfolio);
      expect(bot.state).toEqual(before.state);
      expect(bot.status).toBe('running');
      expect(bot.activity[0]).toMatchObject({ id: order.id, kind: 'hold', message: 'bots.events.quoteSkipped' });
      expect(h.lock).not.toHaveBeenCalled();
      // The grant is alive, but the same completed hour never gets a second attempt.
      await expect(h.executor.execute(h.bot, proposal)).rejects.toThrow('bots.errors.stale');
      expect(h.sign).toHaveBeenCalledTimes(signed + 1);
    });

    /** The last 24 hours, which allow no first purchase, begin after the reservation and before the wallet opens. */
    const closeBeforeSigning = async () => {
      const h = setup();
      await h.start();
      const last = h.ledger.bots[0].sessionExpiresAt - 24 * HOUR;
      vi.setSystemTime(last - 1);
      h.consume();
      vi.mocked(h.overrides.block).mockImplementationOnce(async () => {
        vi.setSystemTime(last + 1);
        return 42;
      });
      return h;
    };

    it('releases a reserved order when the strategy refuses the quote before signing', async () => {
      const h = await closeBeforeSigning();
      const before = clone(h.ledger.bots[0]);
      await h.executor.execute(h.bot, v21Buy);
      expect(h.storage.reserve).toHaveBeenCalledTimes(1);
      expect(h.sign).not.toHaveBeenCalled();
      expect(h.storage.markSigned).not.toHaveBeenCalled();
      expect(h.tx.send).not.toHaveBeenCalled();
      expect(h.ledger.orders).toHaveLength(1);
      expect(h.ledger.orders[0]).toMatchObject({ status: 'failed', unbroadcast: true, actualFeeCodec: '0' });
      expect(h.ledger.orders[0].txHash).toBeUndefined();
      const bot = h.ledger.bots[0];
      expect(bot).toMatchObject({ status: 'running', portfolio: before.portfolio });
      expect(bot.activity).toHaveLength(before.activity.length + 1);
      expect(bot.activity[0]).toMatchObject({ kind: 'hold', message: 'bots.events.quoteSkipped' });
      expect(h.lock).not.toHaveBeenCalled();
    });

    it('flags the bot when that reservation cannot be released', async () => {
      const h = await closeBeforeSigning();
      vi.mocked(h.storage.settle).mockRejectedValue(new Error('bots.errors.storage'));
      const failed = await h.executor.execute(h.bot, v21Buy).catch((error: unknown) => error);
      expect(failed).toEqual(new BotFlagged('bots.errors.pending', true));
      expect(h.sign).not.toHaveBeenCalled();
      expect(h.ledger.orders[0].status).toBe('reserved');
      expect(h.ledger.bots[0].status).toBe('attention');
      expect(h.lock).toHaveBeenCalledTimes(1);
    });

    it('can trade again in the next hour after a refusal', async () => {
      const { h, proposal } = await refusals['lower minimum']();
      await h.executor.execute(h.bot, proposal);
      h.smartQuote.buyOutput = '1.6';
      vi.setSystemTime(at + HOUR);
      h.tx.hash.toHex = () => '0x' + '3'.repeat(64);
      h.consume();
      await h.executor.execute(h.bot, proposal);
      expect(h.ledger.orders.map((item) => item.status)).toEqual(['failed', 'confirmed']);
      expect(h.ledger.bots[0].portfolio.trades).toBe(1);
      expect(h.overrides.signer).toHaveBeenCalledTimes(1);
    });

    it.each(['lower minimum', 'closed window'] as const)(
      'releases it as a skipped quote by a second try when the first release after %s fails',
      async (name) => {
        const { h, proposal, submitted } = await refusals[name]();
        const cancel = vi.fn(async (id: string, declined?: boolean) =>
          cancelLocallyUnbroadcastSubmittedOrder(h.ledger, id, declined)
        );
        h.storage.cancelUnbroadcastSubmitted = cancel;
        const release = submitted ? cancel : vi.mocked(h.storage.settle);
        release.mockRejectedValueOnce(new Error('bots.errors.storage'));
        await expect(h.executor.execute(h.bot, proposal)).resolves.toBeUndefined();
        expect(release).toHaveBeenCalledTimes(2);
        // Both tries say that a quote was refused.
        const id = h.ledger.orders[0].id;
        const refused = { success: false, outputCodec: '0', actualFeeCodec: '0', unbroadcast: true, declined: true };
        for (const call of release.mock.calls) expect(call).toEqual([id, submitted ? true : refused]);
        expect(h.storage.settle).toHaveBeenCalledTimes(submitted ? 0 : 2);
        expect(h.ledger.orders[0]).toMatchObject({ status: 'failed', unbroadcast: true, actualFeeCodec: '0' });
        expect(h.ledger.bots[0].status).toBe('running');
        expect(h.ledger.bots[0].activity[0]).toMatchObject({ id, kind: 'hold', message: 'bots.events.quoteSkipped' });
        expect(h.ledger.bots[0].activity.filter((item) => item.kind === 'error')).toEqual([]);
        expect(h.lock).not.toHaveBeenCalled();
        expect(h.tx.send).not.toHaveBeenCalled();
      }
    );

    it.each([
      ['lower minimum', 'always'],
      ['closed window', 'always'],
      ['closed window', 'unsupported'],
      ['closed window', 'silently'],
    ] as const)('flags the bot when the release after %s fails %s', async (name, failure) => {
      const { h, proposal, submitted } = await refusals[name]();
      const reason = new Error('bots.errors.storage');
      if (submitted) {
        if (failure !== 'unsupported')
          h.storage.cancelUnbroadcastSubmitted = vi.fn(async () => {
            if (failure === 'always') throw reason;
          });
      } else vi.mocked(h.storage.settle).mockRejectedValue(reason);
      const before = clone(h.ledger.bots[0].portfolio);
      const failed = await h.executor.execute(h.bot, proposal).catch((error: unknown) => error);
      // What blocks the account is the order that stays reserved, not the quote. Status and reason are stored.
      expect(failed).toEqual(new BotFlagged('bots.errors.pending', true));
      expect(h.storage.flagBot).toHaveBeenCalledExactlyOnceWith(h.bot.id, 'bots.errors.pending', {
        pendingOrderId: h.ledger.orders[0].id,
      });
      expect(h.storage.saveBot).not.toHaveBeenCalled();
      expect(loggedErrors(h)).toEqual(['bots.errors.pending']);
      const tries = submitted ? h.storage.cancelUnbroadcastSubmitted : h.storage.settle;
      if (tries) expect(tries).toHaveBeenCalledTimes(2);
      expect(h.ledger.bots[0].status).toBe('attention');
      expect(h.ledger.bots[0].portfolio).toEqual(before);
      expect(h.lock).toHaveBeenCalledTimes(1);
      expect(h.tx.send).not.toHaveBeenCalled();
      expect(h.ledger.orders[0].status).toBe(submitted ? 'submitted' : 'signed');
    });

    it('keeps the session when another tab finishes the refused order after the last try', async () => {
      const { h, proposal } = await refusals['lower minimum']();
      vi.mocked(h.storage.settle).mockRejectedValue(new Error('bots.errors.storage'));
      vi.mocked(h.storage.flagBot!).mockImplementationOnce(async (id, reason, options) => {
        settleOrder(h.ledger, options!.pendingOrderId!, {
          success: false,
          outputCodec: '0',
          actualFeeCodec: '0',
          unbroadcast: true,
        });
        return flagBotRecord(h.ledger, id, reason, options);
      });
      await expect(h.executor.execute(h.bot, proposal)).resolves.toBeUndefined();
      expect(h.storage.settle).toHaveBeenCalledTimes(2);
      expect(h.storage.flagBot).toHaveBeenCalledOnce();
      expect(h.ledger.orders[0]).toMatchObject({ status: 'failed', unbroadcast: true });
      expect(h.ledger.bots[0].status).toBe('running');
      expect(loggedErrors(h)).toEqual([]);
      expect(h.lock).not.toHaveBeenCalled();
      expect(h.tx.send).not.toHaveBeenCalled();
    });

    it('flags the bot with a storage failure when the refused order cannot be read', async () => {
      const { h, proposal } = await refusals['lower minimum']();
      vi.mocked(h.storage.markSigned).mockImplementationOnce(async (id, txHash) => {
        Object.assign(
          h.ledger.orders.find((item) => item.id === id)!,
          { status: 'signed', txHash }
        );
        vi.mocked(h.storage.listOrders).mockRejectedValue(new Error('disconnected'));
      });
      const failed = await h.executor.execute(h.bot, proposal).catch((error: unknown) => error);
      expect(failed).toEqual(new BotFlagged('bots.errors.storage', true));
      // An order whose state is unknown is not written to.
      expect(h.storage.settle).not.toHaveBeenCalled();
      expect(h.storage.flagBot).toHaveBeenCalledExactlyOnceWith(h.bot.id, 'bots.errors.storage', undefined);
      expect(h.ledger.orders[0].status).toBe('signed');
      expect(h.ledger.bots[0].status).toBe('attention');
      expect(loggedErrors(h)).toEqual(['bots.errors.storage']);
      expect(h.lock).toHaveBeenCalledTimes(1);
      expect(h.tx.send).not.toHaveBeenCalled();
    });
  });

  describe.each(approvedOrders)('%s signing checks', (policy, order) => {
    it.each(['wrong size', 'other policy size', 'low output', 'high impact'] as const)(
      'consumes the signal without reserving, signing or retrying a %s buy',
      async (scenario) => {
        const h = setup(policy);
        await h.start();
        if (scenario === 'low output') h.smartQuote.buyOutput = '0.01';
        if (scenario === 'high impact') h.smartQuote.impact = '-2.500000000000000001';
        await h.executor.execute(
          h.bot,
          scenario === 'wrong size'
            ? { ...order, amount: '2' }
            : scenario === 'other policy size'
              ? policy === 'smart-v11'
                ? v10Buy
                : buy
              : order
        );
        expect(h.ledger.bots[0].status).toBe('running');
        expect(h.storage.reserve).not.toHaveBeenCalled();
        expect(h.sign).not.toHaveBeenCalled();
        expect(h.tx.send).not.toHaveBeenCalled();
        await expect(h.executor.execute(h.bot, order)).rejects.toThrow('bots.errors.stale');
      }
    );

    it('refuses a drifted grant and expired fee review before unlocking', async () => {
      const h = setup(policy);
      await expect(h.executor.authorize({ ...h.bot, smartDenominator: '1' })).rejects.toThrow('bots.errors.session');
      vi.setSystemTime(at + 300_000);
      await expect(h.executor.authorize(h.bot)).rejects.toThrow('bots.errors.stale');
      expect(h.overrides.signer).not.toHaveBeenCalled();
    });

    it('drops the grant if the wallet prompt outlasts the reviewed fee', async () => {
      const h = setup(policy);
      const signer = vi.mocked(h.overrides.signer).getMockImplementation()!;
      vi.mocked(h.overrides.signer).mockImplementationOnce(async (...args) => {
        vi.setSystemTime(at + 300_000);
        return signer(...args);
      });
      await expect(h.executor.authorize(h.bot)).rejects.toThrow('bots.errors.stale');
      expect(h.storage.allocate).not.toHaveBeenCalled();
      expect(h.lock).toHaveBeenCalled();
      expect(h.sign).not.toHaveBeenCalled();
    });

    it('keeps the final twelve hours for exits even on a matching buy signal', async () => {
      const h = setup(policy);
      await h.start();
      vi.setSystemTime(h.ledger.bots[0].sessionExpiresAt - 12 * HOUR);
      h.consume();
      await h.executor.execute(h.bot, order);
      expect(h.ledger.bots[0].status).toBe('running');
      expect(h.storage.reserve).not.toHaveBeenCalled();
      expect(h.sign).not.toHaveBeenCalled();
    });

    it('rechecks the finalized denomination even if the wallet remains connected', async () => {
      const h = setup(policy);
      await h.start();
      vi.mocked(h.overrides.identity).mockResolvedValue({
        key: 'changed',
        genesisHash: h.bot.network,
        currentDenominator: '7',
        finalizedAt: at,
        assertCurrent: () => undefined,
      });
      await expect(h.executor.execute(h.bot, order)).rejects.toThrow('bots.errors.denomination');
      expect(h.sign).not.toHaveBeenCalled();
      expect(h.tx.send).not.toHaveBeenCalled();
      expect(h.ledger.orders[0].unbroadcast).toBe(true);
    });

    it('withholds a signed order when the durable peak changes while the wallet is prompting', async () => {
      const h = setup(policy);
      await h.start();
      h.sign.mockImplementationOnce(async () => {
        h.ledger.bots[0].portfolio.guardPeakCodec = toCodec('12', 18);
        return h.tx;
      });
      await expect(h.executor.execute(h.bot, order)).rejects.toThrow('bots.errors.stale');
      expect(h.ledger.orders[0].unbroadcast).toBe(true);
      expect(h.tx.send).not.toHaveBeenCalled();
    });

    it('rechecks price impact on a refreshed quote before broadcasting a signed buy', async () => {
      const h = setup(policy);
      await h.start();
      h.sign.mockImplementationOnce(async () => {
        h.smartQuote.impact = '-2.51';
        return h.tx;
      });
      await h.executor.execute(h.bot, order);
      expect(h.ledger.bots[0].status).toBe('running');
      expect(h.lock).not.toHaveBeenCalled();
      expect(h.ledger.orders[0].unbroadcast).toBe(true);
      expect(h.tx.send).not.toHaveBeenCalled();
    });

    it('cancels an unsent signature if the finalized provider changes during the submission write', async () => {
      const h = setup(policy);
      await h.start();
      let changed = false;
      const identity = vi.mocked(h.overrides.identity).getMockImplementation()!;
      vi.mocked(h.overrides.identity).mockImplementation(async () => ({
        ...(await identity()),
        assertCurrent: () => {
          if (changed) throw new Error('bots.errors.stale');
        },
      }));
      h.storage.cancelUnbroadcastSubmitted = vi.fn(async (id) => cancelLocallyUnbroadcastSubmittedOrder(h.ledger, id));
      vi.mocked(h.storage.markSubmitted).mockImplementationOnce(async (id) => {
        h.ledger.orders.find((item) => item.id === id)!.status = 'submitted';
        changed = true;
      });
      await expect(h.executor.execute(h.bot, order)).rejects.toThrow('bots.errors.stale');
      expect(h.ledger.orders[0].unbroadcast).toBe(true);
      expect(h.tx.send).not.toHaveBeenCalled();
    });

    it('will not sign a caller proposal without fresh pool evidence matching the stored close', async () => {
      const h = setup(policy);
      await h.start();
      vi.mocked(h.overrides.history).mockResolvedValueOnce({
        candles: smartCandles(at).slice(1),
        missing: 1,
        denominationVerified: true,
        identity: { genesisHash: h.bot.network, denominator: h.bot.smartDenominator! },
      });
      await expect(h.executor.execute(h.bot, order)).rejects.toThrow('bots.errors.history');
      expect(h.sign).not.toHaveBeenCalled();
      expect(h.storage.reserve).not.toHaveBeenCalled();
    });
  });
});

describe('break-even live sales', () => {
  const sell = { action: 'sell', amount: '1.6', reason: 'bots.rules.exitMatch' } as const;

  /** The mock pays 3.976 XOR. Its signed minimum is 3.95612 and the fee ceiling is 0.1 XOR. */
  function reviewedSale(cash: string) {
    const bot = smartExecutionBot(Date.now());
    delete bot.smartDenominator;
    delete bot.strategy.positionMode;
    delete bot.strategy.quotePolicy;
    bot.strategy.exitFloor = 'break-even';
    bot.strategy.rules!.exit = {
      operator: 'all',
      conditions: [{ kind: 'deviation', window: 24, direction: 'above', threshold: '5' }],
    };
    bot.portfolio.trades = 1;
    bot.portfolio.feesPaidCodec = toCodec('0.1', 18);
    bot.portfolio.holdings = { [XOR.address]: toCodec(cash, 18), [bot.assetOut.address]: toCodec('1.6', 18) };
    return liveHarness(bot.network, bot);
  }

  it('declines a short minimum before reservation even though the expected output would be profitable', async () => {
    const h = reviewedSale('6.143879999999999999');
    await h.executor.authorize(h.bot);
    await h.executor.execute(h.bot, sell);
    expect(h.storage.reserve).not.toHaveBeenCalled();
    expect(h.sign).not.toHaveBeenCalled();
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.ledger.bots[0].status).toBe('running');
    expect(h.ledger.bots[0].portfolio).toEqual(h.bot.portfolio);
  });

  it('allows an exact break-even minimum', async () => {
    const h = reviewedSale('6.14388');
    await h.executor.authorize(h.bot);
    await h.executor.execute(h.bot, sell);
    expect(h.tx.send).toHaveBeenCalledTimes(1);
    expect(h.ledger.orders[0]).toMatchObject({ status: 'confirmed', minOutputCodec: toCodec('3.95612', 18) });
  });

  it('declines even an ordinary sale when the minimum output cannot pay for the fee', async () => {
    const h = reviewedSale('6.14388');
    delete h.bot.strategy.exitFloor;
    h.ledger.bots = [clone(h.bot)];
    h.smartQuote.sellOutput = '0.09';
    await h.executor.authorize(h.bot);
    await h.executor.execute(h.bot, sell);
    expect(h.storage.reserve).not.toHaveBeenCalled();
    expect(h.sign).not.toHaveBeenCalled();
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.ledger.bots[0].status).toBe('running');
  });

  it('rechecks the ledger after a wallet prompt before sending a signed sale', async () => {
    const h = reviewedSale('6.14388');
    await h.executor.authorize(h.bot);
    h.sign.mockImplementationOnce(async () => {
      h.ledger.bots[0].portfolio.holdings[XOR.address] = toCodec('6.14', 18);
      return h.tx;
    });
    await h.executor.execute(h.bot, sell);
    expect(h.sign).toHaveBeenCalledOnce();
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.ledger.orders[0].unbroadcast).toBe(true);
    expect(h.ledger.bots[0].status).toBe('running');
  });
});

describe('late, refused and expired live orders', () => {
  const buy = { action: 'buy', amount: '1', reason: 'signal' } as const;
  const confirmed = (order: BotOrder) => ({
    success: true,
    outputCodec: '2000000000000000000',
    actualFeeCodec: '100000000000000000',
    finalized: {
      blockHash: `0x${'2'.repeat(64)}`,
      blockNumber: 60,
      extrinsicIndex: 0,
      txHash: order.txHash!,
      signedEnvelopeDigest: order.signedEnvelopeDigest!,
    },
  });
  type Harness = ReturnType<typeof liveHarness>;
  /** The order is still reserved, nothing was booked, and the grant was not touched. */
  const expectWaiting = (h: Harness) => {
    expect(h.tx.send).toHaveBeenCalledTimes(1);
    expect(h.ledger.orders).toHaveLength(1);
    expect(h.ledger.orders[0].status).toBe('submitted');
    expect(h.ledger.bots[0].status).toBe('running');
    expect(h.ledger.bots[0].portfolio).toEqual(h.bot.portfolio);
    expect(h.ledger.bots[0].activity).toEqual([]);
    expect(h.lock).not.toHaveBeenCalled();
    expect(h.release).not.toHaveBeenCalled();
  };

  it('stores the era end of the signature, from the height read after signing', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    await h.executor.execute(h.bot, buy);
    // Phase 40 and period 64: born at block 40, over at block 104.
    expect(h.ledger.orders[0]).toMatchObject({ signedAtBlock: 42, expiresAtBlock: 104 });
    // A node that caught up while the wallet was open can have signed on a much later header.
    vi.mocked(h.overrides.block).mockResolvedValueOnce(42).mockResolvedValueOnce(105);
    h.tx.hash.toHex = () => `0x${'3'.repeat(64)}`;
    await h.executor.execute(h.bot, buy);
    expect(h.ledger.orders[1]).toMatchObject({ signedAtBlock: 42, expiresAtBlock: 168 });
  });

  it.each([
    [2, 0],
    [48, 0],
    [128, 0],
    [64, 64],
  ])('refuses to send a signature with period %i and phase %i', async (period, phase) => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    h.tx.era.asMortalEra = { period: { toNumber: () => period }, phase: { toNumber: () => phase } };
    await expect(h.executor.execute(h.bot, buy)).rejects.toThrow('bots.errors.intent');
    expect(h.storage.markSigned).not.toHaveBeenCalled();
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.ledger.orders[0].unbroadcast).toBe(true);
    expect(h.ledger.bots[0].status).toBe('attention');
  });

  it('ends the session of a plain bot when the fresh minimum is below the signed one', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    const quote = h.agent.quoteSwap.bind(h.agent);
    vi.spyOn(h.agent, 'quoteSwap').mockImplementationOnce(async (request) => ({
      ...(await quote(request)),
      amountOut: '1.99',
      minMaxCodec: '1890500000000000000',
    }));
    // It would try again at every evaluation, unlike a Smart bot with one attempt per hourly close.
    await expect(h.executor.execute(h.bot, buy)).rejects.toThrow('bots.errors.policy');
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.ledger.orders).toHaveLength(1);
    expect(h.ledger.orders[0]).toMatchObject({ status: 'failed', unbroadcast: true, actualFeeCodec: '0' });
    expect(h.ledger.bots[0]).toMatchObject({ status: 'attention', portfolio: h.bot.portfolio });
    // The release logs that the order ended, and the flag puts its reason above it.
    expect(h.ledger.bots[0].activity).toMatchObject([
      { kind: 'error', message: 'bots.errors.policy' },
      { id: h.ledger.orders[0].id, kind: 'hold', message: 'bots.events.sessionPaused' },
    ]);
    expect(h.lock).toHaveBeenCalledTimes(1);
    await expect(h.executor.execute(h.bot, buy)).rejects.toThrow('bots.errors.session');
    expect(h.ledger.orders).toHaveLength(1);
  });

  describe('while a finality hint is being verified', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());
    const hint = (hash = `0x${'2'.repeat(64)}`) => ({
      status: { isFinalized: true, asFinalized: { toHex: () => hash } },
    });
    type Send = Parameters<Harness['tx']['send']>[0];
    /** Broadcast, and give the hint one second before the wait ends. Its receipt read stays open. */
    const verifying = async () => {
      const h = liveHarness();
      await h.executor.authorize(h.bot, 'password');
      const unsubscribe = vi.fn();
      const subscription = later<typeof unsubscribe>();
      let notify!: Send;
      h.tx.send.mockImplementationOnce((callback) => {
        notify = callback;
        return subscription.promise;
      });
      const receipt = later<Awaited<ReturnType<Harness['overrides']['receipt']>>>();
      vi.mocked(h.overrides.receipt).mockReturnValueOnce(receipt.promise);
      const ended = vi.fn();
      const running = h.executor.execute(h.bot, buy).then(
        () => ended('resolved'),
        (error: Error) => ended(error.message)
      );
      await vi.waitFor(() => expect(h.tx.send).toHaveBeenCalled());
      await vi.advanceTimersByTimeAsync(BOT_FINALITY_WAIT_MS - 1000);
      notify(hint());
      await vi.advanceTimersByTimeAsync(0);
      expect(h.overrides.receipt).toHaveBeenCalledTimes(1);
      return {
        ...h,
        notify: (event = hint()) => notify(event as Parameters<Send>[0]),
        receipt,
        subscription,
        unsubscribe,
        ended,
        running,
      };
    };

    type Verifying = Awaited<ReturnType<typeof verifying>>;

    it('waits for the ledger write when the 90 s pass meanwhile', async () => {
      const h = await verifying();
      h.subscription.resolve(h.unsubscribe);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(h.ended).not.toHaveBeenCalled();
      expect(h.unsubscribe).not.toHaveBeenCalled();
      const settle = vi.mocked(h.storage.settle).getMockImplementation()!;
      const write = later<void>();
      vi.mocked(h.storage.settle).mockImplementationOnce(async (...args) => {
        await write.promise;
        await settle(...args);
      });
      h.receipt.resolve(confirmed(h.ledger.orders[0]));
      await vi.advanceTimersByTimeAsync(0);
      expect(h.storage.settle).toHaveBeenCalledTimes(1);
      expect(h.ended).not.toHaveBeenCalled();
      write.resolve();
      await h.running;
      expect(h.ended).toHaveBeenCalledWith('resolved');
      expect(h.unsubscribe).toHaveBeenCalledOnce();
      expect(h.ledger.orders[0].status).toBe('confirmed');
      expect(h.ledger.bots[0]).toMatchObject({ status: 'running', portfolio: { trades: 1 } });
      expect(h.lock).not.toHaveBeenCalled();
    });

    it.each(['nothing found', 'read limit reached'] as const)('ends as pending after the 90 s with %s', async (end) => {
      const h = await verifying();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(h.ended).not.toHaveBeenCalled();
      if (end === 'nothing found') h.receipt.resolve(null);
      else h.receipt.reject(new Error('bots.errors.pending'));
      await h.running;
      expect(h.ended).toHaveBeenCalledWith('resolved');
      expectWaiting(h);
      // Every later hint is ignored: `execute` has returned, so only `reconcile` may write.
      h.notify();
      h.notify(hint('0x12'));
      await vi.advanceTimersByTimeAsync(0);
      expect(h.overrides.receipt).toHaveBeenCalledTimes(1);
      expect(h.storage.settle).not.toHaveBeenCalled();
      expectWaiting(h);
    });

    it('writes nothing for a hint that arrives after the wait ended', async () => {
      const h = liveHarness();
      await h.executor.authorize(h.bot, 'password');
      let notify!: Send;
      h.tx.send.mockImplementationOnce(async (callback) => {
        notify = callback;
        return vi.fn();
      });
      const running = h.executor.execute(h.bot, buy);
      await vi.waitFor(() => expect(h.tx.send).toHaveBeenCalled());
      await vi.advanceTimersByTimeAsync(BOT_FINALITY_WAIT_MS);
      await running;
      notify(hint() as Parameters<Send>[0]);
      await vi.advanceTimersByTimeAsync(0);
      expect(h.overrides.receipt).not.toHaveBeenCalled();
      expect(h.storage.settle).not.toHaveBeenCalled();
      expectWaiting(h);
    });

    it('ignores every further hint until the first one is judged', async () => {
      const h = await verifying();
      h.notify();
      h.notify(hint('0x12'));
      await vi.advanceTimersByTimeAsync(0);
      expect(h.ended).not.toHaveBeenCalled();
      expect(h.overrides.receipt).toHaveBeenCalledTimes(1);
      h.receipt.resolve(confirmed(h.ledger.orders[0]));
      await h.running;
      expect(h.ended).toHaveBeenCalledWith('resolved');
      expect(h.storage.settle).toHaveBeenCalledTimes(1);
      expect(h.ledger.bots[0].portfolio.trades).toBe(1);
    });

    it('still ends the session when the receipt contradicts the order after the 90 s', async () => {
      const h = await verifying();
      await vi.advanceTimersByTimeAsync(20_000);
      h.receipt.reject(new Error('bots.errors.receipt'));
      await h.running;
      expect(h.ended).toHaveBeenCalledWith('bots.errors.receipt');
      expect(h.ledger.orders[0].status).toBe('submitted');
      expect(h.ledger.bots[0].status).toBe('attention');
      expect(h.lock).toHaveBeenCalledTimes(1);
    });

    it('keeps a settlement that was booked although the send failed', async () => {
      const h = await verifying();
      h.subscription.reject(new Error('send failed'));
      await vi.advanceTimersByTimeAsync(5000);
      expect(h.ended).not.toHaveBeenCalled();
      h.receipt.resolve(confirmed(h.ledger.orders[0]));
      await h.running;
      expect(h.ended).toHaveBeenCalledExactlyOnceWith('resolved');
      expect(h.ledger.orders[0].status).toBe('confirmed');
      expect(h.ledger.bots[0]).toMatchObject({ status: 'running', portfolio: { trades: 1 } });
      expect(loggedErrors(h)).toEqual([]);
      expect(h.storage.flagBot).not.toHaveBeenCalled();
      expect(h.lock).not.toHaveBeenCalled();
      expect(h.tx.send).toHaveBeenCalledOnce();
    });

    it.each([
      ['found nothing', (h: Verifying) => h.receipt.resolve(null), 'bots.errors.pending'],
      ['got no answer', (h: Verifying) => h.receipt.reject(new Error('bots.errors.network')), 'bots.errors.pending'],
      [
        'met a contradiction',
        (h: Verifying) => h.receipt.reject(new Error('bots.errors.receipt')),
        'bots.errors.receipt',
      ],
    ] as const)('reports a failed send only after the verification %s', async (_name, end, reason) => {
      const h = await verifying();
      h.subscription.reject(new Error('send failed'));
      await vi.advanceTimersByTimeAsync(5000);
      expect(h.ended).not.toHaveBeenCalled();
      end(h);
      await h.running;
      expect(h.ended).toHaveBeenCalledExactlyOnceWith(reason);
      expect(h.ledger.orders[0].status).toBe('submitted');
      expect(h.ledger.bots[0]).toMatchObject({ status: 'attention', portfolio: { trades: 0 } });
      expect(loggedErrors(h)).toEqual([reason]);
      expect(h.lock).toHaveBeenCalledOnce();
    });

    it('reports a failed send when the ledger could not store the receipt either', async () => {
      const h = await verifying();
      h.subscription.reject(new Error('send failed'));
      await vi.advanceTimersByTimeAsync(0);
      vi.mocked(h.storage.settle).mockRejectedValueOnce(new Error('bots.errors.storage'));
      h.receipt.resolve(confirmed(h.ledger.orders[0]));
      await h.running;
      expect(h.ended).toHaveBeenCalledExactlyOnceWith('bots.errors.pending');
      expect(h.ledger.orders[0].status).toBe('submitted');
      expect(h.ledger.bots[0]).toMatchObject({ status: 'attention', portfolio: { trades: 0 } });
      expect(loggedErrors(h)).toEqual(['bots.errors.pending']);
    });

    it('asks the ledger again when nothing was found and the send failed', async () => {
      const h = await verifying();
      h.subscription.reject(new Error('send failed'));
      await vi.advanceTimersByTimeAsync(0);
      // Another tab found the order while this one read an older state of the chain.
      settleOrder(h.ledger, h.ledger.orders[0].id, confirmed(h.ledger.orders[0]));
      h.receipt.resolve(null);
      await h.running;
      expect(h.ended).toHaveBeenCalledExactlyOnceWith('resolved');
      expect(h.ledger.bots[0]).toMatchObject({ status: 'running', portfolio: { trades: 1 } });
      expect(h.lock).not.toHaveBeenCalled();
    });

    it.each(['still open', 'booked elsewhere'] as const)(
      'waits for the ledger read of a refusal that follows a verification, with the order %s',
      async (state) => {
        const h = await verifying();
        h.subscription.reject(new Error('send failed'));
        await vi.advanceTimersByTimeAsync(0);
        const read = later<BotOrder[]>();
        vi.mocked(h.storage.listOrders).mockReturnValueOnce(read.promise);
        h.receipt.resolve(null);
        await vi.advanceTimersByTimeAsync(5000);
        expect(h.ended).not.toHaveBeenCalled();
        if (state === 'booked elsewhere') settleOrder(h.ledger, h.ledger.orders[0].id, confirmed(h.ledger.orders[0]));
        read.resolve(clone(h.ledger.orders));
        await h.running;
        expect(h.ended).toHaveBeenCalledExactlyOnceWith(state === 'still open' ? 'bots.errors.pending' : 'resolved');
        expect(h.ledger.bots[0].status).toBe(state === 'still open' ? 'attention' : 'running');
      }
    );

    it('reports a refusal that follows a verification although the read that judges it never answers', async () => {
      const h = await verifying();
      h.subscription.reject(new Error('send failed'));
      await vi.advanceTimersByTimeAsync(20_000);
      const list = vi.mocked(h.storage.listOrders);
      list.mockClear();
      list.mockReturnValueOnce(new Promise(() => undefined));
      // The time of the read begins with the read, not with the refusal.
      h.receipt.resolve(null);
      await vi.advanceTimersByTimeAsync(LEDGER_READ_MS - 1);
      expect(list).toHaveBeenCalledOnce();
      expect(h.ended).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(h.ended).toHaveBeenCalledExactlyOnceWith('bots.errors.pending');
      expect(h.ledger.orders[0].status).toBe('submitted');
      expect(h.ledger.bots[0]).toMatchObject({ status: 'attention', portfolio: { trades: 0 } });
      expect(h.storage.settle).not.toHaveBeenCalled();
    });

    it('starts no verification for a hint that arrives after the send failed', async () => {
      const h = liveHarness();
      await h.executor.authorize(h.bot, 'password');
      let notify!: Send;
      h.tx.send.mockImplementationOnce((callback) => {
        notify = callback;
        return Promise.reject(new Error('send failed'));
      });
      const read = later<BotOrder[]>();
      const list = vi.mocked(h.storage.listOrders);
      vi.mocked(h.storage.markSubmitted).mockImplementationOnce(async (id) => {
        h.ledger.orders.find((item) => item.id === id)!.status = 'submitted';
        list.mockClear();
        list.mockReturnValueOnce(read.promise);
      });
      const ended = h.executor.execute(h.bot, buy).catch((error: unknown) => error);
      await vi.waitFor(() => expect(list).toHaveBeenCalledOnce());
      notify(hint() as Parameters<Send>[0]);
      read.resolve(clone(h.ledger.orders));
      expect(await ended).toEqual(new BotFlagged('bots.errors.pending', true));
      expect(h.overrides.receipt).not.toHaveBeenCalled();
      expect(h.storage.settle).not.toHaveBeenCalled();
      expect(h.ledger.orders[0].status).toBe('submitted');
    });

    it.each(['the receipt is booked', 'the 90 s are over', 'the receipt contradicts the order'] as const)(
      'ends the wait when %s although the subscription cannot be closed',
      async (end) => {
        const h = await verifying();
        h.unsubscribe.mockImplementation(() => {
          throw new Error('not connected');
        });
        h.subscription.resolve(h.unsubscribe);
        await vi.advanceTimersByTimeAsync(0);
        if (end === 'the receipt is booked') h.receipt.resolve(confirmed(h.ledger.orders[0]));
        if (end === 'the 90 s are over') h.receipt.resolve(null);
        if (end === 'the receipt contradicts the order') h.receipt.reject(new Error('bots.errors.receipt'));
        await vi.advanceTimersByTimeAsync(0);
        expect(h.unsubscribe).toHaveBeenCalledOnce();
        expect(h.ended).toHaveBeenCalledExactlyOnceWith(
          end === 'the receipt contradicts the order' ? 'bots.errors.receipt' : 'resolved'
        );
        expect(h.ledger.orders[0].status).toBe(end === 'the receipt is booked' ? 'confirmed' : 'submitted');
      }
    );

    it('closes a subscription that arrives after the wait, and ignores that this fails', async () => {
      const unhandled = vi.fn();
      process.on('unhandledRejection', unhandled);
      try {
        const h = await verifying();
        h.receipt.resolve(confirmed(h.ledger.orders[0]));
        await h.running;
        h.unsubscribe.mockImplementation(() => {
          throw new Error('not connected');
        });
        h.subscription.resolve(h.unsubscribe);
        vi.useRealTimers();
        // Node reports a rejection that nobody handled after the current task.
        await new Promise((resolve) => setTimeout(resolve, 5));
        expect(h.unsubscribe).toHaveBeenCalledOnce();
        expect(unhandled).not.toHaveBeenCalled();
        expect(h.ended).toHaveBeenCalledExactlyOnceWith('resolved');
        expect(h.ledger.orders[0].status).toBe('confirmed');
      } finally {
        process.off('unhandledRejection', unhandled);
      }
    });
  });

  describe('a send that is refused right before the 90 s are over', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    /** Refuse the send 100 ms before the wait ends, and keep the ledger read that judges it open. */
    const refused = async () => {
      const h = liveHarness();
      await h.executor.authorize(h.bot, 'password');
      const sending = later<() => void>();
      h.tx.send.mockImplementationOnce(() => sending.promise as never);
      const ended = vi.fn();
      const running = h.executor.execute(h.bot, buy).then(
        () => ended('resolved'),
        (error: Error) => ended(error.message)
      );
      await vi.waitFor(() => expect(h.tx.send).toHaveBeenCalled());
      await vi.advanceTimersByTimeAsync(BOT_FINALITY_WAIT_MS - 100);
      const read = later<BotOrder[]>();
      const list = vi.mocked(h.storage.listOrders);
      list.mockClear();
      list.mockReturnValueOnce(read.promise);
      sending.reject(new Error('1010: Invalid Transaction'));
      await vi.advanceTimersByTimeAsync(0);
      expect(list).toHaveBeenCalledOnce();
      // The 90 s pass while the ledger is still being read.
      await vi.advanceTimersByTimeAsync(5000);
      expect(h.storage.flagBot).not.toHaveBeenCalled();
      return { ...h, read, ended, running };
    };
    type Refused = Awaited<ReturnType<typeof refused>>;

    it.each([
      ['shows the order still open', (h: Refused) => h.read.resolve(clone(h.ledger.orders))],
      ['fails', (h: Refused) => h.read.reject(new Error('bots.errors.storage'))],
      ['answers something that cannot be judged', (h: Refused) => h.read.resolve([null] as never)],
    ])('reports the refusal when the read %s', async (_name, answer) => {
      const h = await refused();
      expect(h.ended).not.toHaveBeenCalled();
      answer(h);
      await h.running;
      expect(h.ended).toHaveBeenCalledExactlyOnceWith('bots.errors.pending');
      // The order may be on its way all the same: it keeps its reservation, and the ledger says why the run ended.
      expect(h.ledger.orders[0].status).toBe('submitted');
      expect(h.ledger.bots[0].status).toBe('attention');
      expect(loggedErrors(h)).toEqual(['bots.errors.pending']);
      expect(h.lock).toHaveBeenCalledOnce();
      expect(h.tx.send).toHaveBeenCalledOnce();
    });

    it('still ends as pending after the 90 s when the send was neither refused nor finalized', async () => {
      const h = liveHarness();
      await h.executor.authorize(h.bot, 'password');
      h.tx.send.mockImplementationOnce(async () => vi.fn());
      const ended = vi.fn();
      void h.executor.execute(h.bot, buy).then(() => ended('resolved'), ended);
      await vi.waitFor(() => expect(h.tx.send).toHaveBeenCalled());
      await vi.advanceTimersByTimeAsync(BOT_FINALITY_WAIT_MS - 1000);
      expect(ended).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1000);
      expect(ended).toHaveBeenCalledExactlyOnceWith('resolved');
      expectWaiting(h);
    });

    it('keeps the run when the read shows that the order was booked elsewhere', async () => {
      const h = await refused();
      expect(h.ended).not.toHaveBeenCalled();
      settleOrder(h.ledger, h.ledger.orders[0].id, confirmed(h.ledger.orders[0]));
      h.read.resolve(clone(h.ledger.orders));
      await h.running;
      expect(h.ended).toHaveBeenCalledExactlyOnceWith('resolved');
      expect(h.ledger.bots[0]).toMatchObject({ status: 'running', portfolio: { trades: 1 } });
      expect(h.storage.flagBot).not.toHaveBeenCalled();
      expect(h.lock).not.toHaveBeenCalled();
    });

    /** `refused` has used up half of the time that the judging read has. */
    const REST_MS = LEDGER_READ_MS - 5000;

    it('settles by an answer that comes just before the read runs out of time', async () => {
      const h = await refused();
      await vi.advanceTimersByTimeAsync(REST_MS - 1);
      expect(h.ended).not.toHaveBeenCalled();
      settleOrder(h.ledger, h.ledger.orders[0].id, confirmed(h.ledger.orders[0]));
      h.read.resolve(clone(h.ledger.orders));
      await h.running;
      expect(h.ended).toHaveBeenCalledExactlyOnceWith('resolved');
      // Only the watchdog and the end of the session are left.
      expect(vi.getTimerCount()).toBe(2);
      await vi.advanceTimersByTimeAsync(LEDGER_READ_MS);
      expect(h.ledger.bots[0]).toMatchObject({ status: 'running', portfolio: { trades: 1 } });
      expect(h.storage.flagBot).not.toHaveBeenCalled();
      expect(h.lock).not.toHaveBeenCalled();
    });

    it('reports the refusal when the judging read never answers, and the account goes on', async () => {
      const h = await refused();
      h.storage.cancelUnbroadcastSubmitted = vi.fn();
      await vi.advanceTimersByTimeAsync(REST_MS - 1);
      expect(h.ended).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(h.ended).toHaveBeenCalledExactlyOnceWith('bots.errors.pending');
      expect(h.ledger.orders[0].status).toBe('submitted');
      expect(h.ledger.bots[0]).toMatchObject({ status: 'attention', portfolio: { trades: 0 } });
      expect(loggedErrors(h)).toEqual(['bots.errors.pending']);
      expect(h.storage.settle).not.toHaveBeenCalled();
      expect(h.storage.cancelUnbroadcastSubmitted).not.toHaveBeenCalled();
      expect(h.lock).toHaveBeenCalledOnce();
      // The next step of the account is not stuck behind this order.
      vi.mocked(h.overrides.receipt).mockResolvedValueOnce(confirmed(h.ledger.orders[0]));
      const checked = vi.fn();
      void h.executor.reconcile(h.ledger.bots[0]).then(checked);
      await vi.advanceTimersByTimeAsync(0);
      expect(checked).toHaveBeenCalledOnce();
      expect(h.ledger.orders[0].status).toBe('confirmed');
    });

    it.each([
      ['shows the order as booked', (h: Refused) => h.read.resolve(clone(h.ledger.orders))],
      ['fails', (h: Refused) => h.read.reject(new Error('bots.errors.storage'))],
      ['cannot be judged', (h: Refused) => h.read.resolve([null] as never)],
    ])('does nothing with an answer that comes too late and %s', async (_name, answer) => {
      const unhandled = vi.fn();
      process.on('unhandledRejection', unhandled);
      try {
        const h = await refused();
        await vi.advanceTimersByTimeAsync(REST_MS);
        expect(h.ended).toHaveBeenCalledExactlyOnceWith('bots.errors.pending');
        settleOrder(h.ledger, h.ledger.orders[0].id, confirmed(h.ledger.orders[0]));
        const before = clone(h.ledger);
        const writes = [h.storage.flagBot!, h.storage.saveBot, h.storage.settle].map((write) => vi.mocked(write));
        for (const write of writes) write.mockClear();
        answer(h);
        await vi.advanceTimersByTimeAsync(LEDGER_READ_MS);
        vi.useRealTimers();
        // Node reports a rejection that nobody handled after the current task.
        await new Promise((resolve) => setTimeout(resolve, 5));
        expect(unhandled).not.toHaveBeenCalled();
        expect(h.ended).toHaveBeenCalledOnce();
        for (const write of writes) expect(write).not.toHaveBeenCalled();
        expect(h.ledger).toEqual(before);
      } finally {
        process.off('unhandledRejection', unhandled);
      }
    });

    it('leaves no failure of the judgment unhandled', async () => {
      const unhandled = vi.fn();
      process.on('unhandledRejection', unhandled);
      try {
        const h = await refused();
        h.read.resolve([null] as never);
        await vi.advanceTimersByTimeAsync(0);
        vi.useRealTimers();
        // Node reports a rejection that nobody handled after the current task.
        await new Promise((resolve) => setTimeout(resolve, 5));
        expect(unhandled).not.toHaveBeenCalled();
        expect(h.ended).toHaveBeenCalledExactlyOnceWith('bots.errors.pending');
      } finally {
        process.off('unhandledRejection', unhandled);
      }
    });
  });

  it('settles an order that becomes final after the 90 s wait and trades on in the same session', async () => {
    vi.useFakeTimers();
    try {
      const h = liveHarness();
      await h.executor.authorize(h.bot, 'password');
      const unsubscribe = vi.fn();
      h.tx.send.mockImplementationOnce(async () => unsubscribe);
      const running = h.executor.execute(h.bot, buy);
      await vi.waitFor(() => expect(h.tx.send).toHaveBeenCalled());
      await vi.advanceTimersByTimeAsync(BOT_FINALITY_WAIT_MS - 1000);
      expect(unsubscribe).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1000);
      await running;
      expect(unsubscribe).toHaveBeenCalledOnce();
      expectWaiting(h);
      // Not found yet, and the era is not over: nothing changes.
      await h.executor.reconcile(h.bot);
      expectWaiting(h);
      vi.mocked(h.overrides.receipt).mockResolvedValueOnce(confirmed(h.ledger.orders[0]));
      await h.executor.reconcile(h.bot);
      expect(h.ledger.orders[0].status).toBe('confirmed');
      expect(h.ledger.bots[0]).toMatchObject({ status: 'running', portfolio: { trades: 1 } });
      h.tx.hash.toHex = () => `0x${'3'.repeat(64)}`;
      await h.executor.execute(h.bot, buy);
      expect(h.ledger.orders[1].status).toBe('confirmed');
      expect(h.overrides.signer).toHaveBeenCalledTimes(1);
      expect(h.lock).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    'no receipt yet',
    'receipt read timed out',
    'receipt read without an answer',
    'receipt read after the connection changed',
    'malformed hash',
    'missing hash',
  ] as const)('keeps waiting on a finality hint with %s', async (hint) => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    if (hint === 'no receipt yet') vi.mocked(h.overrides.receipt).mockResolvedValueOnce(null);
    if (hint === 'receipt read timed out')
      vi.mocked(h.overrides.receipt).mockRejectedValueOnce(new Error('bots.errors.pending'));
    if (hint === 'receipt read without an answer')
      vi.mocked(h.overrides.receipt).mockRejectedValueOnce(new Error('bots.errors.network'));
    if (hint === 'receipt read after the connection changed')
      vi.mocked(h.overrides.receipt).mockRejectedValueOnce(new Error('bots.errors.session'));
    if (hint === 'malformed hash' || hint === 'missing hash')
      h.tx.send.mockImplementationOnce(async (callback) => {
        callback({
          status: { isFinalized: true, asFinalized: hint === 'malformed hash' ? { toHex: () => '0x12' } : undefined },
        });
        return vi.fn();
      });
    await h.executor.execute(h.bot, buy);
    expectWaiting(h);
    expect(h.storage.settle).not.toHaveBeenCalled();
  });

  it.each(['send', 'receipt', 'settle', 'settle pending', 'settle network', 'settle session'] as const)(
    'still ends the session when %s fails after the broadcast',
    async (step) => {
      const h = liveHarness();
      await h.executor.authorize(h.bot, 'password');
      const [, key = 'receipt'] = step.split(' ');
      const failure = new Error(`bots.errors.${key}`);
      if (step === 'send') h.tx.send.mockRejectedValueOnce(failure);
      else if (step === 'receipt') vi.mocked(h.overrides.receipt).mockRejectedValueOnce(failure);
      else vi.mocked(h.storage.settle).mockRejectedValueOnce(failure);
      // A refused send says nothing about the order itself, so the reason is the order that stays open.
      const reason = step === 'send' ? 'bots.errors.pending' : failure.message;
      const failed = await h.executor.execute(h.bot, buy).catch((error: unknown) => error);
      expect(failed).toEqual(new BotFlagged(reason, true));
      expect(h.ledger.orders[0].status).toBe('submitted');
      expect(h.ledger.bots[0].status).toBe('attention');
      expect(loggedErrors(h)).toEqual([reason]);
      expect(h.ledger.bots[0].portfolio).toEqual(h.bot.portfolio);
      expect(h.lock).toHaveBeenCalledTimes(1);
    }
  );

  it('leaves a verified receipt that the ledger could not store to the next check', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    vi.mocked(h.storage.settle).mockRejectedValueOnce(new Error('bots.errors.storage'));
    await expect(h.executor.execute(h.bot, buy)).resolves.toBeUndefined();
    expect(h.storage.settle).toHaveBeenCalledOnce();
    expect(h.storage.flagBot).not.toHaveBeenCalled();
    expectWaiting(h);
    vi.mocked(h.overrides.receipt).mockResolvedValueOnce(confirmed(h.ledger.orders[0]));
    await h.executor.reconcile(h.bot);
    expect(h.ledger.orders[0].status).toBe('confirmed');
    expect(h.ledger.bots[0]).toMatchObject({ status: 'running', portfolio: { trades: 1 } });
    expect(h.lock).not.toHaveBeenCalled();
    expect(h.tx.send).toHaveBeenCalledOnce();
  });

  it.each([
    ['cannot be read', (h: Harness) => vi.mocked(h.storage.listOrders).mockRejectedValueOnce(new Error('gone'))],
    ['has another hash', (h: Harness) => void (h.ledger.orders[0].txHash = `0x${'9'.repeat(64)}`)],
    ['is missing', (h: Harness) => void (h.ledger.orders = [])],
  ] as const)('ends the session after such a failure when the stored order %s', async (_name, change) => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    vi.mocked(h.storage.settle).mockImplementationOnce(async () => {
      change(h);
      throw new Error('bots.errors.storage');
    });
    const failed = await h.executor.execute(h.bot, buy).catch((error: unknown) => error);
    expect(failed).toEqual(new BotFlagged('bots.errors.storage', true));
    expect(h.ledger.bots[0].status).toBe('attention');
    expect(loggedErrors(h)).toEqual(['bots.errors.storage']);
    expect(h.lock).toHaveBeenCalledOnce();
  });

  it('reports such a failure itself when another tab finished the order just before', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    vi.mocked(h.storage.settle).mockImplementationOnce(async (id, receipt) => {
      settleOrder(h.ledger, id, receipt);
      throw new Error('bots.errors.storage');
    });
    const failed = await h.executor.execute(h.bot, buy).catch((error: unknown) => error);
    expect(failed).toEqual(new Error('bots.errors.storage'));
    expect(failed).not.toBeInstanceOf(BotFlagged);
    expect(h.ledger.orders[0].status).toBe('confirmed');
    expect(loggedErrors(h)).toEqual([]);
    expect(h.lock).toHaveBeenCalledOnce();
  });

  it('releases an expired order through reconcile and trades on in the same session', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    vi.mocked(h.overrides.receipt).mockResolvedValueOnce(null);
    await h.executor.execute(h.bot, buy);
    expectWaiting(h);
    const expired = { finalizedBlock: 106, scannedFrom: 1, scannedThrough: 106 };
    const result = { success: false, outputCodec: '0', actualFeeCodec: '0', expired };
    // One block short of the window is no proof, whoever supplies it.
    vi.mocked(h.overrides.receipt).mockResolvedValueOnce({
      ...result,
      expired: { ...expired, finalizedBlock: 105, scannedThrough: 105 },
    });
    await expect(h.executor.reconcile(h.bot)).rejects.toThrow('bots.errors.receipt');
    expectWaiting(h);
    vi.mocked(h.overrides.receipt).mockResolvedValueOnce(result);
    await h.executor.reconcile(h.bot);
    expect(h.ledger.orders[0]).toMatchObject({ status: 'failed', expired, actualFeeCodec: '0' });
    expect(h.ledger.bots[0]).toMatchObject({ status: 'running', portfolio: h.bot.portfolio });
    h.tx.hash.toHex = () => `0x${'3'.repeat(64)}`;
    await h.executor.execute(h.bot, buy);
    expect(h.ledger.orders[1].status).toBe('confirmed');
    expect(h.lock).not.toHaveBeenCalled();
  });
});

describe('scoped live execution', () => {
  it('reserves and accounts for the exact prepared fee when the cached generic fee is too low', async () => {
    const h = liveHarness();
    h.wallet.networkFees.Swap = '1';
    await h.executor.authorize(h.bot, 'password');
    await h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' });
    expect(h.preparePaymentInfo).toHaveBeenCalledWith(h.bot.account);
    expect(h.tx.paymentInfo).toHaveBeenCalledWith(h.bot.account);
    expect(h.tx.paymentInfo).toHaveBeenCalledTimes(2);
    expect(h.storage.reserve).toHaveBeenCalledWith(
      expect.objectContaining({ feeCodec: '100000000000000000' }),
      expect.any(Object)
    );
    expect(h.tx.send).toHaveBeenCalledOnce();
    expect(h.ledger.bots[0].portfolio.feesPaidCodec).toBe('100000000000000000');
  });
  it.each(['over ceiling', 'zero'] as const)('does not broadcast when the signed fee is %s', async (caseName) => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    h.tx.paymentInfo
      .mockResolvedValueOnce({ partialFee: { toString: () => '100000000000000000' } })
      .mockResolvedValueOnce({ partialFee: { toString: () => (caseName === 'zero' ? '0' : '1100000000000000000') } });
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
      'bots.errors.feeBudget'
    );
    expect(h.tx.paymentInfo).toHaveBeenCalledTimes(2);
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.ledger.orders[0].status).toBe('failed');
    expect(h.ledger.orders[0].unbroadcast).toBe(true);
    expect(h.ledger.bots[0].portfolio.feesPaidCodec).toBe('0');
  });
  it('prices the signed envelope rather than trusting the cheaper prepared call', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    const signedPaymentInfo = vi.fn(async () => ({ partialFee: { toString: () => '1100000000000000000' } }));
    const signedSend = vi.fn();
    const signed = { ...h.tx, toHex: () => '0x123456', paymentInfo: signedPaymentInfo, send: signedSend };
    h.sign.mockResolvedValueOnce(signed);
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
      'bots.errors.feeBudget'
    );
    expect(h.tx.paymentInfo).toHaveBeenCalledOnce();
    expect(signedPaymentInfo).toHaveBeenCalledOnce();
    expect(signedSend).not.toHaveBeenCalled();
    expect(h.ledger.orders[0].unbroadcast).toBe(true);
  });
  it('rechecks the session after an awaited signed-fee estimate', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    h.tx.paymentInfo
      .mockResolvedValueOnce({ partialFee: { toString: () => '100000000000000000' } })
      .mockImplementationOnce(async () => {
        h.settings.blockNumber = 1_000;
        return { partialFee: { toString: () => '100000000000000000' } };
      });
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow();
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.ledger.orders[0].unbroadcast).toBe(true);
  });

  /** 110 peak and 5% drawdown leave a 104.5 floor, independently of the opening 100 value. */
  function withDrawdown(h: ReturnType<typeof liveHarness>, input = '103.6') {
    h.bot.portfolio.holdings['0xin'] = toCodec(input, 18);
    h.bot.portfolio.initial = clone(h.bot.portfolio.holdings);
    h.bot.goal = {
      title: 'Grow the allocation',
      targetReturnPercent: '20',
      maxLossPercent: '5',
      durationMs: 3_600_000,
      lossMetric: 'drawdown',
    };
    const latest = new FPNumber(input, 36).add(new FPNumber('1', 36)).toString();
    h.bot.goalState = {
      startedAt: Date.now(),
      baselineValue: '100',
      peakValue: '110',
      lastValue: latest,
      returnPercent: new FPNumber(latest, 36).sub(new FPNumber('100', 36)).toString(),
      outcome: 'active',
    };
    h.ledger.bots[0] = clone(h.bot);
  }

  it.each(['103.6', '103.65'])(
    'rejects projected loss at or below the floor before reserving or signing (%s)',
    async (input) => {
      const h = liveHarness();
      withDrawdown(h, input);
      const portfolio = clone(h.bot.portfolio);
      await h.executor.authorize(h.bot, 'password');
      await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
        'bots.errors.goalTradeCost'
      );
      expect(h.storage.reserve).not.toHaveBeenCalled();
      expect(h.sign).not.toHaveBeenCalled();
      expect(h.tx.send).not.toHaveBeenCalled();
      expect(h.ledger.bots[0].portfolio).toEqual(portfolio);
      expect(h.ledger.bots[0].goalState).toEqual(h.bot.goalState);
    }
  );

  it('admits a representable unit above the floor and retains finalized receipt accounting', async () => {
    const h = liveHarness();
    withDrawdown(h, '103.650000000000000001');
    await h.executor.authorize(h.bot, 'password');
    await h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' });
    expect(h.tx.send).toHaveBeenCalledOnce();
    expect(h.ledger.bots[0].portfolio).toMatchObject({ trades: 1, feesPaidCodec: '100000000000000000' });
    expect(h.ledger.bots[0].portfolio.holdings['0xout']).toBe('2000000000000000000');
    expect(h.overrides.market).toHaveBeenCalledTimes(2);
  });

  it('rejects unaffordable failure fees even when successful minimum output would increase value', async () => {
    const h = liveHarness();
    withDrawdown(h);
    vi.mocked(h.overrides.market).mockImplementation(async () => ({
      timestamp: Date.now(),
      close: '2',
      feeClose: '1',
    }));
    await h.executor.authorize(h.bot, 'password');
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
      'bots.errors.goalTradeCost'
    );
    expect(h.storage.reserve).not.toHaveBeenCalled();
    expect(h.sign).not.toHaveBeenCalled();
  });

  it.each(['before-sign', 'wallet-prompt', 'before-broadcast'])(
    'rejects a higher durable peak during %s without broadcasting or charging fees',
    async (phase) => {
      const h = liveHarness();
      withDrawdown(h, '103.8');
      await h.executor.authorize(h.bot, 'password');
      const portfolio = clone(h.ledger.bots[0].portfolio);
      const increasePeak = () => {
        h.ledger.bots[0].goalState!.peakValue = '110.2';
      };
      if (phase === 'before-sign')
        vi.mocked(h.overrides.block).mockImplementationOnce(async () => {
          increasePeak();
          return 42;
        });
      if (phase === 'wallet-prompt')
        h.sign.mockImplementationOnce(async () => {
          increasePeak();
          return h.tx;
        });
      if (phase === 'before-broadcast')
        vi.mocked(h.storage.markSubmitted).mockImplementationOnce(async () => {
          increasePeak();
        });
      await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
        'bots.errors.goalTradeCost'
      );
      expect(h.sign).toHaveBeenCalledTimes(phase === 'before-sign' ? 0 : 1);
      expect(h.tx.send).not.toHaveBeenCalled();
      expect(h.ledger.bots[0].portfolio).toEqual(portfolio);
      expect(h.ledger.bots[0].goalState).toMatchObject({ peakValue: '110.2', outcome: 'active', lastValue: '104.8' });
      expect(h.ledger.orders[0].status).toBe('failed');
    }
  );

  it('persists a real market loss during a wallet prompt without inventing a trade', async () => {
    const h = liveHarness();
    withDrawdown(h, '103.8');
    await h.executor.authorize(h.bot, 'password');
    h.sign.mockImplementationOnce(async () => {
      vi.mocked(h.overrides.market).mockImplementation(async () => ({
        timestamp: Date.now(),
        close: '0.5',
        feeClose: '0.5',
      }));
      return h.tx;
    });
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
      'bots.errors.goalComplete'
    );
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.ledger.bots[0]).toMatchObject({
      status: 'paused',
      goalState: { outcome: 'loss', lastValue: '104.3', peakValue: '110' },
    });
    expect(h.ledger.bots[0].portfolio).toEqual(h.bot.portfolio);
  });

  it('rejects stale admission prices before reservation', async () => {
    const h = liveHarness();
    withDrawdown(h, '103.8');
    vi.mocked(h.overrides.market).mockImplementation(async () => ({
      timestamp: Date.now() - 5_000,
      close: '0.5',
      feeClose: '1',
    }));
    await h.executor.authorize(h.bot, 'password');
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
      'bots.errors.stale'
    );
    expect(h.storage.reserve).not.toHaveBeenCalled();
    expect(h.sign).not.toHaveBeenCalled();
  });

  it.each([undefined, 'baseline'] as const)(
    'preserves legacy %s goals without additional market admission calls',
    async (lossMetric) => {
      const h = liveHarness();
      withDrawdown(h);
      h.bot.goal!.lossMetric = lossMetric;
      delete h.bot.goalState!.peakValue;
      h.ledger.bots[0] = clone(h.bot);
      await h.executor.authorize(h.bot, 'password');
      await h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' });
      expect(h.overrides.market).not.toHaveBeenCalled();
      expect(h.tx.send).toHaveBeenCalledOnce();
    }
  );

  it.each([
    ['before-sign', 'time'],
    ['before-sign', 'block'],
    ['before-broadcast', 'time'],
    ['before-broadcast', 'block'],
  ])('rechecks prepared %s validity after a fresh admission observation crosses its %s limit', async (phase, limit) => {
    const h = liveHarness();
    withDrawdown(h, '103.8');
    let now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    let observations = 0;
    vi.mocked(h.overrides.market).mockImplementation(async () => {
      if (++observations === (phase === 'before-sign' ? 1 : 2)) {
        if (limit === 'time') now += 31_000;
        else h.settings.blockNumber += 10_000;
      }
      return { timestamp: now, close: '0.5', feeClose: '1' };
    });
    try {
      await h.executor.authorize(h.bot, 'password');
      await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
        'bots.errors.intent'
      );
      expect(h.sign).toHaveBeenCalledTimes(phase === 'before-sign' ? 0 : 1);
      expect(h.tx.send).not.toHaveBeenCalled();
      expect(h.ledger.bots[0].portfolio).toEqual(h.bot.portfolio);
    } finally {
      clock.mockRestore();
    }
  });

  it('previews exact available funds minus other active bot budgets without a signer or allocation', async () => {
    const h = liveHarness();
    const other = clone(h.bot);
    other.id = 'other-bot';
    other.status = 'paused';
    other.portfolio.holdings[h.bot.assetIn.address] = '1000000000000000001';
    h.ledger.bots.push(other);
    const budget = await h.executor.previewAllocation(h.bot);
    const input = budget.assets.find((item) => item.asset.address === h.bot.assetIn.address)!;
    expect(input.requiredCodec).toBe(h.bot.portfolio.holdings[h.bot.assetIn.address]);
    expect(input.availableCodec).toBe((BigInt(input.requiredCodec) - 1000000000000000001n).toString());
    expect(budget.sufficient).toBe(false);
    expect(h.overrides.signer).not.toHaveBeenCalled();
    expect(h.overrides.acquire).not.toHaveBeenCalled();
    expect(h.storage.allocate).not.toHaveBeenCalled();
    other.status = 'stopped';
    expect((await h.executor.previewAllocation(h.bot)).sufficient).toBe(true);
  });

  it('accepts actual prepareSwap envelopes including normalized percentage strings, and rejects tampering', async () => {
    const { agent, bot } = agentHarness();
    const proposal = { action: 'buy' as const, amount: '1', reason: 'signal' };
    const prepared = await agent.prepareSwap({
      assetIn: { address: '0xin' },
      assetOut: { address: '0xout' },
      amount: '1',
      slippageTolerance: '5.0',
    });
    await expect(assertPrepared(bot, proposal, prepared, agent.status())).resolves.toBeUndefined();
    const changed = clone(prepared);
    changed.envelope.call.args.assetOut = 'attacker';
    await expect(assertPrepared(bot, proposal, changed, agent.status())).rejects.toThrow('bots.errors.intent');
    const transfer = clone(prepared);
    transfer.envelope.call.sdkCall = 'api.assets.simpleTransfer';
    await expect(assertPrepared(bot, proposal, transfer, agent.status())).rejects.toThrow('bots.errors.intent');
  });
  it('persists the signed hash before any broadcast, then credits actual finalized proceeds', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    await h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' });
    expect(h.operations).toEqual(['reserve', 'sign', 'persist-hash', 'submitted', 'broadcast', 'settle']);
    expect(h.ledger.bots[0].portfolio.holdings['0xout']).toBe('2000000000000000000');
    expect(h.ledger.orders[0].status).toBe('confirmed');
  });
  it('rejects a sale of the output XOR fee reserve before quote preparation, signing, or broadcast', async () => {
    const h = liveHarness();
    h.bot.assetOut = XOR;
    h.bot.policy.maxTradeCodec[XOR.address] = h.bot.policy.feeBudgetCodec;
    h.ledger.bots[0] = clone(h.bot);
    const prepare = vi.spyOn(h.agent, 'prepareSwap');
    await h.executor.authorize(h.bot, 'password');
    await expect(h.executor.execute(h.bot, { action: 'sell', amount: '0.1', reason: 'signal' })).rejects.toThrow(
      'bots.errors.balance'
    );
    expect(prepare).not.toHaveBeenCalled();
    expect(h.sign).not.toHaveBeenCalled();
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.ledger.orders).toEqual([]);
  });
  it('rechecks the current protected reserve after a wallet signing prompt and before broadcast', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    h.sign.mockImplementationOnce(async () => {
      h.ledger.bots[0].portfolio.holdings[XOR.address] = '50000000000000000';
      return h.tx;
    });
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
      'bots.errors.balance'
    );
    expect(h.sign).toHaveBeenCalledTimes(1);
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.ledger.bots[0].portfolio.feesPaidCodec).toBe('0');
  });
  it('stops before broadcast if consent is revoked while the wallet prompt is signing', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    h.sign.mockImplementationOnce(async () => {
      h.executor.stop(h.bot.id);
      return h.tx;
    });
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: '' })).rejects.toThrow(
      'bots.errors.session'
    );
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.lock).toHaveBeenCalled();
    expect(h.ledger.orders[0].status).toBe('failed');
  });
  it('blocks changed wallet, network, and all paper-mode signing', async () => {
    const h = liveHarness();
    h.ledger.bots[0].mode = 'paper';
    await expect(h.executor.authorize({ ...h.bot, mode: 'paper' })).rejects.toThrow('bots.errors.policy');
    expect(h.overrides.signer).not.toHaveBeenCalled();
    h.ledger.bots[0].mode = 'live';
    await h.executor.authorize(h.bot, 'password');
    h.wallet.address = 'other';
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: '' })).rejects.toThrow(
      'bots.errors.session'
    );
    expect(h.sign).not.toHaveBeenCalled();
  });
  it('does not permit a campaign member to use the ordinary single-bot unlock', async () => {
    const h = liveHarness();
    h.bot.discoveryCampaignId = 'reviewed-campaign';
    h.bot.policy.sessionDurationMs = 14 * 24 * 60 * 60_000;
    h.ledger.bots[0] = clone(h.bot);
    await expect(h.executor.authorize(h.bot, 'password')).rejects.toThrow('bots.errors.policy');
    expect(h.overrides.signer).not.toHaveBeenCalled();
    expect(h.storage.allocate).not.toHaveBeenCalled();
  });
  it('shares one decoded wallet grant across two campaign bots until both are stopped', async () => {
    const h = liveHarness();
    const network = `0x${'d'.repeat(64)}`;
    const originalStatus = h.agent.status();
    vi.spyOn(h.agent, 'status').mockImplementation(() => ({
      ...originalStatus,
      wallet: { ...originalStatus.wallet, source: 'sora' },
      node: { ...originalStatus.node, genesisHash: network },
    }));
    h.bot.network = network;
    h.bot.status = 'paused';
    h.bot.sessionExpiresAt = 0;
    h.bot.discoveryCampaignId = 'reviewed-campaign';
    h.bot.policy.sessionDurationMs = 14 * 24 * 60 * 60_000;
    const second = clone(h.bot);
    second.id = 'bot-2';
    h.ledger.bots = [clone(h.bot), second];
    const now = Date.now();
    const campaign = createDiscoveryCampaign(
      'reviewed-campaign',
      h.ledger.bots,
      {
        network,
        blockHash: `0x${'a'.repeat(64)}`,
        blockNumber: 100,
        timestampMs: now - 1000,
        denominator: '1000000000000000000',
        values: Object.fromEntries(
          h.ledger.bots.map((bot) => [
            bot.id,
            {
              currentOutputCodec: '10000000000000000000',
              holdOutputCodec: '10000000000000000000',
              capitalXorCodec: '11000000000000000000',
            },
          ])
        ),
      },
      '22000000000000000000',
      { [h.bot.id]: '5', [second.id]: '5' },
      now
    );
    h.storage.createCampaign = vi.fn();
    h.storage.listCampaigns = vi.fn(async () => [clone(campaign)]);
    h.storage.grantCampaign = vi.fn(async (_id, at) => {
      grantDiscoveryCampaign(campaign, h.ledger.bots, at);
      return clone(campaign);
    });
    h.storage.pauseCampaign = vi.fn(async () => {
      campaign.status = 'paused';
      delete campaign.grant;
    });
    h.storage.closeCampaign = vi.fn();
    h.storage.recordCampaignMark = vi.fn();
    vi.mocked(h.storage.allocate).mockImplementation(async (bot) => {
      h.ledger.bots = h.ledger.bots.map((item) => (item.id === bot.id ? clone(bot) : item));
    });
    const executor = createBotLiveExecutor(h.storage, h.agent, {
      ...h.overrides,
      balances: async () => ({ '0xin': '20000000000000000000', '0xout': '0', [XOR.address]: '2000000000000000000' }),
    });
    bots.push(executor);
    await executor.authorizeCampaign(campaign.id, 'password');
    expect(h.overrides.signer).toHaveBeenCalledTimes(1);
    executor.stop(h.bot.id);
    expect(h.lock).not.toHaveBeenCalled();
    const otherTab = createBotLiveExecutor(h.storage, h.agent, h.overrides);
    bots.push(otherTab);
    await otherTab.stopCampaign(campaign.id);
    await vi.waitFor(() => expect(h.lock).toHaveBeenCalledTimes(1));
  });
  it('stops a campaign order before signing when a new finalized mark breaches drawdown', async () => {
    const h = campaignLiveHarness();
    await h.executor.authorizeCampaign(h.campaign.id, 'password');
    // The scheduler has not yet observed block 101; the order admission must.
    h.campaignMark.mockResolvedValueOnce(h.nextMark('9400000000000000000'));
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
      'bots.errors.goalComplete'
    );
    expect(h.storage.recordCampaignMark).toHaveBeenCalledTimes(1);
    expect(h.campaign.progress[h.bot.id].outcome).toBe('loss');
    expect(h.ledger.bots[0].status).toBe('paused');
    expect(h.sign).not.toHaveBeenCalled();
    expect(h.storage.reserve).not.toHaveBeenCalled();
  });
  it('checks drawdown again after signing and cancels the unbroadcast order on a new loss', async () => {
    const h = campaignLiveHarness();
    await h.executor.authorizeCampaign(h.campaign.id, 'password');
    h.campaignMark
      .mockResolvedValueOnce(h.nextMark('10000000000000000000', 101))
      .mockResolvedValueOnce(h.nextMark('9400000000000000000', 102));
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
      'bots.errors.goalComplete'
    );
    expect(h.campaignMark).toHaveBeenCalledTimes(2);
    expect(h.sign).toHaveBeenCalledTimes(1);
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.campaign.progress[h.bot.id].outcome).toBe('loss');
    expect(h.ledger.orders[0].status).toBe('failed');
  });
  it('lets a campaign order ask the scheduler as the shared signer turns to the wallet', async () => {
    const h = campaignLiveHarness();
    await h.executor.authorizeCampaign(h.campaign.id, 'password');
    h.campaignMark.mockResolvedValue(h.nextMark('10000000000000000000', 101));
    const wallet = vi.fn();
    type Signing = (tx: unknown, beforeSigning?: () => void) => Promise<unknown>;
    (h.sign as unknown as ReturnType<typeof vi.fn<Signing>>).mockImplementation(async (_tx, beforeSigning) => {
      beforeSigning?.();
      wallet();
      return h.tx;
    });
    // No once the order is prepared and before the signature, yes when the member's signer asks.
    const withdrawn = vi.fn(() => true);
    withdrawn.mockReturnValueOnce(false).mockReturnValueOnce(false);
    await expect(
      h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' }, { withdrawn })
    ).resolves.toBeUndefined();
    expect(withdrawn).toHaveBeenCalledTimes(3);
    expect(h.sign).toHaveBeenCalledOnce();
    expect(wallet).not.toHaveBeenCalled();
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.ledger.orders[0]).toMatchObject({ status: 'failed', unbroadcast: true });
  });
  it('does not reach the wallet for a campaign bot whose own session ended while the shared signer read', async () => {
    const h = campaignLiveHarness();
    await h.executor.authorizeCampaign(h.campaign.id, 'password');
    h.campaignMark.mockResolvedValue(h.nextMark('10000000000000000000', 101));
    const wallet = vi.fn();
    type Signing = (tx: unknown, beforeSigning?: () => void) => Promise<unknown>;
    (h.sign as unknown as ReturnType<typeof vi.fn<Signing>>).mockImplementation(async (_tx, beforeSigning) => {
      // The executor alone ends this member here. The scheduler has not heard of it, and its answer stays no.
      h.executor.stop(h.bot.id);
      beforeSigning?.();
      wallet();
      return h.tx;
    });
    const withdrawn = vi.fn(() => false);
    await expect(
      h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' }, { withdrawn })
    ).rejects.toThrow('bots.errors.session');
    expect(wallet).not.toHaveBeenCalled();
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.ledger.orders[0]).toMatchObject({ status: 'failed', unbroadcast: true });
  });
  it.each(['stale', 'unavailable'] as const)(
    'pauses the campaign without signing when the finalized mark is %s',
    async (failure) => {
      const h = campaignLiveHarness();
      await h.executor.authorizeCampaign(h.campaign.id, 'password');
      if (failure === 'stale') {
        h.campaignMark.mockResolvedValueOnce({
          ...h.nextMark('10000000000000000000'),
          timestampMs: Date.now() - 61_000,
        });
      } else h.campaignMark.mockRejectedValueOnce(new Error('bots.errors.stale'));
      await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
        'bots.errors.stale'
      );
      expect(h.storage.pauseCampaign).toHaveBeenCalledWith(h.campaign.id);
      expect(h.campaign.status).toBe('paused');
      expect(h.sign).not.toHaveBeenCalled();
      expect(h.storage.reserve).not.toHaveBeenCalled();
    }
  );
  it('fails closed on signed-hash storage failure and retains uncertain submissions for reconciliation', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    vi.mocked(h.storage.markSigned).mockRejectedValueOnce(new Error('bots.errors.storage'));
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: '' })).rejects.toThrow(
      'bots.errors.storage'
    );
    expect(h.tx.send).not.toHaveBeenCalled();
    await h.executor.authorize(h.ledger.bots[0], 'password');
    h.tx.send.mockRejectedValueOnce(new Error('disconnected'));
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: '' })).rejects.toThrow(
      'bots.errors.pending'
    );
    expect(h.ledger.orders[1].status).toBe('submitted');
    await h.executor.reconcile(h.bot);
    expect(h.ledger.orders[1].status).toBe('submitted');
    vi.mocked(h.overrides.receipt).mockResolvedValueOnce({
      success: true,
      outputCodec: '2000000000000000000',
      actualFeeCodec: '100000000000000000',
      finalized: {
        blockHash: `0x${'2'.repeat(64)}`,
        blockNumber: 43,
        extrinsicIndex: 0,
        txHash: h.ledger.orders[1].txHash!,
        signedEnvelopeDigest: h.ledger.orders[1].signedEnvelopeDigest!,
      },
    });
    await h.executor.reconcile(h.bot);
    expect(h.ledger.orders[1].status).toBe('confirmed');
  });
  it('cancels a proven local pre-send submission when the grant is revoked during its durable mark', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    h.storage.cancelUnbroadcastSubmitted = vi.fn(async (id) => {
      const order = h.ledger.orders.find((item) => item.id === id)!;
      order.status = 'signed';
      settleOrder(h.ledger, id, { success: false, outputCodec: '0', actualFeeCodec: '0', unbroadcast: true });
    });
    h.storage.markBroadcastAttempted = vi.fn();
    vi.mocked(h.storage.markSubmitted).mockImplementationOnce(async (id) => {
      h.ledger.orders.find((item) => item.id === id)!.status = 'submitted';
      h.executor.stop(h.bot.id);
    });
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: '' })).rejects.toThrow(
      'bots.errors.session'
    );
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.storage.markBroadcastAttempted).not.toHaveBeenCalled();
    expect(h.storage.cancelUnbroadcastSubmitted).toHaveBeenCalledExactlyOnceWith(h.ledger.orders[0].id, false);
    expect(h.ledger.orders[0].status).toBe('failed');
  });
  it('preserves a rejected reservation error and never signs an unreserved order', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    vi.mocked(h.storage.reserve).mockRejectedValueOnce(new Error('bots.errors.balance'));
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: '' })).rejects.toThrow(
      'bots.errors.balance'
    );
    expect(h.sign).not.toHaveBeenCalled();
    expect(h.storage.settle).not.toHaveBeenCalled();
  });
  it('cancels an authorization that was still awaiting wallet access when Stop was pressed', async () => {
    const h = liveHarness();
    vi.mocked(h.overrides.signer).mockImplementationOnce(async () => {
      h.executor.stop(h.bot.id);
      return { sign: h.sign, lock: h.lock } as never;
    });
    await expect(h.executor.authorize(h.bot, 'password')).rejects.toThrow('bots.errors.session');
    expect(h.storage.allocate).not.toHaveBeenCalled();
    expect(h.lock).toHaveBeenCalled();
  });
  it('rejects changed call bytes, and never lets the private signer authorize a transfer', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    h.tx.method.method = 'transfer';
    await expect(h.executor.execute(h.bot, { action: 'buy', amount: '1', reason: '' })).rejects.toThrow(
      'bots.errors.intent'
    );
    expect(h.sign).not.toHaveBeenCalled();
    expect(h.tx.send).not.toHaveBeenCalled();
  });
  it('holds one lifetime account lease for multiple bots and rejects another tab before unlocking', async () => {
    const h = liveHarness();
    const second = { ...h.bot, id: 'bot-2' };
    h.ledger.bots.push(clone(second));
    await h.executor.authorize(h.bot, 'password');
    await h.executor.authorize(second, 'password');
    expect(h.overrides.acquire).toHaveBeenCalledTimes(1);
    h.executor.stop(h.bot.id);
    expect(h.release).not.toHaveBeenCalled();
    h.executor.stop('bot-2');
    expect(h.release).toHaveBeenCalledTimes(1);
    vi.mocked(h.overrides.acquire).mockRejectedValueOnce(new Error('bots.errors.busy'));
    // The first authorization can move the deadline. Review the stored row before testing the lease.
    const stored = (await h.storage.listBots()).find((bot) => bot.id === h.bot.id)!;
    await expect(h.executor.authorize(stored, 'password')).rejects.toThrow('bots.errors.busy');
    expect(h.overrides.acquire).toHaveBeenCalledTimes(2);
    expect(h.overrides.signer).toHaveBeenCalledTimes(2);
  });
  it('holds one lease when the same wallet uses different SS58 prefixes', async () => {
    const h = liveHarness();
    const account69 = encodeAddress(new Uint8Array(32).fill(17), 69);
    const account42 = encodeAddress(new Uint8Array(32).fill(17), 42);
    h.bot.account = account69;
    h.ledger.bots[0].account = account69;
    h.wallet.address = account42;
    const second = { ...h.bot, id: 'bot-2', account: account42 };
    h.ledger.bots.push(clone(second));
    await h.executor.authorize(h.bot, 'password');
    await h.executor.authorize(second, 'password');
    expect(h.overrides.acquire).toHaveBeenCalledTimes(1);
    expect(h.overrides.acquire).toHaveBeenCalledWith(`${h.bot.network}:${account69}`);
    h.executor.stop(h.bot.id);
    expect(h.release).not.toHaveBeenCalled();
    h.executor.stop('bot-2');
    expect(h.release).toHaveBeenCalledTimes(1);
  });
  it('revokes sessions on pagehide but permits a new consent after Safari restores the page', async () => {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    window.dispatchEvent(new Event('pagehide'));
    expect(h.lock).toHaveBeenCalled();
    await h.executor.authorize(h.ledger.bots[0], 'password');
    expect(h.overrides.signer).toHaveBeenCalledTimes(2);
  });
});

describe('how long the account lease is held', () => {
  /** Two bots of one account, and a lease as the browser gives it: one holder, and free only after the release ran. */
  const twoBots = () => {
    const h = liveHarness();
    const second = { ...h.bot, id: 'bot-2' };
    h.ledger.bots.push(clone(second));
    const log: string[] = [];
    let held = false;
    vi.mocked(h.overrides.acquire).mockImplementation(async () => {
      if (held) throw new Error('bots.errors.busy');
      held = true;
      log.push('acquire');
      return () => {
        log.push('release');
        void Promise.resolve().then(() => {
          held = false;
        });
      };
    });
    /** Keep the next wallet prompt open until the test answers it. */
    const prompt = () => {
      const answer = later<Awaited<ReturnType<typeof h.overrides.signer>>>();
      vi.mocked(h.overrides.signer).mockClear();
      vi.mocked(h.overrides.signer).mockReturnValueOnce(answer.promise);
      return {
        accept: () => answer.resolve({ sign: h.sign, lock: h.lock } as never),
        refuse: () => answer.reject(new Error('bots.errors.wallet')),
        shown: () => vi.waitFor(() => expect(h.overrides.signer).toHaveBeenCalledOnce()),
      };
    };
    return { ...h, second, log, prompt };
  };

  it('keeps it while a second bot waits for the wallet and the first one ends', async () => {
    const h = twoBots();
    await h.executor.authorize(h.bot, 'password');
    const wallet = h.prompt();
    const starting = h.executor.authorize(h.second, 'password');
    await wallet.shown();
    h.executor.stop(h.bot.id);
    // Another tab must not get the account here: this start still relies on the lease.
    expect(h.log).toEqual(['acquire']);
    wallet.accept();
    await starting;
    expect(h.log).toEqual(['acquire']);
    h.executor.stop(h.second.id);
    expect(h.log).toEqual(['acquire', 'release']);
  });

  it('gives it back once when the start that outlived the last session fails', async () => {
    const h = twoBots();
    await h.executor.authorize(h.bot, 'password');
    const wallet = h.prompt();
    const starting = h.executor.authorize(h.second, 'password');
    await wallet.shown();
    h.executor.stop(h.bot.id);
    expect(h.log).toEqual(['acquire']);
    wallet.refuse();
    await expect(starting).rejects.toThrow('bots.errors.wallet');
    expect(h.log).toEqual(['acquire', 'release']);
  });

  it('keeps it when a start fails while another bot of the account still runs', async () => {
    const h = twoBots();
    await h.executor.authorize(h.bot, 'password');
    const wallet = h.prompt();
    const starting = h.executor.authorize(h.second, 'password');
    await wallet.shown();
    wallet.refuse();
    await expect(starting).rejects.toThrow('bots.errors.wallet');
    expect(h.log).toEqual(['acquire']);
    h.executor.stop(h.bot.id);
    expect(h.log).toEqual(['acquire', 'release']);
  });

  it.each(['first', 'second'] as const)(
    'holds it once per use when the %s of two waiting starts fails',
    async (fails) => {
      const h = twoBots();
      const wallet = h.prompt();
      const starts = [h.executor.authorize(h.bot, 'password'), h.executor.authorize(h.second, 'password')];
      const ends = Promise.allSettled(starts);
      await wallet.shown();
      if (fails === 'first') wallet.refuse();
      else {
        vi.mocked(h.overrides.signer).mockRejectedValueOnce(new Error('bots.errors.wallet'));
        wallet.accept();
      }
      expect((await ends).map((end) => end.status)).toEqual(
        fails === 'first' ? ['rejected', 'fulfilled'] : ['fulfilled', 'rejected']
      );
      const before = fails === 'first' ? ['acquire', 'release', 'acquire'] : ['acquire'];
      expect(h.log).toEqual(before);
      h.executor.stop(fails === 'first' ? h.second.id : h.bot.id);
      expect(h.log).toEqual([...before, 'release']);
    }
  );

  it('keeps it when a running bot is started again', async () => {
    const h = twoBots();
    await h.executor.authorize(h.bot, 'password');
    await h.executor.authorize(clone(h.ledger.bots[0]), 'password');
    expect(h.log).toEqual(['acquire']);
    h.executor.stop(h.bot.id);
    expect(h.log).toEqual(['acquire', 'release']);
  });

  it.each(['one session', 'no session'] as const)(
    'keeps it until the end of a reconciliation that began with %s',
    async (began) => {
      const h = twoBots();
      if (began === 'one session') await h.executor.authorize(h.bot, 'password');
      h.ledger.orders.push({ ...executionOrder(), botId: h.second.id, status: 'submitted' } as BotOrder);
      const receipt = later<null>();
      vi.mocked(h.overrides.receipt).mockReturnValueOnce(receipt.promise);
      const checking = h.executor.reconcile(h.second);
      await vi.waitFor(() => expect(h.overrides.receipt).toHaveBeenCalledOnce());
      h.executor.stop(h.bot.id);
      expect(h.log).toEqual(['acquire']);
      receipt.resolve(null);
      await checking;
      expect(h.log).toEqual(['acquire', 'release']);
    }
  );

  it('keeps it after a reconciliation, also a failed one, while a bot of the account runs', async () => {
    const h = twoBots();
    await h.executor.authorize(h.bot, 'password');
    await h.executor.reconcile(h.second);
    vi.mocked(h.storage.listOrders).mockRejectedValueOnce(new Error('bots.errors.storage'));
    await expect(h.executor.reconcile(h.second)).rejects.toThrow('bots.errors.storage');
    expect(h.log).toEqual(['acquire']);
    h.executor.stop(h.bot.id);
    expect(h.log).toEqual(['acquire', 'release']);
  });

  it('gives it back after the start in progress when the executor is disposed', async () => {
    const h = twoBots();
    await h.executor.authorize(h.bot, 'password');
    const wallet = h.prompt();
    const starting = h.executor.authorize(h.second, 'password');
    await wallet.shown();
    h.executor.dispose();
    expect(h.log).toEqual(['acquire']);
    h.lock.mockClear();
    wallet.accept();
    await expect(starting).rejects.toThrow('bots.errors.session');
    expect(h.lock).toHaveBeenCalledOnce();
    expect(h.log).toEqual(['acquire', 'release']);
    h.executor.dispose();
    expect(h.log).toEqual(['acquire', 'release']);
  });

  it('gives nothing back for a start that another tab refused, and starts later', async () => {
    const h = twoBots();
    vi.mocked(h.overrides.acquire).mockRejectedValueOnce(new Error('bots.errors.busy'));
    await expect(h.executor.authorize(h.bot, 'password')).rejects.toThrow('bots.errors.busy');
    vi.mocked(h.overrides.acquire).mockRejectedValueOnce(new Error('bots.errors.busy'));
    await expect(h.executor.reconcile(h.bot)).rejects.toThrow('bots.errors.busy');
    expect(h.log).toEqual([]);
    await h.executor.authorize(h.bot, 'password');
    h.executor.stop(h.bot.id);
    expect(h.log).toEqual(['acquire', 'release']);
  });
});

describe('finalized event accounting', () => {
  it('settles deferred native XOR fees once after gross XOR output while protecting the unspent reserve', () => {
    const bot = executionBot();
    bot.assetIn = KUSD;
    bot.assetOut = XOR;
    bot.policy.maxTradeCodec = { [KUSD.address]: '10000000000000000000', [XOR.address]: '1000000000000000000' };
    bot.portfolio.initial = { [KUSD.address]: '10000000000000000000', [XOR.address]: '1000000000000000000' };
    bot.portfolio.holdings = { ...bot.portfolio.initial };
    const order = {
      ...executionOrder(),
      inputAsset: KUSD.address,
      inputCodec: '3000000000000000000',
      outputAsset: XOR.address,
      minOutputCodec: '220000000000000000',
    };
    const ledger = { bots: [bot], orders: [] as BotOrder[] };
    reserveOrder(ledger, order, bot.portfolio.holdings);
    const settlement = parseBotReceipt(
      order,
      [
        event('liquidityProxy', 'Exchange', [
          bot.account,
          '0',
          KUSD.address,
          XOR.address,
          order.inputCodec,
          '230000000000000000',
        ]),
        // SORA's non-wip event contains account and fee; this fee may follow dispatch.
        event('xorFee', 'FeeWithdrawn', [bot.account, '91000000000000000']),
        event('transactionPayment', 'TransactionFeePaid', [bot.account, '91000000000000000', '0']),
        event('system', 'ExtrinsicSuccess', []),
      ],
      0
    );
    expect(settlement).toEqual({
      success: true,
      outputCodec: '230000000000000000',
      actualFeeCodec: '91000000000000000',
    });
    settleOrder(ledger, order.id, settlement);
    expect(bot.portfolio.holdings).toEqual({
      [KUSD.address]: '7000000000000000000',
      [XOR.address]: '1139000000000000000',
    });
    expect(bot.portfolio.feesPaidCodec).toBe('91000000000000000');
    expect(bot.portfolio.trades).toBe(1);
    expect(remainingFeeReserveCodec(bot)).toBe('909000000000000000');
    expect(spendableHoldingCodec(bot, XOR.address)).toBe('230000000000000000');
    expect(() => assertTradeFunds(bot, XOR.address, '230000000000000001')).toThrow('bots.errors.balance');
    const settled = clone(ledger);
    settleOrder(ledger, order.id, settlement);
    expect(ledger).toEqual(settled);
  });
  it('checks caller, pair, input, fee asset, and extrinsic phase before crediting proceeds', () => {
    const order = executionOrder();
    expect(parseBotReceipt(order, receipts(), 0)).toEqual({
      success: true,
      outputCodec: '2000000000000000000',
      actualFeeCodec: '100000000000000000',
    });
    expect(() => parseBotReceipt(order, receipts(), 1)).toThrow('bots.errors.receipt');
    const wrong = receipts();
    wrong[1].event.data[0] = 'other';
    expect(() => parseBotReceipt(order, wrong, 0)).toThrow('bots.errors.receipt');
    expect(() => parseBotReceipt(order, receipts().slice(1), 0)).toThrow('bots.errors.receipt');
  });
  it('accounts for failed extrinsic fees without manufacturing swap output', () => {
    expect(parseBotReceipt(executionOrder(), [receipts()[0], event('system', 'ExtrinsicFailed', [])], 0)).toEqual({
      success: false,
      outputCodec: '0',
      actualFeeCodec: '100000000000000000',
    });
  });
});

describe('explicit protocol boundary before legacy execution', () => {
  it.each([{ goalExecution: null }, { goalExecution: undefined }, { exactGoalState: null }])(
    'rejects an explicit marker before preview, wallet access or a legacy order',
    async (marker) => {
      const h = liveHarness();
      const supplied = { ...h.bot, ...marker };
      await expect(h.executor.previewAllocation(supplied)).rejects.toThrow('bots.errors.policy');
      await expect(h.executor.authorize(supplied, 'password')).rejects.toThrow('bots.errors.policy');
      await expect(h.executor.execute(supplied, { action: 'buy', amount: '1', reason: 'signal' })).rejects.toThrow(
        'bots.errors.policy'
      );
      expect(h.overrides.signer).not.toHaveBeenCalled();
      expect(h.storage.allocate).not.toHaveBeenCalled();
      expect(h.storage.reserve).not.toHaveBeenCalled();
      expect(h.storage.saveBot).not.toHaveBeenCalled();
      expect(h.tx.send).not.toHaveBeenCalled();
    }
  );

  it('does not let a caller strip the stored protocol marker before wallet authorization', async () => {
    const h = liveHarness();
    Object.assign(h.ledger.bots[0], { goalExecution: { protocol: 'finalized-xyk-goal-v1' } });
    await expect(h.executor.authorize(h.bot, 'password')).rejects.toThrow('bots.errors.policy');
    await expect(h.executor.reconcile(h.bot)).rejects.toThrow('bots.errors.policy');
    expect(h.overrides.signer).not.toHaveBeenCalled();
    expect(h.overrides.receipt).not.toHaveBeenCalled();
    expect(h.storage.allocate).not.toHaveBeenCalled();
  });

  it('cannot reconcile a new-protocol pending order through legacy estimated accounting', async () => {
    const h = liveHarness();
    h.ledger.orders.push({ ...executionOrder(), goalExecution: null } as BotOrder);
    await expect(h.executor.reconcile(h.bot)).rejects.toThrow('bots.errors.policy');
    expect(h.overrides.receipt).not.toHaveBeenCalled();
    expect(h.storage.settle).not.toHaveBeenCalled();
    expect(h.release).toHaveBeenCalledOnce();
  });
});

describe('continued live runs', () => {
  it.each([
    ['that is paused', { status: 'paused' as const, sessionExpiresAt: 0 }],
    ['that still has the end of a run', { status: 'idle' as const, sessionExpiresAt: Date.now() + 3_600_000 }],
  ])('starts no new Smart run from a record %s, before any wallet access', async (_name, state) => {
    const bot = Object.assign(smartExecutionBot(Date.now()), state);
    const h = liveHarness(bot.network, bot);
    await expect(h.executor.authorize(clone(h.ledger.bots[0]))).rejects.toThrow('bots.errors.session');
    expect(h.overrides.acquire).not.toHaveBeenCalled();
    expect(h.overrides.signer).not.toHaveBeenCalled();
    expect(h.storage.allocate).not.toHaveBeenCalled();
  });

  it('keeps the saved end of a continued run and never extends it past a fresh grant', async () => {
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      const h = liveHarness();
      const fresh = now + h.bot.policy.sessionDurationMs;
      h.ledger.bots[0].sessionExpiresAt = now + 600_000;
      await h.executor.authorize(h.bot, 'password', { endsAt: now + 600_000 });
      expect(h.ledger.bots[0].sessionExpiresAt).toBe(now + 600_000);
      h.executor.stop(h.bot.id);
      h.ledger.bots[0].sessionExpiresAt = fresh + 86_400_000;
      await h.executor.authorize(h.bot, 'password', { endsAt: fresh + 86_400_000 });
      expect(h.ledger.bots[0].sessionExpiresAt).toBe(fresh);
      h.executor.stop(h.bot.id);
      // Without an end, a start is a new run of the reviewed length.
      await h.executor.authorize(h.bot, 'password');
      expect(h.ledger.bots[0].sessionExpiresAt).toBe(fresh);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('refuses a run whose saved end has passed before any wallet access', async () => {
    const h = liveHarness();
    for (const endsAt of [Date.now() - 1, Number.NaN]) {
      h.ledger.bots[0].sessionExpiresAt = endsAt;
      await expect(h.executor.authorize(h.bot, 'password', { endsAt })).rejects.toThrow('bots.errors.session');
    }
    expect(h.overrides.signer).not.toHaveBeenCalled();
    expect(h.storage.allocate).not.toHaveBeenCalled();
    expect(h.release).toHaveBeenCalled();
  });
});

describe('what the executor stores about a failure of its own', () => {
  const buy = { action: 'buy', amount: '1', reason: 'signal' } as const;
  type Harness = Awaited<ReturnType<typeof started>>;
  /** Who ended the run, and what was stored for it. Only a pause by the session may become a flag. */
  const endings = {
    'paused by the session': { status: 'paused', marker: 'bots.events.sessionPaused', after: 'attention' },
    'paused by the user': { status: 'paused', marker: 'bots.events.paused', after: 'paused' },
    stopped: { status: 'stopped', marker: undefined, after: 'stopped' },
  } as const;
  type Ending = keyof typeof endings;
  const everyEnding = Object.keys(endings) as Ending[];

  /** A started plain bot whose ledger follows the shipped rules for every write of these cases. */
  async function started(prepare: (h: ReturnType<typeof liveHarness>) => void = () => undefined) {
    const h = liveHarness();
    vi.mocked(h.storage.saveBot).mockImplementation(async (bot) => saveBotRecord(h.ledger, bot));
    h.storage.cancelUnbroadcastSubmitted = vi.fn(async (id, declined) =>
      cancelLocallyUnbroadcastSubmittedOrder(h.ledger, id, declined)
    );
    h.storage.markBroadcastAttempted = vi.fn();
    prepare(h);
    await h.executor.authorize(h.bot, 'password');
    let ended = false;
    let failing: Ending | undefined;
    /** What the scheduler does when it ends a run: the session goes at once, and the status is stored. */
    const end = (how: Ending) => {
      if (ended) return;
      ended = true;
      h.executor.stop(h.bot.id);
      const [bot] = h.ledger.bots;
      bot.status = endings[how].status;
      const { marker } = endings[how];
      if (marker) bot.activity.unshift({ id: 'ended', timestamp: Date.now(), kind: 'status', message: marker });
    };
    const watch = {
      withdrawn: vi.fn(() => {
        if (failing) end(failing);
        return ended;
      }),
    };
    return {
      ...h,
      end,
      watch,
      /** The run ends only when the executor asks about its failure, as after a sleep that nothing noticed yet. */
      endWhenAsked: (how: Ending) => {
        failing = how;
      },
      /** The failure, or undefined for an order that ended without one. A rejection always has to say something. */
      run: () =>
        h.executor.execute(h.bot, buy, watch).then(
          () => undefined,
          (error: unknown) => error ?? new Error('rejected without a reason')
        ),
      errors: () => loggedErrors(h),
    };
  }
  const expectStatus = (h: Harness, how: Ending) => {
    expect(h.ledger.bots[0].status).toBe(endings[how].after);
    expect(pausedByUser(h.ledger.bots[0])).toBe(how === 'paused by the user');
  };
  const expectNothingSent = (h: Harness) => {
    expect(h.tx.send).not.toHaveBeenCalled();
    expect(h.storage.markBroadcastAttempted).not.toHaveBeenCalled();
  };
  const expectReleased = (h: Harness, orders = 1) => {
    expect(h.ledger.orders).toHaveLength(orders);
    if (orders) expect(h.ledger.orders[0]).toMatchObject({ status: 'failed', unbroadcast: true, actualFeeCodec: '0' });
  };
  const failWith = (message: string) => new Error(message);
  const neverSent = { success: false, outputCodec: '0', actualFeeCodec: '0', unbroadcast: true } as const;
  /** Something happens just as the ledger is asked to flag the bot. The flag itself follows the shipped rules. */
  const asItIsFlagged = (h: Harness, act: () => void) =>
    vi.mocked(h.storage.flagBot!).mockImplementationOnce(async (id, reason, options) => {
      act();
      return flagBotRecord(h.ledger, id, reason, options);
    });

  describe('an order that cannot be released at once', () => {
    /** An ordinary step fails, or the last look says yes, while the stored order is in the given state. */
    const stages = {
      reserved: (h: Harness, act: () => void) =>
        vi.mocked(h.overrides.block).mockImplementationOnce(async () => {
          act();
          throw failWith('bots.errors.stale');
        }),
      signed: (h: Harness, act: () => void) =>
        h.tx.paymentInfo
          .mockResolvedValueOnce({ partialFee: { toString: () => '100000000000000000' } })
          .mockImplementationOnce(async () => {
            act();
            throw failWith('bots.errors.stale');
          }),
      submitted: (h: Harness, act: () => void) =>
        vi.mocked(h.storage.markSubmitted).mockImplementationOnce(async (id) => {
          h.ledger.orders.find((item) => item.id === id)!.status = 'submitted';
          act();
        }),
    };
    type Stage = keyof typeof stages;
    const everyStage = Object.keys(stages) as Stage[];
    const releaseOf = (h: Harness, stage: Stage) =>
      stage === 'submitted' ? vi.mocked(h.storage.cancelUnbroadcastSubmitted!) : vi.mocked(h.storage.settle);
    /** The arguments of each try. A withdrawn order is never logged as a refused quote. */
    const expectTries = (h: Harness, stage: Stage, tries: number) => {
      const { id } = h.ledger.orders[0];
      expect(releaseOf(h, stage).mock.calls).toEqual(
        Array(tries).fill(stage === 'submitted' ? [id, false] : [id, neverSent])
      );
      // A submitted order has one way back only, which checks that this page may still take it.
      if (stage === 'submitted') expect(h.storage.settle).not.toHaveBeenCalled();
      else expect(h.storage.cancelUnbroadcastSubmitted).not.toHaveBeenCalled();
    };

    it.each(everyStage)('is released by the second try when it was %s', async (stage) => {
      const h = await started();
      stages[stage](h, () => h.end('paused by the session'));
      releaseOf(h, stage).mockRejectedValueOnce(failWith('bots.errors.storage'));
      await expect(h.run()).resolves.toBeUndefined();
      expectTries(h, stage, 2);
      expectNothingSent(h);
      expectReleased(h);
      expect(h.ledger.bots[0].status).toBe('paused');
      expect(h.errors()).toEqual([]);
      expect(h.storage.flagBot).not.toHaveBeenCalled();
      expect(h.ledger.bots[0].activity.filter((item) => item.id === h.ledger.orders[0].id)).toMatchObject([
        { message: 'bots.events.sessionPaused' },
      ]);
    });

    it.each(everyStage.flatMap((stage) => everyEnding.map((how) => [stage, how] as const)))(
      'keeps a %s order reserved and says so when both tries fail for a bot that was %s',
      async (stage, how) => {
        const h = await started();
        stages[stage](h, () => h.end(how));
        releaseOf(h, stage).mockRejectedValue(failWith('bots.errors.storage'));
        const portfolio = clone(h.ledger.bots[0].portfolio);
        expect(await h.run()).toMatchObject({ name: 'BotFlagged', message: 'bots.errors.pending', logged: true });
        expectTries(h, stage, 2);
        expectNothingSent(h);
        expect(h.ledger.orders).toHaveLength(1);
        expect(h.ledger.orders[0].status).toBe(stage);
        expect(h.ledger.bots[0].portfolio).toEqual(portfolio);
        expect(h.storage.flagBot).toHaveBeenCalledExactlyOnceWith(h.bot.id, 'bots.errors.pending', {
          pendingOrderId: h.ledger.orders[0].id,
        });
        expectStatus(h, how);
        expect(h.errors()).toEqual(['bots.errors.pending']);
      }
    );

    it.each(['reserved', 'signed'] as const)(
      'counts as released when another tab finishes a %s order after the last try',
      async (stage) => {
        const h = await started();
        stages[stage](h, () => h.end('paused by the session'));
        releaseOf(h, stage).mockRejectedValue(failWith('bots.errors.storage'));
        asItIsFlagged(h, () => settleOrder(h.ledger, h.ledger.orders[0].id, neverSent));
        await expect(h.run()).resolves.toBeUndefined();
        expectTries(h, stage, 2);
        expectNothingSent(h);
        expectReleased(h);
        expect(h.storage.flagBot).toHaveBeenCalledOnce();
        expect(h.storage.saveBot).not.toHaveBeenCalled();
        expect(h.ledger.bots[0].status).toBe('paused');
        expect(h.errors()).toEqual([]);
      }
    );

    it('ends the session, and only that, when another tab finishes the order after the last try', async () => {
      const h = await started();
      stages.reserved(h, () => undefined);
      releaseOf(h, 'reserved').mockRejectedValue(failWith('bots.errors.storage'));
      asItIsFlagged(h, () => settleOrder(h.ledger, h.ledger.orders[0].id, neverSent));
      // The run ended, but its session is still open here and its pause is not stored yet.
      h.watch.withdrawn.mockReturnValueOnce(false).mockReturnValueOnce(true);
      await expect(h.run()).resolves.toBeUndefined();
      expect(h.lock).toHaveBeenCalledOnce();
      expect(h.ledger.bots[0].status).toBe('running');
      expect(h.errors()).toEqual([]);
    });

    it.each([
      ['still open', (): void => undefined],
      ['not readable', (h: Harness) => void vi.mocked(h.storage.listOrders).mockRejectedValueOnce(failWith('gone'))],
      ['missing', (h: Harness) => void (h.ledger.orders = [])],
    ] as const)('is reported without a second entry when its reason is logged already and it is %s', async (_, act) => {
      const h = await started();
      stages.reserved(h, () => {
        h.end('paused by the user');
        flagBotRecord(h.ledger, h.bot.id, 'bots.errors.pending');
      });
      releaseOf(h, 'reserved').mockRejectedValue(failWith('bots.errors.storage'));
      asItIsFlagged(h, () => act(h));
      expect(await h.run()).toMatchObject({ name: 'BotFlagged', message: 'bots.errors.pending', logged: true });
      await expect(vi.mocked(h.storage.flagBot!).mock.results[0].value).resolves.toBe('unchanged');
      expectStatus(h, 'paused by the user');
      expect(h.errors()).toEqual(['bots.errors.pending']);
      expect(h.storage.saveBot).not.toHaveBeenCalled();
    });

    it('stays reserved when the page can no longer take a submitted order back', async () => {
      const h = await started();
      stages.submitted(h, () => h.end('paused by the session'));
      delete h.storage.cancelUnbroadcastSubmitted;
      expect(await h.run()).toMatchObject({ message: 'bots.errors.pending', logged: true });
      expect(h.storage.settle).not.toHaveBeenCalled();
      expect(h.ledger.orders[0].status).toBe('submitted');
      expect(h.ledger.bots[0].status).toBe('attention');
    });

    it.each(everyStage)('is not settled again when a %s order turns out to be released already', async (stage) => {
      const h = await started();
      stages[stage](h, () => h.end('paused by the session'));
      const release = releaseOf(h, stage);
      const write = release.getMockImplementation() as (...args: unknown[]) => Promise<void>;
      // The write lands, and only its answer is lost.
      (release as unknown as ReturnType<typeof vi.fn>).mockImplementationOnce(async (...args: unknown[]) => {
        await write(...args);
        throw failWith('bots.errors.storage');
      });
      await expect(h.run()).resolves.toBeUndefined();
      expectTries(h, stage, 1);
      expectReleased(h);
      expect(h.errors()).toEqual([]);
    });

    it.each(['every read', 'every read after the first'] as const)(
      'is reported as a storage failure when %s of it fails',
      async (which) => {
        const h = await started();
        const list = vi.mocked(h.storage.listOrders);
        const read = list.getMockImplementation()!;
        stages.reserved(h, () => {
          h.end('paused by the session');
          list.mockRejectedValue(failWith('disconnected'));
          if (which !== 'every read') list.mockImplementationOnce(read);
          vi.mocked(h.storage.settle).mockRejectedValue(failWith('bots.errors.storage'));
        });
        expect(await h.run()).toMatchObject({ name: 'BotFlagged', message: 'bots.errors.storage', logged: true });
        // An order whose state is unknown is not written to.
        expect(h.storage.settle).toHaveBeenCalledTimes(which === 'every read' ? 0 : 1);
        expect(h.storage.flagBot).toHaveBeenCalledExactlyOnceWith(h.bot.id, 'bots.errors.storage', undefined);
        expect(h.ledger.orders[0].status).toBe('reserved');
        expect(h.ledger.bots[0].status).toBe('attention');
        expect(h.errors()).toEqual(['bots.errors.storage']);
      }
    );

    it('is released once a read that failed works again', async () => {
      const h = await started();
      stages.reserved(h, () => {
        h.end('paused by the session');
        vi.mocked(h.storage.listOrders).mockRejectedValueOnce(failWith('disconnected'));
      });
      await expect(h.run()).resolves.toBeUndefined();
      expectReleased(h);
    });

    it('is no proof of a release when the stored order is missing', async () => {
      const h = await started();
      stages.reserved(h, () => {
        h.end('paused by the session');
        h.ledger.orders = [];
      });
      expect(await h.run()).toMatchObject({ message: 'bots.errors.storage', logged: true });
      expect(h.ledger.bots[0].status).toBe('attention');
    });

    describe('while the run still stands', () => {
      /** What fails at each stage. A submitted order fails because its session was ended at that moment. */
      const failAt = (h: Harness, stage: Stage) => {
        stages[stage](h, () => stage === 'submitted' && h.executor.stop(h.bot.id));
        return stage === 'submitted' ? 'bots.errors.session' : 'bots.errors.stale';
      };
      const own = { onlyRunning: true };
      const kept = (h: Harness) => ({ pendingOrderId: h.ledger.orders[0].id });

      it.each(everyStage)('is released by the second try when it was %s', async (stage) => {
        const h = await started();
        const reason = failAt(h, stage);
        releaseOf(h, stage).mockRejectedValueOnce(failWith('bots.errors.storage'));
        expect(await h.run()).toEqual(new BotFlagged(reason, true));
        expectTries(h, stage, 2);
        expectNothingSent(h);
        expectReleased(h);
        expect(h.storage.flagBot).toHaveBeenCalledExactlyOnceWith(h.bot.id, reason, own);
        expect(h.storage.saveBot).not.toHaveBeenCalled();
        expect(h.ledger.bots[0].status).toBe('attention');
        expect(h.errors()).toEqual([reason]);
        expect(h.lock).toHaveBeenCalledOnce();
      });

      it.each(everyStage)(
        'is logged above the failure and reported when both tries fail for a %s one',
        async (stage) => {
          const h = await started();
          const reason = failAt(h, stage);
          releaseOf(h, stage).mockRejectedValue(failWith('bots.errors.storage'));
          const portfolio = clone(h.ledger.bots[0].portfolio);
          expect(await h.run()).toEqual(new BotFlagged('bots.errors.pending', true));
          expectTries(h, stage, 2);
          expectNothingSent(h);
          expect(h.ledger.orders).toHaveLength(1);
          expect(h.ledger.orders[0].status).toBe(stage);
          expect(h.ledger.bots[0]).toMatchObject({ status: 'attention', portfolio });
          expect(vi.mocked(h.storage.flagBot!).mock.calls).toEqual([
            [h.bot.id, reason, own],
            [h.bot.id, 'bots.errors.pending', kept(h)],
          ]);
          expect(h.errors()).toEqual(['bots.errors.pending', reason]);
          expect(h.lock).toHaveBeenCalledOnce();
        }
      );

      it('is reported as a storage failure when it cannot be read', async () => {
        const h = await started();
        stages.reserved(h, () => vi.mocked(h.storage.listOrders).mockRejectedValue(failWith('disconnected')));
        expect(await h.run()).toEqual(new BotFlagged('bots.errors.storage', true));
        expect(h.storage.settle).not.toHaveBeenCalled();
        expect(h.ledger.orders[0].status).toBe('reserved');
        expect(h.ledger.bots[0].status).toBe('attention');
        expect(h.errors()).toEqual(['bots.errors.storage', 'bots.errors.stale']);
      });

      it('leaves the failure as it is when another tab finishes the order after the last try', async () => {
        const h = await started();
        stages.reserved(h, () => undefined);
        releaseOf(h, 'reserved').mockRejectedValue(failWith('bots.errors.storage'));
        asItIsFlagged(h, () => undefined);
        asItIsFlagged(h, () => settleOrder(h.ledger, h.ledger.orders[0].id, neverSent));
        expect(await h.run()).toEqual(new BotFlagged('bots.errors.stale', true));
        expect(h.storage.flagBot).toHaveBeenCalledTimes(2);
        expectReleased(h);
        expect(h.ledger.bots[0].status).toBe('attention');
        expect(h.errors()).toEqual(['bots.errors.stale']);
      });

      it.each(['paused by the user', 'stopped'] as const)(
        'is logged alone, without a new status, for a bot that another tab shows as %s',
        async (how) => {
          const h = await started();
          stages.reserved(h, () => undefined);
          releaseOf(h, 'reserved').mockRejectedValue(failWith('bots.errors.storage'));
          asItIsFlagged(h, () => h.end(how));
          expect(await h.run()).toEqual(new BotFlagged('bots.errors.pending', true));
          expectStatus(h, how);
          expect(h.errors()).toEqual(['bots.errors.pending']);
          expect(h.storage.saveBot).not.toHaveBeenCalled();
        }
      );

      it('is logged once when its reason is the failure itself', async () => {
        const h = await started();
        vi.mocked(h.overrides.block).mockRejectedValueOnce(failWith('bots.errors.pending'));
        releaseOf(h, 'reserved').mockRejectedValue(failWith('bots.errors.storage'));
        expect(await h.run()).toEqual(new BotFlagged('bots.errors.pending', true));
        expect(h.ledger.orders[0].status).toBe('reserved');
        expect(h.errors()).toEqual(['bots.errors.pending']);
      });

      it('is logged below a fault, and the fault is reported', async () => {
        const h = await started();
        faults['a signature of another account'].arm(h, () => undefined);
        releaseOf(h, 'reserved').mockRejectedValue(failWith('bots.errors.storage'));
        expect(await h.run()).toEqual(new BotFlagged('bots.errors.intent', true));
        expectTries(h, 'reserved', 2);
        expect(vi.mocked(h.storage.flagBot!).mock.calls).toEqual([
          [h.bot.id, 'bots.errors.pending', kept(h)],
          [h.bot.id, 'bots.errors.intent', undefined],
        ]);
        expect(h.ledger.orders[0].status).toBe('reserved');
        expect(h.ledger.bots[0].status).toBe('attention');
        expect(h.errors()).toEqual(['bots.errors.intent', 'bots.errors.pending']);
      });

      it('is logged once when the ledger fails for the order and for its release', async () => {
        const h = await started();
        faults['a signature that the ledger cannot take'].arm(h, () =>
          vi.mocked(h.storage.listOrders).mockRejectedValue(failWith('disconnected'))
        );
        expect(await h.run()).toEqual(new BotFlagged('bots.errors.storage', true));
        expect(h.ledger.orders[0].status).toBe('reserved');
        expect(h.errors()).toEqual(['bots.errors.storage']);
      });

      it.each([
        ['running', undefined, 'attention'],
        ['paused by the user', 'paused by the user', 'paused'],
      ] as const)('does not hide a completed goal of a bot that is %s', async (_name, how, status) => {
        const h = await started(withGoal);
        vi.mocked(h.overrides.block).mockImplementationOnce(async () => {
          // A higher mark is stored meanwhile, so the check before the signature finds the loss limit reached.
          Object.assign(h.ledger.bots[0].goalState!, { peakValue: '110.5', lastValue: '105.3', returnPercent: '5.3' });
          return 42;
        });
        vi.mocked(h.storage.settle).mockImplementation(async () => {
          if (how) h.end(how);
          throw failWith('bots.errors.storage');
        });
        const failure = await h.run();
        // The scheduler finishes the goal when it hears this message, and only then.
        expect(failure).toEqual(
          how ? failWith('bots.errors.goalComplete') : new BotFlagged('bots.errors.goalComplete', false)
        );
        expectNothingSent(h);
        expect(h.sign).not.toHaveBeenCalled();
        expect(h.ledger.orders[0].status).toBe('reserved');
        expect(h.ledger.bots[0]).toMatchObject({ status, goalState: { outcome: 'loss' } });
        expect(h.storage.flagBot).toHaveBeenCalledExactlyOnceWith(h.bot.id, 'bots.errors.pending', kept(h));
        expect(h.errors()).toEqual(['bots.errors.pending']);
      });

      it.each(['missing', 'failing'] as const)('is reported with a full save when `flagBot` is %s', async (flag) => {
        const h = await started();
        if (flag === 'missing') delete h.storage.flagBot;
        else vi.mocked(h.storage.flagBot!).mockRejectedValue(failWith('bots.errors.storage'));
        stages.reserved(h, () => undefined);
        releaseOf(h, 'reserved').mockRejectedValue(failWith('bots.errors.storage'));
        expect(await h.run()).toEqual(new BotFlagged('bots.errors.pending', false));
        expect(h.ledger.orders[0].status).toBe('reserved');
        expect(h.ledger.bots[0].status).toBe('attention');
        expect(h.errors()).toEqual([]);
      });
    });

    it.each(['missing', 'failing'] as const)('is flagged with a full save when `flagBot` is %s', async (flag) => {
      const withoutFlag = (h: Harness) => {
        if (flag === 'missing') delete h.storage.flagBot;
        else vi.mocked(h.storage.flagBot!).mockRejectedValue(failWith('bots.errors.storage'));
        vi.mocked(h.storage.settle).mockRejectedValue(failWith('bots.errors.storage'));
      };
      // The run ended, and its pause is not stored yet.
      const open = await started();
      withoutFlag(open);
      stages.reserved(open, () => undefined);
      open.watch.withdrawn.mockReturnValueOnce(false).mockReturnValueOnce(true);
      expect(await open.run()).toMatchObject({ name: 'BotFlagged', message: 'bots.errors.pending', logged: false });
      expect(open.ledger.bots[0].status).toBe('attention');
      expect(open.ledger.orders[0].status).toBe('reserved');
      // Nothing else had ended the session, and an order that stays reserved ends it.
      expect(open.lock).toHaveBeenCalledOnce();
      // A stored pause or stop stays as it is, and nothing is written over it.
      for (const how of everyEnding) {
        const h = await started();
        withoutFlag(h);
        stages.reserved(h, () => h.end(how));
        expect(await h.run()).toMatchObject({ message: 'bots.errors.pending', logged: false });
        expect(h.ledger.bots[0].status).toBe(endings[how].status);
        expect(h.storage.saveBot).not.toHaveBeenCalled();
      }
      // The scheduler hears of the reservation also when that save fails.
      const broken = await started();
      withoutFlag(broken);
      vi.mocked(broken.storage.saveBot).mockRejectedValue(failWith('disconnected'));
      stages.reserved(broken, () => undefined);
      broken.watch.withdrawn.mockReturnValueOnce(false).mockReturnValueOnce(true);
      expect(await broken.run()).toMatchObject({ message: 'bots.errors.pending', logged: false });
    });
  });

  /** Goal progress is written because the fee token is dearer than at the last mark. Loss begins 5% below 110. */
  const withGoal = (h: ReturnType<typeof liveHarness>) => {
    h.bot.portfolio.holdings['0xin'] = toCodec('103.8', 18);
    h.bot.portfolio.initial = clone(h.bot.portfolio.holdings);
    h.bot.goal = {
      title: 'Grow the allocation',
      targetReturnPercent: '20',
      maxLossPercent: '5',
      durationMs: 3_600_000,
      lossMetric: 'drawdown',
    };
    h.bot.goalState = {
      startedAt: Date.now(),
      baselineValue: '100',
      peakValue: '110',
      lastValue: '104.8',
      returnPercent: '4.8',
      outcome: 'active',
    };
    h.ledger.bots[0] = clone(h.bot);
    vi.mocked(h.overrides.market).mockImplementation(
      async () => ({ timestamp: Date.now(), close: '0.5', feeClose: '1.1' }) as never
    );
  };
  /** The nth write of goal progress. The write before the second one also meets a higher mark: that is a loss. */
  const goalWrite = (h: Harness, nth: 1 | 2, write: Harness['storage']['saveGoalProgress']) => {
    const save = vi.mocked(h.storage.saveGoalProgress);
    const real = save.getMockImplementation()!;
    if (nth === 2)
      save.mockImplementationOnce(async (...args) => {
        const saved = await real(...args);
        Object.assign(h.ledger.bots[0].goalState!, { peakValue: '110.5', lastValue: '105.3', returnPercent: '5.3' });
        return saved;
      });
    save.mockImplementationOnce(write);
  };
  const signedAs = (h: Harness, act: () => void, changes: object) =>
    h.sign.mockImplementationOnce(async () => {
      act();
      return { ...h.tx, ...changes };
    });
  const era = (period: number, phase: number) => ({
    isMortalEra: true,
    asMortalEra: { period: { toNumber: () => period }, phase: { toNumber: () => phase } },
  });
  interface Failure {
    reason: string;
    orders: 0 | 1;
    prepare?: typeof withGoal;
    /** `act` runs at the moment of the failure. */
    arm(h: Harness, act: () => void): unknown;
  }
  const refusedStep = (step: 'reserve' | 'markSigned' | 'markSubmitted', message = 'bots.errors.storage') => ({
    reason: message,
    orders: step === 'reserve' ? (0 as const) : (1 as const),
    arm: (h: Harness, act: () => void) =>
      (vi.mocked(h.storage[step]) as unknown as ReturnType<typeof vi.fn>).mockImplementationOnce(async () => {
        act();
        throw failWith(message);
      }),
  });
  const goalFailure = (nth: 1 | 2, reason: string, write: (h: Harness) => boolean): Failure => ({
    reason,
    orders: 0,
    prepare: withGoal,
    arm: (h, act) =>
      goalWrite(h, nth, async () => {
        act();
        return write(h);
      }),
  });
  const rejects = (message: string) => (): boolean => {
    throw failWith(message);
  };
  const wrongSignature = (changes: (h: Harness) => object): Failure => ({
    reason: 'bots.errors.intent',
    orders: 1,
    arm: (h, act) => signedAs(h, act, changes(h)),
  });

  const faults: Record<string, Failure> = {
    'goal progress that cannot be written': goalFailure(1, 'bots.errors.storage', rejects('disconnected')),
    'goal progress that is refused for no known reason': goalFailure(1, 'bots.errors.stale', () => false),
    'a reached loss limit that cannot be written': goalFailure(2, 'bots.errors.storage', rejects('disconnected')),
    'a reached loss limit that is refused for no known reason': goalFailure(2, 'bots.errors.stale', () => false),
    'goal progress that cannot be written with an order reserved': {
      ...goalFailure(1, 'bots.errors.storage', rejects('disconnected')),
      orders: 1,
      arm: (h, act) => {
        vi.mocked(h.overrides.block).mockImplementationOnce(async () => {
          // Another mark is stored meanwhile, so the check before the signature has something to write.
          Object.assign(h.ledger.bots[0].goalState!, { lastValue: '104.7', returnPercent: '4.7' });
          vi.mocked(h.storage.saveGoalProgress).mockImplementationOnce(async () => {
            act();
            throw failWith('disconnected');
          });
          return 42;
        });
      },
    },
    'a built call that is no swap': {
      reason: 'bots.errors.intent',
      orders: 0,
      arm: (h, act) =>
        Object.defineProperty(h.tx, 'method', {
          get: () => {
            act();
            return { section: 'assets', method: 'transfer', toHex: () => '0x1234' };
          },
        }),
    },
    'a signature for another call': wrongSignature(() => ({
      method: { section: 'liquidityProxy', method: 'swap', toHex: () => '0x9999' },
    })),
    'an unsigned answer': wrongSignature(() => ({ isSigned: false })),
    'a signature of another account': wrongSignature(() => ({ signer: { toString: () => 'other-account' } })),
    'an immortal signature': wrongSignature(() => ({ era: { isMortalEra: false } })),
    'an era that is too long': wrongSignature(() => ({ era: era(128, 0) })),
    'an era that is too short': wrongSignature(() => ({ era: era(2, 0) })),
    'an era with an impossible phase': wrongSignature(() => ({ era: era(64, 64) })),
    'an era that cannot be read': wrongSignature(() => ({ era: undefined })),
    'signed bytes that are no envelope': wrongSignature(() => ({ toHex: () => 'signed' })),
    'a reservation that the ledger cannot take': refusedStep('reserve'),
    'a signature that the ledger cannot take': refusedStep('markSigned'),
    'a submission that the ledger cannot take': refusedStep('markSubmitted'),
  };
  const everyFault = Object.keys(faults);

  describe.each(everyFault)('%s', (name) => {
    const fault = faults[name];

    it.each(
      everyEnding.flatMap((how) => [
        [how, 'before it', true],
        [how, 'after it, when the executor asked', false],
      ])
    )('is stored for a bot that was %s %s', async (ending, _when, endedFirst) => {
      const how = ending as Ending;
      const h = await started(fault.prepare);
      fault.arm(h, () => (endedFirst ? h.end(how) : h.endWhenAsked(how)));
      expect(await h.run()).toMatchObject({ name: 'BotFlagged', message: fault.reason, logged: true });
      expectNothingSent(h);
      expectReleased(h, fault.orders);
      expect(h.storage.flagBot).toHaveBeenCalledExactlyOnceWith(h.bot.id, fault.reason, undefined);
      expectStatus(h, how);
      expect(h.errors()).toEqual([fault.reason]);
    });

    it('flags a run that still stands in one transaction, with its reason', async () => {
      const h = await started(fault.prepare);
      fault.arm(h, () => undefined);
      expect(await h.run()).toMatchObject({ name: 'BotFlagged', message: fault.reason, logged: true });
      expectNothingSent(h);
      expectReleased(h, fault.orders);
      expect(h.storage.flagBot).toHaveBeenCalledExactlyOnceWith(h.bot.id, fault.reason, undefined);
      expect(h.storage.saveBot).not.toHaveBeenCalled();
      expect(h.ledger.bots[0].status).toBe('attention');
      expect(h.errors()).toEqual([fault.reason]);
      expect(h.lock).toHaveBeenCalledOnce();
    });
  });

  it('logs a reservation that stays next to the fault, and reports the fault', async () => {
    const h = await started();
    faults['a signature of another account'].arm(h, () => h.end('paused by the session'));
    vi.mocked(h.storage.settle).mockRejectedValue(failWith('bots.errors.storage'));
    expect(await h.run()).toMatchObject({ name: 'BotFlagged', message: 'bots.errors.intent', logged: true });
    expect(h.ledger.orders[0].status).toBe('reserved');
    expect(h.ledger.bots[0].status).toBe('attention');
    expect(h.errors().sort()).toEqual(['bots.errors.intent', 'bots.errors.pending']);
  });

  it('reports only the fault when another tab finishes the order after the last try', async () => {
    const h = await started();
    faults['a signature of another account'].arm(h, () => h.end('paused by the session'));
    vi.mocked(h.storage.settle).mockRejectedValue(failWith('bots.errors.storage'));
    asItIsFlagged(h, () => settleOrder(h.ledger, h.ledger.orders[0].id, neverSent));
    expect(await h.run()).toMatchObject({ name: 'BotFlagged', message: 'bots.errors.intent', logged: true });
    expectReleased(h);
    expect(h.ledger.bots[0].status).toBe('attention');
    expect(h.errors()).toEqual(['bots.errors.intent']);
  });

  describe('a run that still stood when the executor asked about the failure', () => {
    /** The pause or stop is stored while the order is released: after the last question, before the flag. */
    const endInRelease = (h: Harness, how: Ending) => {
      const settle = vi.mocked(h.storage.settle).getMockImplementation()!;
      vi.mocked(h.storage.settle).mockImplementationOnce(async (...args) => {
        await settle(...args);
        h.end(how);
      });
    };

    it.each(everyEnding)('keeps the fault of a bot that was %s during the release', async (how) => {
      const h = await started();
      faults['a signature that the ledger cannot take'].arm(h, () => undefined);
      endInRelease(h, how);
      expect(await h.run()).toMatchObject({ name: 'BotFlagged', message: 'bots.errors.storage', logged: true });
      expectNothingSent(h);
      expectReleased(h);
      expect(h.storage.flagBot).toHaveBeenCalledExactlyOnceWith(h.bot.id, 'bots.errors.storage', undefined);
      expect(h.storage.saveBot).not.toHaveBeenCalled();
      expectStatus(h, how);
      expect(h.errors()).toEqual(['bots.errors.storage']);
    });

    it.each(everyEnding)('throws an ordinary failure itself for a bot that was %s during the release', async (how) => {
      const h = await started();
      vi.mocked(h.overrides.block).mockRejectedValueOnce(failWith('bots.errors.stale'));
      endInRelease(h, how);
      const failure = await h.run();
      expect(failure).toEqual(failWith('bots.errors.stale'));
      expect(failure).not.toBeInstanceOf(BotFlagged);
      expectReleased(h);
      // The ledger is asked, and answers that this record is not running any more.
      expect(h.storage.flagBot).toHaveBeenCalledExactlyOnceWith(h.bot.id, 'bots.errors.stale', { onlyRunning: true });
      await expect(vi.mocked(h.storage.flagBot!).mock.results[0].value).resolves.toBe('unchanged');
      expect(h.storage.saveBot).not.toHaveBeenCalled();
      expect(h.ledger.bots[0].status).toBe(endings[how].status);
      expect(h.errors()).toEqual([]);
    });

    it.each([...everyEnding, 'flagged'] as const)(
      'writes nothing for an ordinary failure when another tab shows the bot as %s right before the flag',
      async (how) => {
        const h = await started();
        vi.mocked(h.overrides.block).mockRejectedValueOnce(failWith('bots.errors.stale'));
        let before!: BotDefinition;
        asItIsFlagged(h, () => {
          if (how === 'flagged') flagBotRecord(h.ledger, h.bot.id, 'bots.errors.intent');
          else h.end(how);
          before = clone(h.ledger.bots[0]);
        });
        const failure = await h.run();
        expect(failure).toEqual(failWith('bots.errors.stale'));
        expect(failure).not.toBeInstanceOf(BotFlagged);
        expect(h.storage.saveBot).not.toHaveBeenCalled();
        expect(h.ledger.bots[0]).toEqual(before);
      }
    );

    /** The ledger fails once more while the order is given up. */
    const cleanups: Record<string, (h: Harness) => unknown> = {
      'the read of the order': (h) => vi.mocked(h.storage.listOrders).mockRejectedValueOnce(failWith('disconnected')),
      'the release': (h) => vi.mocked(h.storage.settle).mockRejectedValueOnce(failWith('disconnected')),
      'the read of the bot': (h) => {
        const settle = vi.mocked(h.storage.settle).getMockImplementation()!;
        vi.mocked(h.storage.settle).mockImplementationOnce(async (...args) => {
          await settle(...args);
          vi.mocked(h.storage.listBots).mockRejectedValueOnce(failWith('disconnected'));
        });
      },
      'the save of the bot': (h) => vi.mocked(h.storage.saveBot).mockRejectedValueOnce(failWith('disconnected')),
    };

    it.each(Object.keys(cleanups))('keeps the fault when %s fails as well', async (name) => {
      const h = await started();
      faults['a signature of another account'].arm(h, () => cleanups[name](h));
      expect(await h.run()).toMatchObject({ name: 'BotFlagged', message: 'bots.errors.intent', logged: true });
      expectNothingSent(h);
      // A second try releases what the first one could not, and the flag needs neither that read nor that save.
      expectReleased(h);
      expect(h.ledger.bots[0].status).toBe('attention');
      expect(h.errors()).toEqual(['bots.errors.intent']);
      expect(h.lock).toHaveBeenCalledOnce();
    });

    it.each(Object.keys(cleanups))('keeps an ordinary failure when %s fails as well', async (name) => {
      const h = await started();
      vi.mocked(h.overrides.block).mockImplementationOnce(async () => {
        cleanups[name](h);
        throw failWith('bots.errors.stale');
      });
      expect(await h.run()).toMatchObject({ name: 'BotFlagged', message: 'bots.errors.stale', logged: true });
      expectReleased(h);
      expect(h.ledger.bots[0].status).toBe('attention');
      expect(h.errors()).toEqual(['bots.errors.stale']);
    });

    it.each(
      (['missing', 'failing'] as const).flatMap((flag) =>
        (['the read of the bot', 'the save of the bot'] as const).map((name) => [flag, name] as const)
      )
    )('with `flagBot` %s, keeps an ordinary failure when %s fails as well', async (flag, name) => {
      const h = await started();
      if (flag === 'missing') delete h.storage.flagBot;
      else vi.mocked(h.storage.flagBot!).mockRejectedValue(failWith('bots.errors.storage'));
      vi.mocked(h.overrides.block).mockImplementationOnce(async () => {
        cleanups[name](h);
        throw failWith('bots.errors.stale');
      });
      const failure = await h.run();
      // Nothing was stored, so the scheduler flags the bot. It has to hear the real reason, not of the failed save.
      expect(failure).toEqual(failWith('bots.errors.stale'));
      expect(failure).not.toBeInstanceOf(BotFlagged);
      expectReleased(h);
      expect(h.ledger.bots[0].status).toBe('running');
      expect(h.errors()).toEqual([]);
    });

    it.each(['the read of the bot', 'the save of the bot'] as const)(
      'still names a completed goal when %s fails as well',
      async (name) => {
        const h = await started(withGoal);
        const { arm } = ordinary['the second goal write when the goal is already complete'];
        arm(h, () => {
          if (name === 'the save of the bot') return void cleanups[name](h);
          // The first read belongs to the refused goal write, and the second one to the save of the flag.
          const list = vi.mocked(h.storage.listBots);
          list.mockImplementationOnce(list.getMockImplementation()!).mockRejectedValueOnce(failWith('disconnected'));
        });
        const failure = await h.run();
        expect(failure).toEqual(failWith('bots.errors.goalComplete'));
        expect(failure).not.toBeInstanceOf(BotFlagged);
        expect(h.storage.flagBot).not.toHaveBeenCalled();
        expect(h.ledger.bots[0].status).toBe('running');
      }
    );

    it.each(['missing', 'failing'] as const)(
      'with `flagBot` %s, flags an ordinary failure with a full save and keeps its own message',
      async (flag) => {
        const h = await started();
        if (flag === 'missing') delete h.storage.flagBot;
        else vi.mocked(h.storage.flagBot!).mockRejectedValue(failWith('bots.errors.storage'));
        vi.mocked(h.overrides.block).mockRejectedValueOnce(failWith('1010: Invalid Transaction'));
        // The scheduler stores the reason, and turns a text of the node into the general message.
        expect(await h.run()).toEqual(new BotFlagged('1010: Invalid Transaction', false));
        expectReleased(h);
        expect(h.storage.saveBot).toHaveBeenCalledOnce();
        expect(h.ledger.bots[0].status).toBe('attention');
        expect(h.errors()).toEqual([]);
      }
    );

    it('never stores the text of a node or a wallet as the reason', async () => {
      const h = await started();
      vi.mocked(h.overrides.block).mockRejectedValueOnce(failWith('1010: Invalid Transaction'));
      expect(await h.run()).toEqual(new BotFlagged('bots.errors.operation', true));
      expect(h.errors()).toEqual(['bots.errors.operation']);
    });

    it('reports the fault also when the ledger takes nothing at all any more', async () => {
      const h = await started();
      faults['a signature of another account'].arm(h, () => {
        for (const write of [h.storage.settle, h.storage.saveBot, h.storage.flagBot!])
          (write as unknown as ReturnType<typeof vi.fn>).mockRejectedValue(failWith('disconnected'));
      });
      expect(await h.run()).toMatchObject({ name: 'BotFlagged', message: 'bots.errors.intent', logged: false });
      expect(h.ledger.orders[0].status).toBe('reserved');
      expect(h.ledger.bots[0].status).toBe('running');
    });
  });

  it('flags a fault with a full save when the storage has no `flagBot`', async () => {
    const h = await started();
    delete h.storage.flagBot;
    faults['a signature of another account'].arm(h, () => undefined);
    // The run ended, and its pause is not stored yet: no before the wallet, yes for the failure.
    h.watch.withdrawn.mockReturnValueOnce(false).mockReturnValueOnce(false).mockReturnValueOnce(true);
    expect(await h.run()).toMatchObject({ name: 'BotFlagged', message: 'bots.errors.intent', logged: false });
    expectReleased(h);
    expect(h.ledger.bots[0].status).toBe('attention');
  });

  /** Another tab may change the goal while the write is on its way: then the refusal is no fault. */
  const goalChanged: Record<string, (bot: BotDefinition) => void> = {
    'the goal was removed': (bot) => {
      delete bot.goal;
      delete bot.goalState;
    },
    'the goal was changed': (bot) => {
      bot.goal = { ...bot.goal!, targetReturnPercent: '30' };
    },
    'the goal period began again': (bot) => {
      bot.goalState = { ...bot.goalState!, startedAt: bot.goalState!.startedAt - 1 };
    },
    'the goal began at another value': (bot) => {
      bot.goalState = { ...bot.goalState!, baselineValue: '80', lastValue: '106', returnPercent: '32.5' };
    },
    'a higher peak was stored': (bot) => {
      const peakValue = '110.500000000000000001';
      bot.goalState = { ...bot.goalState!, peakValue, lastValue: '106', returnPercent: '6' };
    },
    'the goal is already complete': (bot) => {
      const completedAt = Date.now();
      bot.goalState = { ...bot.goalState!, lastValue: '104', returnPercent: '4', outcome: 'loss', completedAt };
    },
  };
  const ordinary: Record<string, Failure> = {
    ...Object.fromEntries(
      ([1, 2] as const).flatMap((nth) =>
        Object.entries(goalChanged).map(([name, change]) => [
          `the ${nth === 1 ? 'first' : 'second'} goal write when ${name}`,
          // The second write follows a goal that is complete: its refusal keeps that answer.
          goalFailure(nth, nth === 1 ? 'bots.errors.stale' : 'bots.errors.goalComplete', (h) => {
            change(h.ledger.bots[0]);
            return false;
          }),
        ])
      )
    ),
    'the first goal write when the record already holds it': {
      ...goalFailure(1, 'bots.errors.stale', () => false),
      arm: (h, act) =>
        goalWrite(h, 1, async (_id, _goal, state) => {
          act();
          h.ledger.bots[0].goalState = clone(state);
          return false;
        }),
    },
    'a prepared order that grew older than 30 seconds': {
      reason: 'bots.errors.intent',
      orders: 1,
      arm: (h, act) =>
        vi.mocked(h.overrides.block).mockImplementationOnce(async () => {
          act();
          vi.setSystemTime(Date.now() + 30_001);
          return 42;
        }),
    },
    'a balance read that fails like the ledger': {
      reason: 'bots.errors.storage',
      orders: 0,
      arm: (h, act) =>
        vi.mocked(h.overrides.balances).mockImplementationOnce(async () => {
          act();
          throw failWith('bots.errors.storage');
        }),
    },
    'a height read after the signature that fails like the ledger': {
      reason: 'bots.errors.storage',
      orders: 1,
      arm: (h, act) =>
        vi
          .mocked(h.overrides.block)
          .mockResolvedValueOnce(42)
          .mockImplementationOnce(async () => {
            act();
            throw failWith('bots.errors.storage');
          }),
    },
    ...Object.fromEntries(
      (['balance', 'pending', 'policy', 'session'] as const).map((key) => [
        `a reservation refused with ${key}`,
        refusedStep('reserve', `bots.errors.${key}`),
      ])
    ),
    'a submission refused with session': refusedStep('markSubmitted', 'bots.errors.session'),
    ...Object.fromEntries(
      (['markSigned', 'markSubmitted'] as const).map((step) => [
        `an order that another tab released before ${step}`,
        {
          reason: 'bots.errors.storage',
          orders: 1,
          arm: (h: Harness, act: () => void) =>
            (vi.mocked(h.storage[step]) as unknown as ReturnType<typeof vi.fn>).mockImplementationOnce(
              async (id: string) => {
                act();
                settleOrder(h.ledger, id, {
                  success: false,
                  outputCodec: '0',
                  actualFeeCodec: '0',
                  unbroadcast: true,
                });
                throw failWith('bots.errors.storage');
              }
            ),
        } satisfies Failure,
      ])
    ),
  };

  describe.each(Object.keys(ordinary))('%s', (name) => {
    const failure = ordinary[name];
    beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
    afterEach(() => vi.useRealTimers());

    it.each([
      ['before it', true],
      ['after it, when the executor asked', false],
    ] as const)('ends quietly for a run that ended %s', async (_when, endedFirst) => {
      const h = await started(failure.prepare);
      const how = 'paused by the session';
      failure.arm(h, () => (endedFirst ? h.end(how) : h.endWhenAsked(how)));
      await expect(h.run()).resolves.toBeUndefined();
      expectNothingSent(h);
      expectReleased(h, failure.orders);
      expect(h.storage.flagBot).not.toHaveBeenCalled();
      expect(h.ledger.bots[0].status).toBe('paused');
      expect(h.errors()).toEqual([]);
    });

    it('still flags a run that stands, with the same message', async () => {
      const h = await started(failure.prepare);
      failure.arm(h, () => undefined);
      // A completed goal is left to the scheduler, which finishes it and stores what there is to say.
      const logged = failure.reason !== 'bots.errors.goalComplete';
      expect(await h.run()).toMatchObject({ name: 'BotFlagged', message: failure.reason, logged });
      expect(h.ledger.bots[0].status).toBe('attention');
      expect(h.errors()).toEqual(logged ? [failure.reason] : []);
      expect(vi.mocked(h.storage.flagBot!).mock.calls).toEqual(
        logged ? [[h.bot.id, failure.reason, { onlyRunning: true }]] : []
      );
      expect(h.storage.saveBot).toHaveBeenCalledTimes(logged ? 0 : 1);
      expectNothingSent(h);
      expectReleased(h, failure.orders);
    });
  });

  describe('a ledger read that fails while an order is prepared', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(Date.UTC(2026, 11, 15, 14, 7));
    });
    afterEach(() => vi.useRealTimers());

    const plain = async (prepare?: (h: ReturnType<typeof liveHarness>) => void) => {
      const h = await started(prepare);
      return { h, order: buy as Parameters<BotLiveExecutor['execute']>[1] };
    };
    const starts = {
      'a plain bot': () => plain(),
      'a bot with a drawdown goal': () => plain(withGoal),
      'a goal whose progress the ledger refuses': () =>
        plain((h) => {
          withGoal(h);
          vi.mocked(h.storage.saveGoalProgress).mockResolvedValue(false);
        }),
      'a Smart bot': async () => {
        const bot = smartExecutionBot(Date.now());
        Object.assign(bot, { status: 'idle', sessionExpiresAt: 0 });
        const h = liveHarness(bot.network, bot);
        await h.executor.authorize(h.bot);
        const evaluated = clone(h.ledger.bots[0]);
        evaluated.state.lastEvaluatedAt = Date.now();
        evaluated.state.lastRuleObservationAt = Math.floor(Date.now() / 3_600_000) * 3_600_000;
        evaluated.portfolio.guardPeakCodec ??= evaluated.portfolio.initial[XOR.address];
        saveBotRecord(h.ledger, evaluated);
        return { h, order: { action: 'buy', amount: '1.18', reason: 'bots.rules.entryMatch' } as const };
      },
      'a campaign bot': async () => {
        const h = campaignLiveHarness();
        await h.executor.authorizeCampaign(h.campaign.id, 'password');
        return { h, order: buy };
      },
    };
    type Start = keyof typeof starts;
    type List = 'listBots' | 'listCampaigns';
    const reads: [Start, List][] = [
      ...(Object.keys(starts) as Start[]).map((start): [Start, List] => [start, 'listBots']),
      ['a campaign bot', 'listCampaigns'],
    ];

    /** Execute one order while the given reads of a list fail or stay silent, counted from the hand-over. */
    const attempt = async (
      start: Start,
      list: List,
      failing: number[] = [],
      silent?: { nth: number; reached: () => void }
    ) => {
      const { h, order } = await starts[start]();
      h.storage.cancelUnbroadcastSubmitted = vi.fn(async (id, declined) =>
        cancelLocallyUnbroadcastSubmittedOrder(h.ledger, id, declined)
      );
      let count = 0;
      let beforeReserve: number | undefined;
      const listing = vi.mocked(h.storage[list]!);
      const read = listing.getMockImplementation()! as () => Promise<never>;
      listing.mockImplementation(async () => {
        if (failing.includes(++count)) throw new Error('bots.errors.storage');
        if (count !== silent?.nth) return read();
        silent.reached();
        return new Promise<never>(() => undefined);
      });
      const reserve = vi.mocked(h.storage.reserve);
      const reserving = reserve.getMockImplementation()!;
      reserve.mockImplementation(async (...args) => {
        beforeReserve = count;
        return reserving(...args);
      });
      let beforeSend: number | undefined;
      h.storage.markBroadcastAttempted = vi.fn(() => {
        beforeSend = count;
      });
      const asked = {
        signer: vi.mocked(h.overrides.signer),
        sign: h.sign,
        send: h.tx.send,
        prepare: vi.spyOn(h.agent, 'prepareSwap'),
        quote: vi.spyOn(h.agent, 'quoteSwap'),
        market: vi.mocked(h.overrides.market),
        history: vi.mocked(h.overrides.history),
        goal: vi.mocked(h.storage.saveGoalProgress),
        reserve,
      };
      const portfolio = clone(h.ledger.bots[0].portfolio);
      const failure: unknown = await h.executor.execute(h.bot, order).then(
        () => undefined,
        (error: unknown) => error
      );
      return {
        h,
        portfolio,
        total: count,
        beforeReserve: beforeReserve ?? count,
        beforeSend: beforeSend ?? count,
        /** Everything that the order did and left, without its random ids. */
        outcome: {
          failure: failure instanceof Error ? failure.message : failure,
          logged: failure instanceof BotFlagged ? failure.logged : undefined,
          operations: h.operations,
          orders: h.ledger.orders.map(({ id: _id, intentId: _intent, ...rest }) => rest),
          bots: h.ledger.bots.map(({ activity, ...rest }) => ({
            ...rest,
            activity: activity.map(({ kind, message }) => ({ kind, message })),
          })),
          asked: Object.fromEntries(Object.entries(asked).map(([name, call]) => [name, call.mock.calls.length])),
        },
      };
    };

    it.each(reads)('goes on as if nothing had happened when one read fails: %s, %s', async (start, list) => {
      const clean = await attempt(start, list);
      expect(clean.beforeReserve).toBeGreaterThan(0);
      if (start !== 'a goal whose progress the ledger refuses') expect(clean.h.tx.send).toHaveBeenCalledOnce();
      for (let nth = 1; nth <= clean.beforeSend; nth++) {
        const { outcome } = await attempt(start, list, [nth]);
        expect(outcome, `read ${nth} of ${clean.beforeSend}`).toEqual(clean.outcome);
      }
    });

    it('checks the allocations that the second try shows after the signature', async () => {
      const h = await started();
      const balances = clone(h.ledger.bots[0].portfolio.holdings);
      vi.mocked(h.overrides.balances).mockImplementation(async () => {
        if (h.sign.mock.calls.length) {
          // Another bot of the account was given the same tokens while the wallet signed.
          h.ledger.bots.push({ ...clone(h.bot), id: 'bot-2', status: 'running' });
          vi.mocked(h.storage.listBots).mockRejectedValueOnce(failWith('bots.errors.storage'));
        }
        return balances;
      });
      expect(await h.run()).toMatchObject({ message: 'bots.errors.balance' });
      expect(h.sign).toHaveBeenCalledOnce();
      expectNothingSent(h);
      expectReleased(h);
    });

    it.each(reads)('ends the run when the second try of a read fails as well: %s, %s', async (start, list) => {
      const clean = await attempt(start, list);
      for (let nth = 1; nth <= clean.beforeReserve; nth++) {
        const { h, outcome, portfolio } = await attempt(start, list, [nth, nth + 1]);
        expect(outcome.failure, `read ${nth}`).toBe('bots.errors.storage');
        expect(outcome.orders).toEqual([]);
        expect(outcome.asked).toMatchObject({ reserve: 0, sign: 0, send: 0 });
        expect(h.lock).toHaveBeenCalled();
        expect(h.ledger.bots[0].portfolio).toEqual(portfolio);
        // A campaign that could not be valued is paused as a whole. Any other bot is flagged with the reason.
        if (h.ledger.bots[0].status === 'paused') expect(start).toBe('a campaign bot');
        else {
          expect(h.ledger.bots[0].status).toBe('attention');
          expect(outcome.logged).toBe(true);
          expect(loggedErrors(h)).toEqual(['bots.errors.storage']);
        }
      }
    });

    it.each(reads)(
      'releases the order when a read fails twice between reservation and sending: %s, %s',
      async (start, list) => {
        const clean = await attempt(start, list);
        for (let nth = clean.beforeReserve + 1; nth <= clean.beforeSend; nth++) {
          const { h, outcome, portfolio } = await attempt(start, list, [nth, nth + 1]);
          expect(outcome.failure, `read ${nth}`).toBe('bots.errors.storage');
          expect(outcome.orders).toMatchObject([{ status: 'failed', unbroadcast: true, actualFeeCodec: '0' }]);
          expect(h.tx.send).not.toHaveBeenCalled();
          expect(h.storage.markBroadcastAttempted).not.toHaveBeenCalled();
          expect(h.lock).toHaveBeenCalled();
          expect(h.ledger.bots[0].portfolio).toEqual(portfolio);
          if (h.ledger.bots[0].status === 'paused') expect(start).toBe('a campaign bot');
          else {
            expect(h.ledger.bots[0].status).toBe('attention');
            expect(outcome.logged).toBe(true);
            expect(loggedErrors(h)).toEqual(['bots.errors.storage']);
          }
        }
      }
    );

    it.each(reads)('takes a second try that never answers for a failed one: %s, %s', async (start, list) => {
      const clean = await attempt(start, list);
      for (let nth = 1; nth <= clean.beforeSend; nth++) {
        const failed = await attempt(start, list, [nth, nth + 1]);
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
        const ended = vi.fn();
        const silence = later<void>();
        const running = attempt(start, list, [nth], { nth: nth + 1, reached: silence.resolve }).then(({ outcome }) =>
          ended(outcome)
        );
        // A read that is not tried again would end the order first: that fails below, not at the time limit.
        await Promise.race([silence.promise, running]);
        await vi.advanceTimersByTimeAsync(LEDGER_READ_MS);
        expect(ended, `read ${nth}`).toHaveBeenCalledExactlyOnceWith(failed.outcome);
        vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 15, 14, 7) });
      }
    });
  });

  describe('a failed wait for an order that was sent', () => {
    const steps: Record<string, { reason: string; arm(h: Harness, act: () => void): unknown }> = {
      'a receipt that contradicts the order': {
        reason: 'bots.errors.receipt',
        arm: (h, act) =>
          vi.mocked(h.overrides.receipt).mockImplementationOnce(async () => {
            act();
            throw failWith('bots.errors.receipt');
          }),
      },
      // The node's text is never stored. What matters is the order, which may have arrived all the same.
      'a refused send': {
        reason: 'bots.errors.pending',
        arm: (h, act) =>
          h.tx.send.mockImplementationOnce(async () => {
            act();
            throw failWith('1010: Invalid Transaction');
          }),
      },
      'a send that throws at once': {
        reason: 'bots.errors.pending',
        arm: (h, act) =>
          h.tx.send.mockImplementationOnce(() => {
            act();
            throw failWith('not connected');
          }),
      },
    };
    /** The order may be on its way: it stays reserved, and nothing was tried to take it back. */
    const expectKept = (h: Harness) => {
      expect(h.storage.markBroadcastAttempted).toHaveBeenCalledOnce();
      expect(h.ledger.orders).toHaveLength(1);
      expect(h.ledger.orders[0].status).toBe('submitted');
      expect(h.storage.settle).not.toHaveBeenCalled();
      expect(h.storage.cancelUnbroadcastSubmitted).not.toHaveBeenCalled();
    };

    it.each(Object.keys(steps).flatMap((name) => everyEnding.map((how) => [name, how] as const)))(
      'says why for %s when the bot was %s first',
      async (name, how) => {
        const h = await started();
        steps[name].arm(h, () => h.end(how));
        const { reason } = steps[name];
        expect(await h.run()).toMatchObject({ name: 'BotFlagged', message: reason, logged: true });
        expectKept(h);
        expect(h.storage.flagBot).toHaveBeenCalledExactlyOnceWith(h.bot.id, reason, {
          pendingOrderId: h.ledger.orders[0].id,
        });
        expectStatus(h, how);
        expect(h.errors()).toEqual([reason]);
        // The executor no longer asks once sending began.
        expect(h.watch.withdrawn).toHaveBeenCalledTimes(3);
      }
    );

    it.each(Object.keys(steps))('flags a running bot in one transaction for %s', async (name) => {
      const h = await started();
      steps[name].arm(h, () => undefined);
      const { reason } = steps[name];
      expect(await h.run()).toMatchObject({ name: 'BotFlagged', message: reason, logged: true });
      expectKept(h);
      expect(h.tx.send).toHaveBeenCalledOnce();
      expect(h.storage.flagBot).toHaveBeenCalledExactlyOnceWith(h.bot.id, reason, {
        pendingOrderId: h.ledger.orders[0].id,
      });
      expect(h.storage.saveBot).not.toHaveBeenCalled();
      expect(h.ledger.bots[0].status).toBe('attention');
      expect(h.errors()).toEqual([reason]);
      expect(h.lock).toHaveBeenCalledOnce();
    });

    /** Another tab has found the order in a final block. */
    const fill = (h: Harness) => {
      const [{ id, txHash, signedEnvelopeDigest }] = h.ledger.orders;
      const block = { blockHash: `0x${'2'.repeat(64)}`, blockNumber: 43, extrinsicIndex: 0 };
      settleOrder(h.ledger, id, {
        success: true,
        outputCodec: '2000000000000000000',
        actualFeeCodec: '100000000000000000',
        finalized: { ...block, txHash: txHash!, signedEnvelopeDigest: signedEnvelopeDigest! },
      });
    };
    /** Another tab has proved that the order expired: its era ends at block 104. */
    const expire = (h: Harness) =>
      settleOrder(h.ledger, h.ledger.orders[0].id, {
        success: false,
        outputCodec: '0',
        actualFeeCodec: '0',
        expired: { finalizedBlock: 106, scannedFrom: 1, scannedThrough: 106 },
      });

    it.each([
      ['filled', fill, 'confirmed', 1],
      ['proved expired', expire, 'failed', 0],
    ] as const)(
      'trades on after a refused send when the order was %s meanwhile',
      async (_name, act, status, trades) => {
        const h = await started();
        steps['a refused send'].arm(h, () => act(h));
        await expect(h.run()).resolves.toBeUndefined();
        expect(h.ledger.orders[0].status).toBe(status);
        expect(h.ledger.bots[0]).toMatchObject({ status: 'running', portfolio: { trades } });
        expect(h.errors()).toEqual([]);
        expect(h.storage.flagBot).not.toHaveBeenCalled();
        expect(h.storage.saveBot).not.toHaveBeenCalled();
        expect(h.lock).not.toHaveBeenCalled();
        // The same session sends the next order.
        h.tx.hash.toHex = () => `0x${'3'.repeat(64)}`;
        await h.executor.execute(h.bot, buy);
        expect(h.tx.send).toHaveBeenCalledTimes(2);
        expect(h.ledger.orders[1].status).toBe('confirmed');
      }
    );

    it.each(everyEnding)('changes nothing after a refused send of a filled order when the bot was %s', async (how) => {
      const h = await started();
      steps['a refused send'].arm(h, () => {
        fill(h);
        h.end(how);
      });
      await expect(h.run()).resolves.toBeUndefined();
      expect(h.storage.flagBot).not.toHaveBeenCalled();
      expect(h.ledger.bots[0].status).toBe(endings[how].status);
      expect(h.errors()).toEqual([]);
    });

    it.each([
      ['has another hash', (order: BotOrder) => void (order.txHash = `0x${'9'.repeat(64)}`)],
      ['has no receipt', (order: BotOrder) => void delete order.finalized],
      [
        'has a proof that ends too early',
        (order: BotOrder) => {
          delete order.finalized;
          order.status = 'failed';
          order.expired = { finalizedBlock: 105, scannedFrom: 1, scannedThrough: 105 };
        },
      ],
    ] as const)('reports a refused send when the finished order %s', async (_name, change) => {
      const h = await started();
      steps['a refused send'].arm(h, () => {
        fill(h);
        change(h.ledger.orders[0]);
      });
      // The ledger holds no open order to log a reason for, so the scheduler hears the failure itself.
      const failure = await h.run();
      expect(failure).toEqual(failWith('1010: Invalid Transaction'));
      expect(failure).not.toBeInstanceOf(BotFlagged);
      expect(h.lock).toHaveBeenCalledOnce();
      expect(h.errors()).toEqual([]);
    });

    it.each([
      ['cannot be read', (h: Harness) => vi.mocked(h.storage.listOrders).mockRejectedValueOnce(failWith('gone'))],
      [
        'is not among the orders',
        (h: Harness) => vi.mocked(h.storage.listOrders).mockImplementationOnce(async () => []),
      ],
      [
        'is the only open one next to a filled one',
        (h: Harness) => {
          const open = clone(h.ledger.orders[0]);
          const finalized = { blockHash: `0x${'2'.repeat(64)}`, blockNumber: 43, extrinsicIndex: 0 };
          const earlier = { ...open, id: 'earlier', status: 'confirmed', finalized } as unknown as BotOrder;
          vi.mocked(h.storage.listOrders).mockImplementationOnce(async () => [earlier, open]);
        },
      ],
    ] as const)('keeps the order after a refused send when it %s', async (_name, act) => {
      const h = await started();
      steps['a refused send'].arm(h, () => act(h));
      expect(await h.run()).toEqual(new BotFlagged('bots.errors.pending', true));
      expectKept(h);
      expect(h.errors()).toEqual(['bots.errors.pending']);
    });

    it.each(everyEnding)(
      'throws a contradiction itself when the order was filled meanwhile and the bot was %s',
      async (how) => {
        const h = await started();
        steps['a receipt that contradicts the order'].arm(h, () => {
          fill(h);
          h.end(how);
        });
        const failure = await h.run();
        expect(failure).toEqual(failWith('bots.errors.receipt'));
        expect(failure).not.toBeInstanceOf(BotFlagged);
        expect(h.storage.flagBot).toHaveBeenCalledOnce();
        expect(h.storage.saveBot).not.toHaveBeenCalled();
        expect(h.ledger.orders[0].status).toBe('confirmed');
        expect(h.ledger.bots[0].status).toBe(endings[how].status);
        expect(h.errors()).toEqual([]);
      }
    );

    it.each([
      ['still open', (): void => undefined],
      ['not readable', (h: Harness) => void vi.mocked(h.storage.listOrders).mockRejectedValueOnce(failWith('gone'))],
    ] as const)('is reported without a second entry when it is logged already and the order is %s', async (_, act) => {
      const h = await started();
      steps['a receipt that contradicts the order'].arm(h, () => {
        h.end('paused by the user');
        flagBotRecord(h.ledger, h.bot.id, 'bots.errors.receipt');
      });
      asItIsFlagged(h, () => act(h));
      expect(await h.run()).toMatchObject({ name: 'BotFlagged', message: 'bots.errors.receipt', logged: true });
      await expect(vi.mocked(h.storage.flagBot!).mock.results[0].value).resolves.toBe('unchanged');
      expectKept(h);
      expectStatus(h, 'paused by the user');
      expect(h.errors()).toEqual(['bots.errors.receipt']);
    });

    it('keeps a stored pause and reports the failure when the storage has no `flagBot`', async () => {
      const h = await started();
      delete h.storage.flagBot;
      steps['a refused send'].arm(h, () => h.end('paused by the user'));
      expect(await h.run()).toMatchObject({ name: 'BotFlagged', message: 'bots.errors.pending', logged: false });
      expectKept(h);
      expectStatus(h, 'paused by the user');
    });
  });

  it('throws an ordinary failure itself when a pause was stored that the scheduler does not know of', async () => {
    const h = await started();
    // Another tab paused the bot. The scheduler here still answers no, and nothing was sent.
    vi.mocked(h.overrides.block).mockImplementationOnce(async () => {
      Object.assign(h.ledger.bots[0], { status: 'paused' });
      return 42;
    });
    const failure = await h.run();
    expect(failure).toEqual(new Error('bots.errors.session'));
    expect(failure).not.toBeInstanceOf(BotFlagged);
    expectNothingSent(h);
    expectReleased(h);
    expect(h.ledger.bots[0].status).toBe('paused');
    // Nothing is written over a record that keeps its status. The ledger decides that, in one transaction.
    expect(h.storage.saveBot).not.toHaveBeenCalled();
    expect(h.storage.flagBot).toHaveBeenCalledExactlyOnceWith(h.bot.id, 'bots.errors.session', { onlyRunning: true });
    expect(h.errors()).toEqual([]);
  });

  it('ends only the session that the failed order belongs to', async () => {
    const h = await started();
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(h.overrides.block).mockImplementationOnce(async () => {
      await held;
      return 42;
    });
    // Behind a running order wait a new start of the bot and, handed over before it, an order of the old run.
    const first = h.executor.execute(h.bot, buy);
    await vi.waitFor(() => expect(h.overrides.block).toHaveBeenCalled());
    const start = h.executor.authorize(clone(h.ledger.bots[0]), 'password');
    const late = h.executor.execute(h.bot, buy).catch((error: unknown) => error);
    release();
    await first;
    await start;
    vi.mocked(h.overrides.block).mockRejectedValueOnce(failWith('bots.errors.stale'));
    expect(await late).toMatchObject({ message: 'bots.errors.stale' });
    // The new start locked the old session. The new one is still there.
    expect(h.lock).toHaveBeenCalledOnce();
    h.executor.stop(h.bot.id);
    expect(h.lock).toHaveBeenCalledTimes(2);
  });

  it('does not cancel a start that waits behind the failing order of the run it follows', async () => {
    const h = await started();
    let start!: Promise<void>;
    vi.mocked(h.overrides.block).mockImplementationOnce(async () => {
      h.end('paused by the session');
      // The user starts the bot again while the old order is still being given up.
      start = h.executor.authorize(clone(h.ledger.bots[0]), 'password');
      throw failWith('bots.errors.stale');
    });
    vi.mocked(h.storage.settle).mockRejectedValueOnce(failWith('bots.errors.storage'));
    await expect(h.run()).resolves.toBeUndefined();
    await expect(start).resolves.toBeUndefined();
    expect(h.ledger.bots[0].status).toBe('running');
  });

  it('refuses a start that waits behind the last order of the run when that order stores a fault', async () => {
    const h = await started();
    let start!: Promise<string>;
    faults['a signature of another account'].arm(h, () => {
      h.end('paused by the session');
      // An automatic start reads the paused record and waits while the old order is still being given up.
      const saved = clone(h.ledger.bots[0]);
      start = h.executor.authorize(saved, 'password', { endsAt: saved.sessionExpiresAt }).then(
        () => 'started',
        (error: Error) => error.message
      );
    });
    expect(await h.run()).toMatchObject({ name: 'BotFlagged', message: 'bots.errors.intent', logged: true });
    expect(await start).toBe('bots.errors.session');
    // Only the first start was allocated, and only it reached the wallet.
    expect(h.storage.allocate).toHaveBeenCalledOnce();
    expect(h.overrides.signer).toHaveBeenCalledOnce();
    expect(h.ledger.bots[0].status).toBe('attention');
    expect(h.errors()).toEqual(['bots.errors.intent']);
    // The user has seen the reason and resumes.
    const flagged = clone(h.ledger.bots[0]);
    await h.executor.authorize(flagged, 'password', { endsAt: flagged.sessionExpiresAt });
    expect(h.storage.allocate).toHaveBeenCalledTimes(2);
    expect(h.ledger.bots[0].status).toBe('running');
    expect(h.errors()).toEqual(['bots.errors.intent']);
  });
});

describe('a start that a decision of the user overtakes', () => {
  const buy = { action: 'buy', amount: '1', reason: 'signal' } as const;
  const paused = (message: string) => ({
    status: 'paused' as const,
    activity: [{ id: message, timestamp: 1, kind: 'status' as const, message }],
  });
  const byUser = paused('bots.events.paused');
  const bySession = paused('bots.events.sessionPaused');
  const flagged = {
    status: 'attention' as const,
    activity: [
      { id: 'fault', timestamp: 2, kind: 'error' as const, message: 'bots.errors.intent' },
      ...bySession.activity,
    ],
  };

  /** Two bots of one account. The first holds the account's queue with an order until `release` is called. */
  async function waitingBehindAnOrder() {
    const h = liveHarness();
    vi.mocked(h.storage.allocate).mockImplementation(async (bot) => {
      h.ledger.bots = [...h.ledger.bots.filter((item) => item.id !== bot.id), clone(bot)];
    });
    vi.mocked(h.overrides.balances).mockResolvedValue({
      '0xin': toCodec('100', 18),
      '0xout': '0',
      [XOR.address]: toCodec('100', 18),
    });
    const second = { ...clone(h.bot), id: 'bot-2', ...clone(bySession) };
    h.ledger.bots.push(clone(second));
    await h.executor.authorize(h.bot, 'password');
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(h.overrides.block).mockImplementationOnce(async () => {
      await held;
      return 42;
    });
    const order = h.executor.execute(h.bot, buy);
    await vi.waitFor(() => expect(h.overrides.block).toHaveBeenCalledOnce());
    const start = h.executor.authorize(second, 'password').then(
      () => 'started',
      (error: Error) => error.message
    );
    const stored = () => h.ledger.bots.find((item) => item.id === 'bot-2')!;
    return { ...h, order, start, release, stored };
  }

  it('is refused when Pause was pressed while it waited behind an order of the account', async () => {
    const h = await waitingBehindAnOrder();
    // What the scheduler does for Pause: it ends the run at once and saves the user's pause.
    h.executor.stop('bot-2');
    Object.assign(h.stored(), clone(byUser));
    h.release();
    expect(await h.start).toBe('bots.errors.session');
    await h.order;
    expect(h.tx.send).toHaveBeenCalledOnce();
    expect(h.overrides.signer).toHaveBeenCalledOnce();
    expect(h.storage.allocate).toHaveBeenCalledOnce();
    expect(h.stored().status).toBe('paused');
    expect(pausedByUser(h.stored())).toBe(true);
    expect(runWasInterrupted(h.stored())).toBe(false);
  });

  it('is refused before any wallet access when the pause itself is not saved yet', async () => {
    const h = await waitingBehindAnOrder();
    h.executor.stop('bot-2');
    h.release();
    expect(await h.start).toBe('bots.errors.session');
    await h.order;
    expect(h.overrides.signer).toHaveBeenCalledOnce();
    expect(h.storage.allocate).toHaveBeenCalledOnce();
  });

  it('goes on behind the order when nothing was pressed', async () => {
    const h = await waitingBehindAnOrder();
    h.release();
    expect(await h.start).toBe('started');
    await h.order;
    expect(h.storage.allocate).toHaveBeenCalledTimes(2);
    expect(h.stored().status).toBe('running');
  });

  it.each([
    ['paused by the user', byUser, bySession],
    ['paused by the user', byUser, { status: 'running', activity: [] }],
    ['paused by the user', byUser, { status: 'attention', activity: [] }],
    ['stopped by the user', { status: 'stopped', activity: [] }, { status: 'running', activity: [] }],
    ['stopped by the user', { status: 'stopped', activity: [] }, byUser],
    ['flagged for a fault', flagged, bySession],
    ['flagged for a fault', flagged, byUser],
    ['flagged for a fault', flagged, { status: 'running', activity: [] }],
  ] as const)('is refused for a bot that another tab shows as %s', async (_name, saved, supplied) => {
    const h = liveHarness();
    Object.assign(h.ledger.bots[0], clone(saved));
    const before = clone(h.ledger.bots[0]);
    const older = { ...h.bot, ...clone(supplied) } as BotDefinition;
    // Neither a Continue of the run nor a new start.
    for (const options of [{ endsAt: h.bot.sessionExpiresAt }, {}])
      await expect(h.executor.authorize(clone(older), 'password', options)).rejects.toThrow('bots.errors.session');
    expect(h.overrides.signer).not.toHaveBeenCalled();
    expect(h.storage.allocate).not.toHaveBeenCalled();
    expect(h.ledger.bots[0]).toEqual(before);
  });

  it.each([
    ['resumes a bot that the user paused', byUser],
    ['continues a bot that the session paused', bySession],
    ['starts a stopped bot', { status: 'stopped', activity: [] }],
    ['starts a new bot', { status: 'idle', activity: [] }],
    ['resumes a bot that a fault flagged', flagged],
  ] as const)('%s when the caller knows the stored record', async (_name, saved) => {
    const h = liveHarness();
    Object.assign(h.ledger.bots[0], clone(saved));
    await h.executor.authorize(clone(h.ledger.bots[0]), 'password');
    expect(h.storage.allocate).toHaveBeenCalledOnce();
    expect(h.ledger.bots[0].status).toBe('running');
  });

  /** The shipped storage over one record in memory, shared by every tab that opens it. */
  function memoryDatabase(ledger: { bots: BotDefinition[]; orders: BotOrder[]; campaigns?: DiscoveryCampaign[] }) {
    let saved = structuredClone(ledger);
    const transaction = () => {
      let next: typeof saved | undefined;
      let aborted = false;
      const tx: Record<string, unknown> = {
        abort: () => {
          aborted = true;
        },
        objectStore: () => ({
          get: () => {
            const request: { result?: unknown; onsuccess?: () => void } = {};
            queueMicrotask(() => {
              request.result = structuredClone(saved);
              request.onsuccess?.();
              if (!aborted && next) saved = next;
              queueMicrotask(() => (tx[aborted ? 'onabort' : 'oncomplete'] as () => void)());
            });
            return request;
          },
          put: (value: typeof saved) => {
            next = structuredClone(value);
          },
        }),
      };
      return tx;
    };
    const open = () => {
      const request: { result?: unknown; onsuccess?: () => void } = {};
      queueMicrotask(() => {
        request.result = { transaction, close: () => undefined };
        request.onsuccess?.();
      });
      return request;
    };
    const factory = { open } as unknown as IDBFactory;
    return { tab: () => createBotStorage(factory), read: () => saved };
  }
  /** One tab with the shipped storage, and a second one that shares its record. `saved` is stored first. */
  function twoTabs(saved: Partial<BotDefinition>, h = liveHarness()) {
    const bot: BotDefinition = { ...clone(h.bot), sessionExpiresAt: 0, ...clone(saved) };
    const db = memoryDatabase({ bots: [bot], orders: [] });
    const own = db.tab();
    const allocate = vi.spyOn(own, 'allocate');
    const executor = createBotLiveExecutor(own, h.agent, h.overrides);
    bots.push(executor);
    return { ...h, bot, db, own, allocate, executor, other: db.tab(), stored: () => db.read().bots[0] };
  }
  type Tabs = ReturnType<typeof twoTabs>;
  const growth = { title: 'Grow', targetReturnPercent: '20', maxLossPercent: '5', durationMs: 3_600_000 };
  /** What the user, or a fault, stores in the other tab. */
  const decisions: Record<string, { status: string; store(h: Tabs): Promise<unknown> }> = {
    'pause by the user': { status: 'paused', store: ({ other, bot }) => other.pauseBot!(bot.id, 'user') },
    stop: { status: 'stopped', store: ({ other, bot }) => other.stopBot(bot.id) },
    fault: { status: 'attention', store: ({ other, bot }) => other.flagBot!(bot.id, 'bots.errors.intent') },
  };
  /** The moments at which a start waits for the wallet or the chain, after it read the record. */
  const waits: Record<string, (h: Tabs, act: () => Promise<unknown>) => unknown> = {
    'the wallet is asked': (h, act) =>
      vi.mocked(h.overrides.signer).mockImplementationOnce(async () => {
        await act();
        return { sign: h.sign, lock: h.lock } as never;
      }),
    'the balances are read': (h, act) =>
      vi.mocked(h.overrides.balances).mockImplementationOnce(async () => {
        await act();
        return clone(h.bot.portfolio.holdings);
      }),
  };

  it.each(
    Object.keys(decisions).flatMap((decision) =>
      Object.keys(waits).flatMap((wait) =>
        (['running', 'paused by the session'] as const).map((before) => [decision, wait, before] as const)
      )
    )
  )('keeps a %s that another tab stores while %s, for a bot that was %s', async (decision, wait, before) => {
    const h = twoTabs(before === 'running' ? { status: 'running' } : clone(bySession));
    const { status, store } = decisions[decision];
    let after!: BotDefinition;
    waits[wait](h, async () => {
      await store(h);
      after = clone(h.stored());
    });
    await expect(h.executor.authorize(h.bot, 'password')).rejects.toThrow('bots.errors.session');
    expect(after.status).toBe(status);
    expect(pausedByUser(after)).toBe(status === 'paused');
    // Nothing of the start is stored, and the key and the account are given back.
    expect(h.stored()).toEqual(after);
    expect(h.lock).toHaveBeenCalled();
    expect(h.release).toHaveBeenCalledOnce();
    // The start itself asked the ledger, and no session is left that could trade.
    expect(h.allocate).toHaveBeenCalledOnce();
    await expect(h.executor.execute(h.bot, buy)).rejects.toThrow('bots.errors.session');
    expect(h.sign).not.toHaveBeenCalled();
    expect(h.stored()).toEqual(after);
  });

  it.each(['idle', 'stopped'] as const)(
    'does not bring back a bot in state %s that another tab deleted before the start read it',
    async (status) => {
      const h = twoTabs({ status });
      await h.other.deleteBot(h.bot.id);
      await expect(h.executor.authorize(h.bot, 'password')).rejects.toThrow('bots.errors.session');
      expect(h.db.read()).toEqual({ bots: [], orders: [] });
      // Neither the account nor the wallet was asked for.
      expect(h.overrides.acquire).not.toHaveBeenCalled();
      expect(h.overrides.signer).not.toHaveBeenCalled();
      expect(h.overrides.balances).not.toHaveBeenCalled();
      expect(h.allocate).not.toHaveBeenCalled();
    }
  );

  /** The real scheduler of this tab. `act` runs after its last read of the record and before the executor's first. */
  function scheduled(h: Tabs, act: () => Promise<unknown>) {
    const authorize = vi.fn(async (...args: Parameters<BotLiveExecutor['authorize']>) => {
      await act();
      return h.executor.authorize(...args);
    });
    const controller = createBotTradingController({
      agent: h.agent,
      storage: h.own,
      live: { ...h.executor, authorize },
      history: h.overrides.history,
      identity: h.overrides.identity,
      market: h.overrides.market,
      ai: vi.fn(() => ({ disconnect: vi.fn() })),
      now: () => Date.now(),
      isExternal: () => true,
    } as never);
    return { controller, authorize };
  }
  type Scheduler = ReturnType<typeof scheduled>['controller'];

  it.each([
    ['deleted', undefined],
    ['edited', '1000'],
  ] as const)(
    'refuses a start through the scheduler of a bot that was %s after it had read it',
    async (_name, limit) => {
      const h = twoTabs({ status: 'idle' });
      let after!: BotDefinition[];
      const { controller, authorize } = scheduled(h, async () => {
        const [bot] = await h.other.listBots();
        if (!limit) await h.other.deleteBot(bot.id);
        else {
          bot.policy.maxTradeCodec['0xin'] = limit;
          await h.other.saveBot(bot);
        }
        after = clone(h.db.read().bots);
      });
      try {
        await controller.tick();
        await expect(controller.startBot(h.bot.id)).rejects.toThrow('bots.errors.session');
        expect(authorize).toHaveBeenCalledOnce();
        expect(after.map((bot) => bot.policy.maxTradeCodec['0xin'])).toEqual(limit ? [limit] : []);
        expect(h.db.read().bots).toEqual(after);
        expect(controller.sessionActiveIds.value).toEqual([]);
        expect(h.overrides.signer).not.toHaveBeenCalled();
      } finally {
        controller.dispose();
      }
    }
  );

  it('starts a former paper bot through the scheduler, which fills in the account and the network', async () => {
    const h = twoTabs({ status: 'idle', account: 'paper', network: 'paper' });
    const { controller, authorize } = scheduled(h, async () => undefined);
    try {
      await controller.tick();
      await controller.startBot(h.bot.id);
      expect(authorize).toHaveBeenCalledOnce();
      expect(h.stored()).toMatchObject({ status: 'running', account: h.wallet.address, network: '0xgenesis' });
      expect(controller.sessionActiveIds.value).toEqual([h.bot.id]);
    } finally {
      controller.dispose();
    }
  });

  it('refuses a start through the scheduler of a bot that another tab renamed after it had read it', async () => {
    const h = twoTabs({ status: 'idle' });
    let after!: BotDefinition;
    const { controller, authorize } = scheduled(h, async () => {
      const [bot] = await h.other.listBots();
      bot.name = 'New name';
      await h.other.saveBot(bot);
      after = clone(h.stored());
    });
    try {
      await controller.tick();
      await expect(controller.startBot(h.bot.id)).rejects.toThrow('bots.errors.session');
      expect(authorize).toHaveBeenCalledOnce();
      expect(h.stored()).toEqual(after);
      expect(h.stored()).toMatchObject({ name: 'New name', status: 'idle' });
      expect(controller.sessionActiveIds.value).toEqual([]);
      expect(h.overrides.signer).not.toHaveBeenCalled();
      // The next Start knows the new name.
      await controller.startBot(h.bot.id);
      expect(h.stored()).toMatchObject({ name: 'New name', status: 'running' });
    } finally {
      controller.dispose();
    }
  });

  /** A run with a goal, ten minutes old and with most of its hour left. The portfolio of the fixture is worth 11. */
  const openRun = (state: Partial<BotDefinition>): Partial<BotDefinition> => ({
    ...clone(state),
    sessionExpiresAt: Date.now() + 3_000_000,
    goal: growth,
    goalState: {
      startedAt: Date.now() - 600_000,
      baselineValue: '11',
      lastValue: '11',
      returnPercent: '0',
      outcome: 'active',
    },
  });
  /** What Stop, and then Reset goal, store in the other tab. */
  const stopElsewhere = ({ other, bot }: Tabs) => other.stopBot(bot.id);
  const resetElsewhere = async (h: Tabs) => {
    await stopElsewhere(h);
    const [bot] = await h.other.listBots();
    delete bot.goalState;
    bot.status = 'idle';
    await h.other.saveBot(bot, { resetGoal: true });
  };
  /** An AI bot whose tab was closed starts from its page, after its connection was entered again. */
  const aiRun = (h: Tabs) => {
    for (const bot of [h.bot, h.stored()]) bot.strategy.kind = 'ai';
  };
  const overtaken = {
    'Continue of a paused run': { state: bySession, options: { continueRun: true } },
    'Start of a flagged bot': { state: flagged, options: {} },
    'Start of an interrupted AI bot': { state: bySession, options: {}, prepare: aiRun },
  } as const;
  const inOtherTab = {
    'stopped it': { act: stopElsewhere, status: 'stopped' },
    'stopped it and reset its goal': { act: resetElsewhere, status: 'idle' },
  } as const;
  it.each(
    (Object.keys(overtaken) as (keyof typeof overtaken)[]).flatMap((start) =>
      (Object.keys(inOtherTab) as (keyof typeof inOtherTab)[]).flatMap((decision) =>
        (['the scheduler waits for the price', 'the executor has not read the bot yet'] as const).map(
          (moment) => [start, decision, moment] as const
        )
      )
    )
  )('refuses the %s when another tab %s while %s', async (start, decision, moment) => {
    const { state, options, ...rest } = overtaken[start];
    const { act, status } = inOtherTab[decision];
    const h = twoTabs(openRun(clone(state)));
    if ('prepare' in rest) rest.prepare(h);
    let after!: BotDefinition;
    const decide = async () => {
      await act(h);
      after = clone(h.stored());
    };
    const inPrice = moment === 'the scheduler waits for the price';
    const { controller } = scheduled(h, async () => {
      if (!inPrice) await decide();
    });
    try {
      await controller.tick();
      if ('prepare' in rest)
        await controller.connectProvider(h.bot.id, { apiKey: 'test-only', model: 'model-1', endpoint: '' });
      const price = vi.mocked(h.overrides.market).getMockImplementation()!;
      if (inPrice)
        vi.mocked(h.overrides.market).mockImplementationOnce(async (...args) => {
          await decide();
          return price(...args);
        });
      await expect(controller.startBot(h.bot.id, options)).rejects.toThrow('bots.errors.session');
      expect(after).toMatchObject({ status, sessionExpiresAt: 0 });
      expect(after.goalState === undefined).toBe(status === 'idle');
      expect(h.stored()).toEqual(after);
      expect(h.overrides.signer).not.toHaveBeenCalled();
      expect(h.allocate).not.toHaveBeenCalled();
      expect(controller.sessionActiveIds.value).toEqual([]);
    } finally {
      controller.dispose();
    }
  });

  describe('or that another tab overtakes with the progress of the goal', () => {
    const drawdown = { ...growth, lossMetric: 'drawdown' as const };
    /** The bot with a goal that is measured from its peak. A stopped one has no end time. */
    const withPeak = (state: Partial<BotDefinition>): Partial<BotDefinition> => {
      const run = openRun(state);
      return {
        ...run,
        ...(state.status === 'stopped' ? { sessionExpiresAt: 0 } : {}),
        goal: drawdown,
        goalState: { ...run.goalState!, peakValue: '11' },
      };
    };
    /** Look at the goal in the other tab at a price of XOR, and store what it sees. The other holding is worth 10. */
    const look = async (h: Tabs, xorPrice: string): Promise<BotDefinition> => {
      const [bot] = await h.other.listBots();
      const now = Date.now();
      const seen = evaluateBotGoal(bot, now, { timestamp: now, close: '0.5', feeClose: xorPrice })!;
      expect(await h.other.saveGoalProgress(bot.id, bot.goal!, seen)).toBe(true);
      return clone(h.stored());
    };
    const runs = {
      'Start of a stopped bot': { state: { status: 'stopped' as const, activity: byUser.activity }, continued: false },
      'Start of a run that the session paused': { state: bySession, continued: false },
      'Continue of a run that the session paused': { state: bySession, continued: true },
    };
    const moments: Record<string, (h: Tabs, act: () => Promise<unknown>) => unknown> = {
      'the start waits for the account': (h, act) =>
        vi.spyOn(h.own, 'listBots').mockImplementationOnce(async () => {
          await act();
          return h.other.listBots();
        }),
      ...waits,
    };
    const cases = (Object.keys(runs) as (keyof typeof runs)[]).flatMap((run) =>
      Object.keys(moments).map((moment) => [run, moment] as const)
    );

    it.each(cases)('refuses the %s when the goal ended while %s', async (run, moment) => {
      const { state, continued } = runs[run];
      const h = twoTabs(withPeak(state));
      let after!: BotDefinition;
      moments[moment](h, async () => (after = await look(h, '0.1')));
      const options = continued ? { endsAt: h.bot.sessionExpiresAt } : {};
      await expect(h.executor.authorize(h.bot, 'password', options)).rejects.toThrow('bots.errors.goalComplete');
      expect(after.goalState).toMatchObject({ outcome: 'loss', lastValue: '10.1' });
      // Nothing of the start is stored, and the key and the account are given back.
      expect(h.stored()).toEqual(after);
      expect(h.allocate).toHaveBeenCalledOnce();
      expect(h.lock).toHaveBeenCalled();
      expect(h.release).toHaveBeenCalledOnce();
      // No session is left that could trade.
      await expect(h.executor.execute(h.bot, buy)).rejects.toThrow('bots.errors.session');
      expect(h.sign).not.toHaveBeenCalled();
      expect(h.stored()).toEqual(after);
    });

    it.each(cases)('keeps a higher peak in the %s that was stored while %s', async (run, moment) => {
      const { state, continued } = runs[run];
      const h = twoTabs(withPeak(state));
      let after!: BotDefinition;
      moments[moment](h, async () => (after = await look(h, '1.9')));
      await h.executor.authorize(h.bot, 'password', continued ? { endsAt: h.bot.sessionExpiresAt } : {});
      expect(after.goalState).toMatchObject({ outcome: 'active', peakValue: '11.9' });
      expect(h.stored()).toMatchObject({ status: 'running', goalState: after.goalState });
      // 11.2 is 5.9% below the peak, and above the 11 that the start had seen.
      expect((await look(h, '1.2')).goalState).toMatchObject({ outcome: 'loss', lastValue: '11.2' });
      await expect(h.executor.execute(h.bot, buy)).rejects.toThrow();
      expect(h.sign).not.toHaveBeenCalled();
    });

    it.each([
      ['its goal was reset', async (controller: Scheduler, id: string) => controller.resetGoal(id)],
      [
        'its goal was edited',
        async (controller: Scheduler, id: string) => {
          const bot = clone(controller.bots.value.find((item) => item.id === id)!);
          await controller.updateBot({ ...bot, goal: { ...drawdown, maxLossPercent: '10' } });
        },
      ],
    ])('says so on the page, and starts the bot again after %s', async (_name, begin) => {
      const h = twoTabs(withPeak(runs['Start of a stopped bot'].state));
      let after!: BotDefinition;
      const { controller } = scheduled(h, async () => {
        after ??= await look(h, '0.1');
      });
      try {
        await controller.initialize();
        await controller.tick();
        await expect(controller.startBot(h.bot.id)).rejects.toThrow('bots.errors.goalComplete');
        expect(controller.error.value).toBe('bots.errors.goalComplete');
        expect(controller.sessionActiveIds.value).toEqual([]);
        expect(h.stored()).toEqual(after);
        expect(after).toMatchObject({ status: 'stopped', goalState: { outcome: 'loss' } });
        // The next Start reads the end itself and never comes to the wallet.
        const asked = vi.mocked(h.overrides.signer).mock.calls.length;
        await expect(controller.startBot(h.bot.id)).rejects.toThrow('bots.errors.goalComplete');
        expect(h.overrides.signer).toHaveBeenCalledTimes(asked);

        await begin(controller, h.bot.id);
        expect(h.stored().goalState).toBeUndefined();
        await controller.startBot(h.bot.id);
        expect(h.stored()).toMatchObject({ status: 'running', goalState: { baselineValue: '11', outcome: 'active' } });
        expect(h.stored().goalState!.startedAt).toBeGreaterThan(after.goalState!.startedAt);
        expect(controller.sessionActiveIds.value).toEqual([h.bot.id]);
      } finally {
        controller.dispose();
      }
    });

    it('starts a paper bot that was made a live bot with a new goal period', async () => {
      const h = twoTabs({ ...withPeak(byUser), mode: 'paper' });
      const { controller } = scheduled(h, async () => undefined);
      try {
        await controller.initialize();
        await controller.tick();
        const { goalState } = await look(h, '1.9');
        await controller.updateBot({ ...clone(h.stored()), mode: 'live' });
        await controller.startBot(h.bot.id);
        expect(h.stored()).toMatchObject({ mode: 'live', status: 'running', goalState: { peakValue: '11' } });
        expect(h.stored().goalState!.startedAt).toBeGreaterThan(goalState!.startedAt);
        expect(controller.sessionActiveIds.value).toEqual([h.bot.id]);
      } finally {
        controller.dispose();
      }
    });
  });

  it.each([
    ['a new bot, or one whose goal was reset,', { status: 'idle' as const, sessionExpiresAt: 0 }],
    ['a stopped bot', { status: 'stopped' as const, sessionExpiresAt: 0 }],
    ['a flagged bot', flagged],
    ['a run that the session paused', bySession],
    ['a run whose tab was closed', { status: 'running' as const }],
    ['an AI bot that the session paused', bySession, aiRun],
  ] as [string, Partial<BotDefinition>, ((h: Tabs) => void)?][])(
    'starts %s through the scheduler for a new full session',
    async (_name, state, prepare) => {
      const h = twoTabs({
        ...openRun({}),
        ...clone(state),
        goalState: state.status === 'idle' ? undefined : openRun({}).goalState,
      });
      prepare?.(h);
      const before = clone(h.stored());
      const { controller, authorize } = scheduled(h, async () => undefined);
      try {
        await controller.tick();
        if (prepare)
          await controller.connectProvider(h.bot.id, { apiKey: 'test-only', model: 'model-1', endpoint: '' });
        const at = Date.now();
        await controller.startBot(h.bot.id);
        expect(authorize).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ id: h.bot.id, status: before.status }),
          undefined
        );
        expect(h.stored().status).toBe('running');
        expect(h.stored().sessionExpiresAt).toBeGreaterThanOrEqual(at + h.bot.policy.sessionDurationMs);
        expect(h.stored().goalState).toMatchObject({ baselineValue: '11', outcome: 'active' });
        if (before.goalState) expect(h.stored().goalState!.startedAt).toBe(before.goalState.startedAt);
        expect(controller.sessionActiveIds.value).toEqual([h.bot.id]);
      } finally {
        controller.dispose();
      }
    }
  );

  it('starts a reviewed Smart bot through the scheduler with the shipped ledger', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.UTC(2026, 11, 15, 14, 7));
    try {
      const smart = Object.assign(smartExecutionBot(Date.now()), { status: 'stopped', sessionExpiresAt: 0 });
      const h = twoTabs({}, liveHarness(smart.network, smart));
      const { smartDenominator, extendedSession: _extended, research, ...reviewed } = clone(h.bot);
      const { controller, authorize } = scheduled(h, async () => undefined);
      try {
        await controller.tick();
        const expectedConnection = controller.readConnectionIdentity();
        const draft = await controller.prepareLiveBot(
          { ...reviewed, mode: 'paper', network: 'paper', account: 'paper' },
          research!,
          { genesisHash: smart.network, denominator: smartDenominator! },
          { sessionDurationMs: smart.policy.sessionDurationMs }
        );
        const id = await controller.saveLiveBot(draft);
        await controller.startBot(id, { expectedConnection });
        expect(authorize).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id, status: 'idle' }), undefined);
        expect(h.db.read().bots.find((bot) => bot.id === id)?.status).toBe('running');
        expect(controller.sessionActiveIds.value).toEqual([id]);
      } finally {
        controller.dispose();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['as it was created', { status: 'paused' as const }],
    ['that the user had paused', byUser],
  ])('starts a campaign with a bot %s on the shipped ledger', async (_name, state) => {
    const h = campaignLiveHarness();
    const db = memoryDatabase({
      bots: [{ ...clone(h.bot), ...clone(state) }],
      orders: [],
      campaigns: [clone(h.campaign)],
    });
    const executor = createBotLiveExecutor(db.tab(), h.agent, { ...h.overrides, campaignMark: h.campaignMark });
    bots.push(executor);
    await executor.authorizeCampaign(h.campaign.id, 'password');
    const {
      bots: [bot],
      campaigns,
    } = db.read();
    expect(campaigns![0].status).toBe('running');
    expect(bot).toMatchObject({ status: 'running', sessionExpiresAt: campaigns![0].grant!.expiresAt });
  });

  it.each([
    ['as it was created', { status: 'paused' as const }],
    ['that a closed tab left running', { status: 'running' as const }],
  ])('starts no campaign over the fault of a bot %s that another tab flags meanwhile', async (_name, state) => {
    const h = campaignLiveHarness();
    const db = memoryDatabase({
      bots: [{ ...clone(h.bot), ...clone(state) }],
      orders: [],
      campaigns: [clone(h.campaign)],
    });
    const other = db.tab();
    let after!: BotDefinition;
    vi.mocked(h.overrides.signer).mockImplementationOnce(async () => {
      // The campaign has read its bots and stored its grant. It reads each bot once more before it starts that bot.
      expect(await other.flagBot!(h.bot.id, 'bots.errors.receipt')).toBe('flagged');
      after = clone(db.read().bots[0]);
      return { sign: h.sign, lock: h.lock } as never;
    });
    const executor = createBotLiveExecutor(db.tab(), h.agent, { ...h.overrides, campaignMark: h.campaignMark });
    bots.push(executor);
    await expect(executor.authorizeCampaign(h.campaign.id, 'password')).rejects.toThrow('bots.errors.session');
    expect(after).toMatchObject({ status: 'attention', activity: [{ message: 'bots.errors.receipt' }] });
    expect(db.read().bots).toEqual([after]);
    expect(db.read().campaigns![0].status).toBe('paused');
    expect(db.read().campaigns![0].grant).toBeUndefined();
    expect(h.lock).toHaveBeenCalledOnce();
    await expect(executor.execute(h.bot, buy)).rejects.toThrow('bots.errors.session');
  });

  it.each([
    ['Resume of a run that the user paused', byUser, false],
    ['Resume of a run that the session paused', bySession, false],
    ['Resume of a flagged bot', flagged, false],
    ['the automatic continuation of a run that the session paused', bySession, true],
    ['the automatic continuation of a run whose tab was closed', { status: 'running' as const }, true],
  ])('keeps the end and the goal in %s through the scheduler', async (_name, state, automatic) => {
    const h = twoTabs(openRun(state));
    const { sessionExpiresAt, goalState } = clone(h.stored());
    const { controller, authorize } = scheduled(h, async () => undefined);
    try {
      await controller.initialize();
      await controller.tick();
      if (automatic) expect(await controller.continueRuns()).toEqual([h.bot.id]);
      else await controller.startBot(h.bot.id, { continueRun: true });
      expect(authorize).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: h.bot.id }), undefined, {
        endsAt: sessionExpiresAt,
      });
      const { startedAt, baselineValue } = goalState!;
      expect(h.stored()).toMatchObject({
        status: 'running',
        sessionExpiresAt,
        goalState: { startedAt, baselineValue, outcome: 'active' },
      });
      expect(controller.sessionActiveIds.value).toEqual([h.bot.id]);
    } finally {
      controller.dispose();
    }
  });

  it('still continues a run that the session of its former tab only now stores as paused', async () => {
    const h = twoTabs(openRun({ status: 'running' }));
    const { sessionExpiresAt } = clone(h.stored());
    const { controller, authorize } = scheduled(h, async () => {
      expect(await h.other.pauseBot!(h.bot.id, 'session')).toBe('paused');
    });
    try {
      await controller.initialize();
      await controller.tick();
      expect(await controller.continueRuns()).toEqual([h.bot.id]);
      expect(authorize).toHaveBeenCalledOnce();
      expect(h.stored()).toMatchObject({ status: 'running', sessionExpiresAt });
    } finally {
      controller.dispose();
    }
  });

  const states = {
    idle: { status: 'idle' },
    stopped: { status: 'stopped' },
    running: { status: 'running' },
    'paused by the session': bySession,
    flagged,
  } as const;
  const stateNames = Object.keys(states) as (keyof typeof states)[];
  it.each(
    stateNames.flatMap((stored) => stateNames.filter((read) => read !== stored).map((read) => [stored, read] as const))
  )('refuses a start of a bot that is %s now and was %s when the caller read it', async (stored, read) => {
    const h = twoTabs(clone(states[stored]) as Partial<BotDefinition>);
    const before = clone(h.stored());
    const older = { ...clone(h.bot), activity: [], ...clone(states[read]) } as BotDefinition;
    await expect(h.executor.authorize(older, 'password')).rejects.toThrow('bots.errors.session');
    expect(h.stored()).toEqual(before);
    expect(h.overrides.acquire).not.toHaveBeenCalled();
    expect(h.overrides.signer).not.toHaveBeenCalled();
    expect(h.allocate).not.toHaveBeenCalled();
  });

  it.each([
    ['idle, with the end of its earlier run', { status: 'idle' as const }, 0],
    ['stopped, with the end of its earlier run', { status: 'stopped' as const }, 0],
    ['running until another time', { status: 'running' as const }, 60_000],
    ['paused with another end', bySession, -60_000],
    ['flagged with another end', flagged, 60_000],
  ])('continues no bot that is %s, also when the caller has the same record', async (_name, state, shift) => {
    const endsAt = Date.now() + 3_000_000;
    const h = twoTabs({ ...state, sessionExpiresAt: endsAt + shift });
    const before = clone(h.stored());
    await expect(h.executor.authorize(clone(h.stored()), 'password', { endsAt })).rejects.toThrow(
      'bots.errors.session'
    );
    expect(h.stored()).toEqual(before);
    expect(h.overrides.acquire).not.toHaveBeenCalled();
    expect(h.overrides.signer).not.toHaveBeenCalled();
    expect(h.allocate).not.toHaveBeenCalled();
    // Without an end it is a new run, which the same record allows.
    await h.executor.authorize(clone(h.stored()), 'password');
    expect(h.stored().status).toBe('running');
  });

  /** What an edit changes and a start never does. */
  const edits: Record<string, (bot: BotDefinition) => unknown> = {
    name: (bot) => (bot.name = 'New name'),
    'AI provider': (bot) => (bot.provider = 'claude'),
    'AI model': (bot) => (bot.model = 'model-2'),
    'AI endpoint': (bot) => (bot.endpoint = 'https://two.example.test'),
    'trade limit': (bot) => (bot.policy.maxTradeCodec['0xin'] = '1000'),
    slippage: (bot) => (bot.policy.slippagePercent = '0.5'),
    strategy: (bot) => (bot.strategy.amount = '0.5'),
    goal: (bot) => (bot.goal = clone(growth)),
    'asset to spend': (bot) => (bot.assetIn = { ...bot.assetIn, address: '0xother' }),
    'asset to buy': (bot) => (bot.assetOut = { ...bot.assetOut, address: '0xother' }),
    mode: (bot) => (bot.mode = 'paper'),
    account: (bot) => (bot.account = 'cn-other'),
  };
  it.each(
    Object.keys(edits).flatMap((edit) =>
      (['idle', 'stopped', 'paused by the session'] as const).map((before) => [edit, before] as const)
    )
  )('refuses a start when another tab changed the %s of a bot that was %s before the read', async (edit, before) => {
    const h = twoTabs(before === 'paused by the session' ? clone(bySession) : { status: before });
    const [bot] = await h.other.listBots();
    edits[edit](bot);
    // A save keeps the settings of a paused live run, so its record is what a stop, an edit and a new run leave.
    if (bot.status === 'paused') h.db.read().bots[0] = bot;
    else await h.other.saveBot(bot);
    const after = clone(h.stored());
    expect(after).toEqual(bot);
    await expect(h.executor.authorize(h.bot, 'password')).rejects.toThrow('bots.errors.session');
    expect(h.stored()).toEqual(after);
    expect(h.overrides.acquire).not.toHaveBeenCalled();
    expect(h.overrides.signer).not.toHaveBeenCalled();
    expect(h.overrides.balances).not.toHaveBeenCalled();
    expect(h.allocate).not.toHaveBeenCalled();
  });

  it.each(
    Object.keys(edits).flatMap((edit) => (['running', 'paused by the session'] as const).map((s) => [edit, s] as const))
  )('refuses a Continue when the stored %s of a bot that was %s is another one, before the wallet', async (edit, s) => {
    const h = twoTabs({ ...clone(states[s]), sessionExpiresAt: Date.now() + 3_000_000 } as Partial<BotDefinition>);
    edits[edit](h.db.read().bots[0]);
    const after = clone(h.stored());
    expect(after).not.toEqual(h.bot);
    const { sessionExpiresAt: endsAt } = h.bot;
    await expect(h.executor.authorize(h.bot, 'password', { endsAt })).rejects.toThrow('bots.errors.session');
    expect(h.stored()).toEqual(after);
    expect(h.overrides.acquire).not.toHaveBeenCalled();
    expect(h.overrides.signer).not.toHaveBeenCalled();
    expect(h.allocate).not.toHaveBeenCalled();
  });

  it('starts an AI bot with the connection that is stored, and not with one that another tab replaced', async () => {
    const h = twoTabs({ status: 'idle' });
    for (const bot of [h.bot, h.stored()])
      Object.assign(bot, { provider: 'claude', model: 'model-1' }).strategy.kind = 'ai';
    const [bot] = await h.other.listBots();
    bot.model = 'model-2';
    await h.other.saveBot(bot);
    const after = clone(h.stored());
    await expect(h.executor.authorize(h.bot, 'password')).rejects.toThrow('bots.errors.session');
    expect(h.stored()).toEqual(after);
    expect(h.overrides.signer).not.toHaveBeenCalled();
    await h.executor.authorize(clone(after), 'password');
    expect(h.stored()).toMatchObject({ status: 'running', provider: 'claude', model: 'model-2' });
  });

  it('counts stored settings that cannot be compared as changed', async () => {
    const h = liveHarness();
    const damaged = clone(h.ledger.bots[0]);
    // The comparison throws for a number that has no JSON form.
    damaged.strategy.intervalMs = NaN;
    vi.mocked(h.storage.listBots).mockResolvedValueOnce([damaged]);
    await expect(h.executor.authorize(h.bot, 'password')).rejects.toThrow('bots.errors.session');
    expect(h.overrides.acquire).not.toHaveBeenCalled();
    expect(h.overrides.signer).not.toHaveBeenCalled();
    expect(h.storage.allocate).not.toHaveBeenCalled();
  });

  /** One account in the address formats of two networks. */
  const [account69, account42] = [69, 42].map((prefix) => encodeAddress(new Uint8Array(32).fill(17), prefix));
  it.each<[string, Partial<BotDefinition>, (bot: BotDefinition) => unknown]>([
    [
      'the account and the network of a former paper bot',
      { account: 'paper', network: 'paper' },
      (bot) => Object.assign(bot, { account: account42, network: '0xgenesis' }),
    ],
    ['another address format of the account', { account: account69 }, (bot) => (bot.account = account42)],
    [
      'a new allocation',
      { account: account42 },
      (bot) => {
        bot.portfolio.initial['0xin'] = '5000000000000000000';
        bot.portfolio.holdings = clone(bot.portfolio.initial);
      },
    ],
    [
      'the first state of a goal',
      { account: account42, goal: growth },
      (bot) =>
        (bot.goalState = {
          startedAt: Date.now(),
          baselineValue: '100',
          lastValue: '100',
          returnPercent: '0',
          outcome: 'active',
        }),
    ],
  ])('starts a bot for which the scheduler supplied %s', async (_name, saved, supply) => {
    const h = twoTabs({ status: 'idle', ...saved });
    h.wallet.address = account42;
    const bot = clone(h.bot);
    supply(bot);
    expect(bot).not.toEqual(h.stored());
    vi.mocked(h.overrides.balances).mockResolvedValue(clone(bot.portfolio.holdings));
    await h.executor.authorize(bot, 'password');
    const { account, network, policy, strategy, portfolio } = bot;
    expect(h.stored()).toMatchObject({ status: 'running', account, network, policy, strategy, portfolio });
    expect(h.stored().goalState).toEqual(bot.goalState);
    expect(h.lock).not.toHaveBeenCalled();
  });

  it('refuses a start whose record another tab removed while the wallet was asked', async () => {
    const h = twoTabs(clone(bySession));
    waits['the wallet is asked'](h, async () => {
      await h.other.stopBot(h.bot.id);
      await h.other.deleteBot(h.bot.id);
    });
    await expect(h.executor.authorize(h.bot, 'password')).rejects.toThrow('bots.errors.session');
    expect(h.db.read().bots).toEqual([]);
    expect(h.lock).toHaveBeenCalled();
  });

  it.each([
    ['a new bot', { status: 'idle' as const }],
    ['a run that the session paused', bySession],
    ['a run that the user paused', byUser],
    ['a flagged bot', flagged],
    ['a stopped bot', { status: 'stopped' as const }],
    ['a run that is still open', { status: 'running' as const }],
  ])('starts %s when nothing changes meanwhile', async (_name, saved) => {
    const h = twoTabs(saved);
    await h.executor.authorize(h.bot, 'password');
    // The ledger gets the record that was read before the wallet was asked.
    expect(h.allocate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: h.bot.id, status: 'running' }),
      h.bot.portfolio.holdings,
      expect.objectContaining({ id: h.bot.id, status: h.bot.status })
    );
    expect(h.stored().status).toBe('running');
    expect(h.lock).not.toHaveBeenCalled();
    expect(h.release).not.toHaveBeenCalled();
  });

  it.each(Object.keys(waits))('keeps a note that another tab logs while %s, and starts', async (wait) => {
    const h = twoTabs(clone(bySession));
    waits[wait](h, async () => {
      const [bot] = await h.other.listBots();
      bot.activity.unshift({ id: 'note', timestamp: 2, kind: 'hold', message: 'bots.events.waiting' });
      await h.other.saveBot(bot);
    });
    await h.executor.authorize(h.bot, 'password');
    expect(h.stored().status).toBe('running');
    expect(h.stored().activity.map((item) => item.id)).toEqual(['note', 'bots.events.sessionPaused']);
  });

  it.each(Object.keys(waits))(
    'keeps a fault that another tab only logs for a bot that the user paused while %s, and starts',
    async (wait) => {
      const h = twoTabs(clone(byUser));
      waits[wait](h, async () => {
        expect(await h.other.flagBot!(h.bot.id, 'bots.errors.intent')).toBe('logged');
      });
      await h.executor.authorize(h.bot, 'password');
      expect(h.stored().status).toBe('running');
      expect(h.stored().activity.map((item) => item.message)).toEqual(['bots.errors.intent', 'bots.events.paused']);
    }
  );

  it.each(Object.keys(waits))('refuses a start when another tab lowers the trade limit while %s', async (wait) => {
    const h = twoTabs({ status: 'idle' });
    const maxTradeCodec = Object.fromEntries(Object.keys(h.bot.policy.maxTradeCodec).map((asset) => [asset, '1000']));
    let after!: BotDefinition;
    waits[wait](h, async () => {
      const [bot] = await h.other.listBots();
      bot.policy.maxTradeCodec = maxTradeCodec;
      await h.other.saveBot(bot);
      after = clone(h.stored());
    });
    await expect(h.executor.authorize(h.bot, 'password')).rejects.toThrow('bots.errors.session');
    expect(h.stored()).toEqual(after);
    expect(h.stored()).toMatchObject({ status: 'idle', policy: { maxTradeCodec } });
    expect(h.lock).toHaveBeenCalled();
    expect(h.release).toHaveBeenCalledOnce();
  });

  it('is refused when Pause is pressed in this tab during the first read', async () => {
    const h = liveHarness();
    const before = clone(h.ledger.bots);
    const list = vi.mocked(h.storage.listBots);
    list.mockImplementationOnce(async () => {
      const read = clone(h.ledger.bots);
      // The scheduler ends the run at once. Its pause is stored later, so this read does not show it.
      h.executor.stop(h.bot.id);
      return read;
    });
    await expect(h.executor.authorize(h.bot, 'password')).rejects.toThrow('bots.errors.session');
    expect(list).toHaveBeenCalledOnce();
    expect(h.overrides.signer).not.toHaveBeenCalled();
    expect(h.overrides.acquire).not.toHaveBeenCalled();
    expect(h.storage.allocate).not.toHaveBeenCalled();
    expect(h.ledger.bots).toEqual(before);
    // The next press of Start is a new decision.
    await h.executor.authorize(h.bot, 'password');
    expect(h.storage.allocate).toHaveBeenCalledOnce();
  });

  it('flags a bot whose sent order is gone from the ledger, instead of waiting for it', async () => {
    const h = twoTabs({ status: 'idle' });
    await h.executor.authorize(h.bot, 'password');
    const read = vi.mocked(h.overrides.receipt).getMockImplementation()!;
    vi.mocked(h.overrides.receipt).mockImplementationOnce(async (...args) => {
      h.db.read().orders.splice(0);
      return read(...args);
    });
    // The shipped ledger names a missing order with the same key as a write that failed.
    expect(await h.executor.execute(h.bot, buy).catch((error: unknown) => error)).toEqual(
      new BotFlagged('bots.errors.storage', true)
    );
    expect(h.stored().status).toBe('attention');
    expect(h.stored().activity.map((item) => item.message)).toEqual(['bots.errors.storage']);
    expect(h.lock).toHaveBeenCalledOnce();
    expect(h.tx.send).toHaveBeenCalledOnce();
  });

  it.each([
    [
      'still open, for a bot that the user paused',
      async ({ other, bot }: Tabs, order: BotOrder) => {
        await other.pauseBot!(bot.id, 'user');
        expect(await other.flagBot!(bot.id, 'bots.errors.receipt', { pendingOrderId: order.id })).toBe('logged');
      },
      { bot: 'paused', log: ['bots.errors.receipt', 'bots.events.paused'], order: 'submitted' },
    ],
    [
      'finished by another tab',
      ({ other }: Tabs, order: BotOrder, receipt: BotSettlement) => other.settle(order.id, receipt),
      { bot: 'running', log: ['bots.events.confirmed'], order: 'confirmed' },
    ],
  ] as const)(
    'does not take a sent order for gone when the orders cannot be read: %s',
    async (_name, meanwhile, expected) => {
      const h = twoTabs({ status: 'idle' });
      await h.executor.authorize(h.bot, 'password');
      const read = vi.mocked(h.overrides.receipt).getMockImplementation()!;
      vi.mocked(h.overrides.receipt).mockImplementationOnce(async (order, ...args) => {
        await meanwhile(h, order, (await read(order, ...args))!);
        throw new Error('bots.errors.receipt');
      });
      const list = vi.spyOn(h.own, 'listOrders');
      const ask = h.own.flagBot!;
      const answers: unknown[] = [];
      let before!: ReturnType<typeof h.db.read>;
      const flag = vi.spyOn(h.own, 'flagBot').mockImplementation(async (...args) => {
        before = structuredClone(h.db.read());
        answers.push(await ask(...args));
        // Only the read that follows the first answer fails.
        if (answers.length === 1) list.mockClear().mockRejectedValueOnce(new Error('bots.errors.storage'));
        return answers.at(-1) as never;
      });
      const failure = await h.executor.execute(h.bot, buy).catch((error: unknown) => error);
      expect(failure).toEqual(new BotFlagged('bots.errors.receipt', true));
      expect(list).toHaveBeenCalledOnce();
      // The ledger was asked about this order only, and never to flag the bot itself.
      expect(answers).toEqual(['unchanged']);
      expect(flag).toHaveBeenCalledExactlyOnceWith(h.bot.id, 'bots.errors.receipt', {
        pendingOrderId: before.orders[0].id,
      });
      expect(h.db.read()).toEqual(before);
      expect(h.stored().status).toBe(expected.bot);
      expect(h.stored().activity.map((item) => item.message)).toEqual(expected.log);
      expect(h.db.read().orders.map((order) => order.status)).toEqual([expected.order]);
      // This tab's session ends either way, and nothing is sent again.
      expect(h.lock).toHaveBeenCalledOnce();
      expect(h.tx.send).toHaveBeenCalledOnce();
    }
  );

  /** What Stop, the editor's change to paper and perhaps a Start store in the other tab. */
  const makePaper = async ({ other, bot }: Tabs, status: 'idle' | 'running') => {
    await other.stopBot(bot.id);
    const [saved] = await other.listBots();
    await other.saveBot({ ...saved, mode: 'paper', status: 'idle' });
    if (status === 'running') {
      const [paper] = await other.listBots();
      await other.saveBot(
        { ...paper, status, sessionExpiresAt: Date.now() + 3_600_000 },
        { reviewed: paper, expected: { mode: 'paper', status: 'idle', pausedByUser: false, sessionExpiresAt: 0 } }
      );
    }
  };
  it.each(
    (['idle', 'running'] as const).flatMap((status) =>
      (['a wrong signature', 'a failed read'] as const).map((failure) => [status, failure] as const)
    )
  )('does not flag an %s paper bot when `flagBot` fails after %s', async (status, failure) => {
    const h = twoTabs({ status: 'idle' });
    await h.executor.authorize(h.bot, 'password');
    const wrong = failure === 'a wrong signature';
    if (wrong) h.sign.mockResolvedValueOnce({ ...h.tx, isSigned: false });
    else vi.mocked(h.overrides.balances).mockRejectedValueOnce(new Error('bots.errors.network'));
    let after!: BotDefinition;
    const flag = vi.spyOn(h.own, 'flagBot').mockImplementationOnce(async () => {
      await makePaper(h, status);
      after = clone(h.stored());
      throw new Error('bots.errors.storage');
    });
    const save = vi.spyOn(h.own, 'saveBot');
    const reported = await h.executor.execute(h.bot, buy).catch((error: unknown) => error);
    expect(flag).toHaveBeenCalledOnce();
    expect(after).toMatchObject({ mode: 'paper', status });
    expect(h.stored()).toEqual(after);
    expect(save).not.toHaveBeenCalled();
    // The scheduler still hears of the reason, and that it is not stored. It decides on the record itself.
    expect(reported).toEqual(wrong ? new BotFlagged('bots.errors.intent', false) : new Error('bots.errors.network'));
    expect(h.db.read().orders.map((order) => order.unbroadcast)).toEqual(wrong ? [true] : []);
    expect(h.lock).toHaveBeenCalledOnce();
    expect(h.tx.send).not.toHaveBeenCalled();
  });

  it.each(['a wrong signature', 'a failed read'] as const)(
    'leaves a live bot idle that another tab stopped and reset when `flagBot` fails after %s',
    async (failure) => {
      const h = twoTabs({ ...openRun({ status: 'idle' }), sessionExpiresAt: 0 });
      await h.executor.authorize(h.bot, 'password');
      const wrong = failure === 'a wrong signature';
      if (wrong) h.sign.mockResolvedValueOnce({ ...h.tx, isSigned: false });
      else vi.mocked(h.overrides.balances).mockRejectedValueOnce(new Error('bots.errors.network'));
      let after!: BotDefinition;
      vi.spyOn(h.own, 'flagBot').mockImplementationOnce(async () => {
        await resetElsewhere(h);
        after = clone(h.stored());
        throw new Error('bots.errors.storage');
      });
      const save = vi.spyOn(h.own, 'saveBot');
      const reported = await h.executor.execute(h.bot, buy).catch((error: unknown) => error);
      expect(after).toMatchObject({ mode: 'live', status: 'idle' });
      // The full save is tried once, and the ledger refuses it: only a start opens a run over an idle record.
      expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: h.bot.id, status: 'attention' }));
      await expect(save.mock.results[0].value).rejects.toThrow('bots.errors.stale');
      expect(h.stored()).toEqual(after);
      expect(reported).toEqual(wrong ? new BotFlagged('bots.errors.intent', false) : new Error('bots.errors.network'));
      expect(h.lock).toHaveBeenCalledOnce();
      expect(h.tx.send).not.toHaveBeenCalled();
    }
  );

  it('does not refuse a campaign whose bots the user had paused', async () => {
    const h = campaignLiveHarness();
    Object.assign(h.ledger.bots[0], clone(byUser));
    await h.executor.authorizeCampaign(h.campaign.id, 'password');
    expect(h.campaign.status).toBe('running');
    expect(h.storage.allocate).toHaveBeenCalledOnce();
    expect(h.ledger.bots[0].status).toBe('running');
  });
});

describe('telling other tabs that a campaign was paused', () => {
  const CHANNEL = 'polkaswap-bot-campaign-control-v1';
  const channels: BroadcastChannel[] = [];
  afterEach(() => {
    vi.unstubAllGlobals();
    for (const channel of channels.splice(0)) channel.close();
  });
  /** A started campaign in one tab, and another tab that shares its storage. */
  async function twoTabs() {
    const h = campaignLiveHarness();
    await h.executor.authorizeCampaign(h.campaign.id, 'password');
    const other = createBotLiveExecutor(h.storage, h.agent, h.overrides);
    bots.push(other);
    const heard = new BroadcastChannel(CHANNEL);
    channels.push(heard);
    const messages: unknown[] = [];
    heard.addEventListener('message', (event: MessageEvent) => messages.push(event.data));
    /** Every tab has read the messages so far. */
    const delivered = async (count: number) => {
      await vi.waitFor(() => expect(messages).toHaveLength(count));
      await new Promise((resolve) => setTimeout(resolve, 20));
      return messages;
    };
    return { ...h, other, delivered, grantId: h.campaign.grant!.id };
  }

  it('ends the sessions of the named grant', async () => {
    const h = await twoTabs();
    h.other.notifyCampaignPaused!(h.campaign.id, h.grantId);
    await vi.waitFor(() => expect(h.lock).toHaveBeenCalledOnce());
    expect(await h.delivered(1)).toEqual([{ type: 'revoke', campaignId: h.campaign.id, grantId: h.grantId }]);
  });

  it('does not end a newer grant, or another campaign', async () => {
    const h = await twoTabs();
    h.other.notifyCampaignPaused!(h.campaign.id, 'an-older-grant');
    h.other.notifyCampaignPaused!('another-campaign', h.grantId);
    await h.delivered(2);
    expect(h.lock).not.toHaveBeenCalled();
    h.other.notifyCampaignPaused!(h.campaign.id, h.grantId);
    await vi.waitFor(() => expect(h.lock).toHaveBeenCalledOnce());
  });

  it('ends every session of the campaign without a grant, as Stop does', async () => {
    const h = await twoTabs();
    h.other.notifyCampaignPaused!(h.campaign.id);
    await vi.waitFor(() => expect(h.lock).toHaveBeenCalledOnce());
    await h.other.stopCampaign(h.campaign.id);
    const plain = { type: 'revoke', campaignId: h.campaign.id };
    // Not even an empty field: an older tab reads the message as it always did.
    const messages = await h.delivered(2);
    expect(messages).toEqual([plain, plain]);
    for (const message of messages) expect(message).not.toHaveProperty('grantId');
  });

  it.each([[7], [null], [{}], [['grant']], ['g'.repeat(81)]])(
    'ignores a message with the grant %j',
    async (grantId) => {
      const h = await twoTabs();
      const channel = new BroadcastChannel(CHANNEL);
      channels.push(channel);
      channel.postMessage({ type: 'revoke', campaignId: h.campaign.id, grantId });
      await h.delivered(1);
      expect(h.lock).not.toHaveBeenCalled();
    }
  );

  it('never throws, and leaves the stored pause to do its work, when the channel fails or is missing', async () => {
    const h = campaignLiveHarness();
    const posted = vi.fn(() => {
      throw new Error('closed');
    });
    vi.stubGlobal(
      'BroadcastChannel',
      class {
        addEventListener = vi.fn();
        postMessage = posted;
        close = vi.fn();
      }
    );
    const failing = createBotLiveExecutor(h.storage, h.agent, h.overrides);
    bots.push(failing);
    expect(() => failing.notifyCampaignPaused!(h.campaign.id, 'grant')).not.toThrow();
    expect(posted).toHaveBeenCalledOnce();
    await failing.stopCampaign(h.campaign.id);
    expect(posted).toHaveBeenCalledTimes(2);
    expect(h.storage.pauseCampaign).toHaveBeenCalledExactlyOnceWith(h.campaign.id);
    vi.stubGlobal('BroadcastChannel', undefined);
    const alone = createBotLiveExecutor(h.storage, h.agent, h.overrides);
    bots.push(alone);
    expect(() => alone.notifyCampaignPaused!(h.campaign.id, 'grant')).not.toThrow();
  });
});

describe('the steps of an order that the executor reports', () => {
  const buy = { action: 'buy', amount: '1', reason: 'signal' } as const;
  type Signing = (tx: unknown, beforeSigning?: () => void) => Promise<unknown>;
  /** An order whose signer asks at the wallet, with everything that happens written into one list. */
  async function reported() {
    const h = liveHarness();
    await h.executor.authorize(h.bot, 'password');
    (h.sign as unknown as ReturnType<typeof vi.fn<Signing>>).mockImplementation(async (_tx, beforeSigning) => {
      h.operations.push('sign');
      beforeSigning?.();
      h.operations.push('signed');
      return h.tx;
    });
    h.storage.markBroadcastAttempted = vi.fn(() => {
      h.operations.push('sending');
    });
    const receipt = vi.mocked(h.overrides.receipt).getMockImplementation()!;
    vi.mocked(h.overrides.receipt).mockImplementation(async (...args) => {
      h.operations.push('receipt');
      return receipt(...args);
    });
    const withdrawn = vi.fn(() => {
      h.operations.push('look');
      return false;
    });
    const steps = [
      'look',
      'reserve',
      'progress',
      'look',
      'progress',
      'sign',
      'look',
      'signed',
      'progress',
      'persist-hash',
      'submitted',
      'progress',
      'look',
      'sending',
      'progress',
      'broadcast',
      'progress',
      'receipt',
      'settle',
      'progress',
    ];
    return { ...h, withdrawn, steps };
  }

  it('come in order for an order that fills, and move no look', async () => {
    const h = await reported();
    const progress = vi.fn(() => {
      h.operations.push('progress');
    });
    await h.executor.execute(h.bot, buy, { withdrawn: h.withdrawn, progress });
    expect(h.operations).toEqual(h.steps);
    expect(progress).toHaveBeenCalledTimes(7);
  });

  it.each(['missing', 'failing'] as const)(
    'decide nothing: the order fills when the notification is %s',
    async (kind) => {
      const h = await reported();
      const progress = vi.fn(() => {
        throw new Error('the scheduler is gone');
      });
      const { withdrawn } = h;
      await h.executor.execute(h.bot, buy, kind === 'missing' ? { withdrawn } : { withdrawn, progress });
      expect(h.operations).toEqual(h.steps.filter((step) => step !== 'progress'));
      expect(progress).toHaveBeenCalledTimes(kind === 'missing' ? 0 : 7);
      expect(h.ledger.orders[0].status).toBe('confirmed');
    }
  );

  it('end the receipt check also when it fails', async () => {
    const h = await reported();
    vi.mocked(h.overrides.receipt).mockRejectedValueOnce(new Error('bots.errors.receipt'));
    const progress = vi.fn();
    await expect(h.executor.execute(h.bot, buy, { withdrawn: h.withdrawn, progress })).rejects.toThrow(
      'bots.errors.receipt'
    );
    expect(progress).toHaveBeenCalledTimes(7);
  });

  it('are not reported for an order that is refused before it is reserved', async () => {
    const h = await reported();
    vi.mocked(h.storage.reserve).mockRejectedValueOnce(new Error('bots.errors.balance'));
    const progress = vi.fn();
    await expect(h.executor.execute(h.bot, buy, { withdrawn: h.withdrawn, progress })).rejects.toThrow(
      'bots.errors.balance'
    );
    expect(progress).not.toHaveBeenCalled();
  });
});
